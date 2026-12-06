import { cellKey, type Cell } from '../lib/derive'
import { formatDuration } from '../lib/timing'
import type { Question } from '../lib/types'

// 현황판 맨 위: 숫자 네 개로 교실 상황을 한눈에.
// 태블릿 세로에서도 한 줄로 낮게 두어서, 그 아래 "지금 갈 학생"과 칸 표가 위로 올라오게 해요
export default function SummaryCards(props: {
  questions: Question[]
  cells: Map<string, Cell>
  nos: number[]
  joined: number
  done: number
  medianByQ: Map<string, number | null>
  typicalWait: number | null // 끝난 도움 요청들의 기다린 시간 가운데 값
  exam?: boolean // 시험은 마지막 답 기준
}) {
  const { questions, cells, nos, joined, done, medianByQ, typicalWait, exam = false } = props

  const helpCount = [...cells.values()].filter((c) => c.help).length
  const helpStudents = new Set([...cells.entries()].filter(([, c]) => c.help).map(([k]) => k.split(':')[0])).size

  // 가장 많이 틀린 문제: 답을 낸 학생 중 처음 답이 틀린 비율이 가장 높은 문제.
  // 한두 명만 답했을 때는 "100%"처럼 흔들려서, MIN_TRIED명 이상 답한 문제만 봐요
  let worst: { q: Question; rate: number; wrong: number; tried: number; wrongNos: number[] } | null = null
  let anyTried = false
  for (const q of questions) {
    let tried = 0
    let wrong = 0
    const wrongNos: number[] = []
    for (const n of nos) {
      const c = cells.get(cellKey(n, q.id))
      if (!c || c.firstCorrect === null) continue
      tried += 1
      if (!c.firstCorrect) {
        wrong += 1
        wrongNos.push(n)
      }
    }
    if (tried > 0) anyTried = true
    if (tried < MIN_TRIED || wrong === 0) continue
    const rate = Math.round((wrong / tried) * 100)
    if (!worst || rate > worst.rate || (rate === worst.rate && wrong > worst.wrong)) worst = { q, rate, wrong, tried, wrongNos }
  }

  // 가장 오래 걸린 문제: 걸린 시간 가운데 값이 가장 큰 문제
  let slowest: { q: Question; sec: number } | null = null
  for (const q of questions) {
    const sec = medianByQ.get(q.id)
    if (sec != null && (!slowest || sec > slowest.sec)) slowest = { q, sec }
  }

  const doneCard = (
    <Card icon="✔" label="다 푼 학생" tone="plain">
      <b className="text-2xl lg:text-3xl tabular-nums">{done}</b>
      <span className="text-ink-soft"> / {nos.length}명</span>
      <Sub>접속 {joined}명</Sub>
    </Card>
  )
  const helpCard = (
    <Card icon="🙋" label="도움 요청" tone={helpCount ? 'help' : 'plain'}>
      <b className="text-2xl lg:text-3xl tabular-nums">{helpCount}</b>
      <span className="text-ink-soft">건</span>
      <Sub>
        {helpCount ? `${helpStudents}명이 기다리는 중` : '지금은 없어요'}
        {typicalWait != null && ` · 보통 ${formatDuration(typicalWait)} 기다림`}
      </Sub>
    </Card>
  )
  // 맨 앞, 조금 넓게: 다 같이 설명할 문제를 고르고, 누구에게 갈지까지 바로 알게
  const worstCard = (
    <Card icon="✗" label="가장 많이 틀린 문제" tone={worst ? 'wrong' : 'plain'}>
      {worst ? (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <b className="text-3xl lg:text-4xl">{worst.q.position}번</b>
            <span className="text-sm font-bold leading-snug text-wrong-dark break-keep sm:text-base">
              {worst.rate}% · {worst.tried}명 중 {worst.wrong}명{exam ? '' : ' 처음에'} 틀림
            </span>
          </div>
          {/* 시험은 TV에 띄울 수 있어서 학생 번호는 빼요 */}
          {!exam && (
            <Sub>
              틀린 학생 <b className="text-ink tabular-nums">{worst.wrongNos.slice(0, MAX_NOS).join('·')}</b>
              {worst.wrongNos.length > MAX_NOS && ` 외 ${worst.wrongNos.length - MAX_NOS}명`}
            </Sub>
          )}
        </>
      ) : (
        <>
          <b className="text-2xl text-ink-soft">—</b>
          <Sub>{anyTried ? `모으는 중 · ${MIN_TRIED}명 이상 답하면 보여요` : '아직 틀린 문제가 없어요'}</Sub>
        </>
      )}
    </Card>
  )
  const slowCard = (
    <Card icon="⏱" label="가장 오래 걸린 문제" tone="plain">
      {slowest ? (
        <>
          <b className="text-2xl lg:text-3xl">{slowest.q.position}번</b>
          <Sub>보통 {formatDuration(slowest.sec)}</Sub>
        </>
      ) : (
        <>
          <b className="text-2xl text-ink-soft">—</b>
          <Sub>기록이 쌓이면 보여요</Sub>
        </>
      )}
    </Card>
  )

  return (
    <div className="grid grid-cols-[1.5fr_1fr_1fr_1fr] gap-2 lg:gap-3">
      {worstCard}
      {helpCard}
      {slowCard}
      {doneCard}
    </div>
  )
}

/** 이만큼 이상 답한 문제만 "가장 많이 틀린 문제"로 봐요 */
const MIN_TRIED = 3
/** 틀린 학생 번호는 이만큼까지 */
const MAX_NOS = 8

const TONE = {
  help: 'border bg-help/25 border-help',
  wrong: 'border-[3px] bg-white border-wrong/60', // 가장 많이 틀린 문제: 선을 두껍게
  plain: 'border bg-white border-line-soft',
} as const

function Card({ icon, label, tone, children }: { icon: string; label: string; tone: keyof typeof TONE; children: React.ReactNode }) {
  return (
    <div className={`min-w-0 rounded-2xl px-3 py-2 lg:px-4 lg:py-3 ${TONE[tone]}`}>
      <div className="text-sm font-bold leading-snug text-ink-soft break-keep">
        <span aria-hidden="true">{icon}</span> {label}
      </div>
      <div className="mt-1 leading-tight">{children}</div>
    </div>
  )
}

const Sub = ({ children }: { children: React.ReactNode }) => <div className="mt-0.5 text-xs leading-snug text-ink-soft break-keep sm:text-sm">{children}</div>
