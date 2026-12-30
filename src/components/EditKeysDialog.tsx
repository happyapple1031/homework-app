import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { ask } from '../lib/dialog'
import { canAnyOrder, collapseOrders, expandOrders } from '../lib/anyOrder'
import { compactHints } from '../lib/drafts'
import HintFields from './HintFields'
import PromptFields from './PromptFields'
import MultiPicker from './MultiPicker'
import MatchEditor from './MatchEditor'
import { cleanMatching, matchingProblem, matchingText, type Matching } from '../lib/matching'
import { CIRCLED, TYPE_LABEL, blanksMismatch, blanksText, parseBlanks, sheetLabel, type Question } from '../lib/types'

type KeyRow = {
  question_id: string
  choice: number | null
  accepted: string[]
  model_answer: string | null
  rubric: string | null
  prompt: string | null
  explanation: string | null
  hint: string | null
  hint2?: string | null // 015 SQL 전에는 없어요
  hint3?: string | null
}
type Draft = {
  q: Question
  type: Question['type'] // 단답형 ↔ 서술형으로 바꿀 수 있어요 (022 SQL)
  choice: number | null
  acceptedText: string
  anyOrder: boolean // 기호 순서 상관없이 (나다 = 다나)
  numeric: boolean
  model_answer: string
  rubric: string
  prompt: string // 문제 글 (학생 화면 + 서술형 AI 채점)
  promptImage: string | null // 문제 그림
  explanation: string
  hint: string
  hint2: string
  hint3: string
  topic: string
  label: string // 학습지 번호
  blanks: string // 빈칸 (예: "2", "(1) (2)")
  multi: number | null // 모두 고르기 보기 개수 (023 SQL)
  matching: Matching | null // 선 잇기 카드 (028 SQL)
  original: string // 바뀌었는지 비교용
}

const linesOf = (d: Pick<Draft, 'acceptedText'>) => d.acceptedText.split('\n').map((s) => s.trim()).filter(Boolean)
const orderable = (d: Draft) => d.type === 'short' && !d.multi && !d.matching && !d.blanks.trim() && canAnyOrder(linesOf(d))
const snapshot = (d: Omit<Draft, 'original' | 'q'>) => JSON.stringify(d)

// 저장한 과제의 정답·힌트·해설·유형 고치기. 객관식·단답형은 이미 낸 답을 다시 채점해요.
export default function EditKeysDialog({ questions, sheetPages = [], startOpen = false, onClose, onSaved }: {
  questions: Question[]
  startOpen?: boolean // 처음부터 [자세히]를 펼쳐 둬요 (학생 화면 미리 보기에서 한 문제만 고칠 때)
  sheetPages?: string[] // 문제지 사진 (✂️ 잘라 넣기 원본)
  onClose: () => void
  onSaved: (questions: Question[]) => void
}) {
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  // 문제마다 정답만 보이고, 문제 글·힌트·해설 같은 나머지는 [자세히]를 눌러야 펼쳐져요 (20문제여도 짧게)
  const [open, setOpen] = useState<Set<string>>(() => new Set(startOpen ? questions.map((q) => q.id) : []))
  const toggle = (id: string) => setOpen((o) => {
    const n = new Set(o)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  useEffect(() => {
    supabase
      .from('answer_keys')
      .select('*')
      .in('question_id', questions.map((q) => q.id))
      .then(({ data, error }) => {
        if (error) return setError(friendly(error))
        const byQ = new Map((data as KeyRow[]).map((k) => [k.question_id, k]))
        setDrafts(
          questions.map((q) => {
            const k = byQ.get(q.id)
            const base = {
              type: q.type,
              choice: k?.choice ?? null,
              acceptedText: collapseOrders(k?.accepted ?? []).answers.join('\n'),
              anyOrder: collapseOrders(k?.accepted ?? []).anyOrder,
              numeric: q.numeric_input,
              model_answer: k?.model_answer ?? '',
              rubric: k?.rubric ?? '',
              prompt: q.prompt_text ?? k?.prompt ?? '',
              promptImage: q.prompt_image ?? null,
              explanation: k?.explanation ?? '',
              hint: k?.hint ?? '',
              hint2: k?.hint2 ?? '',
              hint3: k?.hint3 ?? '',
              topic: q.topic ?? '',
              label: q.label ?? '',
              blanks: blanksText(q.blanks),
              multi: q.multi_choice ?? null,
              matching: q.matching ?? null,
            }
            return { q, ...base, original: snapshot(base) }
          }),
        )
      })
  }, [questions])

  const update = (qid: string, patch: Partial<Draft>) =>
    setDrafts((ds) => ds && ds.map((d) => (d.q.id === qid ? { ...d, ...patch } : d)))

  const changedOf = (d: Draft) => {
    const { q: _q, original, ...rest } = d
    return snapshot(rest) !== original
  }

  async function save() {
    if (!drafts) return
    const changed = drafts.filter(changedOf)
    if (changed.length === 0) return onClose()
    setError(null)
    // 빈칸 수와 정답 조각 수가 맞는지 먼저 봐요 ("다시 채점할까요?"에 답한 뒤에 막히지 않게)
    for (const d of changed) {
      if (d.type === 'short' && d.matching) {
        const bad = matchingProblem(cleanMatching(d.matching), d.acceptedText.split('\n')[0]?.trim() ?? '')
        if (!bad) continue
        setOpen((o) => new Set(o).add(d.q.id))
        return setError(`${d.q.position}번: ${bad}`)
      }
      if (d.type === 'short' && d.multi && !/^[1-9]+$/.test(d.acceptedText.split('\n')[0]?.trim() ?? '')) {
        setOpen((o) => new Set(o).add(d.q.id))
        return setError(`${d.q.position}번: 모두 고르기는 정답 번호를 눌러 골라 주세요`)
      }
      if (d.type !== 'short' || d.multi || !d.blanks.trim()) continue
      const b = parseBlanks(d.blanks)
      const bad = b ? blanksMismatch(b, d.acceptedText.split('\n').map((s) => s.trim()).filter(Boolean)) : '빈칸은 개수(2~10)나 이름 2개 이상으로 적어 주세요 (예: 2 또는 (1) (2))'
      if (bad) {
        setOpen((o) => new Set(o).add(d.q.id)) // 빈칸 칸이 보이게 펼쳐요
        return setError(`${d.q.position}번: ${bad}`)
      }
    }
    setSaving(true)
    // 선 잇기를 저장할 칸이 없으면 정답만 바뀌어 버리니까, 고치기 전에 먼저 봐요 (028 SQL)
    if (changed.some((d) => d.type === 'short' && d.matching)) {
      const { error: e0 } = await supabase.from('questions').select('matching').limit(1)
      if (e0) {
        setSaving(false)
        return setError(/matching/.test(e0.message) ? '선 잇기를 쓰려면 Supabase에서 028 SQL을 먼저 실행해 주세요.' : friendly(e0))
      }
    }
    let regraded = 0
    const keyChanged = changed.some((d) => {
      const o = JSON.parse(d.original)
      if (d.type !== d.q.type) return false // 형식을 바꾸는 문제는 낸 답이 없어서 다시 채점할 것도 없어요
      return (d.q.type === 'choice' && o.choice !== d.choice) || (d.q.type === 'short' && (o.acceptedText !== d.acceptedText || o.anyOrder !== d.anyOrder || o.blanks !== d.blanks))
    })
    if (keyChanged && !(await ask('정답을 바꾸면 학생들이 이미 낸 답을 새 정답으로 다시 채점해요.\n맞았던 답이 틀린 답이 될 수도 있어요. 고칠까요?', { ok: '고치기' }))) {
      setSaving(false)
      return
    }
    for (const d of changed) {
      const lines = d.anyOrder && orderable(d) ? expandOrders(linesOf(d)) : linesOf(d)
      // 숫자 키패드에는 쉼표가 없어서, "1,000"이면 "1000"도 정답으로 (과제 만들기와 같은 규칙)
      const accepted = [...new Set([...lines, ...lines.filter((a) => /^-?\d{1,3}(,\d{3})+$/.test(a)).map((a) => a.replace(/,/g, ''))])]
      const typeChanged = d.type !== d.q.type
      const { data, error } = await supabase.rpc(typeChanged ? 'change_question_type' : 'update_question_key', {
        p_question: d.q.id,
        ...(typeChanged ? { p_type: d.type } : {}),
        p_key: {
          choice: d.choice,
          accepted,
          numeric_input: d.type === 'short' && !d.multi && !d.matching && d.numeric,
          model_answer: d.model_answer,
          rubric: d.rubric,
          prompt: d.prompt,
          explanation: d.explanation,
          ...compactHints(d),
          topic: d.topic,
          label: d.label,
          blanks: d.type === 'short' && !d.multi && !d.matching ? parseBlanks(d.blanks) : null,
        },
      })
      if (error) {
        setSaving(false)
        return setError(`${d.q.position}번: ${friendly(error)}`)
      }
      const o = JSON.parse(d.original)
      // 모두 고르기 켜기·끄기 (023 SQL)
      const multi = d.type === 'short' ? d.multi : null
      if ((o.multi ?? null) !== multi) {
        const { error: e3 } = await supabase.from('questions').update({ multi_choice: multi }).eq('id', d.q.id)
        if (e3) {
          setSaving(false)
          return setError(`${d.q.position}번: 모두 고르기를 저장하지 못했어요. ${/multi_choice/.test(e3.message) ? 'Supabase에서 023 SQL을 먼저 실행해 주세요.' : friendly(e3)}`)
        }
      }
      // 선 잇기 켜기·끄기·카드 고치기 (028 SQL)
      const matching = d.type === 'short' && d.matching ? cleanMatching(d.matching) : null
      if (JSON.stringify(o.matching ?? null) !== JSON.stringify(matching)) {
        const { error: e4 } = await supabase.from('questions').update({ matching }).eq('id', d.q.id)
        if (e4) {
          setSaving(false)
          return setError(`${d.q.position}번: 선 잇기를 저장하지 못했어요. ${friendly(e4)}`)
        }
      }
      // 학생에게 보일 문제 글·그림 (019 SQL)
      if (o.prompt !== d.prompt || o.promptImage !== d.promptImage) {
        const { error: e2 } = await supabase.from('questions').update({ prompt_text: d.prompt.trim() || null, prompt_image: d.promptImage }).eq('id', d.q.id)
        if (e2) {
          setSaving(false)
          return setError(`${d.q.position}번: 문제 글·그림을 저장하지 못했어요. ${/prompt_/.test(e2.message) ? 'Supabase에서 019 SQL을 먼저 실행해 주세요.' : friendly(e2)}`)
        }
      }
      regraded += (data as { changed: number }).changed ?? 0
    }
    setSaving(false)
    onSaved(
      questions.map((q) => {
        const d = drafts.find((x) => x.q.id === q.id)!
        return { ...q, multi_choice: d.type === 'short' ? d.multi : null, matching: d.type === 'short' && d.matching ? cleanMatching(d.matching) : null, type: d.type, prompt_text: d.prompt.trim() || null, prompt_image: d.promptImage, topic: d.topic.trim() || null, label: d.label.trim() || null, blanks: d.type === 'short' ? (d.multi || d.matching ? null : parseBlanks(d.blanks)) : d.type === 'essay' ? null : q.blanks, has_hint: !!compactHints(d).hint, hint_count: [d.hint, d.hint2, d.hint3].filter((h) => h.trim()).length, numeric_input: d.type === 'short' ? d.numeric && !d.multi && !d.matching : d.type === 'essay' ? false : q.numeric_input }
      }),
    )
    setDone(`${changed.length}문제를 고쳤어요.${regraded ? ` 학생 답 ${regraded}개의 채점 결과가 바뀌었어요.` : ''}`)
  }

  return (
    <div className="fixed inset-0 z-40 bg-ink/40 flex items-start justify-center overflow-y-auto p-4" role="dialog" aria-modal="true" aria-label="정답 고치기">
      <div className="my-6 w-full max-w-2xl rounded-2xl bg-white p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold">정답 고치기</h2>
            <p className="text-sm text-ink-soft">정답을 바꾸면 이미 낸 답을 다시 채점해요. 문제 글·힌트·해설·문제 유형은 문제마다 [자세히]를 눌러요.</p>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-xl border border-line px-3 py-1.5">닫기</button>
        </div>

        {done ? (
          <div className="rounded-2xl bg-ok-bg p-5 flex flex-col gap-3">
            <p className="text-lg font-bold">✅ {done}</p>
            <button onClick={onClose} className="self-end rounded-xl bg-accent px-5 py-2 font-bold text-white">닫기</button>
          </div>
        ) : !drafts ? (
          <p>{error ?? '불러오는 중...'}</p>
        ) : (
          <>
            <div className="-mt-2 flex flex-wrap items-baseline justify-end gap-x-3 gap-y-1">
              {sheetPages.length === 0 && open.size > 0 && (
                <span className="mr-auto text-sm text-ink-soft">✂️ 잘라 넣기는 현황판 ⋯ → 📄 문제지 사진을 넣으면 쓸 수 있어요</span>
              )}
              <button
                onClick={() => setOpen(open.size === drafts.length ? new Set() : new Set(drafts.map((d) => d.q.id)))}
                className="text-sm text-ink-soft underline"
              >
                {open.size === drafts.length ? '모두 접기' : '모두 자세히 펼치기'}
              </button>
            </div>
            {drafts.map((d) => {
              const isOpen = open.has(d.q.id)
              const hintN = [d.hint, d.hint2, d.hint3].filter((h) => h.trim()).length
              // 접혀 있을 때 무엇이 들어 있는지 짧게
              const extras = [
                (d.prompt.trim() || d.promptImage) && '문제 글',
                d.type === 'short' && !!d.multi && '모두 고르기',
                d.type === 'short' && !!d.matching && `선 잇기 ${matchingText(d.matching, d.acceptedText.split('\n')[0] ?? '')}`,
                d.type === 'short' && !d.multi && d.blanks.trim() && `빈칸 ${d.blanks.trim()}`,
                d.topic.trim() && `🏷 ${d.topic.trim()}`,
                hintN > 0 && `💡 힌트 ${hintN}`,
                d.explanation.trim() && '해설',
              ].filter(Boolean) as string[]
              return (
              <section key={d.q.id} className={`rounded-2xl border p-3 sm:p-4 flex flex-col gap-3 ${changedOf(d) ? 'border-accent bg-sky-light/40' : 'border-line-soft'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <b className="text-lg">{d.q.position}번</b>
                  <span className="text-sm text-ink-soft">{d.type !== d.q.type ? `${TYPE_LABEL[d.q.type]} → ` : ''}{TYPE_LABEL[d.type]}</span>
                  {sheetLabel(d.q) && <span className="rounded-full bg-sky-light px-2 py-0.5 text-sm">📄 학습지 {sheetLabel(d.q)}</span>}
                  {changedOf(d) && <span className="text-sm font-bold text-accent">고침</span>}
                  <button
                    type="button"
                    onClick={() => toggle(d.q.id)}
                    aria-expanded={isOpen}
                    className="ml-auto rounded-xl border border-line bg-white px-3 py-1 text-sm font-bold text-ink-soft"
                  >
                    {isOpen ? '접기 ▴' : '자세히 ▾'}
                  </button>
                </div>
                {!isOpen && extras.length > 0 && <p className="-mt-2 text-sm text-ink-soft">{extras.join(' · ')}</p>}

                {isOpen && <PromptFields text={d.prompt} image={d.promptImage} sheetPages={sheetPages} onChange={(patch) => update(d.q.id, patch)} />}

                {d.q.type === 'choice' && (
                  <div className="flex items-center gap-2">
                    <span className="w-12 text-sm text-ink-soft">정답</span>
                    {CIRCLED.map((c, i) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => update(d.q.id, { choice: i + 1 })}
                        className={`w-11 h-11 rounded-full text-2xl border ${d.choice === i + 1 ? 'bg-accent text-white border-accent' : 'bg-sky-light border-line-soft'}`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}

                {d.type === 'short' && !d.matching && (isOpen || !!d.multi) && (
                  <MultiPicker multi={d.multi} acceptedText={d.acceptedText} onChange={(patch) => update(d.q.id, patch)} />
                )}
                {d.type === 'short' && !d.multi && isOpen && (
                  <MatchEditor matching={d.matching} acceptedText={d.acceptedText} blanks={d.blanks} canShuffle={!d.q.matching} promptImage={d.promptImage} sheetPages={sheetPages} onChange={(patch) => update(d.q.id, patch)} />
                )}
                {d.type === 'short' && !d.multi && !d.matching && (
                  <>
                    <label className={isOpen ? 'flex flex-col gap-1' : 'flex items-center gap-2'}>
                      <span className={`text-sm text-ink-soft ${isOpen ? '' : 'w-12 shrink-0'}`}>정답 {isOpen && '(여러 개면 줄을 바꿔요. 빈칸이 여러 개면 한 줄에 띄어 써요: 546 728)'}</span>
                      <textarea value={d.acceptedText} onChange={(e) => update(d.q.id, { acceptedText: e.target.value })} rows={Math.max(1, Math.min(4, d.acceptedText.split('\n').length))} className="min-w-0 flex-1 rounded-xl border border-line px-3 py-2" />
                    </label>
                    {orderable(d) && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="h-5 w-5" checked={d.anyOrder} onChange={(e) => update(d.q.id, { anyOrder: e.target.checked })} />
                  <span><b>기호 순서 상관없이</b> 맞게 해요 <span className="text-ink-soft">(나다 = 다나. "차례대로 쓰기"면 꺼 두세요)</span></span>
                </label>
                    )}
                    {isOpen && (
                      <>
                        <label className="flex flex-col gap-1">
                          <span className="text-sm text-ink-soft">빈칸이 여러 개면 · 개수(순서 상관없이) 또는 (1) (2)처럼 이름(순서대로)</span>
                          <input value={d.blanks} onChange={(e) => update(d.q.id, { blanks: e.target.value })} placeholder="예: 2  또는  (1) (2)" className="rounded-xl border border-line px-3 py-2 sm:w-64" />
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={d.numeric} onChange={(e) => update(d.q.id, { numeric: e.target.checked })} />
                          학생 화면에 숫자 키패드 띄우기
                        </label>
                      </>
                    )}
                  </>
                )}

                {d.type === 'essay' && (
                  <>
                    <label className="flex flex-col gap-1">
                      <span className="text-sm text-ink-soft">모범답안 {isOpen && '(풀이 과정을 쓰는 문제면 풀이와 답을 함께: 653×4=2612 … 답 4814)'}</span>
                      <textarea value={d.model_answer} onChange={(e) => update(d.q.id, { model_answer: e.target.value })} rows={2} className="rounded-xl border border-line px-3 py-2" />
                    </label>
                    {isOpen && (
                      <label className="flex flex-col gap-1">
                        <span className="text-sm text-ink-soft">꼭 들어갈 내용 (채점 기준)</span>
                        <textarea value={d.rubric} onChange={(e) => update(d.q.id, { rubric: e.target.value })} rows={2} className="rounded-xl border border-line px-3 py-2" />
                      </label>
                    )}
                  </>
                )}

                {isOpen && (
                <>
                {d.q.type !== 'choice' && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-sky-light/60 px-3 py-2">
                    <button
                      type="button"
                      onClick={() =>
                        d.type === 'short'
                          ? update(d.q.id, { type: 'essay', model_answer: d.model_answer || (d.matching ? matchingText(d.matching, d.acceptedText.split('\n')[0] ?? '') : d.acceptedText.split('\n')[0]?.trim()) || '' })
                          : update(d.q.id, { type: 'short', acceptedText: d.acceptedText || (d.q.type === 'short' ? '' : d.model_answer.trim()) })
                      }
                      className="rounded-xl border border-line bg-white px-3 py-1.5 text-sm font-bold"
                    >
                      {d.type === 'short' ? '📝 서술형으로 바꾸기' : '✏️ 단답형으로 바꾸기'}
                    </button>
                    <span className="text-sm text-ink-soft">
                      {d.type === 'short'
                        ? '풀이 과정을 쓰는 문제처럼, 학생이 사진·손글씨·타자로 내고 선생님이 확정해요'
                        : d.type !== d.q.type ? '원래대로 단답형으로 되돌려요' : '답 하나로 바로 맞고 틀림이 나와요'}
                      {' '}(아직 아무도 답을 안 낸 문제만)
                    </span>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-sm text-ink-soft">문제 유형</span>
                    <input value={d.topic} onChange={(e) => update(d.q.id, { topic: e.target.value })} maxLength={30} placeholder="예: 받아올림 곱셈" className="rounded-xl border border-line px-3 py-2" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-sm text-ink-soft">학습지 번호</span>
                    <input value={d.label} onChange={(e) => update(d.q.id, { label: e.target.value })} maxLength={20} placeholder="예: 4-(1)" className="rounded-xl border border-line px-3 py-2" />
                  </label>
                </div>
                <HintFields
                  values={[d.hint, d.hint2, d.hint3]}
                  onChange={(i, v) => update(d.q.id, i === 0 ? { hint: v } : i === 1 ? { hint2: v } : { hint3: v })}
                />
                <label className="flex flex-col gap-1">
                  <span className="text-sm text-ink-soft">해설</span>
                  <textarea value={d.explanation} onChange={(e) => update(d.q.id, { explanation: e.target.value })} rows={2} className="rounded-xl border border-line px-3 py-2" />
                </label>
                </>
                )}
              </section>
              )
            })}

            {error && <p className="font-bold text-wrong">{error}</p>}
            <div className="sticky bottom-0 -mx-5 sm:-mx-6 flex justify-end gap-2 border-t border-line-soft bg-white px-5 sm:px-6 pt-3">
              <button onClick={onClose} className="rounded-xl border border-line px-5 py-2">취소</button>
              <button onClick={save} disabled={saving || !drafts.some(changedOf)} className="rounded-xl bg-accent px-6 py-2 font-bold text-white disabled:opacity-40">
                {saving ? '저장 중...' : '고친 내용 저장'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
