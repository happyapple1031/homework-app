import { useMemo } from 'react'
import { cellKey, type Cell, type EventRow } from '../lib/derive'
import { formatDuration, median } from '../lib/timing'
import type { Question } from '../lib/types'

// 문제 유형(개념)별로 묶어 보기: 오답률 · 보통 걸린 시간 · 도움 요청
// 오답률 = 답을 낸 학생 중 처음 답이 틀린 비율 (문제별 오답률과 같은 방식)
type Row = {
  topic: string
  positions: number[]
  tried: number
  firstWrong: number
  rate: number | null
  typicalSec: number | null
  helps: number
}

export default function TopicStats({ questions, cells, events, durations, nos }: {
  questions: Question[]
  cells: Map<string, Cell>
  events: EventRow[]
  durations: Map<string, number>
  nos: number[]
}) {
  const rows: Row[] = useMemo(() => {
    const byTopic = new Map<string, Question[]>()
    for (const q of questions) {
      const t = q.topic?.trim()
      if (!t) continue
      byTopic.set(t, [...(byTopic.get(t) ?? []), q])
    }
    const helpByQ = new Map<string, number>()
    for (const e of events) if (e.kind === 'help_on' && e.question_id) helpByQ.set(e.question_id, (helpByQ.get(e.question_id) ?? 0) + 1)

    return [...byTopic].map(([topic, qs]) => {
      let tried = 0
      let firstWrong = 0
      const secs: number[] = []
      for (const q of qs) {
        for (const n of nos) {
          const key = cellKey(n, q.id)
          const c = cells.get(key)
          if (c && c.firstCorrect !== null) {
            tried += 1
            if (!c.firstCorrect) firstWrong += 1
          }
          const d = durations.get(key)
          if (d != null) secs.push(d)
        }
      }
      return {
        topic,
        positions: qs.map((q) => q.position).sort((a, b) => a - b),
        tried,
        firstWrong,
        rate: tried ? Math.round((firstWrong / tried) * 100) : null,
        typicalSec: median(secs),
        helps: qs.reduce((s, q) => s + (helpByQ.get(q.id) ?? 0), 0),
      }
    })
  }, [questions, cells, events, durations, nos])

  if (rows.length === 0) {
    return (
      <section className="rounded-2xl border border-dashed border-line bg-white p-5 text-ink-soft">
        🏷 <b className="text-ink">문제 유형별 보기</b> · 과제를 만들 때 문제마다 "문제 유형"(예: 받아올림 곱셈)을 적으면, 여기서 유형별로
        오답률·걸린 시간·도움 요청을 모아 볼 수 있어요. 이미 만든 과제는 현황판의 [정답 고치기]에서 적을 수 있어요.
      </section>
    )
  }

  // 어려워한 유형 먼저: 오답률 → 도움 요청 → 걸린 시간
  const sorted = [...rows].sort(
    (a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.helps - a.helps || (b.typicalSec ?? 0) - (a.typicalSec ?? 0),
  )
  const hardest = sorted.find((r) => (r.rate ?? 0) > 0 || r.helps > 0)
  const maxSec = Math.max(1, ...rows.map((r) => r.typicalSec ?? 0))

  return (
    <section className="rounded-2xl border border-line-soft bg-white p-5 flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-bold">문제 유형별 보기</h2>
        <p className="text-sm text-ink-soft">어려워한 유형이 위에 와요. 오답률은 처음 낸 답 기준, 걸린 시간은 가운데 값이에요.</p>
      </div>
      {hardest && (
        <p className="text-lg">
          가장 어려워한 유형: <b>{hardest.topic}</b>{' '}
          <span className="text-ink-soft">
            ({hardest.rate != null ? `오답률 ${hardest.rate}%` : ''}
            {hardest.helps > 0 ? ` · 도움 요청 ${hardest.helps}번` : ''})
          </span>
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-sm text-ink-soft">
            <tr className="border-b border-line-soft">
              <th className="py-2 pr-4 font-normal">유형</th>
              <th className="py-2 pr-4 font-normal">문제</th>
              <th className="py-2 pr-4 font-normal text-right">오답률</th>
              <th className="py-2 pr-4 font-normal">보통 걸린 시간</th>
              <th className="py-2 font-normal text-right">도움 요청</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {sorted.map((r) => (
              <tr key={r.topic} className="border-b border-line-soft/60">
                <td className="py-2 pr-4 font-bold">{r.topic}</td>
                <td className="py-2 pr-4 text-sm text-ink-soft">{r.positions.map((p) => `${p}번`).join(', ')}</td>
                <td className="py-2 pr-4 text-right">
                  {r.rate == null ? <span className="text-ink-soft">—</span> : <b>{r.rate}%</b>}
                  {r.tried > 0 && <span className="ml-1 text-sm text-ink-soft">({r.firstWrong}/{r.tried})</span>}
                </td>
                <td className="py-2 pr-4">
                  {r.typicalSec == null ? (
                    <span className="text-ink-soft">—</span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div className="h-2.5 w-24 rounded-r bg-sky-light">
                        <div className="h-full rounded-r bg-accent" style={{ width: `${(r.typicalSec / maxSec) * 100}%` }} />
                      </div>
                      <span className="text-sm">{formatDuration(r.typicalSec)}</span>
                    </div>
                  )}
                </td>
                <td className="py-2 text-right">{r.helps > 0 ? `${r.helps}번` : <span className="text-ink-soft">0</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
