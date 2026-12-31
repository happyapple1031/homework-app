import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { parseQuickInput } from '../lib/quickInput'
import { analyzeWorksheet, toQuickInputText, type SplitMode, type WorksheetResult } from '../lib/worksheet'
import { CIRCLED, TYPE_LABEL } from '../lib/types'
import { matchingText } from '../lib/matching'
import { answerSummary, draftFromParsed, draftFromStored, type Draft } from '../lib/drafts'
import { sheetUrl, uploadSheetFilesByFile } from '../lib/sheet'
import { answersText } from '../lib/anyOrder'
import { autoCropDrafts, placementsFor } from '../lib/autoCrop'

export type ImportMode = 'photo' | 'text' | 'past'

const MODES: { id: ImportMode; label: string }[] = [
  { id: 'photo', label: '📷 학습지 사진·PDF' },
  { id: 'text', label: '⚡ 정답 한 줄씩' },
  { id: 'past', label: '📋 지난 과제에서' },
]

// 학습지 사진 분석: 문제를 어떻게 나눌지
const SPLITS: { id: SplitMode; label: string; tip: string }[] = [
  { id: 'number', label: '학습지 번호마다 한 문제', tip: '학습지가 20번까지면 20문제. 빈칸이 여러 개면 학생 화면에 답 칸도 여러 개가 생겨요' },
  { id: 'blank', label: '빈칸마다 따로', tip: '빈칸 하나하나를 따로 채점해요. 문제 수가 학습지보다 많아져요 (예: 4-(1), 4-(2))' },
]

const EXAMPLES: [string, string][] = [
  ['1 ③', '객관식, 정답 ③'],
  ['2 92, 92개', '단답형, 정답 여러 개 (쉼표나 /)'],
  ['3 서술: 바람 때문이다 기준: 까닭', '서술형 (모범답안 + 채점 기준)'],
  ['4 ② 해설: …  힌트: …  유형: …', '해설·힌트·문제 유형은 뒤에 붙여요'],
  ['9 92 힌트: … 힌트2: … 힌트3: …', '단계별 힌트 (1 생각하는 방법 → 2 첫 단계 → 3 비슷한 쉬운 문제)'],
  ['5 36 학습지: 4-(1)', '학습지 번호 (학생 화면·현황판에 같이 보여요)'],
  ['6 15', '모두 고르기(①⑤)는 번호를 붙여 써요. 쉼표는 정답을 나눠요'],
  ['5 나다 순서: 상관없이', '기호 순서가 달라도 정답: 나다, 다나 모두 맞아요'],
  ['7 546 728 칸: 2', '빈칸 2개: 학생 화면에 답 칸 2개, 순서 상관없이 맞아요'],
  ['8 3 5 칸: (1) (2)', '학습지 빈칸에 (1)(2)·㉠㉡이 있으면 이름을 붙여요 (순서대로 채점)'],
  ['10 5+2→7 / 9-1→8 잇기:', '선 잇기: 맞는 짝을 →나 ->로 적어요. 학생 화면에는 오른쪽이 섞여요. 짝이 없는 남는 카드는 →9처럼 왼쪽을 비워요'],
  ['11 36÷6→6×6=36→6 / 72÷9→9×8=72→8 잇기:', '세 줄 선 잇기: 왼쪽→가운데→오른쪽 차례로 적어요'],
]

// 문제 가져오기 작은 창: 가져온 문제는 목록의 정해진 자리(맨 뒤 또는 "여기에 넣기")에 들어가요
export default function ImportDialog(props: {
  initialMode: ImportMode
  whereLabel: string // 예: "맨 뒤에" / "3번 앞에"
  onInsert: (drafts: Draft[]) => void
  onTitle?: (title: string) => void
  onSheetPages?: (paths: string[]) => void // AI가 읽은 사진(또는 지난 과제의 문제지 사진)을 ② 문제지 사진에도 넣을 때
  onClose: () => void
}) {
  const { initialMode, whereLabel, onInsert, onTitle, onSheetPages, onClose } = props
  const [mode, setMode] = useState<ImportMode>(initialMode)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink/40 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="문제 가져오기">
      <div className="my-4 w-full max-w-2xl rounded-2xl bg-white p-4 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">문제 가져오기 <span className="text-sm font-normal text-ink-soft">· 목록 {whereLabel} 넣어요</span></h2>
          <button onClick={onClose} className="shrink-0 rounded-xl border border-line px-3 py-1.5">닫기</button>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`rounded-xl px-3 py-1.5 text-sm font-bold ${mode === m.id ? 'bg-accent text-white' : 'border border-line bg-white'}`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {mode === 'past' ? (
          <PastPicker onInsert={onInsert} onSheetPages={onSheetPages} />
        ) : (
          <TextImport key={mode} fromPhoto={mode === 'photo'} onInsert={onInsert} onTitle={onTitle} onSheetPages={onSheetPages} />
        )}
      </div>
    </div>
  )
}

// ---------- 한 줄 입력 (사진 분석 결과도 여기서 확인·고쳐요) ----------
function TextImport({ fromPhoto, onInsert, onTitle, onSheetPages }: {
  fromPhoto: boolean
  onInsert: (d: Draft[]) => void
  onTitle?: (t: string) => void
  onSheetPages?: (paths: string[]) => void
}) {
  const [text, setText] = useState('')
  const result = useMemo(() => parseQuickInput(text), [text])
  const ready = result.questions.length > 0 && result.errors.length === 0
  const areaRef = useRef<HTMLTextAreaElement>(null)

  const fileRef = useRef<HTMLInputElement>(null)
  const [aiHint, setAiHint] = useState('')
  const [split, setSplit] = useState<SplitMode>('number')
  const [analyzing, setAnalyzing] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [analyzed, setAnalyzed] = useState(false)
  // AI가 읽은 사진: ② 문제지 사진에도 넣을 것만 골라요 (정답지가 섞일 수 있어서 처음엔 안 골라 둬요)
  const [readFiles, setReadFiles] = useState<File[]>([])
  const [aiResult, setAiResult] = useState<WorksheetResult | null>(null) // 문제 위치로 그림을 자를 때 써요
  const [toSheet, setToSheet] = useState<Set<number>>(new Set())
  const [uploading, setUploading] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)

  async function insert() {
    const drafts = result.questions.map((q) => draftFromParsed(q, fromPhoto ? 'photo' : 'text'))
    const pickedIdx = readFiles.map((_, i) => i).filter((i) => toSheet.has(i))
    if (pickedIdx.length && onSheetPages) {
      setUploadError(null)
      setUploading('문제지 사진 올리는 중...')
      try {
        const byFile = await uploadSheetFilesByFile(pickedIdx.map((i) => readFiles[i]), setUploading)
        onSheetPages(byFile.flat())
        // AI가 알려 준 위치로 문제마다 그림을 잘라 넣어요 (②에 넣은 파일에 있는 문제만)
        if (aiResult) {
          const pagesByFile = new Map(pickedIdx.map((fi, k) => [fi, byFile[k]] as const))
          const placements = placementsFor(result.questions.map((q) => q.no), aiResult.questions)
          await autoCropDrafts(drafts, placements, pagesByFile, setUploading)
        }
      } catch (e) {
        setUploadError(friendly(e))
        setUploading(null)
        return
      }
      setUploading(null)
    }
    onInsert(drafts)
  }

  async function analyze(files: File[]) {
    if (files.length === 0) return
    setAnalyzing(true)
    setAiError(null)
    try {
      // 전에 쓴 문제 유형 이름을 AI에게 알려 줘서, 같은 개념이면 같은 이름을 쓰게 해요 (못 읽어도 그냥 진행)
      const { data: tq } = await supabase.from('questions').select('topic').not('topic', 'is', null).limit(500)
      const topics = [...new Set((tq ?? []).map((x: { topic: string | null }) => x.topic?.trim()).filter(Boolean) as string[])].slice(0, 40)
      const r = await analyzeWorksheet(files, aiHint, split, topics)
      if (r.questions.length === 0) throw new Error('문제를 찾지 못했어요. 더 밝고 반듯하게 찍어 보세요.')
      setText(toQuickInputText(r))
      setAnalyzed(true)
      setReadFiles(files)
      setAiResult(r)
      setToSheet(new Set())
      if (r.title) onTitle?.(r.title)
    } catch (e) {
      setAiError(String((e as Error)?.message ?? e))
    } finally {
      setAnalyzing(false)
    }
  }

  // ①~⑤ 버튼: 커서 자리에 넣어요 (한자 키 없이)
  function insertSymbol(s: string) {
    const el = areaRef.current
    if (!el) return setText((t) => t + s)
    const start = el.selectionStart ?? text.length
    const end = el.selectionEnd ?? text.length
    const next = text.slice(0, start) + s + text.slice(end)
    setText(next)
    requestAnimationFrame(() => {
      el.focus()
      el.selectionStart = el.selectionEnd = start + s.length
    })
  }

  const showEditor = !fromPhoto || analyzed

  return (
    <div className="flex flex-col gap-3">
      {fromPhoto && (
        <div className="rounded-2xl border-2 border-dashed border-line p-4 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => fileRef.current?.click()} disabled={analyzing} className="rounded-xl bg-accent px-4 py-2 font-bold text-white disabled:opacity-50">
              {analyzing ? '🤖 AI가 읽는 중... (1~2분 걸릴 수 있어요)' : analyzed ? '📷 다른 사진으로 다시' : '📷 사진·PDF 고르기'}
            </button>
            <span className="text-sm text-ink-soft">여러 장 가능. 정답지도 같이 올리면 더 정확해요.</span>
          </div>
          <p className="text-sm text-ink-soft">
            📄 한글(.hwp) 파일은 바로 못 읽어요. 한글에서 <b>파일 → PDF로 저장하기</b>를 한 다음 그 PDF를 올려요.
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-sm" role="radiogroup" aria-label="문제 나누는 방법">
            <span className="text-ink-soft">나누기:</span>
            {SPLITS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={split === s.id}
                onClick={() => setSplit(s.id)}
                disabled={analyzing}
                title={s.tip}
                className={`rounded-xl border px-2.5 py-1 ${split === s.id ? 'border-accent bg-accent text-white font-bold' : 'border-line bg-white'}`}
              >
                {split === s.id ? '● ' : '○ '}{s.label}
              </button>
            ))}
          </div>
          <p className="text-sm text-ink-soft">{SPLITS.find((s) => s.id === split)!.tip}</p>
          <input
            value={aiHint}
            onChange={(e) => setAiHint(e.target.value)}
            disabled={analyzing}
            placeholder="AI에게 알려 줄 것 (선택) 예: 3~6번만"
            className="rounded-xl border border-line px-3 py-1.5 text-sm"
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            hidden
            onChange={(e) => {
              const files = [...(e.target.files ?? [])]
              e.target.value = ''
              analyze(files)
            }}
          />
          {aiError && <p className="text-sm font-bold text-wrong">⚠️ {aiError}</p>}
          {analyzed && !analyzing && <p className="text-sm">🤖 AI가 만든 <b>초안</b>이에요. 아래에서 확인하고, 틀린 곳은 바로 고쳐요.</p>}
        </div>
      )}

      {showEditor && (
        <>
          {!fromPhoto && <p className="text-sm text-ink-soft">한 줄에 문제 하나씩: 번호 뒤에 정답을 적어요.</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            {CIRCLED.map((c) => (
              <button key={c} type="button" onClick={() => insertSymbol(c)} className="h-9 w-9 rounded-full bg-sky-light text-xl" aria-label={`${c} 넣기`}>
                {c}
              </button>
            ))}
            <button type="button" onClick={() => insertSymbol('서술: ')} className="rounded-xl border border-line px-2 py-1 text-sm">서술:</button>
            <button type="button" onClick={() => insertSymbol(' 힌트: ')} className="rounded-xl border border-line px-2 py-1 text-sm">힌트:</button>
            <button type="button" onClick={() => insertSymbol(' 유형: ')} className="rounded-xl border border-line px-2 py-1 text-sm">유형:</button>
            <button type="button" onClick={() => insertSymbol(' 학습지: ')} className="rounded-xl border border-line px-2 py-1 text-sm">학습지:</button>
            <button type="button" onClick={() => insertSymbol(' 칸: 2')} className="rounded-xl border border-line px-2 py-1 text-sm" title="빈칸이 여러 개인 문제">칸:</button>
            <button type="button" onClick={() => insertSymbol('→')} className="rounded-xl border border-line px-2 py-1 text-sm" aria-label="화살표 넣기">→</button>
            <button type="button" onClick={() => insertSymbol(' 잇기: ')} className="rounded-xl border border-line px-2 py-1 text-sm" title="선으로 잇는 문제">잇기:</button>
          </div>
          <textarea
            ref={areaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder={'1 ③\n2 92, 92개\n3 서술: 바람 때문이다'}
            spellCheck={false}
            aria-label="정답 한 줄씩"
            className="rounded-xl border border-line bg-white px-3 py-2 text-lg leading-relaxed"
          />
          <details className="text-sm">
            <summary className="cursor-pointer text-accent">쓰는 법 보기</summary>
            <table className="mt-2 w-full">
              <tbody>
                {EXAMPLES.map(([ex, what]) => (
                  <tr key={ex} className="border-b border-line-soft">
                    <td className="py-1 pr-3 font-mono whitespace-nowrap">{ex}</td>
                    <td className="py-1 text-ink-soft">{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-ink-soft"># 로 시작하는 줄은 메모예요(💭는 AI의 풀이). 1,000이나 1/2처럼 숫자 속 쉼표·빗금은 나누지 않아요.</p>
          </details>

          {text.trim() && (
            <div className="rounded-xl border border-line-soft bg-sky-light/30 p-3 flex flex-col gap-1.5">
              {result.errors.map((e) => (
                <p key={e.line} className="text-sm text-wrong">⚠️ {e.line}번째 줄 "{e.text}": {e.message}</p>
              ))}
              {result.questions.map((q, i) => (
                <div key={q.line} className={`flex flex-wrap gap-x-2 text-sm ${q.checkNote ? 'text-ink rounded bg-help/15 px-1' : ''}`}>
                  <b className="w-9">{i + 1}번</b>
                  <span className="w-12 text-ink-soft">{TYPE_LABEL[q.type]}</span>
                  <span className="flex-1 min-w-0 break-words">
                    {q.type === 'choice' ? (q.choice ? CIRCLED[q.choice - 1] : '?') : q.type === 'short' ? (q.matching ? `[선 잇기] ${matchingText(q.matching, q.accepted[0])}` : answersText(q.accepted, ' 또는 ')) : q.model_answer}
                    {q.label && <span className="ml-1.5 rounded-full bg-white px-2 text-sm">📄 학습지 {q.label}</span>}
                    {q.type === 'short' && q.blanks && <span className="ml-1.5 rounded-full bg-white px-2 text-sm">▭ 빈칸 {q.blanks}</span>}
                    {q.topic && <span className="ml-1.5 rounded-full bg-white px-2 text-sm">🏷 {q.topic}</span>}
                  </span>
                  {q.checkNote && <span className="basis-full pl-9 text-sm">⚠️ {q.checkNote}</span>}
                </div>
              ))}
            </div>
          )}

          {fromPhoto && onSheetPages && readFiles.length > 0 && (
            <SheetPick files={readFiles} picked={toSheet} onChange={setToSheet} disabled={uploading !== null} canCrop={!!aiResult?.questions.some((q) => q.box)} />
          )}
          {uploadError && <p className="text-sm font-bold text-wrong">⚠️ {uploadError}</p>}

          <div className="flex justify-end">
            <button
              disabled={!ready || uploading !== null}
              onClick={insert}
              className="rounded-xl bg-accent px-5 py-2 font-bold text-white disabled:opacity-40"
            >
              {uploading ?? `문제 ${result.questions.length || ''}개 넣기${toSheet.size ? ` + 문제지 사진 ${toSheet.size}개` : ''}`}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// ---------- AI가 읽은 사진 중 ② 문제지 사진에도 넣을 것 고르기 ----------
function SheetPick({ files, picked, onChange, disabled, canCrop }: {
  files: File[]
  picked: Set<number>
  onChange: (s: Set<number>) => void
  disabled: boolean
  canCrop: boolean // AI가 문제 위치를 알려 줬으면 문제마다 그림도 잘라 넣어요
}) {
  const urls = useMemo(() => files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : null)), [files])
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls])
  const toggle = (i: number) => {
    const n = new Set(picked)
    if (n.has(i)) n.delete(i)
    else n.add(i)
    onChange(n)
  }
  return (
    <div className="rounded-xl border border-line-soft bg-sky-light/30 p-3 flex flex-col gap-2">
      <p className="text-sm">
        <b>태블릿으로 풀 때</b>는 이 사진을 <b>② 문제지 사진</b>에도 넣을 수 있어요 (다시 올리지 않아도 돼요).
        <span className="text-ink-soft"> 학생에게 보이니 <b>정답지는 고르지 마세요</b>. 종이로 풀면 고르지 않아요.</span>
        {canCrop && <><br />✂️ 넣으면 <b>문제마다 그림도 저절로 잘라</b> 답 칸 위에 넣어 줘요. 넣은 뒤 이상한 것만 다시 잘라요.</>}
      </p>
      <ul className="flex flex-wrap gap-2">
        {files.map((f, i) => (
          <li key={i}>
            <label className={`flex w-28 flex-col items-center gap-1 rounded-xl border-2 bg-white p-1.5 text-sm ${picked.has(i) ? 'border-accent' : 'border-line-soft'} ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
              {urls[i] ? (
                <img src={urls[i]!} alt={f.name} className="h-28 w-auto max-w-full rounded border border-line-soft object-contain" />
              ) : (
                <span className="flex h-28 w-full items-center justify-center rounded border border-line-soft text-3xl" aria-hidden>📄</span>
              )}
              <span className="w-full truncate text-center text-ink-soft" title={f.name}>{f.name}</span>
              <span className="flex items-center gap-1 font-bold">
                <input type="checkbox" checked={picked.has(i)} onChange={() => toggle(i)} disabled={disabled} />
                ②에 넣기
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------- 지난 과제에서 고르기 ----------
type PastAssignment = { id: string; title: string; created_at: string; classes: { name: string } | null; sheet_pages: string[] | null }

function PastPicker({ onInsert, onSheetPages }: { onInsert: (d: Draft[]) => void; onSheetPages?: (paths: string[]) => void }) {
  const [list, setList] = useState<PastAssignment[] | null>(null)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<PastAssignment | null>(null)
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [error, setError] = useState<string | null>(null)
  // 그 과제의 ② 문제지 사진도 같이 가져오기 (12/9): 이미 학생에게 보이던 문제지라 처음부터 골라 둬요
  const [withSheet, setWithSheet] = useState(true)

  useEffect(() => {
    supabase
      .from('assignments')
      .select('id,title,created_at,sheet_pages,classes(name)')
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data, error }) => {
        if (error) return setError(friendly(error))
        setList((data ?? []) as unknown as PastAssignment[])
      })
  }, [])

  async function pick(a: PastAssignment) {
    setPicked(a)
    setWithSheet(true)
    setDrafts(null)
    const [q, k] = await Promise.all([
      supabase.from('questions').select('*').eq('assignment_id', a.id).order('position'),
      supabase.from('answer_keys').select('*').eq('assignment_id', a.id),
    ])
    if (q.error || k.error) return setError(friendly(q.error ?? k.error))
    const keys = new Map((k.data ?? []).map((r) => [r.question_id as string, r]))
    const ds = (q.data ?? []).map((row) => draftFromStored(row, keys.get(row.id)))
    setDrafts(ds)
    setChecked(new Set(ds.map((d) => d.key)))
  }

  if (error) return <p className="text-wrong">{error}</p>
  if (!list) return <p>불러오는 중...</p>

  if (picked) {
    const sheetToo = withSheet && !!onSheetPages && (picked.sheet_pages?.length ?? 0) > 0
    return (
      <div className="flex flex-col gap-3">
        <button onClick={() => setPicked(null)} className="self-start text-sm text-ink-soft underline">← 다른 과제 고르기</button>
        <p className="font-bold">{picked.title}</p>
        {!drafts ? (
          <p>불러오는 중...</p>
        ) : (
          <>
            {/* 목록만 안에서 넘겨 보고, 고르기·넣기 줄은 늘 보이게 (문제가 20개여도 버튼을 찾으러 내려가지 않게) */}
            <ul className="flex max-h-[50vh] flex-col divide-y divide-sky-light overflow-y-auto rounded-xl border border-line-soft">
              {drafts.map((d, i) => (
                <li key={d.key}>
                  {/* 무슨 문제인지 알아보게: 문제 글·그림·학습지 번호를 먼저, 정답은 그 아래 */}
                  <label className="flex items-start gap-2 px-3 py-2.5 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={checked.has(d.key)}
                      onChange={(e) =>
                        setChecked((s) => {
                          const n = new Set(s)
                          if (e.target.checked) n.add(d.key)
                          else n.delete(d.key)
                          return n
                        })
                      }
                    />
                    <b className="w-9 shrink-0">{i + 1}번</b>
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-ink-soft">{TYPE_LABEL[d.type]}</span>
                        {d.label.trim() && <span className="rounded-full bg-white border border-line-soft px-2">📄 학습지 {d.label.trim()}</span>}
                        {d.topic && <span className="rounded-full bg-sky-light px-2">🏷 {d.topic}</span>}
                      </div>
                      {d.prompt.trim() && <p className="text-base text-ink line-clamp-2 break-keep">{d.prompt.trim()}</p>}
                      {d.promptImage && <img src={sheetUrl(d.promptImage)} alt="문제 그림" className="max-h-16 max-w-full self-start rounded border border-line-soft bg-white object-contain" />}
                      {/* 문제 글·그림이 없으면 정답이 그 문제를 알아보는 단서라 진하게 */}
                      <p className={`truncate ${d.prompt.trim() || d.promptImage ? 'text-ink-soft' : 'text-base text-ink'}`}>
                        {d.type === 'choice' ? answerSummary(d) : `${d.type === 'essay' ? '모범답안' : '정답'} ${answerSummary(d)}`}
                      </p>
                    </div>
                  </label>
                </li>
              ))}
            </ul>
            {onSheetPages && (picked.sheet_pages?.length ?? 0) > 0 && (
              <label className="flex items-start gap-2 rounded-xl border border-line-soft bg-sky-light/30 p-3 text-sm">
                <input type="checkbox" className="mt-1" checked={withSheet} onChange={(e) => setWithSheet(e.target.checked)} />
                <span>
                  <b>📄 이 과제의 문제지 사진 {picked.sheet_pages!.length}쪽도 ② 문제지 사진에 넣기</b>
                  <span className="text-ink-soft"> · 넣으면 ③에서 [✂️ AI가 문제지에서 문제마다 오려 붙이기]를 누를 수 있어요. 종이로 풀면 빼요.</span>
                </span>
              </label>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => setChecked(new Set(drafts.map((d) => d.key)))}
                  disabled={checked.size === drafts.length}
                  className="rounded-xl border border-line px-3 py-1.5 disabled:opacity-40"
                >
                  모두 고르기
                </button>
                <button
                  type="button"
                  onClick={() => setChecked(new Set())}
                  disabled={checked.size === 0}
                  className="rounded-xl border border-line px-3 py-1.5 disabled:opacity-40"
                >
                  모두 빼기
                </button>
                <span className="text-ink-soft">{drafts.length}문제 중 {checked.size}개</span>
              </div>
              <button
                disabled={checked.size === 0}
                onClick={() => {
                  // 문제지 사진은 다시 올리지 않고 같은 사진을 같이 써요 (지우기는 다른 과제가 쓰면 남겨요)
                  if (sheetToo) onSheetPages!(picked.sheet_pages!)
                  onInsert(drafts.filter((d) => checked.has(d.key)))
                }}
                className="rounded-xl bg-accent px-5 py-2 font-bold text-white disabled:opacity-40"
              >
                고른 문제 {checked.size}개 넣기{sheetToo ? ` + 문제지 사진 ${picked.sheet_pages!.length}쪽` : ''}
              </button>
            </div>
          </>
        )}
      </div>
    )
  }

  const shown = list.filter((a) => !query.trim() || a.title.includes(query.trim()))
  return (
    <div className="flex flex-col gap-2">
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="과제 이름으로 찾기" className="rounded-xl border border-line px-3 py-2" />
      {shown.length === 0 ? (
        <p className="text-ink-soft">{list.length === 0 ? '아직 만든 과제가 없어요.' : '찾는 과제가 없어요.'}</p>
      ) : (
        <ul className="flex max-h-80 flex-col divide-y divide-sky-light overflow-y-auto rounded-xl border border-line-soft">
          {shown.map((a) => (
            <li key={a.id}>
              <button onClick={() => pick(a)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-sky-light/50">
                <span className="flex-1 min-w-0 truncate font-medium">{a.title}</span>
                <span className="text-sm text-ink-soft">{a.classes?.name}</span>
                <span className="text-sm text-ink-soft">{new Date(a.created_at).toLocaleDateString('ko-KR')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
