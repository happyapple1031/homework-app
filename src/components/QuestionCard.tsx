import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { downscale } from '../lib/image'
import { CIRCLED, TYPE_LABEL, explanationImageUrl, type QType } from '../lib/types'
import { SOURCE_LABEL, answerSummary, isAnyOrder, isNumeric, missingOf, orderable, type Draft } from '../lib/drafts'
import HintFields from './HintFields'
import PromptFields from './PromptFields'
import MultiPicker from './MultiPicker'
import MatchEditor from './MatchEditor'
import { sheetUrl } from '../lib/sheet'

const Req = () => (
  <span className="text-wrong font-bold" aria-label="필수">
    {' '}*
  </span>
)

// 문제 목록의 한 칸: 평소엔 한 줄로 접혀 있고, 누르면 펼쳐서 고쳐요
export default function QuestionCard(props: {
  d: Draft
  no: number
  isFirst: boolean
  isLast: boolean
  showMissing: boolean // 저장을 눌렀는데 빈 칸이 있을 때 빨갛게
  onChange: (patch: Partial<Draft>) => void
  onMove: (dir: -1 | 1) => void
  onDuplicate: () => void
  onRemove: () => void
  sheetPages?: string[] // 문제지 사진 (✂️ 잘라 넣기 원본)
}) {
  const { d, no, isFirst, isLast, showMissing, onChange, onMove, onDuplicate, onRemove, sheetPages = [] } = props
  const missing = missingOf(d)
  const summary = answerSummary(d)
  // 정답 칸을 고치면 "확인 필요"는 풀어요
  const changeAnswer = (patch: Partial<Draft>) => onChange({ ...patch, checkNote: null })
  // AI가 저절로 자른 그림(선생님이 아직 바꾸지 않음): 접힌 줄에서도 작게 보여 줘서 펼치지 않고 훑어볼 수 있게
  const autoImg = !!d.promptImage && d.autoImage === d.promptImage

  const tone = d.checkNote
    ? 'border-help bg-help/10'
    : showMissing && missing
      ? 'border-wrong bg-wrong-bg/40'
      : d.open
        ? 'border-accent bg-white'
        : 'border-line-soft bg-white'

  return (
    <div id={`q-${d.key}`} className={`rounded-xl border-2 ${tone}`}>
      {/* 접힌 한 줄 (펼쳐도 머리 줄로 남아요) */}
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => onChange({ open: !d.open })}
          aria-expanded={d.open}
          className="flex flex-1 min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-left"
        >
          <b className="w-10 shrink-0 text-lg">{no}번</b>
          <span className="w-12 shrink-0 text-sm text-ink-soft">{TYPE_LABEL[d.type]}</span>
          <span className={`flex-1 min-w-[120px] truncate ${summary ? '' : 'text-wrong'}`}>
            {summary || missing}
          </span>
          {autoImg ? (
            <span className="flex items-center gap-1 text-sm text-ink-soft" title="AI가 저절로 자른 그림이에요. 이상하면 펼쳐서 다시 잘라요">
              🤖<img src={sheetUrl(d.promptImage!)} alt={`${no}번 AI가 자른 그림`} className="h-10 max-w-[120px] rounded border border-line-soft bg-white object-contain" />
            </span>
          ) : (d.prompt.trim() || d.promptImage) && <span className="text-sm text-ink-soft" title="학생 화면에 문제가 보여요">{d.promptImage ? '🖼' : '📝'} 문제</span>}
          {d.label.trim() && <span className="rounded-full bg-sky-light px-2 py-0.5 text-sm">📄 학습지 {d.label.trim()}</span>}
          {d.topic && <span className="rounded-full bg-sky-light px-2 py-0.5 text-sm">🏷 {d.topic}</span>}
          {d.hint.trim() && <span className="text-sm text-ink-soft" title="힌트 있음">💡{[d.hint, d.hint2, d.hint3].filter((h) => h.trim()).length > 1 ? [d.hint, d.hint2, d.hint3].filter((h) => h.trim()).length : ''}</span>}
          {d.checkNote && <span className="basis-full text-sm font-bold">⚠️ 정답 확인 필요: {d.checkNote}</span>}
        </button>
        <span className="hidden sm:inline text-sm text-ink-soft whitespace-nowrap">{SOURCE_LABEL[d.source]}</span>
        <div className="flex shrink-0 items-center">
          <button type="button" onClick={() => onMove(-1)} disabled={isFirst} className="h-8 w-8 rounded-xl text-ink-soft hover:bg-sky-light disabled:opacity-25" aria-label={`${no}번 위로`} title="위로">↑</button>
          <button type="button" onClick={() => onMove(1)} disabled={isLast} className="h-8 w-8 rounded-xl text-ink-soft hover:bg-sky-light disabled:opacity-25" aria-label={`${no}번 아래로`} title="아래로">↓</button>
          <button type="button" onClick={() => onChange({ open: !d.open })} className="h-8 w-8 rounded-xl text-ink-soft hover:bg-sky-light" aria-label={d.open ? '접기' : '펼치기'}>
            {d.open ? '▴' : '▾'}
          </button>
        </div>
      </div>

      {d.open && (
        <div className="flex flex-col gap-4 border-t border-line-soft px-3 sm:px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['choice', 'short', 'essay'] as QType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onChange({ type: t })}
                className={`rounded-xl px-3 py-1.5 border text-sm ${d.type === t ? 'bg-accent text-white border-accent' : 'bg-white border-line'}`}
              >
                {TYPE_LABEL[t]}
              </button>
            ))}
            <span className="ml-auto flex gap-3 text-sm">
              {d.checkNote && (
                <button type="button" onClick={() => onChange({ checkNote: null })} className="font-bold text-accent underline">✓ 확인했어요</button>
              )}
              <button type="button" onClick={onDuplicate} className="text-ink-soft underline">복제</button>
              <button type="button" onClick={onRemove} className="text-ink-soft underline hover:text-wrong">삭제</button>
            </span>
          </div>

          <PromptFields text={d.prompt} image={d.promptImage} sheetPages={sheetPages} onChange={onChange} auto={autoImg} />

          {d.type === 'choice' && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-ink-soft w-14">정답<Req /></span>
              {CIRCLED.map((c, idx) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => changeAnswer({ choice: idx + 1 })}
                  className={`w-12 h-12 rounded-full text-2xl border ${d.choice === idx + 1 ? 'bg-accent text-white border-accent' : 'bg-sky-light border-line-soft'}`}
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          {d.type === 'short' && (
            <div className="flex flex-col gap-2">
              {!d.matching && <MultiPicker multi={d.multi} acceptedText={d.acceptedText} onChange={(patch) => changeAnswer(patch)} />}
              {!d.multi && <MatchEditor matching={d.matching} acceptedText={d.acceptedText} blanks={d.blanks} promptImage={d.promptImage} sheetPages={sheetPages} onChange={(patch) => changeAnswer(patch)} />}
              {!d.multi && !d.matching && (<>
              <label className="flex flex-col gap-1">
                <span className="text-sm text-ink-soft">정답<Req /> (여러 개면 줄을 바꿔요. 빈칸이 여러 개면 한 줄에 띄어 써요: 546 728)</span>
                <textarea value={d.acceptedText} onChange={(e) => changeAnswer({ acceptedText: e.target.value })} rows={2} placeholder={'92\n92개'} className="rounded-xl border border-line px-3 py-2" />
              </label>
              {orderable(d) && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="h-5 w-5" checked={isAnyOrder(d)} onChange={(e) => changeAnswer({ anyOrder: e.target.checked })} />
                  <span><b>기호 순서 상관없이</b> 맞게 해요 <span className="text-ink-soft">(나다 = 다나. "차례대로 쓰기"면 꺼 두세요)</span></span>
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-sm text-ink-soft">빈칸이 여러 개면 (선택) · 개수만 적으면 순서 상관없이, 학습지에 (1)(2)·㉠㉡이 있으면 그 이름을 띄어 적어요</span>
                <input value={d.blanks} onChange={(e) => changeAnswer({ blanks: e.target.value })} placeholder="예: 2  또는  (1) (2)" className="rounded-xl border border-line px-3 py-2 sm:w-64" />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isNumeric(d)} onChange={(e) => onChange({ numericOverride: e.target.checked })} />
                학생 화면에 숫자 키패드 띄우기
                <span className="text-ink-soft">{d.numericOverride === null ? '(자동: 정답이 모두 숫자일 때)' : '(직접 설정함)'}</span>
              </label>
              </>)}
            </div>
          )}

          {d.type === 'essay' && (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-sm text-ink-soft">모범답안<Req /></span>
                <textarea value={d.model_answer} onChange={(e) => changeAnswer({ model_answer: e.target.value })} rows={2} className="rounded-xl border border-line px-3 py-2" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm text-ink-soft">꼭 들어갈 내용 (채점 기준)</span>
                <textarea value={d.rubric} onChange={(e) => onChange({ rubric: e.target.value })} rows={2} className="rounded-xl border border-line px-3 py-2" />
              </label>
              <p className="text-sm text-ink-soft">위의 "학생에게 보일 문제"를 적으면 AI 채점도 더 정확해져요.</p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-sm text-ink-soft">문제 유형 (선택)</span>
              <input value={d.topic} onChange={(e) => onChange({ topic: e.target.value })} maxLength={30} list="topic-suggestions" placeholder="예: 받아올림 곱셈" className="rounded-xl border border-line px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm text-ink-soft">학습지 번호 (선택 · 앱 번호와 다를 때 학생 화면에 같이 보여요)</span>
              <input value={d.label} onChange={(e) => onChange({ label: e.target.value })} maxLength={20} placeholder="예: 4-(1)" className="rounded-xl border border-line px-3 py-2" />
            </label>
          </div>
          <HintFields
            values={[d.hint, d.hint2, d.hint3]}
            onChange={(i, v) => onChange(i === 0 ? { hint: v } : i === 1 ? { hint2: v } : { hint3: v })}
          />
          <label className="flex flex-col gap-1">
            <span className="text-sm text-ink-soft">해설 (선택 · 다 풀거나 마감하면 보여요)</span>
            <textarea value={d.explanation} onChange={(e) => onChange({ explanation: e.target.value })} rows={2} className="rounded-xl border border-line px-3 py-2" />
          </label>
          <ExplanationImage value={d.explanation_image} onChange={(p) => onChange({ explanation_image: p })} />

          <div className="flex justify-end">
            <button type="button" onClick={() => onChange({ open: false })} className="rounded-xl border border-line px-4 py-1.5 text-sm">접기</button>
          </div>
        </div>
      )}
    </div>
  )
}

// 해설 사진: 줄여서 explanations 버킷에 올리고 경로만 저장
function ExplanationImage({ value, onChange }: { value: string | null; onChange: (path: string | null) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function pick(file: File) {
    setBusy(true)
    setError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const uid = data.session?.user.id
      if (!uid) throw new Error('다시 로그인해 주세요.')
      const blob = await downscale(file, 1600, 0.85)
      const path = `${uid}/${crypto.randomUUID()}.jpg`
      const { error } = await supabase.storage.from('explanations').upload(path, blob, { contentType: 'image/jpeg' })
      if (error) throw error
      onChange(path)
    } catch (e) {
      setError(friendly(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {value ? (
        <>
          <img src={explanationImageUrl(value)} alt="해설 사진" className="h-24 rounded-xl border border-line-soft" />
          <button type="button" onClick={() => onChange(null)} className="text-sm text-ink-soft underline">해설 사진 빼기</button>
        </>
      ) : (
        <label className={`rounded-xl border border-dashed border-line px-4 py-2 text-sm text-accent ${busy ? 'opacity-50' : 'cursor-pointer'}`}>
          {busy ? '올리는 중...' : '📷 해설 사진 넣기 (선택)'}
          <input
            type="file"
            accept="image/*"
            hidden
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) pick(f)
            }}
          />
        </label>
      )}
      {error && <span className="text-sm text-wrong">{error}</span>}
    </div>
  )
}
