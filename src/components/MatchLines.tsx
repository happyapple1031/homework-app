// 선 잇기 (학생 화면): 옆 줄의 카드를 손가락으로 끌거나, 하나씩 차례로 눌러서 이어요.
// 두 줄(왼쪽-오른쪽) 또는 세 줄(왼쪽-가운데-오른쪽, 12/31). 줄과 줄 사이마다 선을 그리는 자리(gap)가 하나씩 있어요.
import { Fragment, useRef, useState } from 'react'
import { CIRCLED9 } from '../lib/types'
import { encodeLinks, leftName, linksOf, midLinksOf, type Matching } from '../lib/matching'
import { sheetUrl } from '../lib/sheet'

type Spot = { c: number; i: number } // c번째 줄의 i번째 카드 (0부터)

// 짝마다 다른 색. 색만으로 구분하지 않게 ①②③ 번호도 양쪽 카드에 붙여요
const COLORS = ['#1F6FB2', '#B4530A', '#7A3E9D', '#2B7A4B', '#B02A5B', '#5B5F00', '#00707A', '#8A4B2A', '#4453B8', '#555555']
const MARKS = [...CIRCLED9, '⑩']
const LOOSE = '#7A6A58' // 왼쪽 카드와 아직 안 이어진 가운데-오른쪽 선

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
  const cols = matching.mid ? [left, matching.mid, right] : [left, right]
  const names = matching.mid ? ['왼쪽', '가운데', '오른쪽'] : ['왼쪽', '오른쪽']
  const last = cols.length - 1
  // links[사이][앞줄 카드] = 이은 뒷줄 카드(1부터), 0 = 아직. 오른쪽에는 짝이 없는 남는 카드가 있을 수 있어요
  const empty = () => cols.slice(0, last).map((c) => Array<number>(c.length).fill(0))
  const submitted = () => {
    const ends = linksOf(matching, answer)
    if (!ends) return null
    const mids = midLinksOf(matching, answer)
    if (!mids) return [ends]
    const second = Array<number>(cols[1].length).fill(0)
    mids.forEach((m, i) => (second[m - 1] = ends[i]))
    return [mids, second]
  }
  const encode = (ls: number[][]) => encodeLinks(ls[0]) + (ls[1] ? encodeLinks(ls[0].map((m) => ls[1][m - 1])) : '')
  const [mine, setMine] = useState<number[][] | null>(null) // 아직 안 고쳤으면 null → 낸 답을 보여 줘요
  const links = (solved ? null : mine) ?? submitted() ?? empty()
  const [picked, setPicked] = useState<Spot | null>(null) // 눌러서 고른 카드
  const [drag, setDrag] = useState<{ from: Spot; g: number; x: number; y: number; over: number | null } | null>(null)
  const gaps = useRef<(HTMLDivElement | null)[]>([])
  const start = useRef<{ x: number; y: number } | null>(null)
  const dragged = useRef(false) // 끌고 난 뒤 따라오는 click은 무시해요

  const connect = (a: Spot, b: Spot) => {
    const [l, r] = a.c < b.c ? [a, b] : [b, a]
    // 카드 한쪽에는 선 하나만: 전에 이은 선은 지워져요
    setMine(links.map((ls, g) => (g !== l.c ? ls : ls.map((k, i) => (i === l.i ? r.i + 1 : k === r.i + 1 ? 0 : k)))))
    setWhy(null)
    setPicked(null)
  }

  const tap = (s: Spot) => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    if (picked && Math.abs(picked.c - s.c) === 1) return connect(picked, s)
    setPicked(picked && picked.c === s.c && picked.i === s.i ? null : s)
  }

  // 손가락이 반대쪽 카드 근처에 있으면 그 카드 (선 자리의 반만 넘어가도 돼요)
  const at = (from: Spot, clientX: number, clientY: number) => {
    // 가운데 카드는 손가락이 간 쪽(왼쪽 사이·오른쪽 사이)으로 이어요
    const g = from.c === 0 ? 0 : from.c === last ? last - 1 : clientX < (gaps.current[from.c - 1]!.getBoundingClientRect().right + gaps.current[from.c]!.getBoundingClientRect().left) / 2 ? from.c - 1 : from.c
    const box = gaps.current[g]!.getBoundingClientRect()
    const x = (clientX - box.left) / box.width
    const y = (clientY - box.top) / box.height
    const near = from.c === g ? x > 0.6 : x < 0.4
    const rows = cols[from.c === g ? g + 1 : g].length
    const row = Math.floor(y * rows)
    return { g, x: x * 100, y: y * 100, over: near && row >= 0 && row < rows ? row : null }
  }

  /** 이 카드와 선으로 이어지는 왼쪽 카드 (없으면 -1). 색과 번호는 왼쪽 카드를 따라요 */
  const rootOf = (c: number, i: number): number => (c === 0 ? i : i < 0 ? -1 : rootOf(c - 1, links[c - 1].indexOf(i + 1)))
  const nameOf = (c: number, i: number) => (c === 0 ? leftName(matching, i) : cols[c][i])

  const card = (c: number, i: number) => {
    const prev = c > 0 ? links[c - 1].indexOf(i + 1) : -1
    const next = c < last ? links[c][i] - 1 : -1
    const linked = prev >= 0 || next >= 0
    const root = rootOf(c, i)
    const color = root >= 0 ? COLORS[root] : LOOSE
    const on = (picked?.c === c && picked.i === i) || (drag?.from.c === c && drag.from.i === i)
    const target = !!drag && drag.from.c !== c && (c === drag.g || c === drag.g + 1) && drag.over === i
    const image = c === 0 ? matching.left_images?.[i] : null
    const text = cols[c][i]
    const joined = [...(prev >= 0 ? [nameOf(c - 1, prev)] : []), ...(next >= 0 ? [nameOf(c + 1, next)] : [])]
    return (
      <div key={`${c}-${i}`} className="flex min-w-0 py-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={on}
          aria-label={`${names[c]} ${nameOf(c, i)}${linked ? `, ${joined.join(', ')}와 이어짐` : ''}`}
          onClick={() => tap({ c, i })}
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
            const from = { c, i }
            setPicked(null)
            setDrag({ from, ...at(from, e.clientX, e.clientY) })
          }}
          onPointerUp={(e) => {
            start.current = null
            if (!drag) return
            const { g, over } = at(drag.from, e.clientX, e.clientY)
            if (over != null) connect(drag.from, { c: c === g ? g + 1 : g, i: over })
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
          style={linked && !on && !target ? { borderColor: color } : undefined}
        >
          {/* 그림 카드와 세 줄(카드가 좁아요)은 번호를 그림 위에 겹쳐요. 옆에 두면 이을 때마다 그림이 작아져서 [확인] 자리가 움직여요 */}
          {linked && root >= 0 && <span aria-hidden="true" className={image || last > 1 ? `absolute left-1 top-1 rounded-full bg-white px-0.5 leading-none ${image ? '' : 'text-base sm:text-lg'}` : undefined} style={{ color }}>{MARKS[root]}</span>}
          <span className="flex min-w-0 flex-col items-center gap-1">
            {image && <img src={sheetUrl(image)} alt="" draggable={false} className="pointer-events-none block h-auto max-h-28 w-auto max-w-full rounded-md bg-white" />}
            {text && <span className={`min-w-0 break-keep [overflow-wrap:anywhere] ${image ? 'text-base sm:text-lg' : ''}`}>{text}</span>}
          </span>
        </button>
      </div>
    )
  }

  const middle = (c: number, i: number) => ((i + 0.5) / cols[c].length) * 100
  const column = (c: number) => (
    // 줄마다 높이가 같고 카드는 고르게 나눠져서, 개수가 달라도 선이 카드 가운데로 가요
    <div className="grid min-w-0" style={{ gridTemplateRows: `repeat(${cols[c].length}, 1fr)` }}>
      {cols[c].map((_, i) => card(c, i))}
    </div>
  )
  // g번째 사이의 선들
  const lines = (g: number) => {
    const d = drag?.g === g ? drag : null
    const fromFront = d?.from.c === g
    return (
      <div ref={(el) => { gaps.current[g] = el }} className="relative pointer-events-none">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 z-10 h-full w-full overflow-visible" aria-hidden="true">
          {links[g].map((k, i) => k > 0 && !(d && fromFront && d.from.i === i) && (
            <line key={i} x1={0} y1={middle(g, i)} x2={100} y2={middle(g + 1, k - 1)} stroke={rootOf(g, i) >= 0 ? COLORS[rootOf(g, i)] : LOOSE} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
          {d && (
            <line
              x1={fromFront ? 0 : 100}
              y1={middle(d.from.c, d.from.i)}
              x2={d.over != null ? (fromFront ? 100 : 0) : d.x}
              y2={d.over != null ? middle(fromFront ? g + 1 : g, d.over) : d.y}
              stroke="#3B2F24" strokeWidth={5} strokeLinecap="round" strokeDasharray="10 8" vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      </div>
    )
  }
  // 세 줄이면 글자가 긴 줄을 더 넓게 ("7×5=35"가 두 줄로 잘리지 않게)
  const wide = (c: number) => `minmax(0,${Math.min(8, Math.max(3, ...cols[c].map((s) => s.length), c === 0 && matching.left_images?.some(Boolean) ? 6 : 0))}fr)`
  const missing = links.flat().filter((k) => !k).length
  const full = missing === 0
  // 틀린 답을 그대로 또 내지 않게, 선을 바꿔야 낼 수 있어요
  const sameWrong = wrong && full && encode(links) === answer
  const [why, setWhy] = useState<string | null>(null) // [확인]을 눌렀는데 못 내는 까닭. 버튼을 말없이 꺼 두면 고장 난 것처럼 보여요 (12/30)
  const press = () => {
    if (!full && last > 1) return setWhy(`선이 ${missing}개 모자라요. 왼쪽, 가운데, 오른쪽을 모두 이어 주세요.`)
    if (!full) return setWhy(`아직 안 이은 카드가 ${missing}장 있어요. 왼쪽 카드를 모두 이어 주세요.`)
    if (sameWrong) return setWhy('방금 낸 답과 똑같아요. 선을 바꿔서 다시 내 보세요. 맞게 이은 것 같으면 선생님께 말해요.')
    setWhy(null)
    onSubmit(encode(links))
  }

  return (
    <div>
      {showSubmit && (
        <p className="mb-1 text-base sm:text-lg font-bold text-ink-soft break-keep">
          {picked ? (last > 1 ? '이을 카드를 바로 옆 줄에서 눌러요' : '이을 카드를 반대쪽에서 눌러요') : '손가락으로 끌어서 이어요 · 하나씩 눌러도 돼요'}
          {right.length > n && !picked && <span className="font-normal"> (오른쪽에 남는 카드가 있어요)</span>}
        </p>
      )}
      <div
        className={`grid ${last > 1 ? 'max-w-3xl' : 'max-w-xl'}`}
        style={{ gridTemplateColumns: last > 1 ? cols.map((_, c) => wide(c)).join(' clamp(2.25rem,10%,5.5rem) ') : 'minmax(0,1fr) clamp(4rem,18%,8rem) minmax(0,1fr)' }}
      >
        {cols.map((_, c) => (
          <Fragment key={c}>
            {column(c)}
            {c < last && lines(c)}
          </Fragment>
        ))}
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
          {links.flat().some((k) => k > 0) && (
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
