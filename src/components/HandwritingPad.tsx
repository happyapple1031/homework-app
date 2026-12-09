import { useEffect, useRef, useState } from 'react'
import { canvasToBlob } from '../lib/image'
import { sheetUrl } from '../lib/sheet'

type Stroke = { x: number; y: number }[]

const BTN = 'flex-1 rounded-2xl text-lg sm:text-2xl font-bold py-4 sm:py-5 short:py-2 short:text-lg disabled:opacity-40'

// 서술형: 화면에 손가락이나 펜으로 직접 써서 내기. 흰 바탕 JPEG로 만들어 사진과 똑같이 채점해요.
// problem: 쓰는 동안 볼 문제. 문제 글·그림이 있으면 그것, 없으면 문제지 사진 전체 (2026-12-09 선생님 요청)
export type PadProblem = { position: number; text?: string | null; image?: string | null; sheet?: string[] }

export default function HandwritingPad(props: { onClose: () => void; onSubmit: (blob: Blob) => Promise<void>; problem?: PadProblem }) {
  const { onClose, onSubmit, problem } = props
  const pText = problem?.text?.trim() || ''
  const pImages = problem?.image ? [problem.image] : pText ? [] : problem?.sheet ?? []
  const hasProblem = !!pText || pImages.length > 0
  const [big, setBig] = useState(false) // 문제 크게 보기
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokes = useRef<Stroke[]>([])
  const current = useRef<Stroke | null>(null)
  const [count, setCount] = useState(0) // 획 수 (버튼 켜고 끄기용)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 캔버스를 화면 크기에 맞추고 다시 그리기
  function redraw() {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.strokeStyle = '#111'
    ctx.lineWidth = 4
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const s of strokes.current) {
      ctx.beginPath()
      s.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
      if (s.length === 1) ctx.lineTo(s[0].x + 0.1, s[0].y)
      ctx.stroke()
    }
  }

  useEffect(() => {
    const c = canvasRef.current!
    const fit = () => {
      const r = c.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      c.width = Math.round(r.width * dpr)
      c.height = Math.round(r.height * dpr)
      redraw()
    }
    fit()
    // 문제 사진이 늦게 뜨거나 화면을 돌려 칸 크기가 바뀌어도 맞춰요
    const ro = new ResizeObserver(fit)
    ro.observe(c)
    return () => ro.disconnect()
  }, [])

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  // 손바닥·손등이 닿아도 선이 그어지지 않게 (2026-12-02)
  //  1) 한 번에 한 손가락(펜)만 그려요. 다른 곳이 닿아도 무시
  //  2) 닿은 면이 넓으면(손바닥) 무시
  //  3) 펜을 한 번이라도 쓰면, 그 뒤로는 손 터치를 모두 무시
  //  4) 그리는 중에 더 위쪽에 새 터치가 오면: 지금 획이 손바닥이었다고 보고 지우고, 위쪽 터치로 바꿔요
  //     (글씨 쓰는 손가락·펜 끝은 손바닥보다 위에 있어요)
  const activeId = useRef<number | null>(null)
  const penSeen = useRef(false)
  const PALM_PX = 40

  const isPalm = (e: React.PointerEvent) => e.pointerType === 'touch' && Math.max(e.width || 0, e.height || 0) > PALM_PX

  function dropCurrent() {
    if (current.current) {
      const i = strokes.current.lastIndexOf(current.current)
      if (i >= 0) strokes.current.splice(i, 1)
    }
    current.current = null
    activeId.current = null
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    activeId.current = e.pointerId
    current.current = [point(e)]
    strokes.current.push(current.current)
    redraw()
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (busy) return
    if (e.pointerType === 'pen') {
      penSeen.current = true
      if (activeId.current !== null) dropCurrent() // 손이 먼저 닿아 생긴 획은 지워요
      start(e)
      return
    }
    if (e.pointerType === 'touch' && penSeen.current) return
    if (isPalm(e)) return
    if (activeId.current !== null) {
      const last = current.current?.[current.current.length - 1]
      if (e.pointerType === 'touch' && last && point(e).y < last.y - 20) {
        dropCurrent()
        start(e)
      }
      return
    }
    start(e)
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerId !== activeId.current || !current.current) return
    if (isPalm(e)) {
      dropCurrent()
      redraw()
      return
    }
    current.current.push(point(e))
    redraw()
  }
  function up(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerId !== activeId.current) return
    current.current = null
    activeId.current = null
    setCount(strokes.current.length)
  }
  // 기기가 "손바닥이었어요"라고 취소를 보내면 그 획은 지워요
  function cancel(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerId !== activeId.current) return
    dropCurrent()
    setCount(strokes.current.length)
    redraw()
  }

  function undo() {
    strokes.current.pop()
    setCount(strokes.current.length)
    redraw()
  }
  function clear() {
    strokes.current = []
    setCount(0)
    redraw()
  }

  async function submit() {
    const c = canvasRef.current
    if (!c || strokes.current.length === 0) return
    setBusy(true)
    setError(null)
    try {
      // 글씨가 있는 부분만 잘라서 (여백 조금) 보내요
      const all = strokes.current.flat()
      const pad = 24
      const minX = Math.max(0, Math.min(...all.map((p) => p.x)) - pad)
      const minY = Math.max(0, Math.min(...all.map((p) => p.y)) - pad)
      const maxX = Math.min(c.clientWidth, Math.max(...all.map((p) => p.x)) + pad)
      const maxY = Math.min(c.clientHeight, Math.max(...all.map((p) => p.y)) + pad)
      const dpr = window.devicePixelRatio || 1
      const w = (maxX - minX) * dpr
      const h = (maxY - minY) * dpr
      const scale = Math.min(1, 1600 / Math.max(w, h))
      const out = document.createElement('canvas')
      out.width = Math.max(1, Math.round(w * scale))
      out.height = Math.max(1, Math.round(h * scale))
      const ctx = out.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, out.width, out.height)
      ctx.drawImage(c, minX * dpr, minY * dpr, w, h, 0, 0, out.width, out.height)
      await onSubmit(await canvasToBlob(out, 0.85))
    } catch (e) {
      setError(String((e as Error)?.message ?? e))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-ink/90 flex flex-col">
      <div className="flex items-center justify-between gap-4 p-4 short:py-2 text-white">
        <p className="text-lg sm:text-2xl short:text-base font-bold">✏️ 아래 흰 칸에 답을 써요</p>
        <button onClick={onClose} disabled={busy} className="shrink-0 rounded-xl bg-white/15 px-4 sm:px-5 py-2 sm:py-3 text-lg sm:text-xl">닫기</button>
      </div>

      {/* 세로 화면: 위에 문제 · 아래 쓰는 칸 / 가로 화면: 왼쪽 문제 · 오른쪽 쓰는 칸 */}
      <div className="flex-1 min-h-0 px-4 flex flex-col gap-3 landscape:flex-row">
        {hasProblem && (
          <section
            className="shrink-0 h-[28dvh] landscape:h-auto landscape:w-[38%] flex flex-col overflow-hidden rounded-2xl bg-sky-light"
            aria-label={`${problem!.position}번 문제`}
          >
            <div className="flex items-center gap-2 px-3 py-1.5">
              <b className="mr-auto text-base sm:text-lg text-ink">
                {problem?.image || pText ? `📄 ${problem!.position}번 문제` : `📄 문제지에서 ${problem!.position}번을 찾아요`}
              </b>
              {pImages.length > 0 && (
                <button type="button" onClick={() => setBig(true)} className="rounded-xl border border-line bg-white px-3 py-1 text-base font-bold text-ink">
                  🔍 크게
                </button>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-auto px-3 pb-3 flex flex-col gap-2">
              {pText && <p className="whitespace-pre-wrap break-keep text-lg sm:text-xl font-bold leading-relaxed text-ink">{pText}</p>}
              {/* 문제 그림 한 장은 칸 안에 통째로, 문제지 여러 쪽은 넓게 펴서 위아래로 넘겨 봐요 */}
              {problem?.image ? (
                <img
                  src={sheetUrl(problem.image)}
                  alt={`${problem.position}번 문제 그림`}
                  className="block flex-1 min-h-0 w-full object-contain object-left-top"
                />
              ) : (
                pImages.map((src, i) => (
                  <img key={src} src={sheetUrl(src)} alt={`문제지 ${i + 1}쪽`} className="block w-full h-auto rounded-lg bg-white" />
                ))
              )}
            </div>
          </section>
        )}
        <div className="flex-1 min-h-0 min-w-0">
          <canvas
            ref={canvasRef}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={cancel}
            className="block w-full h-full rounded-2xl bg-white touch-none cursor-crosshair"
          />
        </div>
      </div>

      {big && (
        <div className="fixed inset-0 z-50 flex flex-col bg-ink/95" role="dialog" aria-modal="true" aria-label="문제 크게 보기">
          <div className="flex justify-end p-3">
            <button type="button" onClick={() => setBig(false)} className="h-11 rounded-xl bg-white px-5 text-lg font-bold text-ink">닫기</button>
          </div>
          <div className="flex-1 overflow-auto p-3 flex flex-col items-center gap-3">
            {pImages.map((src, i) => (
              <img key={src} src={sheetUrl(src)} alt={`문제 ${i + 1}`} className="max-w-full rounded-lg bg-white" />
            ))}
          </div>
        </div>
      )}

      {error && <p className="px-4 pt-2 text-xl font-bold text-help">{error}</p>}

      <div className="flex gap-2 sm:gap-3 p-3 sm:p-4 short:py-2">
        <button onClick={undo} disabled={busy || count === 0} className={`${BTN} bg-white text-ink`}>
          ↶ 한 획<span className="hidden sm:inline"> 지우기</span>
        </button>
        <button onClick={clear} disabled={busy || count === 0} className={`${BTN} bg-white text-ink`}>
          🧽 모두<span className="hidden sm:inline"> 지우기</span>
        </button>
        <button onClick={submit} disabled={busy || count === 0} className={`${BTN} bg-accent text-white`}>
          {busy ? '보내는 중...' : '제출'}
        </button>
      </div>
    </div>
  )
}
