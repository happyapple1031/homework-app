import { useMemo, useState } from 'react'
import { cellKey, type Cell } from '../lib/derive'
import { TYPE_LABEL, type Question } from '../lib/types'

// 문제별 오답률 = 답을 낸 학생 중 "처음 낸 답"이 틀린 학생의 비율
// (서술형은 선생님이 처음 확정한 결과 기준. 아직 확정 안 한 답은 빼요)
type Row = {
  q: Question
  tried: number // 처음 답이 정해진 학생 수
  firstWrong: number // 처음에 틀린 학생 수
  stillWrong: number // 지금도 못 맞힌 학생 수
  rate: number | null // 0~100, 푼 학생이 없으면 null
}

export default function WrongRateChart({ questions, cells, nos }: {
  questions: Question[]
  cells: Map<string, Cell>
  nos: number[]
}) {
  const [showTable, setShowTable] = useState(false)

  const rows: Row[] = useMemo(
    () =>
      questions.map((q) => {
        let tried = 0
        let firstWrong = 0
        let stillWrong = 0
        for (const n of nos) {
          const c = cells.get(cellKey(n, q.id))
          if (!c || c.firstCorrect === null) continue
          tried += 1
          if (!c.firstCorrect) firstWrong += 1
          if (!c.solved) stillWrong += 1
        }
        return { q, tried, firstWrong, stillWrong, rate: tried ? Math.round((firstWrong / tried) * 100) : null }
      }),
    [questions, cells, nos],
  )

  const worst = rows
    .filter((r) => r.rate !== null && r.rate > 0)
    .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || b.tried - a.tried)[0]

  return (
    <section className="rounded-2xl border border-line-soft bg-white p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold">문제별 오답률</h2>
          <p className="text-sm text-ink-soft">답을 낸 학생 중 처음 답이 틀린 비율이에요. 서술형은 선생님이 확정한 것만 세요.</p>
        </div>
        <button onClick={() => setShowTable((t) => !t)} className="text-sm text-ink-soft underline">
          {showTable ? '그래프로 보기' : '표로 보기'}
        </button>
      </div>

      {worst && (
        <p className="text-lg">
          가장 많이 틀린 문제: <b>{worst.q.position}번</b>{' '}
          <span className="text-ink-soft">({worst.rate}% · {worst.tried}명 중 {worst.firstWrong}명)</span>
        </p>
      )}

      {showTable ? (
        <div className="overflow-x-auto">
        <table className="text-left whitespace-nowrap">
          <thead className="text-sm text-ink-soft">
            <tr className="border-b border-line-soft">
              <th className="py-2 pr-4 font-normal">문제</th>
              <th className="py-2 pr-4 font-normal text-right">오답률</th>
              <th className="py-2 pr-4 font-normal text-right">답을 낸 학생</th>
              <th className="py-2 pr-4 font-normal text-right">처음에 틀림</th>
              <th className="py-2 font-normal text-right">아직 못 맞힘</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.q.id} className="border-b border-line-soft/60">
                <td className="py-2 pr-4">{r.q.position}번 <span className="text-sm text-ink-soft">{TYPE_LABEL[r.q.type]}</span></td>
                <td className="py-2 pr-4 text-right font-bold">{r.rate === null ? '—' : `${r.rate}%`}</td>
                <td className="py-2 pr-4 text-right">{r.tried}명</td>
                <td className="py-2 pr-4 text-right">{r.firstWrong}명</td>
                <td className="py-2 text-right">{r.stillWrong}명</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <div className="flex flex-col gap-[2px]" role="list">
          {rows.map((r) => (
            <div
              key={r.q.id}
              role="listitem"
              tabIndex={0}
              title={r.rate === null ? '아직 답을 낸 학생이 없어요' : `처음에 틀림 ${r.firstWrong}명 / 답을 낸 학생 ${r.tried}명 · 아직 못 맞힘 ${r.stillWrong}명`}
              className="group grid grid-cols-[4.5rem_1fr_6.5rem] sm:grid-cols-[5.5rem_1fr_9rem] items-center gap-3 rounded-xl px-1 py-1 hover:bg-sky-light/50 focus:bg-sky-light/50 outline-none"
            >
              <div className="leading-tight">
                <span className="font-bold">{r.q.position}번</span>{' '}
                <span className="text-sm text-ink-soft">{TYPE_LABEL[r.q.type]}</span>
              </div>
              <div className="relative h-5 border-l border-ink/20">
                {/* 25·50·75% 눈금 */}
                {[25, 50, 75].map((t) => (
                  <div key={t} className="absolute inset-y-0 w-px bg-sky-light" style={{ left: `${t}%` }} />
                ))}
                {r.rate !== null && r.rate > 0 && (
                  <div className="absolute inset-y-0.5 left-0 rounded-r bg-wrong" style={{ width: `${r.rate}%` }} />
                )}
              </div>
              <div className="text-sm tabular-nums">
                {r.rate === null ? (
                  <span className="text-ink-soft">아직 없음</span>
                ) : (
                  <>
                    <b className="text-base">{r.rate}%</b> <span className="text-ink-soft">({r.firstWrong}/{r.tried}명)</span>
                  </>
                )}
              </div>
            </div>
          ))}
          <div className="grid grid-cols-[4.5rem_1fr_6.5rem] sm:grid-cols-[5.5rem_1fr_9rem] gap-3 px-1 text-sm text-ink-soft tabular-nums">
            <span />
            <div className="relative h-4">
              {[0, 25, 50, 75, 100].map((t) => (
                <span key={t} className="absolute -translate-x-1/2" style={{ left: `${t}%` }}>{t}%</span>
              ))}
            </div>
            <span />
          </div>
        </div>
      )}
    </section>
  )
}
