import { cellKey, type Cell } from '../lib/derive'
import type { Question } from '../lib/types'

/** 한 학생이 답을 낸 문제 수 · 맞힌 문제 수 · 선생님 확인을 기다리는 서술형 수 */
export function countStudent(no: number, questions: Question[], cells: Map<string, Cell>) {
  let answered = 0
  let correct = 0
  let pending = 0
  for (const q of questions) {
    const c = cells.get(cellKey(no, q.id))
    if (!c) continue
    if (c.attempts > 0 || c.photo) answered += 1
    if (c.pending) pending += 1
    else if (c.solved) correct += 1
  }
  return { answered, correct, pending }
}

// 수업 중 탭 맨 위: 누가 다 냈고, 누가 푸는 중이고, 누가 아직인지 번호로 한눈에
export default function SubmitStatus(props: {
  questions: Question[]
  cells: Map<string, Cell>
  nos: number[]
  finishedNos: Set<number>
  idleNos: number[] // 아직 안 들어온 번호
}) {
  const { questions, cells, nos, finishedNos, idleNos } = props
  const idle = new Set(idleNos)
  const done: number[] = []
  const working: { no: number; answered: number }[] = []
  const none: number[] = [] // 들어왔지만 하나도 안 냄
  for (const no of nos) {
    if (finishedNos.has(no)) done.push(no)
    else if (!idle.has(no)) {
      const { answered } = countStudent(no, questions, cells)
      if (answered > 0) working.push({ no, answered })
      else none.push(no)
    }
  }

  return (
    <section aria-label="제출 현황" className="flex flex-col gap-2 rounded-2xl border border-line-soft bg-white px-4 py-3">
      <Row label="✔ 다 냈어요" count={done.length} empty="아직 없어요">
        {done.map((n) => <Chip key={n} cls="bg-ok-cell text-accent-dark">{n}</Chip>)}
      </Row>
      <Row label="✏️ 푸는 중" count={working.length} empty="지금은 없어요">
        {working.map((w) => (
          <Chip key={w.no} cls="bg-sky-light text-ink" title={`${w.no}번: ${questions.length}문제 중 ${w.answered}문제 냄`}>
            {w.no}
            <span className="ml-1.5 text-sm font-normal text-ink-soft">{w.answered}/{questions.length} 냄</span>
          </Chip>
        ))}
      </Row>
      {none.length > 0 && (
        <Row label="○ 하나도 안 냄" count={none.length}>
          {none.map((n) => <Chip key={n} cls="border-2 border-help bg-white text-ink">{n}</Chip>)}
        </Row>
      )}
      {idleNos.length > 0 && (
        <Row label="아직 안 들어옴" count={idleNos.length}>
          {idleNos.map((n) => <Chip key={n} cls="border border-dashed border-line bg-white text-ink-soft">{n}</Chip>)}
        </Row>
      )}
    </section>
  )
}

function Row({ label, count, empty, children }: { label: string; count: number; empty?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex w-40 shrink-0 items-baseline justify-between gap-2 pt-0.5 font-bold">
        <span className="whitespace-nowrap">{label}</span>
        <span className="whitespace-nowrap tabular-nums">{count}명</span>
      </div>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {count === 0 ? <span className="pt-0.5 text-ink-soft">{empty}</span> : children}
      </div>
    </div>
  )
}

const Chip = ({ cls, title, children }: { cls: string; title?: string; children: React.ReactNode }) => (
  <span title={title} className={`inline-flex min-w-9 items-baseline justify-center rounded-full px-2.5 py-0.5 font-bold tabular-nums whitespace-nowrap ${cls}`}>{children}</span>
)
