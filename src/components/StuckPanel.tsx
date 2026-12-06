import { useEffect, useState } from 'react'
import { cellKey, type Cell } from '../lib/derive'
import { formatDuration } from '../lib/timing'
import { STREAK, WRONG_LIMIT, type StuckItem } from '../lib/stuck'
import { sheetLabel } from '../lib/types'

const MINUTE_CHOICES = [2, 3, 5, 10]
const MIN_KEY = 'stuck-min-minutes'
/** 이보다 오래 멈춘 학생은 자리를 비웠거나 그만둔 것 같아서 아래로 접어 둬요 */
const STALE_SEC = 30 * 60

/** 선생님이 정한 "몇 분 멈추면 알려 줄지" (이 기기에 기억) */
export function useStuckMinutes(): [number, (m: number) => void] {
  const [m, setM] = useState(() => {
    const v = Number(localStorage.getItem(MIN_KEY))
    return MINUTE_CHOICES.includes(v) ? v : 3
  })
  return [m, (v) => {
    localStorage.setItem(MIN_KEY, String(v))
    setM(v)
  }]
}

// 🙋 도움 요청은 안 했지만 막힌 것 같은 학생 (오래 멈춤 · 여러 번 틀림)
export default function StuckPanel(props: {
  assignmentId: string
  items: StuckItem[]
  cells: Map<string, Cell>
  nos: number[]
  finishedNos: Set<number>
  showHelpers?: boolean // 시험에서는 맞힌 친구를 보여 주지 않아요
  minMinutes: number
  onMinMinutes: (m: number) => void
}) {
  const { assignmentId, items, cells, nos, finishedNos, showHelpers = true, minMinutes, onMinMinutes } = props

  // [확인했어요]: 그 학생이 새로 뭔가 할 때까지 목록에서 숨겨요 (이 기기에 기억)
  const seenKey = `stuck-seen-${assignmentId}`
  const [seen, setSeen] = useState<Record<number, string>>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(seenKey) ?? '{}')
    } catch {
      return {}
    }
  })
  useEffect(() => sessionStorage.setItem(seenKey, JSON.stringify(seen)), [seen, seenKey])

  const unseen = items.filter((it) => seen[it.no] !== `${it.reason}:${it.since}`)
  const hidden = items.length - unseen.length
  const isStale = (it: StuckItem) => it.reason === 'idle' && it.idleSec >= STALE_SEC
  const visible = unseen.filter((it) => !isStale(it))
  const stale = unseen.filter(isStale)

  const helpersFor = (qid: string, except: number) => {
    const list: number[] = []
    for (const n of nos) if (n !== except && cells.get(cellKey(n, qid))?.solved) list.push(n)
    return list.sort((a, b) => Number(finishedNos.has(b)) - Number(finishedNos.has(a))).slice(0, 4)
  }

  // 같은 문제에서 여러 명이 멈췄으면 알려 줘요
  const byQ = new Map<number, number>()
  for (const it of visible) byQ.set(it.q.position, (byQ.get(it.q.position) ?? 0) + 1)
  const crowded = [...byQ].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1])

  const renderItem = (it: StuckItem) => {
            const helpers = showHelpers ? helpersFor(it.q.id, it.no) : []
            const strong = it.reason !== 'idle' || it.idleSec >= it.thresholdSec * 2
            return (
              <li key={it.no} className="flex items-center gap-2 rounded-xl border-2 border-line-soft px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <b className="text-xl tabular-nums">{it.no}번</b>
                    <span className="font-bold" title={it.q.topic ? `유형: ${it.q.topic}` : undefined}>
                      {it.q.position}번 문제{it.reason === 'idle' && it.wrongCount === 0 ? ' 쯤' : ''}
                      {sheetLabel(it.q) && <span className="ml-1 text-sm font-normal text-ink-soft">(학습지 {sheetLabel(it.q)})</span>}
                    </span>
                  </div>
                  <div className={`text-sm ${strong ? 'font-bold text-wrong' : 'text-ink'}`}>
                    {it.reason === 'wrong'
                      ? `✗ ${it.wrongCount}번 틀림`
                      : it.reason === 'streak' && it.streak
                        ? `✗ ${it.streak.topic ? `🏷 ${it.streak.topic} ` : ''}${it.streak.qs.length}문제 연속 처음에 틀림 (${it.streak.qs.map((q) => q.position).join('·')}번)`
                        : `⏳ ${formatDuration(it.idleSec)}째 멈춤`}
                    {it.reason === 'idle' && it.wrongCount > 0 && <span className="font-normal text-ink-soft"> · 틀림 {it.wrongCount}번</span>}
                  </div>
                  {helpers.length > 0 && <div className="text-sm text-ink-soft">🤝 맞힌 친구 {helpers.map((n) => `${n}번`).join(' · ')}</div>}
                </div>
                <button
                  onClick={() => setSeen((s) => ({ ...s, [it.no]: `${it.reason}:${it.since}` }))}
                  className="shrink-0 rounded-xl border border-line bg-white px-2.5 py-1.5 text-sm font-bold"
                  title="살펴봤으면 목록에서 숨겨요. 학생이 새로 입력한 뒤 또 막히면 다시 나와요."
                >
                  확인
                </button>
              </li>
            )
  }

  return (
    <section className="flex flex-col gap-2" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="text-lg font-bold" title={`도움 요청은 안 했지만 오래 멈췄거나, 한 문제를 ${WRONG_LIMIT}번 넘게 틀렸거나, ${STREAK}문제를 연속으로 처음에 틀린 학생`}>
          ⏳ 막힌 것 같아요 <span className="rounded-full bg-sky-light px-2.5 text-sm tabular-nums text-ink">{visible.length}</span>
        </h3>
        <label className="ml-auto flex items-center gap-1.5 text-sm text-ink-soft">
          멈춤
          <select
            value={minMinutes}
            onChange={(e) => onMinMinutes(Number(e.target.value))}
            className="rounded-xl border border-line bg-white px-2 py-1 text-ink"
            title="이 시간 동안 아무 입력이 없으면 알려 줘요. 그 문제를 반 친구들이 보통 오래 걸려 푼다면 그 2배까지 기다려요."
          >
            {MINUTE_CHOICES.map((m) => (
              <option key={m} value={m}>{m}분</option>
            ))}
          </select>
        </label>
      </div>

      {crowded.length > 0 && (
        <p className="rounded-xl bg-help/15 px-3 py-2 font-bold">
          📣 {crowded.map(([pos, n]) => `${pos}번 문제에서 ${n}명`).join(', ')}이 막혀 있어요. 다 같이 설명해 보면 어떨까요?
        </p>
      )}

      {visible.length === 0 && stale.length === 0 ? (
        <p className="text-sm text-ink-soft">
          지금은 없어요.
          {hidden > 0 && <span className="ml-1 text-sm">(확인한 학생 {hidden}명은 새로 입력하면 다시 살펴봐요)</span>}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map(renderItem)}
        </ul>
      )}

      {stale.length > 0 && (
        <details className="rounded-xl border border-line-soft px-3 py-2">
          <summary className="cursor-pointer text-sm font-bold text-ink-soft">
            💤 30분 넘게 멈춘 학생 {stale.length}명 <span className="font-normal">(자리를 비웠거나 그만둔 것 같아요)</span>
          </summary>
          <ul className="mt-2 flex flex-col gap-2">{stale.map(renderItem)}</ul>
        </details>
      )}
    </section>
  )
}
