import { useMemo, useState } from 'react'
import { cellKey, type Cell, type EventRow } from '../lib/derive'
import { buildEventLog, buildSummary, type LogRow, type ResultKind, type SummaryRow } from '../lib/exportCsv'
import { formatDuration } from '../lib/timing'
import { TYPE_LABEL, type Question } from '../lib/types'

// CSV를 내려받지 않아도 현황판 안에서 바로 보는 "학생별 요약"과 "기록 로그"

const RESULT_STYLE: Record<ResultKind, string> = {
  정답: 'bg-ok-bg text-accent',
  오답: 'bg-wrong-bg text-wrong',
  부분: 'bg-partial text-ink',
  '확인 대기': 'bg-white text-accent outline-2 -outline-offset-2 outline-dashed outline-accent',
  '안 함': 'text-ink-soft/60',
}
const RESULT_MARK: Record<ResultKind, string> = { 정답: '○', 오답: '✗', 부분: '△', '확인 대기': '📝', '안 함': '—' }

// 카드 속 문제 동그라미 (색 + 기호)
const DOT_STYLE: Record<ResultKind, string> = {
  정답: 'bg-accent text-white',
  오답: 'bg-wrong text-white',
  부분: 'bg-partial text-ink border border-ink/20',
  '확인 대기': 'bg-white text-accent border-2 border-dashed border-accent',
  '안 함': 'bg-white text-ink-soft/50 border border-line',
}
const DOT_MARK: Record<ResultKind, string> = { 정답: '○', 오답: '✗', 부분: '△', '확인 대기': '?', '안 함': '' }

type Status = 'help' | 'done' | 'doing' | 'idle'
function statusOf(r: SummaryRow): Status {
  if (r.perQuestion.some((p) => p.help)) return 'help'
  if (r.finishedAt) return 'done'
  if (r.perQuestion.some((p) => p.result !== '안 함')) return 'doing'
  return 'idle'
}
const STATUS_LABEL: Record<Status, string> = { help: '🙋 도움 요청 중', done: '✔ 다 풀었어요', doing: '✏️ 푸는 중', idle: '아직 시작 안 함' }

// 도움이 필요한 순: 도움 요청 → 틀린 문제 많은 순 → 푸는 중 → 다 푼 학생 → 시작 안 한 학생
function needScore(r: SummaryRow): number {
  const st = statusOf(r)
  const wrong = r.perQuestion.filter((p) => p.result === '오답' || p.result === '부분').length
  const base = { help: 3000, doing: 2000, done: 1000, idle: 0 }[st]
  return base + wrong * 10 - r.solved
}

export function SummaryView(props: {
  questions: Question[]
  nos: number[]
  cells: Map<string, Cell>
  durations: Map<string, number>
  finishedAt: Map<number, string | null>
  waits?: Map<string, number>
}) {
  const { questions, nos, cells, durations, finishedAt, waits } = props
  const rows = useMemo(
    () => buildSummary(questions, nos, cells, durations, finishedAt, waits),
    [questions, nos, cells, durations, finishedAt, waits],
  )
  const [mode, setMode] = useState<'cards' | 'table'>('cards')
  const [sort, setSort] = useState<'need' | 'no'>('need')
  const [hideIdle, setHideIdle] = useState(false)

  const shown = useMemo(() => {
    let list = hideIdle ? rows.filter((r) => statusOf(r) !== 'idle') : rows
    if (sort === 'need') list = [...list].sort((a, b) => needScore(b) - needScore(a) || a.studentNo - b.studentNo)
    return list
  }, [rows, hideIdle, sort])

  return (
    <section className="rounded-2xl border border-line-soft bg-white p-4 sm:p-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl">학생별 요약</h2>
          <p className="text-sm text-ink-soft">
            {mode === 'cards' ? '동그라미 하나가 문제 하나예요. ○ 맞음 · ✗ 틀림 · △ 부분 · ? 확인 대기' : '칸마다 결과 · 시도 횟수 · 걸린 시간이에요.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Seg value={sort} onChange={setSort} options={[['need', '도움 필요 순'], ['no', '번호 순']]} />
          <Seg value={mode} onChange={setMode} options={[['cards', '카드'], ['table', '표']]} />
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={hideIdle} onChange={(e) => setHideIdle(e.target.checked)} />
            시작 안 한 학생 숨기기
          </label>
        </div>
      </div>

      {mode === 'cards' && sort === 'need' ? (
        <GroupedCards rows={shown} questions={questions} />
      ) : mode === 'cards' ? (
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {shown.map((r) => (
            <StudentCard key={r.studentNo} row={r} questions={questions} />
          ))}
        </ul>
      ) : (
        <SummaryTable rows={shown} questions={questions} />
      )}
    </section>
  )
}

// 도움 필요 순일 때: 상태별로 묶어서 보여 줘요. 시작 안 한 학생은 번호만 작게.
const GROUPS: { st: Status; title: string; tone: string }[] = [
  { st: 'help', title: '🙋 도움이 필요해요', tone: 'text-ink' },
  { st: 'doing', title: '✏️ 푸는 중', tone: 'text-ink' },
  { st: 'done', title: '✔ 다 풀었어요', tone: 'text-accent' },
]

function GroupedCards({ rows, questions }: { rows: SummaryRow[]; questions: Question[] }) {
  const idle = rows.filter((r) => statusOf(r) === 'idle')
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map((g) => {
        const list = rows.filter((r) => statusOf(r) === g.st)
        if (list.length === 0) return null
        return (
          <div key={g.st} className="flex flex-col gap-2">
            <h3 className={`font-display text-lg ${g.tone}`}>
              {g.title} <span className="text-base text-ink-soft tabular-nums">{list.length}명</span>
            </h3>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
              {list.map((r) => (
                <StudentCard key={r.studentNo} row={r} questions={questions} />
              ))}
            </ul>
          </div>
        )
      })}
      {idle.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-display text-lg text-ink-soft">
            아직 시작 안 함 <span className="text-base tabular-nums">{idle.length}명</span>
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {idle.map((r) => (
              <span key={r.studentNo} className="rounded-full border border-dashed border-line bg-white px-3 py-1 text-sm text-ink-soft tabular-nums">
                {r.studentNo}번
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function StudentCard({ row, questions }: { row: SummaryRow; questions: Question[] }) {
  const st = statusOf(row)
  const total = questions.length || 1
  const pct = Math.round((row.solved / total) * 100)
  const frame = {
    help: 'border-help bg-help/15',
    done: 'border-accent/40 bg-ok-bg/50',
    doing: 'border-line bg-white',
    idle: 'border-dashed border-line bg-white/60 opacity-70',
  }[st]
  const wrongNos = row.perQuestion.flatMap((p, i) => (p.result === '오답' || p.result === '부분' ? [questions[i].position] : []))
  const helpNos = row.perQuestion.flatMap((p, i) => (p.help ? [questions[i].position] : []))
  const waitNos = row.perQuestion.flatMap((p, i) => (p.result === '확인 대기' ? [questions[i].position] : []))
  const left = row.perQuestion.filter((p) => p.result === '안 함').length
  const totalWait = row.perQuestion.reduce((s, p) => s + (p.wait ?? 0), 0)

  return (
    <li className={`rounded-2xl border-2 p-3 flex flex-col gap-2 ${frame}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-display text-3xl leading-none whitespace-nowrap">{row.studentNo}번</span>
        <span className={`text-sm font-bold whitespace-nowrap ${st === 'help' ? 'text-ink' : st === 'done' ? 'text-accent' : 'text-ink-soft'}`}>{STATUS_LABEL[st]}</span>
      </div>

      {/* 가장 먼저 봐야 할 한 줄 */}
      {helpNos.length > 0 && (
        <p className="rounded-xl bg-help px-2 py-1 text-sm font-bold text-ink">🙋 {helpNos.join(', ')}번 문제에서 도움 요청</p>
      )}

      <div className="flex flex-wrap gap-1.5" aria-label={`${row.studentNo}번 문제별 결과`}>
        {row.perQuestion.map((p, i) => {
          const q = questions[i]
          const tip = `${q.position}번 ${TYPE_LABEL[q.type]}: ${p.result}${p.attempts ? ` · ${p.attempts}번 시도` : ''}${p.seconds != null ? ` · ${formatDuration(p.seconds)}` : ''}${p.wait ? ` · 도움 기다림 ${formatDuration(p.wait)}` : ''}${p.help ? ' · 도움 요청 중' : ''}${p.assisted ? ' · 힌트·도움 받고 맞힘' : ''}`
          return (
            <span key={q.id} className="flex flex-col items-center" title={tip} aria-label={tip}>
              <span className={`w-8 h-8 rounded-full grid place-items-center text-base font-bold ${DOT_STYLE[p.result]} ${p.help ? 'ring-3 ring-help' : ''}`}>
                {DOT_MARK[p.result]}
              </span>
              {p.assisted && <span className="-mt-2 text-sm leading-none" aria-hidden="true">💡</span>}
              <span className="mt-0.5 text-sm leading-none tabular-nums text-ink-soft">{q.position}</span>
            </span>
          )
        })}
      </div>

      {/* 맞힘 · 틀림 · 남음을 글자로 */}
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
        <span className="text-accent font-bold">○ {row.solved}</span>
        {row.assisted > 0 && <span className="text-ink-soft">💡 그중 {row.assisted}개는 도움받아</span>}
        {wrongNos.length > 0 && <span className="text-wrong font-bold">✗ {wrongNos.join(', ')}번</span>}
        {waitNos.length > 0 && <span className="text-accent">📝 {waitNos.join(', ')}번 확인 대기</span>}
        {left > 0 && <span className="text-ink-soft">남음 {left}</span>}
        {totalWait > 0 && <span className="text-ink-soft">🙋 기다림 {formatDuration(totalWait)}</span>}
      </p>

      <div className="flex items-center gap-2">
        <div className="flex-1 h-2 rounded-full bg-sky-light overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-sm tabular-nums text-ink-soft">
          {row.solved}/{questions.length}
        </span>
      </div>
    </li>
  )
}

function SummaryTable({ rows, questions }: { rows: SummaryRow[]; questions: Question[] }) {
  return (
    <div className="overflow-auto max-h-[70vh] rounded-xl border border-line-soft">
      <table className="min-w-full border-collapse text-sm">
        <thead className="sticky top-0 z-10 bg-sky-light">
          <tr>
            <th className="sticky left-0 z-20 bg-sky-light px-3 py-2 text-left">번호</th>
            <th className="px-3 py-2 text-left whitespace-nowrap">맞힌 문제</th>
            <th className="px-3 py-2 text-left whitespace-nowrap">다 푼 시각</th>
            {questions.map((q) => (
              <th key={q.id} className="px-2 py-2 min-w-[96px]">
                {q.position}번 <span className="block text-sm font-normal text-ink-soft">{TYPE_LABEL[q.type]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.studentNo} className="border-t border-line-soft">
              <th className="sticky left-0 bg-white px-3 py-2 text-left text-base">{r.studentNo}</th>
              <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                <b>{r.solved}</b> / {questions.length}
              </td>
              <td className="px-3 py-2 whitespace-nowrap text-ink-soft tabular-nums">{r.finishedAt ? r.finishedAt.slice(11, 16) : '—'}</td>
              {r.perQuestion.map((p, i) => (
                <td key={questions[i].id} className="px-1 py-1 border-l border-line-soft">
                  <div className={`rounded-xl px-2 py-1 text-center font-bold ${RESULT_STYLE[p.result]}`}>
                    {RESULT_MARK[p.result]} {p.result === '안 함' ? '' : p.result}
                  </div>
                  {(p.result !== '안 함' || p.wait) && (
                    <div className="mt-0.5 text-center text-sm text-ink-soft tabular-nums">
                      {p.result !== '안 함' && <>{p.attempts}번 시도{p.seconds != null && ` · ${formatDuration(p.seconds)}`}</>}
                      {p.wait ? <span className="block">🙋 기다림 {formatDuration(p.wait)}</span> : null}
                    </div>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// 둘 중 하나 고르는 작은 버튼 묶음
function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="inline-flex rounded-xl border border-line bg-white p-0.5">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`rounded-xl px-3 py-1 ${value === v ? 'bg-sky text-ink font-bold' : 'text-ink-soft'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// ---------- 기록 로그 ----------

type Category = 'all' | 'right' | 'wrong' | 'help' | 'essay' | 'done'
const CATEGORIES: { id: Category; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'right', label: '○ 정답' },
  { id: 'wrong', label: '✗ 오답' },
  { id: 'help', label: '🙋 도움' },
  { id: 'essay', label: '📝 서술형' },
  { id: 'done', label: '🎉 다 풂' },
]

function categoryOf(r: LogRow): Exclude<Category, 'all'> {
  if (r.kind === 'help_on' || r.kind === 'help_off' || r.kind === 'hint' || r.kind === 'help_going' || r.kind === 'help_group') return 'help'
  if (r.kind === 'finished') return 'done'
  if (r.kind === 'answer') return r.correct ? 'right' : 'wrong'
  if (r.kind === 'teacher_verdict') return r.correct ? 'right' : 'wrong'
  return 'essay' // 서술형 제출, AI 채점
}

/** 기록 한 줄을 읽기 쉬운 문장으로 */
function sentence(r: LogRow): { icon: string; text: string } {
  const who = `${r.studentNo}번`
  const q = r.question ? `${r.question} 문제` : ''
  switch (r.kind) {
    case 'answer':
      return r.correct
        ? { icon: '○', text: `${who}이 ${q}를 맞혔어요` }
        : { icon: '✗', text: `${who}이 ${q}를 틀렸어요` }
    case 'help_on':
      return { icon: '🙋', text: `${who}이 ${q}에 도움을 요청했어요` }
    case 'help_off':
      return r.answer === '(선생님이 해결)'
        ? { icon: '✔', text: `선생님이 ${who}의 ${q} 도움을 마쳤어요` }
        : r.answer === '(다 같이 설명)'
          ? { icon: '🤚', text: `${who}의 ${q} 도움 요청이 정리됐어요` }
          : { icon: '🤚', text: `${who}의 ${q} 도움 요청이 끝났어요` }
    case 'hint':
      return { icon: '💡', text: `${who}이 ${q} 힌트를 봤어요` }
    case 'help_going':
      return { icon: '🏃', text: `선생님이 ${who}에게 ${q} 도와주러 출발했어요` }
    case 'help_group':
      return { icon: '📣', text: `선생님이 ${q}를 다 같이 설명했어요 (${who})` }
    case 'photo':
      return { icon: '📝', text: `${who}이 ${q} 답을 냈어요` }
    case 'ai_grade':
      return r.failed
        ? { icon: '🤖', text: `AI가 ${who}의 ${q} 답을 읽지 못했어요` }
        : { icon: '🤖', text: `AI가 ${who}의 ${q} 답을 ${r.verdict}로 봤어요` }
    case 'teacher_verdict':
      return { icon: '✅', text: `선생님이 ${who}의 ${q} 답을 ${r.verdict}로 확정했어요` }
    case 'finished':
      return { icon: '🎉', text: `${who}이 다 풀었어요` }
  }
}

const ICON_TONE: Record<Exclude<Category, 'all'>, string> = {
  right: 'bg-ok-bg text-accent',
  wrong: 'bg-wrong-bg text-wrong',
  help: 'bg-help/30 text-ink',
  essay: 'bg-sky-light text-ink',
  done: 'bg-sky text-ink',
}

// 흐름 보기용 짧은 이름표
function stepLabel(r: LogRow): { icon: string; text: string; tone: string } {
  switch (r.kind) {
    case 'answer':
      return r.correct
        ? { icon: '○', text: `정답 ${r.answer}`, tone: 'bg-ok-bg text-accent border-accent/30' }
        : { icon: '✗', text: `오답 ${r.answer}`, tone: 'bg-wrong-bg text-wrong border-wrong/30' }
    case 'help_on':
      return { icon: '🙋', text: '도움 요청', tone: 'bg-help/30 text-ink border-help' }
    case 'help_off':
      return { icon: '🤚', text: '도움 끝', tone: 'bg-white text-ink-soft border-line' }
    case 'photo':
      return { icon: '📝', text: r.answer && r.answer !== '(사진/손글씨)' ? `답 냄 “${r.answer}”` : '사진·손글씨 냄', tone: 'bg-white text-ink border-accent/40' }
    case 'ai_grade':
      return { icon: '🤖', text: r.failed ? 'AI 못 읽음' : `AI ${r.verdict}`, tone: 'bg-sky-light text-ink-soft border-line' }
    case 'teacher_verdict':
      return {
        icon: '✅',
        text: `선생님 ${r.verdict}`,
        tone: r.correct ? 'bg-ok-bg text-accent border-accent/30 font-bold' : r.verdict === '△' ? 'bg-partial text-ink border-ink/20 font-bold' : 'bg-wrong-bg text-wrong border-wrong/30 font-bold',
      }
    case 'finished':
      return { icon: '🎉', text: '다 풀었어요', tone: 'bg-accent text-white border-accent' }
    case 'hint':
      return { icon: '💡', text: '힌트 봄', tone: 'bg-sky-light text-ink border-line' }
    case 'help_going':
      return { icon: '🏃', text: '선생님 출발', tone: 'bg-white text-accent border-accent/40' }
    case 'help_group':
      return { icon: '📣', text: '다 같이 설명', tone: 'bg-help/20 text-ink border-help' }
  }
}

/** 두 시각 사이 "+12초", "+3분" */
function gap(from: string, to: string): string {
  const s = Math.round((Date.parse(to.replace(' ', 'T')) - Date.parse(from.replace(' ', 'T'))) / 1000)
  if (s < 60) return `+${s}초`
  return `+${Math.round(s / 60)}분`
}

/** 기록 로그에 쓰는 걸린 시간 (현황판과 같은 계산: lib/timing.ts) */
export type LogTiming = {
  durations: Map<string, number> // cellKey → 걸린 초 (연습: 맞힐 때까지, 못 맞혔으면 마지막 답까지 / 시험: 첫 답까지)
  first?: Map<string, number> // 연습에서만: 첫 답까지 걸린 초
  waits: Map<string, number> // cellKey → 이 문제에서 도움 요청하고 기다린 초
  waitInside: Map<string, number> // cellKey → 걸린 시간 중 도움 요청이 걸려 있던 초 (어느 문제 요청이든)
  medianByQ: Map<string, number | null> // 문제 → 반 보통 시간
  now: number
}

const SLOW_TIP = '걸린 시간(대략) = 이 문제를 붙잡은 시간을 연습은 맞힐 때까지(못 맞혔으면 마지막 답까지), 시험은 처음 답할 때까지 더한 것. 건너뛰며 풀면 정확하지 않아요. 그 사이 도움을 기다린 시간은 따로 적고, 빨간 경고는 기다림을 뺀 시간으로 판단해요. 반 보통은 3명 이상 답해야 나오고, 보통이 10초보다 짧으면 "n배" 대신 보통 시간을 보여 줘요'

/**
 * 문제 하나에 걸린 시간.
 * 그 사이 도움 요청이 걸려 있었으면 "(그중 도움 기다림 n)"으로 나눠 보여 주고,
 * 빨간 경고(반 보통의 2배 넘고 1분 이상)는 기다림을 뺀 시간으로 판단해요.
 */
function TimeBadge({ sec, median, wait, waitIn, first, unsolved }: { sec: number | undefined; median: number | null | undefined; wait: number | undefined; waitIn: number | undefined; first?: number; unsolved?: boolean }) {
  if (sec == null && !wait) return null
  const inside = sec != null ? Math.min(waitIn ?? 0, sec) : 0
  const own = sec != null ? sec - inside : 0 // 기다림을 뺀, 그 문제를 붙잡은 시간 (최소로 잡은 값)
  const slow = sec != null && median != null && median > 0 && own >= 60 && own >= median * 2
  return (
    <div className="ml-auto shrink-0 self-center text-right text-sm leading-tight" title={SLOW_TIP}>
      {sec != null && (
        <div className={slow ? 'font-bold text-wrong' : 'text-ink'}>
          ⏱ {formatDuration(sec)}
          {first != null && first < sec && <span className="ml-1 font-normal text-ink-soft">(첫 답 {formatDuration(first)})</span>}
          {unsolved && <span className="ml-1 font-normal text-ink-soft">(아직 못 맞힘)</span>}
          {inside >= 10 && <span className="ml-1 font-normal text-ink-soft">(그중 도움 기다림 {formatDuration(inside)})</span>}
          {slow && <span className="ml-1 font-normal">{median! >= 10 ? `(보통의 ${Math.round(own / median!)}배)` : `(보통 ${formatDuration(median!)})`}</span>}
        </div>
      )}
      {!!wait && <div className="text-ink-soft">🙋 이 문제에서 도움 요청 · {formatDuration(wait)} 기다림</div>}
    </div>
  )
}

const secBetween = (from: string, toMs: number) => Math.max(0, Math.round((toMs - Date.parse(from.replace(' ', 'T'))) / 1000))

/** 한 학생을 골랐을 때: 문제마다 무슨 일이 있었는지 한 줄 흐름으로 */
/** 연습에서 답을 냈는데 아직 못 맞힌 객관식·단답형 (서술형은 선생님 확정을 따로 보여 줘요) */
function notSolvedYet(list: LogRow[], q: Question): boolean {
  return q.type !== 'essay' && list.some((r) => r.kind === 'answer') && !list.some((r) => r.kind === 'answer' && r.correct)
}

function StudentFlow({ rows, questions, studentNo, timing }: { rows: LogRow[]; questions: Question[]; studentNo: number; timing: LogTiming }) {
  const sorted = [...rows].sort((a, b) => a.id - b.id)
  const first = sorted[0]
  // 선생님이 [다시 풀게 하기]를 누르면 다 푼 뒤에도 답이 더 있을 수 있어요 → 마지막 답보다 뒤에 있는 "다 풀었어요"만
  const last = [...sorted].reverse().find((r) => r.kind === 'finished' || r.kind === 'answer' || r.kind === 'photo')
  const finished = last?.kind === 'finished' ? last : undefined
  const byQ = new Map<string, LogRow[]>()
  for (const r of sorted) {
    if (!r.questionId) continue
    const list = byQ.get(r.questionId) ?? []
    list.push(r)
    byQ.set(r.questionId, list)
  }
  const totalWait = questions.reduce((sum, q) => sum + (timing.waits.get(cellKey(studentNo, q.id)) ?? 0), 0)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-sky-light/60 px-4 py-2 text-sm">
        <b className="font-display text-xl">{studentNo}번</b>
        {first ? (
          <>
            <span>처음 입력 <b className="tabular-nums">{first.time.slice(11, 16)}</b></span>
            <span aria-hidden="true">→</span>
            {finished ? (
              <span>
                🎉 다 푼 시각 <b className="tabular-nums">{finished.time.slice(11, 16)}</b>
              </span>
            ) : (
              <span className="text-ink-soft">아직 다 풀지 않았어요</span>
            )}
            <span className="ml-auto text-base" title="처음 입력부터 다 풀 때까지 (아직이면 마지막 입력까지)">
              ⏱ {finished ? '총' : '마지막 입력까지'}{' '}
              <b className="tabular-nums">{formatDuration(secBetween(first.time, Date.parse((finished ?? sorted[sorted.length - 1]).time.replace(' ', 'T'))))}</b>
              {totalWait > 0 && <span className="ml-1 text-ink-soft">· 그중 도움 기다림 {formatDuration(totalWait)}</span>}
            </span>
          </>
        ) : (
          <span className="text-ink-soft">해당하는 기록이 없어요</span>
        )}
      </div>

      <ol className="flex flex-col gap-2">
        {questions.map((q) => {
          const steps = byQ.get(q.id) ?? []
          return (
            <li key={q.id} className="flex gap-3 rounded-xl border border-line-soft bg-white p-3">
              <div className="w-14 shrink-0">
                <div className="font-display text-xl">{q.position}번</div>
                <div className="text-sm text-ink-soft">{TYPE_LABEL[q.type]}</div>
              </div>
              {steps.length === 0 ? (
                <p className="self-center text-sm text-ink-soft">기록 없음</p>
              ) : (
                <div className="flex flex-1 flex-wrap items-start gap-x-1 gap-y-2">
                  {steps.map((r, i) => {
                    const s = stepLabel(r)
                    return (
                      <div key={r.id} className="flex items-start gap-1">
                        {i > 0 && <span className="mt-1.5 text-ink-soft/60" aria-hidden="true">→</span>}
                        <div className="flex flex-col items-center">
                          <span className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-sm ${s.tone}`} title={r.time}>
                            <span aria-hidden="true">{s.icon}</span> {s.text}
                          </span>
                          <span className="mt-0.5 text-sm leading-none tabular-nums text-ink-soft">
                            {i === 0 ? r.time.slice(11, 16) : gap(steps[i - 1].time, r.time)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              <TimeBadge
                sec={timing.durations.get(cellKey(studentNo, q.id))}
                median={timing.medianByQ.get(q.id)}
                wait={timing.waits.get(cellKey(studentNo, q.id))}
                waitIn={timing.waitInside.get(cellKey(studentNo, q.id))}
                first={timing.first?.get(cellKey(studentNo, q.id))}
                unsolved={!!timing.first && notSolvedYet(steps, q)}
              />
            </li>
          )
        })}
      </ol>
    </div>
  )
}

// ---------- 학생·문제 고르기에 쓰는 요약 ----------

type StudentBrief = { no: number; solved: number; wrong: number; helpNow: boolean; finished: boolean }

function briefStudents(rows: LogRow[]): StudentBrief[] {
  const map = new Map<number, { solved: Set<string>; wrong: number; help: Map<string, string>; finished: boolean }>()
  for (const r of [...rows].sort((x, y) => x.id - y.id)) {
    const b = map.get(r.studentNo) ?? { solved: new Set<string>(), wrong: 0, help: new Map<string, string>(), finished: false }
    map.set(r.studentNo, b)
    if (r.kind === 'finished') b.finished = true
    if (r.kind === 'answer' || r.kind === 'photo') b.finished = false // 다시 푸는 중
    if (!r.questionId) continue
    if (r.kind === 'answer' && r.correct) b.solved.add(r.questionId)
    // 서술형은 확정을 바꿀 수 있어서 마지막 확정이 결과예요
    if (r.kind === 'teacher_verdict') {
      if (r.correct) b.solved.add(r.questionId)
      else b.solved.delete(r.questionId)
    }
    if (r.kind === 'answer' && r.correct === false) b.wrong += 1
    if (r.kind === 'help_on' || r.kind === 'help_off') b.help.set(r.questionId, r.kind)
  }
  return [...map]
    .map(([no, b]) => ({
      no,
      solved: b.solved.size,
      wrong: b.wrong,
      helpNow: [...b.help.values()].includes('help_on'),
      finished: b.finished,
    }))
    .sort((x, y) => x.no - y.no)
}

// 답을 묶을 때: 띄어쓰기·쉼표는 채점처럼 무시해요
const normAnswer = (a: string) => a.replace(/[\s,，、]/g, '')

/** 한 문제를 골랐을 때: 오답 모음 + 학생마다 흐름 */
function QuestionFlow({ rows, q, timing }: { rows: LogRow[]; q: Question; timing: LogTiming }) {
  const sorted = rows.filter((r) => r.questionId === q.id).sort((a, b) => a.id - b.id)
  const byStudent = new Map<number, LogRow[]>()
  for (const r of sorted) byStudent.set(r.studentNo, [...(byStudent.get(r.studentNo) ?? []), r])
  const nos = [...byStudent.keys()].sort((a, b) => a - b)
  const isGrade = (r: LogRow) => r.kind === 'answer' || r.kind === 'teacher_verdict'
  // 객관식·단답형: 맞힌 답이 하나라도 있으면 / 서술형: 마지막 확정이 ○이면
  const solvedNos = nos.filter((n) => {
    const list = byStudent.get(n)!
    if (q.type === 'essay') return [...list].reverse().find((r) => r.kind === 'teacher_verdict')?.correct === true
    return list.some((r) => r.kind === 'answer' && r.correct)
  })
  const firstTry = solvedNos.filter((n) => byStudent.get(n)!.find(isGrade)?.correct === true)
  const notYet = nos.filter((n) => !solvedNos.includes(n))

  // 오답 모음: 같은 답을 낸 학생끼리 묶어요
  const wrongMap = new Map<string, { text: string; students: Set<number>; times: number }>()
  for (const r of sorted) {
    if (r.kind !== 'answer' || r.correct !== false || !r.answer) continue
    const key = normAnswer(r.answer)
    const w = wrongMap.get(key) ?? { text: r.answer, students: new Set<number>(), times: 0 }
    w.students.add(r.studentNo)
    w.times += 1
    wrongMap.set(key, w)
  }
  const wrongs = [...wrongMap.values()].sort((a, b) => b.students.size - a.students.size || b.times - a.times)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-sky-light/60 px-4 py-2">
        <b className="font-display text-xl">{q.position}번 문제</b>
        {q.topic && <span className="text-sm">🏷 {q.topic}</span>}
        {timing.medianByQ.get(q.id) != null && (
          <span title={SLOW_TIP}>⏱ 보통 <b className="tabular-nums">{formatDuration(timing.medianByQ.get(q.id)!)}</b></span>
        )}
        <span>
          ○ 맞힘 <b className="tabular-nums">{solvedNos.length}</b>명 <span className="text-sm text-ink-soft">(처음에 맞힘 {firstTry.length}명)</span>
        </span>
        {notYet.length > 0 && (
          <span className="text-wrong">
            아직 못 맞힘 <b>{notYet.map((n) => `${n}번`).join(', ')}</b>
          </span>
        )}
      </div>

      {q.type !== 'essay' && (
        <div className="rounded-xl border border-line-soft bg-white p-3">
          <h3 className="mb-2 font-bold">
            ✗ 오답 모음 <span className="text-sm font-normal text-ink-soft">같은 오답이 몰리면 같은 실수를 한 거예요</span>
          </h3>
          {wrongs.length === 0 ? (
            <p className="text-sm text-ink-soft">아직 틀린 답이 없어요.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {wrongs.map((w) => (
                <li key={w.text} className="flex items-baseline gap-2 rounded-xl border border-wrong/30 bg-wrong-bg px-3 py-1.5">
                  <b className="text-lg text-wrong">{w.text}</b>
                  <span className="text-sm">
                    <b className="tabular-nums">{w.students.size}명</b>
                    <span className="ml-1 text-ink-soft">({[...w.students].sort((a, b) => a - b).map((n) => `${n}번`).join(', ')})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {nos.length === 0 ? (
        <p className="py-6 text-center text-ink-soft">이 문제에는 아직 기록이 없어요.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {nos.map((n) => {
            const steps = byStudent.get(n)!
            return (
              <li key={n} className="flex gap-3 rounded-xl border border-line-soft bg-white p-3">
                <b className="w-14 shrink-0 font-display text-xl tabular-nums">{n}번</b>
                <div className="flex flex-1 flex-wrap items-start gap-x-1 gap-y-2">
                  {steps.map((r, i) => {
                    const st = stepLabel(r)
                    return (
                      <div key={r.id} className="flex items-start gap-1">
                        {i > 0 && <span className="mt-1.5 text-ink-soft/60" aria-hidden="true">→</span>}
                        <div className="flex flex-col items-center">
                          <span className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-sm ${st.tone}`} title={r.time}>
                            <span aria-hidden="true">{st.icon}</span> {st.text}
                          </span>
                          <span className="mt-0.5 text-sm leading-none tabular-nums text-ink-soft">
                            {i === 0 ? r.time.slice(11, 16) : gap(steps[i - 1].time, r.time)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <TimeBadge sec={timing.durations.get(cellKey(n, q.id))} median={timing.medianByQ.get(q.id)} wait={timing.waits.get(cellKey(n, q.id))} waitIn={timing.waitInside.get(cellKey(n, q.id))} first={timing.first?.get(cellKey(n, q.id))} unsolved={!!timing.first && notSolvedYet(steps, q)} />
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

type LogMode = 'student' | 'question' | 'time'

export function LogView({ questions, events, timing }: { questions: Question[]; events: EventRow[]; timing: LogTiming }) {
  // AI 채점 줄은 선생님 확인용이라 숨겨요
  const all = useMemo(() => buildEventLog(questions, events).filter((r) => r.kind !== 'ai_grade'), [questions, events])
  const [mode, setMode] = useState<LogMode>('student')
  const briefs = useMemo(() => briefStudents(all), [all])

  // 학생별: 처음엔 가장 도움이 필요한 학생(도움 요청 → 많이 틀림)을 골라 둬요
  const [pickedNo, setPickedNo] = useState<number | null>(null)
  const neediest = useMemo(
    () => [...briefs].sort((a, b) => Number(b.helpNow) - Number(a.helpNow) || b.wrong - a.wrong || a.no - b.no)[0]?.no ?? null,
    [briefs],
  )
  const studentNo = pickedNo != null && briefs.some((b) => b.no === pickedNo) ? pickedNo : neediest

  // 문제별: 처음엔 오답이 가장 많은 문제
  const [pickedQ, setPickedQ] = useState<string | null>(null)
  const wrongByQ = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of all) if (r.kind === 'answer' && r.correct === false && r.questionId) m.set(r.questionId, (m.get(r.questionId) ?? 0) + 1)
    return m
  }, [all])
  const mostWrongQ = useMemo(
    () => [...questions].sort((a, b) => (wrongByQ.get(b.id) ?? 0) - (wrongByQ.get(a.id) ?? 0) || a.position - b.position)[0]?.id ?? null,
    [questions, wrongByQ],
  )
  const pickedQuestion = questions.find((q) => q.id === (pickedQ ?? mostWrongQ)) ?? null

  // 전체 시간 순
  const [cat, setCat] = useState<Category>('all')
  const counts = useMemo(() => {
    const c: Record<Category, number> = { all: all.length, right: 0, wrong: 0, help: 0, essay: 0, done: 0 }
    for (const r of all) c[categoryOf(r)] += 1
    return c
  }, [all])
  const shown = useMemo(() => [...(cat === 'all' ? all : all.filter((r) => categoryOf(r) === cat))].reverse(), [all, cat])

  const pickBtn = 'flex min-w-[4.5rem] flex-col items-center rounded-xl border-2 px-2.5 py-1.5'

  return (
    <section className="rounded-2xl border border-line-soft bg-white p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl">기록 로그</h2>
        <Seg value={mode} onChange={setMode} options={[['student', '학생별로'], ['question', '문제별로'], ['time', '전체 시간 순']]} />
      </div>

      {all.length === 0 && <p className="py-8 text-center text-ink-soft">아직 기록이 없어요.</p>}

      {all.length > 0 && mode === 'student' && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="학생 고르기">
            {briefs.map((b) => {
              const tone = b.helpNow
                ? 'border-help bg-help/15'
                : b.finished
                  ? 'border-accent/40 bg-ok-bg/60'
                  : b.wrong >= 3
                    ? 'border-wrong/40 bg-wrong-bg/50'
                    : 'border-line bg-white'
              return (
                <button
                  key={b.no}
                  type="button"
                  aria-pressed={b.no === studentNo}
                  onClick={() => setPickedNo(b.no)}
                  className={`${pickBtn} ${tone} ${b.no === studentNo ? 'outline-3 outline-offset-2 outline-ink shadow-md' : ''}`}
                  title={`${b.no}번 · 맞힘 ${b.solved} · 틀림 ${b.wrong}번${b.helpNow ? ' · 도움 요청 중' : ''}${b.finished ? ' · 다 풂' : ''}`}
                >
                  <b className="text-xl leading-tight tabular-nums">{b.no}번</b>
                  <span className="text-sm leading-tight whitespace-nowrap">
                    {b.helpNow ? '🙋 ' : b.finished ? '✔ ' : ''}
                    <span className="text-accent">○{b.solved}</span> <span className="text-wrong">✗{b.wrong}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {studentNo != null && <StudentFlow rows={all.filter((r) => r.studentNo === studentNo)} questions={questions} studentNo={studentNo} timing={timing} />}
        </>
      )}

      {all.length > 0 && mode === 'question' && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="문제 고르기">
            {questions.map((q) => {
              const w = wrongByQ.get(q.id) ?? 0
              const on = q.id === pickedQuestion?.id
              return (
                <button
                  key={q.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPickedQ(q.id)}
                  className={`${pickBtn} ${w > 0 ? 'border-wrong/30 bg-wrong-bg/40' : 'border-line bg-white'} ${on ? 'outline-3 outline-offset-2 outline-ink shadow-md' : ''}`}
                >
                  <b className="text-xl leading-tight">{q.position}번</b>
                  <span className={`text-sm leading-tight ${w > 0 ? 'text-wrong' : 'text-ink-soft'}`}>{q.type === 'essay' ? '서술형' : `✗ ${w}번`}</span>
                </button>
              )
            })}
          </div>
          {pickedQuestion && <QuestionFlow rows={all} q={pickedQuestion} timing={timing} />}
        </>
      )}

      {all.length > 0 && mode === 'time' && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="기록 종류">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={cat === c.id}
                onClick={() => setCat(c.id)}
                className={`rounded-full px-3 py-1 text-sm border ${cat === c.id ? 'bg-ink text-white border-ink font-bold' : 'bg-white border-line text-ink'}`}
              >
                {c.label} <span className="tabular-nums opacity-70">{counts[c.id]}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="py-8 text-center text-ink-soft">해당하는 기록이 없어요.</p>
          ) : (
            <ol className="rounded-xl border border-line-soft divide-y divide-line-soft">
              {shown.map((r) => {
                const st = sentence(r)
                return (
                  <li key={r.id} className="flex items-center gap-3 px-3 py-2">
                    <span className="w-12 shrink-0 text-sm tabular-nums text-ink-soft" title={r.time}>
                      {r.time.slice(11, 16)}
                    </span>
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${ICON_TONE[categoryOf(r)]}`} aria-hidden="true">
                      {st.icon}
                    </span>
                    <span className="flex-1 min-w-0">
                      {st.text}
                      {r.answer && <span className="ml-2 text-ink-soft break-words">“{r.answer}”</span>}
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
        </>
      )}
    </section>
  )
}
