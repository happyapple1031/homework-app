// 선 잇기 (학생 화면): 왼쪽 카드와 오른쪽 카드를 손가락으로 끌거나, 하나씩 차례로 눌러서 이어요.
import { useRef, useState } from 'react'
import { CIRCLED9 } from '../lib/types'
import { encodeLinks, leftName, linksOf, type Matching } from '../lib/matching'
import { sheetUrl } from '../lib/sheet'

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
  const count = { left: n, right: right.length } // 오른쪽에는 짝이 없는 남는 카드가 있을 수 있어요
  const empty = () => Array<number>(n).fill(0)
  const [mine, setMine] = useState<number[] | null>(null) // 아직 안 고쳤으면 null → 낸 답을 보여 줘요
  const links = (solved ? null : mine) ?? linksOf(matching, answer) ?? empty() // links[왼쪽] = 이은 오른쪽(1부터), 0 = 아직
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
    setWhy(null)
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
    const rows = count[from.side === 'left' ? 'right' : 'left']
    const row = Math.floor(y * rows)
    return { x: x * 100, y: y * 100, over: near && row >= 0 && row < rows ? row : null }
  }

  const card = (side: Side, i: number) => {
    const l = side === 'left' ? i : links.indexOf(i + 1)
    const linked = l >= 0 && links[l] > 0
    const on = (picked?.side === side && picked.i === i) || (drag?.from.side === side && drag.from.i === i)
    const target = !!drag && drag.from.side !== side && drag.over === i
    const image = side === 'left' ? matching.left_images?.[i] : null
    const text = side === 'left' ? left[i] : right[i]
    return (
      <div key={side + i} className="flex min-w-0 py-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={on}
          aria-label={`${side === 'left' ? '왼쪽' : '오른쪽'} ${side === 'left' ? leftName(matching, i) : right[i]}${linked ? `, ${side === 'left' ? right[links[l] - 1] : leftName(matching, l)}와 이어짐` : ''}`}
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
          className={`relative touch-none select-none min-h-16 w-full min-w-0 flex items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-xl sm:text-2xl font-bold leading-tight ${
            on || target ? 'bg-white border-accent ring-4 ring-accent/30' : linked ? 'bg-white' : 'bg-sky-light border-line'
          }`}
          style={linked && !on && !target ? { borderColor: COLORS[l] } : undefined}
        >
          {/* 그림 카드는 번호를 그림 위에 겹쳐요. 옆에 두면 이을 때마다 그림이 작아져서 [확인] 자리가 움직여요 */}
          {linked && <span aria-hidden="true" className={image ? 'absolute left-1 top-1 rounded-full bg-white px-0.5 leading-none' : undefined} style={{ color: COLORS[l] }}>{MARKS[l]}</span>}
          <span className="flex min-w-0 flex-col items-center gap-1">
            {image && <img src={sheetUrl(image)} alt="" draggable={false} className="pointer-events-none block h-auto max-h-28 w-auto max-w-full rounded-md bg-white" />}
            {text && <span className={`min-w-0 break-keep [overflow-wrap:anywhere] ${image ? 'text-base sm:text-lg' : ''}`}>{text}</span>}
          </span>
        </button>
      </div>
    )
  }

  const mid = (side: Side, i: number) => ((i + 0.5) / count[side]) * 100
  const column = (side: Side) => (
    // 두 줄의 높이가 같고 카드는 고르게 나눠져서, 개수가 달라도 선이 카드 가운데로 가요
    <div className="grid min-w-0" style={{ gridTemplateRows: `repeat(${count[side]}, 1fr)` }}>
      {matching[side].map((_, i) => card(side, i))}
    </div>
  )
  const full = links.every((k) => k > 0)
  // 틀린 답을 그대로 또 내지 않게, 선을 바꿔야 낼 수 있어요
  const sameWrong = wrong && encodeLinks(links) === answer
  const [why, setWhy] = useState<string | null>(null) // [확인]을 눌렀는데 못 내는 까닭. 버튼을 말없이 꺼 두면 고장 난 것처럼 보여요 (12/30)
  const press = () => {
    if (!full) return setWhy(`아직 안 이은 카드가 ${links.filter((k) => !k).length}장 있어요. 왼쪽 카드를 모두 이어 주세요.`)
    if (sameWrong) return setWhy('방금 낸 답과 똑같아요. 선을 바꿔서 다시 내 보세요. 맞게 이은 것 같으면 선생님께 말해요.')
    setWhy(null)
    onSubmit(encodeLinks(links))
  }

  return (
    <div>
      {showSubmit && (
        <p className="mb-1 text-base sm:text-lg font-bold text-ink-soft break-keep">
          {picked ? '이을 카드를 반대쪽에서 눌러요' : '손가락으로 끌어서 이어요 · 하나씩 눌러도 돼요'}
          {right.length > n && !picked && <span className="font-normal"> (오른쪽에 남는 카드가 있어요)</span>}
        </p>
      )}
      <div
        className="grid max-w-xl"
        style={{ gridTemplateColumns: 'minmax(0,1fr) clamp(4rem,18%,8rem) minmax(0,1fr)' }}
      >
        {column('left')}
        <div ref={gap} className="relative pointer-events-none">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 z-10 h-full w-full overflow-visible" aria-hidden="true">
            {links.map((k, i) => k > 0 && !(drag?.from.side === 'left' && drag.from.i === i) && (
              <line key={i} x1={0} y1={mid('left', i)} x2={100} y2={mid('right', k - 1)} stroke={COLORS[i]} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
            {drag && (
              <line
                x1={drag.from.side === 'left' ? 0 : 100}
                y1={mid(drag.from.side, drag.from.i)}
                x2={drag.over != null ? (drag.from.side === 'left' ? 100 : 0) : drag.x}
                y2={drag.over != null ? mid(drag.from.side === 'left' ? 'right' : 'left', drag.over) : drag.y}
                stroke="#3B2F24" strokeWidth={5} strokeLinecap="round" strokeDasharray="10 8" vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        </div>
        {column('right')}
      </div>
      {showSubmit && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={press}
            className={`h-14 sm:h-16 px-6 rounded-xl bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40 ${!full || sameWrong ? 'opacity-60' : ''}`}
          >
            {busy ? '⏳' : '확인'}
          </button>
          {links.some((k) => k > 0) && (
            <button type="button" disabled={disabled} onClick={() => { setMine(empty()); setPicked(null); setWhy(null) }} className="h-14 sm:h-16 px-4 rounded-xl border-2 border-line bg-white text-lg sm:text-xl disabled:opacity-40">
              모두 지우기
            </button>
          )}
          {why && <p role="status" className="basis-full text-lg sm:text-xl font-bold text-wrong break-keep">{why}</p>}
        </div>
      )}
    </div>
  )
}
