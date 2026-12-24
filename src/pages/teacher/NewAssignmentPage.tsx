import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { friendly } from '../../lib/errors'
import { TYPE_LABEL, cleanSubject, guessSubject, lastSubject, rememberSubject, type Mode, type QType } from '../../lib/types'
import { draftFromStored, isBlank, missingOf, newDraft, promptPatch, toPayload, type Draft } from '../../lib/drafts'
import { cleanMatching } from '../../lib/matching'
import QuestionCard from '../../components/QuestionCard'
import ImportDialog, { type ImportMode } from '../../components/ImportDialog'
import { ask } from '../../lib/dialog'
import { SubjectPicker } from '../../components/Subject'
import SheetPagesEditor from '../../components/SheetPagesEditor'
import { removeUnusedSheetFiles } from '../../lib/sheet'
import { autoCropDrafts, locateOnSheet } from '../../lib/autoCrop'

const TYPES: QType[] = ['choice', 'short', 'essay']

// 새 과제 만들기
//  ① 문제 가져오기: 버튼 한 줄 → 작은 창 (학습지 사진·PDF / 정답 한 줄씩 / 지난 과제에서)
//  ② 문제지 사진(선택): 태블릿으로 풀 때. 문제마다 잘라 넣는 원본
//  ③ 문제 목록: 어디서 왔든 한 목록. 접힌 한 줄 ↔ 펼쳐서 고치기, ↑↓ 순서, 사이사이 "+ 여기에 넣기"
export default function NewAssignmentPage() {
  const { classId = '' } = useParams()
  const nav = useNavigate()
  const [searchParams] = useSearchParams()
  const fromId = searchParams.get('from')

  const [title, setTitle] = useState('')
  // 과목: 처음엔 지난번에 고른 과목. 선생님이 직접 고르기 전까지는 과제 이름·학습지 제목에서 짐작해요
  const [subject, setSubject] = useState(lastSubject)
  const [subjectTouched, setSubjectTouched] = useState(false)
  const [mode, setMode] = useState<Mode>('practice') // 연습 / 시험
  const [peerHelp, setPeerHelp] = useState(true) // 선생님이 못 갈 때 친구 도우미 안내 (연습만)
  useEffect(() => {
    if (subjectTouched) return
    const g = guessSubject(title)
    if (g) setSubject(g)
  }, [title, subjectTouched])
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([])
  const [targetClass, setTargetClass] = useState(classId)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [triedSave, setTriedSave] = useState(false)
  const [pastTopics, setPastTopics] = useState<string[]>([])
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null)
  // 가져오기 창: 어떤 방법으로, 목록 몇 번째 자리에 넣을지 (null이면 닫힘)
  const [importing, setImporting] = useState<{ mode: ImportMode; at: number } | null>(null)
  const [slotOpen, setSlotOpen] = useState<number | null>(null) // 펼친 "+ 여기에 넣기" 자리
  // 문제지 사진 (종이 없이 태블릿으로 풀 때만, 018 SQL)
  const [sheetPages, setSheetPages] = useState<string[]>([])
  const uploadedHere = useRef(new Set<string>()) // 이 화면에서 새로 올린 사진 (빼거나 취소하면 지워요)
  function changeSheet(next: string[]) {
    for (const p of next) if (!sheetPages.includes(p)) uploadedHere.current.add(p)
    const dropped = sheetPages.filter((p) => !next.includes(p) && uploadedHere.current.has(p))
    for (const p of dropped) uploadedHere.current.delete(p)
    removeUnusedSheetFiles(dropped)
    setSheetPages(next)
  }
  function cancel() {
    removeUnusedSheetFiles([...uploadedHere.current])
    nav('/teacher')
  }

  useEffect(() => {
    supabase.from('classes').select('id,name').order('created_at').then(({ data }) => setClasses(data ?? []))
    // 전에 쓴 문제 유형 (고르기 쉽게)
    supabase
      .from('questions')
      .select('topic')
      .not('topic', 'is', null)
      .limit(500)
      .then(({ data }) => setPastTopics([...new Set((data ?? []).map((r) => r.topic as string))].sort()))
  }, [])

  // 현황판 [📋 복사해서 새 과제]로 왔을 때: 원래 과제의 문제를 그대로 가져와요
  useEffect(() => {
    if (!fromId) return
    ;(async () => {
      const [a, q, k] = await Promise.all([
        supabase.from('assignments').select('*').eq('id', fromId).single(),
        supabase.from('questions').select('*').eq('assignment_id', fromId).order('position'),
        supabase.from('answer_keys').select('*').eq('assignment_id', fromId),
      ])
      if (a.error || q.error || k.error) return setError(friendly(a.error ?? q.error ?? k.error))
      const keys = new Map((k.data ?? []).map((r) => [r.question_id as string, r]))
      setTitle(`${a.data.title} (복사)`)
      setCopiedFrom(a.data.title)
      if (a.data.mode === 'exam') setMode('exam')
      if (a.data.peer_help === false) setPeerHelp(false)
      if (Array.isArray(a.data.sheet_pages)) setSheetPages(a.data.sheet_pages)
      if (a.data.subject) {
        setSubject(a.data.subject)
        setSubjectTouched(true)
      }
      setDrafts((q.data ?? []).map((row) => draftFromStored(row, keys.get(row.id))))
    })()
  }, [fromId])

  const update = (key: number, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)))

  // 🤖 문제지에서 그림 저절로 자르기 (12/9): 어떤 방법으로 넣은 문제든, ② 문제지 사진에서 위치를 찾아 그림 없는 문제에 잘라 넣어요
  const [cropBusy, setCropBusy] = useState<string | null>(null)
  const [cropMsg, setCropMsg] = useState<string | null>(null)
  const noImageCount = drafts.filter((d) => !d.promptImage).length
  async function autoCropAll() {
    const targets = drafts.map((d, i) => ({ d, no: i + 1 })).filter((x) => !x.d.promptImage)
    if (targets.length === 0 || sheetPages.length === 0) return
    setCropMsg(null)
    setCropBusy('🤖 AI가 문제지에서 문제를 찾는 중... (30초~1분)')
    try {
      const placements = await locateOnSheet(
        sheetPages,
        targets.map((x) => ({ no: x.no, label: x.d.label.trim(), prompt: x.d.prompt.trim(), type: x.d.type })),
      )
      const copies = targets.map((x) => ({ ...x.d }))
      const n = await autoCropDrafts(copies, placements, new Map(sheetPages.map((p, i) => [i, [p]] as const)), setCropBusy)
      const cut = new Map(copies.filter((c) => c.autoImage).map((c) => [c.key, c.autoImage!]))
      // 그동안 선생님이 직접 그림을 넣은 문제는 그대로 둬요
      setDrafts((ds) => ds.map((d) => (cut.has(d.key) && !d.promptImage ? { ...d, promptImage: cut.get(d.key)!, autoImage: cut.get(d.key)! } : d)))
      if (n < targets.length) setCropMsg(`${targets.length - n}문제는 문제지에서 찾지 못했어요. 그 문제는 펼쳐서 ✂️로 직접 잘라 주세요.`)
    } catch (e) {
      // 앱이 만든 한국어 안내는 그대로, 나머지는 쉬운 말로
      const msg = String((e as Error)?.message ?? e)
      setCropMsg(`⚠️ ${/[가-힣]/.test(msg) ? msg : friendly(e)}`)
    } finally {
      setCropBusy(null)
    }
  }

  function insertAt(at: number, items: Draft[]) {
    setDrafts((ds) => [...ds.slice(0, at), ...items, ...ds.slice(at)])
    setSlotOpen(null)
  }
  function addBlank(at: number, type: QType) {
    const d = { ...newDraft(type), open: true }
    insertAt(at, [d])
    setTimeout(() => document.getElementById(`q-${d.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50)
  }
  function move(idx: number, dir: -1 | 1) {
    setDrafts((ds) => {
      const j = idx + dir
      if (j < 0 || j >= ds.length) return ds
      const next = [...ds]
      ;[next[idx], next[j]] = [next[j], next[idx]]
      return next
    })
  }
  function duplicate(idx: number) {
    setDrafts((ds) => [...ds.slice(0, idx + 1), { ...ds[idx], key: newDraft().key, source: 'manual', open: true }, ...ds.slice(idx + 1)])
  }
  async function remove(idx: number) {
    const d = drafts[idx]
    if (!isBlank(d) && !(await ask(`${idx + 1}번 문제를 지울까요?`, { ok: '지우기', danger: true }))) return
    setDrafts((ds) => ds.filter((_, i) => i !== idx))
  }

  const checkCount = drafts.filter((d) => d.checkNote).length
  const missingCount = drafts.filter((d) => missingOf(d)).length

  async function save() {
    setTriedSave(true)
    if (!title.trim()) return setError('과제 제목을 입력해 주세요.')
    if (drafts.length === 0) return setError('문제를 하나 이상 넣어 주세요.')
    const firstMissing = drafts.findIndex((d) => missingOf(d))
    if (firstMissing >= 0) {
      const d = drafts[firstMissing]
      update(d.key, { open: true })
      setTimeout(() => document.getElementById(`q-${d.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50)
      return setError(`${firstMissing + 1}번: ${missingOf(d)}`)
    }
    if (checkCount > 0 && !(await ask(`정답 확인이 필요한 문제가 ${checkCount}개 있어요 (노란색).\n그래도 저장할까요? 저장한 뒤에도 현황판의 [정답 고치기]로 고칠 수 있어요.`, { ok: '그래도 저장' }))) return
    setSaving(true)
    setError(null)
    // 선 잇기를 저장할 칸이 없으면 학생이 풀 수 없으니, 만들기 전에 먼저 봐요 (028 SQL)
    const hasMatching = drafts.some((d) => d.type === 'short' && d.matching)
    if (hasMatching) {
      const { error: e0 } = await supabase.from('questions').select('matching').limit(1)
      if (e0) {
        setSaving(false)
        return setError(/matching/.test(e0.message) ? '선 잇기 문제가 있어요. Supabase에서 028 SQL을 먼저 실행한 뒤 다시 저장해 주세요.' : friendly(e0))
      }
    }
    const { data, error } = await supabase.rpc('create_assignment', { p_class: targetClass, p_title: title, p_questions: drafts.map(toPayload) })
    if (error) {
      setSaving(false)
      return setError(friendly(error))
    }
    // 과목은 과제를 만든 뒤 따로 적어요 (013 SQL 전이면 조용히 넘어가요)
    const subj = cleanSubject(subject)
    rememberSubject(subj)
    // 과목·연습/시험은 과제를 만든 뒤 따로 적어요 (SQL 전이면 조용히 넘어가요)
    const extra: Record<string, string | boolean | string[]> = {}
    if (subj) extra.subject = subj
    if (mode === 'exam') extra.mode = 'exam'
    if (mode === 'practice' && !peerHelp) extra.peer_help = false
    if (sheetPages.length) extra.sheet_pages = sheetPages
    if (Object.keys(extra).length) {
      const { error: e2 } = await supabase.from('assignments').update(extra).eq('id', data)
      // 시험으로 못 바꾸면 학생에게 결과가 보일 수 있으니 꼭 알려요
      if (e2 && mode === 'exam') {
        setSaving(false)
        await ask('과제는 만들었지만 [시험]으로 바꾸지 못했어요. 지금은 연습 과제예요.\n현황판 [⋯]에서 [시험으로 바꾸기]를 다시 눌러 주세요.', { ok: '현황판으로' })
      } else if (e2 && sheetPages.length) {
        setSaving(false)
        await ask('과제는 만들었지만 문제지 사진을 붙이지 못했어요.\nSupabase에서 018 SQL을 실행했는지 확인하고, 현황판 [⋯] → [문제지 사진]에서 다시 넣어 주세요.', { ok: '현황판으로' })
      }
    }
    // 문제 글·그림은 문제마다 따로 적어요 (019 SQL 전이면 알려 줘요)
    if (drafts.some((d) => d.prompt.trim() || d.promptImage)) {
      const { data: qs } = await supabase.from('questions').select('id,position').eq('assignment_id', data).order('position')
      let failed = false
      for (const [i, q] of (qs ?? []).entries()) {
        const d = drafts[i]
        if (!d || (!d.prompt.trim() && !d.promptImage)) continue
        const { error: e3 } = await supabase.from('questions').update(promptPatch(d)).eq('id', q.id)
        if (e3) failed = true
      }
      if (failed) {
        setSaving(false)
        await ask('과제는 만들었지만 학생에게 보일 문제 글·그림을 넣지 못했어요.\nSupabase에서 019 SQL을 실행했는지 확인하고, 현황판 [✏️ 정답 고치기]에서 다시 넣어 주세요.', { ok: '현황판으로' })
      }
    }
    // 모두 고르기 (023 SQL 전이면 알려 줘요)
    if (drafts.some((d) => d.type === 'short' && d.multi)) {
      const { data: qs } = await supabase.from('questions').select('id,position').eq('assignment_id', data).order('position')
      let failed = false
      for (const [i, q] of (qs ?? []).entries()) {
        const d = drafts[i]
        if (!d || d.type !== 'short' || !d.multi) continue
        const { error: e4 } = await supabase.from('questions').update({ multi_choice: d.multi }).eq('id', q.id)
        if (e4) failed = true
      }
      if (failed) {
        setSaving(false)
        await ask('과제는 만들었지만 "모두 고르기" 버튼을 켜지 못했어요.\nSupabase에서 023 SQL을 실행했는지 확인하고, 현황판 [✏️ 정답 고치기]에서 다시 켜 주세요.', { ok: '현황판으로' })
      }
    }
    // 선 잇기 카드 (028 SQL)
    if (hasMatching) {
      const { data: qs, error: e5 } = await supabase.from('questions').select('id,position').eq('assignment_id', data).order('position')
      let failed = !!e5
      for (const [i, q] of (qs ?? []).entries()) {
        const d = drafts[i]
        if (!d || d.type !== 'short' || !d.matching) continue
        const { error: e6 } = await supabase.from('questions').update({ matching: cleanMatching(d.matching) }).eq('id', q.id)
        if (e6) failed = true
      }
      if (failed) {
        setSaving(false)
        await ask('과제는 만들었지만 "선 잇기" 카드를 넣지 못했어요.\n이 과제를 지우고, 인터넷을 확인한 뒤 다시 만들어 주세요.', { ok: '현황판으로' })
      }
    }
    setSaving(false)
    nav(`/teacher/assignment/${data}`)
  }

  const whereLabel = (at: number) => (at >= drafts.length ? '맨 뒤에' : `${at + 1}번 앞에`)

  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-6 flex flex-col gap-5 pb-40">
      <div>
        <h1 className="text-3xl font-bold">새 과제 만들기</h1>
        {copiedFrom && (
          <p className="mt-2 rounded-xl bg-sky-light px-3 py-2 text-sm">📋 <b>{copiedFrom}</b>의 문제를 그대로 가져왔어요. 고칠 곳만 고치고 저장하면 새 방 코드가 생겨요.</p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm text-ink-soft">종류</span>
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="연습 또는 시험">
          {(['practice', 'exam'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className={`rounded-xl px-4 py-2 font-bold border ${mode === m ? (m === 'exam' ? 'bg-ink text-white border-ink' : 'bg-accent text-white border-accent') : 'bg-white border-line text-ink'}`}
            >
              {m === 'exam' ? '시험' : '연습'}
            </button>
          ))}
          <span className="text-sm text-ink-soft">
            {mode === 'exam'
              ? '맞고 틀림을 바로 보여 주지 않아요. 힌트·도움 없이, 마지막 답으로 채점하고 결과·해설은 마감 뒤에 보여요.'
              : '답을 내면 바로 맞고 틀림을 보여 주고, 힌트·도움을 쓸 수 있어요.'}
          </span>
        </div>
        {mode === 'practice' && (
          <label className="mt-1 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={peerHelp} onChange={(e) => setPeerHelp(e.target.checked)} />
            선생님이 못 갈 때 친구 도우미 안내
            <span className="text-ink-soft">(도움 요청 3분 뒤 "n번 친구가 맞혔어요. 물어봐도 돼요")</span>
          </label>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm text-ink-soft">과목 <span className="text-ink-soft/80">(선택 · 학생 화면 제목 옆에 작게 보여요)</span></span>
        <SubjectPicker
          value={subject}
          onChange={(s) => {
            setSubject(s)
            setSubjectTouched(true)
          }}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label className="flex flex-col gap-1">
          <span className="text-sm text-ink-soft">과제 제목 <span className="text-wrong font-bold">*</span></span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 수학익힘 42쪽" className="rounded-xl border border-line px-4 py-3 text-lg bg-white" />
        </label>
        {classes.length > 1 && (
          <label className="flex flex-col gap-1">
            <span className="text-sm text-ink-soft">반</span>
            <select value={targetClass} onChange={(e) => setTargetClass(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-3 text-lg">
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* ① 문제 넣기: 4가지 방법을 같은 크기로 나란히 (섞어 써도 돼요) */}
      <section className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-3">
        <h2 className="text-xl font-bold">① 문제 넣기 <span className="text-base font-normal text-ink-soft">· 편한 방법으로, 섞어도 돼요</span></h2>
        <div className="grid grid-cols-2 gap-2">
          {([
            ['photo', '📷', '학습지 사진·PDF', 'AI가 읽어 한꺼번에'],
            ['text', '⚡', '정답 한 줄씩', '1 ③ · 2 92처럼'],
            ['past', '📋', '지난 과제에서', '골라서 다시 쓰기'],
          ] as const).map(([m, icon, title, tip]) => (
            <button
              key={m}
              type="button"
              onClick={() => setImporting({ mode: m, at: drafts.length })}
              className="flex flex-col items-start gap-0.5 rounded-xl border border-line bg-sky-light/40 px-3 py-2.5 text-left hover:bg-sky-light"
            >
              <span className="font-bold">{icon} {title}</span>
              <span className="text-sm text-ink-soft">{tip}</span>
            </button>
          ))}
          <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-sky-light/40 px-3 py-2.5">
            <span className="font-bold">✏️ 직접 한 문제씩</span>
            <div className="flex flex-wrap gap-1">
              {TYPES.map((t) => (
                <button key={t} type="button" onClick={() => addBlank(drafts.length, t)} className="rounded-lg bg-accent px-2.5 py-1 text-sm font-bold text-white">
                  + {TYPE_LABEL[t]}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ② 문제지 사진: 종이 없이 태블릿으로 풀 때만 (✂️ 문제마다 잘라 넣는 원본) */}
      <section className="flex flex-col gap-2 rounded-2xl border border-line bg-white p-3">
        <h2 className="text-xl font-bold">② 문제지 사진 <span className="text-base font-normal text-ink-soft">(선택)</span></h2>
        <div className="text-sm text-ink-soft">
          <b>태블릿으로 문제를 보고 풀 때</b>만 넣어요. 종이로 풀면 비워 둬요.
          <details className="mt-1 inline-block w-full">
            <summary className="cursor-pointer text-accent">넣으면 어떻게 돼요?</summary>
            <span className="mt-1 block">학생은 [📄 문제지 전체]로 문제지를 볼 수 있어요. 문제마다 <b>✂️ 잘라 넣기</b>로 그림을 붙일 수 있어요. 문제마다 문제 글·그림을 안 넣으면 문제지가 답 칸 옆에 크게 보여요.</span>
          </details>
        </div>
        <SheetPagesEditor value={sheetPages} onChange={changeSheet} disabled={saving} />
      </section>

      {/* ③ 문제 목록 */}
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">③ 문제 목록 <span className="text-base font-normal text-ink-soft">· {drafts.length}문제</span></h2>
          {drafts.length > 0 && <span className="text-sm text-ink-soft">한 줄을 누르면 펼쳐서 고쳐요 · ↑↓로 순서 바꾸기</span>}
        </div>
        {drafts.length > 0 && sheetPages.length === 0 && (
          <p className="text-sm text-ink-soft">✂️ 잘라 넣기(문제지에서 그림 오려 붙이기)는 <b>② 문제지 사진</b>을 넣으면 쓸 수 있어요.</p>
        )}
        {(() => {
          const autoCount = drafts.filter((d) => d.promptImage && d.autoImage === d.promptImage).length
          return autoCount > 0 ? (
            <p className="rounded-xl bg-sky-light/60 px-3 py-2 text-sm">
              🤖 AI가 <b>{autoCount}문제</b> 그림을 저절로 잘라 넣었어요. 줄 옆 작은 그림을 훑어보고, <b>잘렸거나 다른 문제가 섞인 것만</b> 펼쳐서 [✂️ 다시 자르기]를 눌러요.
            </p>
          ) : null
        })()}
        {drafts.length > 0 && sheetPages.length > 0 && (noImageCount > 0 || cropBusy) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={autoCropAll}
              disabled={!!cropBusy || saving}
              className="rounded-xl border-2 border-dashed border-accent bg-white px-4 py-2 font-bold text-accent disabled:opacity-60"
            >
              {cropBusy ?? '✂️ AI가 문제지에서 문제마다 오려 붙이기'}
            </button>
            {!cropBusy && <span className="text-sm text-ink-soft">AI가 ② 문제지 사진에서 문제를 하나씩 찾아 오려서, 학생 화면 답 칸 위에 붙여 줘요. 아직 그림이 없는 {noImageCount}문제에만 붙이고, 그림이 있는 문제는 그대로 둬요.</span>}
          </div>
        )}
        {cropMsg && <p className="text-sm font-bold">{cropMsg}</p>}

        {drafts.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-line bg-white p-6 text-center text-ink-soft">
            아직 문제가 없어요. 위의 <b>① 문제 넣기</b>에서 편한 방법을 골라요.
          </div>
        ) : (
          <div className="flex flex-col">
            {drafts.map((d, i) => (
              <div key={d.key}>
                <InsertSlot
                  open={slotOpen === i}
                  onToggle={() => setSlotOpen(slotOpen === i ? null : i)}
                  onBlank={(t) => addBlank(i, t)}
                  onImport={(m) => {
                    setSlotOpen(null)
                    setImporting({ mode: m, at: i })
                  }}
                />
                <QuestionCard
                  d={d}
                  no={i + 1}
                  isFirst={i === 0}
                  isLast={i === drafts.length - 1}
                  showMissing={triedSave}
                  onChange={(p) => update(d.key, p)}
                  onMove={(dir) => move(i, dir)}
                  onDuplicate={() => duplicate(i)}
                  onRemove={() => remove(i)}
                  sheetPages={sheetPages}
                />
              </div>
            ))}
          </div>
        )}

        {/* 직접 한 문제 추가 (맨 뒤). 문제가 없을 때는 ①에 같은 버튼이 있어요 */}
        {drafts.length > 0 && <div className="mt-1 rounded-2xl border-2 border-dashed border-line bg-white px-3 py-2.5 flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-ink-soft mr-1">맨 뒤에 직접 한 문제 추가</span>
          {TYPES.map((t) => (
            <button key={t} type="button" onClick={() => addBlank(drafts.length, t)} className="rounded-xl bg-accent px-4 py-1.5 text-sm font-bold text-white">
              + {TYPE_LABEL[t]}
            </button>
          ))}
        </div>}
      </section>

      {/* 전에 쓴 유형 + 이 과제에서 적은 유형을 고를 수 있게 */}
      <datalist id="topic-suggestions">
        {[...new Set([...pastTopics, ...drafts.map((d) => d.topic.trim()).filter(Boolean)])].map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>


      <p className="text-sm text-ink-soft">
        서술형은 학생이 답을 내면 AI가 먼저 살펴보고, 선생님이 현황판에서 ○ △ × 로 확정해요. AI에는 학생 번호를 보내지 않아요.
      </p>

      {/* 저장 줄: 화면 아래에 붙어 있어요 */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white shadow-[0_-6px_16px_rgba(59,47,36,0.08)]">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 px-4 sm:px-6 py-3">
          <div className="flex-1 min-w-[160px] text-sm">
            {error ? (
              <span className="font-bold text-wrong">{error}</span>
            ) : checkCount > 0 ? (
              <span className="font-bold text-ink">⚠️ 정답 확인 필요 {checkCount}문제 <span className="font-normal text-ink-soft">(노란색)</span></span>
            ) : triedSave && missingCount > 0 ? (
              <span className="font-bold text-wrong">빈 칸이 있는 문제 {missingCount}개</span>
            ) : (
              <span className="text-ink-soft">{drafts.length}문제</span>
            )}
          </div>
          <button type="button" onClick={cancel} className="rounded-xl border border-line px-4 py-2.5">취소</button>
          <button type="button" onClick={save} disabled={saving || !!cropBusy} className="rounded-xl bg-accent text-white px-5 py-2.5 font-bold disabled:opacity-50">
            {saving ? '저장 중...' : '저장하고 방 코드 만들기'}
          </button>
        </div>
      </div>

      {importing && (
        <ImportDialog
          initialMode={importing.mode}
          whereLabel={whereLabel(importing.at)}
          onInsert={(items) => {
            insertAt(importing.at, items)
            setImporting(null)
            setError(null)
          }}
          onTitle={(t) => setTitle((cur) => cur.trim() || t)}
          onSheetPages={(paths) => changeSheet([...sheetPages, ...paths.filter((x) => !sheetPages.includes(x))])}
          onClose={() => setImporting(null)}
        />
      )}
    </main>
  )
}

// 문제 사이의 "+ 여기에 넣기": 누르면 빈 문제(종류별) 또는 가져오기를 그 자리에
function InsertSlot({ open, onToggle, onBlank, onImport }: {
  open: boolean
  onToggle: () => void
  onBlank: (t: QType) => void
  onImport: (m: ImportMode) => void
}) {
  return (
    <div className="group py-0.5">
      {open ? (
        <div className="my-1 flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed border-accent bg-white px-2 py-2 text-sm">
          <span className="font-bold text-accent mr-1">여기에:</span>
          {TYPES.map((t) => (
            <button key={t} type="button" onClick={() => onBlank(t)} className="rounded-xl bg-accent px-2.5 py-1 font-bold text-white">+ {TYPE_LABEL[t]}</button>
          ))}
          <span className="mx-1 text-ink-soft">|</span>
          <button type="button" onClick={() => onImport('text')} className="rounded-xl border border-line px-2.5 py-1">⚡ 한 줄로 여러 개</button>
          <button type="button" onClick={() => onImport('photo')} className="rounded-xl border border-line px-2.5 py-1">📷 사진에서</button>
          <button type="button" onClick={() => onImport('past')} className="rounded-xl border border-line px-2.5 py-1">📋 지난 과제</button>
          <button type="button" onClick={onToggle} className="ml-auto text-ink-soft underline">닫기</button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          className="flex w-full items-center gap-2 text-sm text-ink-soft/70 hover:text-accent"
          aria-label="이 자리에 문제 넣기"
        >
          <span className="h-px flex-1 bg-sky-light group-hover:bg-accent/40" />
          + 여기에 넣기
          <span className="h-px flex-1 bg-sky-light group-hover:bg-accent/40" />
        </button>
      )}
    </div>
  )
}
