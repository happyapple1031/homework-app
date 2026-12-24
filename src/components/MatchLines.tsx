// 선 잇기 (학생 화면): 왼쪽 카드와 오른쪽 카드를 손가락으로 끌거나, 하나씩 차례로 눌러서 이어요.
import { useRef, useState } from 'react'
import { CIRCLED9 } from '../lib/types'
import { decodeLinks, encodeLinks, type Matching } from '../lib/matching'

type Side = 'left' | 'right'
type Spot = { side: Side; i: number }

// 짝마다 다른 색. 색만으로 구분하지 않게 ①②③ 번호도 양쪽 카드에 붙여요
const COLORS = ['#1F6FB2', '#B4530A', '#7A3E9D', '#2B7A4B', '#B02A5B', '#5B5F00', '#00707A', '#8A4B2A', '#4453B8', '#555555']
const MARKS = [...CIRCLED9, '⑩']

export default function MatchLines({ matching, answer, solved, wrong, busy, disabled, showSubmit, onSubmit }: {
  matching: Matching
  answer: string | null // 마지막으로 낸 답
  solved: boolean
  wrong: boolean // 낸 답이 틀렸는지 (시험이면 늘 false)
  busy: boolean
  disabled: boolean
  showSubmit: boolean
  onSubmit: (answer: string) => void
}) {
  const { left, right } = matching
  const n = left.length
  const empty = () => Array<number>(n).fill(0)
  const [mine, setMine] = useState<number[] | null>(null) // 아직 안 고쳤으면 null → 낸 답을 보여 줘요
  const links = (solved ? null : mine) ?? decodeLinks(answer, n) ?? empty() // links[왼쪽] = 이은 오른쪽(1부터), 0 = 아직
  const [picked, setPicked] = useState<Spot | null>(null) // 눌러서 고른 카드
  const [drag, setDrag] = useState<{ from: Spot; x: number; y: number; over: number | null } | null>(null)
  const gap = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const dragged = useRef(false) // 끌고 난 뒤 따라오는 click은 무시해요

  const connect = (a: Spot, b: Spot) => {
    const l = a.side === 'left' ? a.i : b.i
    const r = a.side === 'right' ? a.i : b.i
    // 한 카드에는 선 하나만: 전에 이은 선은 지워져요
    setMine(links.map((k, i) => (i === l ? r + 1 : k === r + 1 ? 0 : k)))
    setPicked(null)
  }

  const tap = (s: Spot) => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    if (picked && picked.side !== s.side) return connect(picked, s)
    setPicked(picked && picked.i === s.i ? null : s)
  }

  // 손가락이 반대쪽 카드 근처에 있으면 그 카드 (선 자리의 반만 넘어가도 돼요)
  const at = (from: Spot, clientX: number, clientY: number) => {
    const box = gap.current!.getBoundingClientRect()
    const x = (clientX - box.left) / box.width
    const y = (clientY - box.top) / box.height
    const near = from.side === 'left' ? x > 0.6 : x < 0.4
    const row = Math.floor(y * n)
    return { x: x * 100, y: y * 100, over: near && row >= 0 && row < n ? row : null }
  }

  const card = (side: Side, i: number) => {
    const l = side === 'left' ? i : links.indexOf(i + 1)
    const linked = l >= 0 && links[l] > 0
    const on = (picked?.side === side && picked.i === i) || (drag?.from.side === side && drag.from.i === i)
    const target = !!drag && drag.from.side !== side && drag.over === i
    return (
      <div key={side + i} className="flex py-1.5" style={{ gridColumn: side === 'left' ? 1 : 3, gridRow: i + 1 }}>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={on}
          aria-label={`${side === 'left' ? '왼쪽' : '오른쪽'} ${side === 'left' ? left[i] : right[i]}${linked ? `, ${side === 'left' ? right[links[l] - 1] : left[l]}와 이어짐` : ''}`}
          onClick={() => tap({ side, i })}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return
            dragged.current = false
            start.current = { x: e.clientX, y: e.clientY }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            if (!start.current || !e.isPrimary) return
            // 살짝 흔들린 건 누르기로 봐요
            if (!drag && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) < 10) return
            dragged.current = true
            const from = { side, i }
            setPicked(null)
            setDrag({ from, ...at(from, e.clientX, e.clientY) })
          }}
          onPointerUp={(e) => {
            start.current = null
            if (!drag) return
            const { over } = at(drag.from, e.clientX, e.clientY)
            if (over != null) connect(drag.from, { side: side === 'left' ? 'right' : 'left', i: over })
            setDrag(null)
          }}
          onPointerCancel={() => {
            start.current = null
            setDrag(null)
          }}
          // touch-none: 카드에서 끌 때 화면이 같이 움직이지 않게
          className={`touch-none select-none min-h-16 w-full min-w-0 flex items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-xl sm:text-2xl font-bold leading-tight ${
            on || target ? 'bg-white border-accent ring-4 ring-accent/30' : linked ? 'bg-white' : 'bg-sky-light border-line'
          }`}
          style={linked && !on && !target ? { borderColor: COLORS[l] } : undefined}
        >
          {linked && <span aria-hidden="true" style={{ color: COLORS[l] }}>{MARKS[l]}</span>}
          <span className="min-w-0 break-keep [overflow-wrap:anywhere]">{side === 'left' ? left[i] : right[i]}</span>
        </button>
      </div>
    )
  }

  const mid = (i: number) => ((i + 0.5) / n) * 100
  const full = links.every((k) => k > 0)
  // 틀린 답을 그대로 또 내지 않게, 선을 바꿔야 [확인]이 켜져요
  const sameWrong = wrong && encodeLinks(links) === answer

  return (
    <div>
      {showSubmit && (
        <p className="mb-1 text-base sm:text-lg font-bold text-ink-soft break-keep">
          {picked ? '이을 카드를 반대쪽에서 눌러요' : '손가락으로 끌어서 이어요 · 하나씩 눌러도 돼요'}
        </p>
      )}
      <div
        className="grid max-w-xl"
        style={{ gridTemplateColumns: 'minmax(0,1fr) clamp(4rem,18%,8rem) minmax(0,1fr)', gridTemplateRows: `repeat(${n}, 1fr)` }}
      >
        {left.map((_, i) => card('left', i))}
        <div ref={gap} className="relative pointer-events-none" style={{ gridColumn: 2, gridRow: `1 / span ${n}` }}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 z-10 h-full w-full overflow-visible" aria-hidden="true">
            {links.map((k, i) => k > 0 && !(drag?.from.side === 'left' && drag.from.i === i) && (
              <line key={i} x1={0} y1={mid(i)} x2={100} y2={mid(k - 1)} stroke={COLORS[i]} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
            {drag && (
              <line
                x1={drag.from.side === 'left' ? 0 : 100}
                y1={mid(drag.from.i)}
                x2={drag.over != null ? (drag.from.side === 'left' ? 100 : 0) : drag.x}
                y2={drag.over != null ? mid(drag.over) : drag.y}
                stroke="#3B2F24" strokeWidth={5} strokeLinecap="round" strokeDasharray="10 8" vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        </div>
        {right.map((_, i) => card('right', i))}
      </div>
      {showSubmit && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled || !full || sameWrong}
            onClick={() => onSubmit(encodeLinks(links))}
            className="h-14 sm:h-16 px-6 rounded-xl bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40"
          >
            {busy ? '⏳' : '확인'}
          </button>
          {links.some((k) => k > 0) && (
            <button type="button" disabled={disabled} onClick={() => { setMine(empty()); setPicked(null) }} className="h-14 sm:h-16 px-4 rounded-xl border-2 border-line bg-white text-lg sm:text-xl disabled:opacity-40">
              모두 지우기
            </button>
          )}
        </div>
      )}
    </div>
  )
}
