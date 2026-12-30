import { useEffect, useRef, useState } from 'react'
import { friendly } from '../lib/errors'
import { downscale } from '../lib/image'
import { cropSheet, sheetUrl, uploadPromptImage } from '../lib/sheet'

// 학생에게 보일 문제: 글 + (있으면) 그림. 과제 만들기·정답 고치기에서 같이 써요 (019 SQL)
//  - 그림은 문제지 사진에서 네모로 잘라 넣거나(✂️), 사진을 따로 골라 넣어요
export default function PromptFields({ text, image, sheetPages, onChange, auto = false }: {
  text: string
  image: string | null
  sheetPages: string[]
  auto?: boolean // AI 위치로 저절로 자른 그림이면 "확인해 주세요"
  onChange: (patch: { prompt?: string; promptImage?: string | null }) => void
}) {
  const [cropping, setCropping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function pickFile(file: File) {
    setBusy(true)
    setError(null)
    try {
      onChange({ promptImage: await uploadPromptImage(await downscale(file, 1600, 0.88)) })
    } catch (e) {
      setError(friendly(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-sky-light/40 p-3">
      <label className="flex flex-col gap-1">
        <span className="text-sm text-ink-soft">
          학생에게 보일 문제 (선택 · 태블릿으로 풀 때 답 칸 바로 위에 보여요. 종이로 풀면 비워 둬요)
        </span>
        <textarea
          value={text}
          onChange={(e) => onChange({ prompt: e.target.value })}
          rows={2}
          placeholder="예: 23 × 4 = ?"
          className="rounded-xl border border-line bg-white px-3 py-2"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {image ? (
          <>
            <img src={sheetUrl(image)} alt="문제 그림" className="max-h-32 rounded-lg border border-line-soft bg-white" />
            <div className="flex flex-col items-start gap-1.5">
              {auto && <span className="text-sm font-bold">🤖 AI가 저절로 자른 그림이에요. 문제가 잘렸거나 다른 문제가 섞였으면 다시 잘라 주세요.</span>}
              <span className="flex flex-wrap items-center gap-3">
                {sheetPages.length > 0 && (
                  <button type="button" onClick={() => setCropping(true)} disabled={busy} className="rounded-xl border border-dashed border-accent bg-white px-3 py-1.5 text-sm font-bold text-accent">
                    ✂️ 다시 자르기
                  </button>
                )}
                <button type="button" onClick={() => onChange({ promptImage: null })} className="text-sm text-ink-soft underline">그림 빼기</button>
              </span>
            </div>
          </>
        ) : (
          <>
            {sheetPages.length > 0 ? (
              <button type="button" onClick={() => setCropping(true)} disabled={busy} className="rounded-xl border border-dashed border-accent bg-white px-3 py-1.5 text-sm font-bold text-accent">
                ✂️ 문제지에서 잘라 넣기
              </button>
            ) : (
              // 기능이 있다는 걸 알 수 있게 짧게 흐리게만 보여 줘요. 까닭은 목록 위에 한 번만 적어요 (문제마다 같은 글이 늘어나지 않게)
              <button
                type="button"
                disabled
                className="cursor-not-allowed rounded-xl border border-dashed border-line bg-white px-3 py-1.5 text-sm text-ink-soft opacity-70"
                title="문제지 사진을 먼저 넣으면 여기서 잘라 넣을 수 있어요"
                aria-label="잘라 넣기 (문제지 사진을 먼저 넣어야 해요)"
              >
                ✂️ 잘라 넣기
              </button>
            )}
            <label className={`rounded-xl border border-dashed border-line bg-white px-3 py-1.5 text-sm text-accent ${busy ? 'opacity-50' : 'cursor-pointer'}`}>
              {busy ? '올리는 중...' : '🖼 그림 사진 넣기'}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) pickFile(f)
                }}
              />
            </label>
            <span className="text-sm text-ink-soft">그림·도형·표가 있는 문제만 넣어요</span>
          </>
        )}
      </div>
      {error && <p className="text-sm font-bold text-wrong">{error}</p>}
      {cropping && (
        <CropDialog
          pages={sheetPages}
          onClose={() => setCropping(false)}
          onDone={(path) => {
            setCropping(false)
            onChange({ promptImage: path })
          }}
        />
      )}
    </div>
  )
}

type Rect = { x: number; y: number; w: number; h: number }

// 문제지 사진 위에 손가락·마우스로 네모를 그려서 그 부분만 잘라요
export function CropDialog({ pages, names, title = '✂️ 이 문제 부분을 네모로 그려요', onClose, onDone }: { pages: string[]; names?: string[]; title?: string; onClose: () => void; onDone: (path: string) => void }) {
  const [page, setPage] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null) // 화면 위 비율(0~1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  // 처음엔 한 쪽 전체가 화면에 들어오게 (12/9: 가로 화면에서 절반만 보이고, 태블릿은 문제지가 폭을 다 채워
  // 손가락을 대면 네모만 그려져서 아래 문제로 내려가기 어려웠어요). [🔍 크게 보기]를 누르면 폭에 맞춰 크게
  const [big, setBig] = useState(false)
  const areaRef = useRef<HTMLDivElement>(null)
  const [areaH, setAreaH] = useState(0)
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setAreaH(el.clientHeight - 12)) // 아래 여백(pb-3) 빼고
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const rel = (e: React.PointerEvent) => {
    const r = imgRef.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  function down(e: React.PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = rel(e)
    setRect({ ...start.current, w: 0, h: 0 })
  }
  function move(e: React.PointerEvent) {
    if (!start.current) return
    const p = rel(e)
    const s = start.current
    setRect({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) })
  }
  function up() {
    start.current = null
  }

  const okRect = rect && rect.w > 0.02 && rect.h > 0.01

  async function confirm() {
    if (!okRect || !imgRef.current) return
    setBusy(true)
    setError(null)
    try {
      const img = imgRef.current
      const W = img.naturalWidth
      const H = img.naturalHeight
      const blob = await cropSheet(pages[page], { x: rect.x * W, y: rect.y * H, w: rect.w * W, h: rect.h * H })
      onDone(await uploadPromptImage(blob))
    } catch (e) {
      setError(friendly(e))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink/90" role="dialog" aria-modal="true" aria-label="문제지에서 잘라 넣기">
      <div className="flex flex-wrap items-center gap-2 p-3 text-white">
        <b className="mr-auto text-lg">{title}</b>
        {pages.length > 1 &&
          pages.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setPage(i)
                setRect(null)
              }}
              className={`rounded-xl px-3 py-1.5 font-bold ${page === i ? 'bg-white text-ink' : 'bg-white/15'}`}
            >
              {names?.[i] ?? `${i + 1}쪽`}
            </button>
          ))}
        <button type="button" onClick={() => setBig(!big)} aria-pressed={big} className="rounded-xl bg-white/15 px-3 py-1.5">
          {big ? '📄 한 쪽 전체 보기' : '🔍 크게 보기'}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className="rounded-xl bg-white/15 px-3 py-1.5">취소</button>
        <button type="button" onClick={confirm} disabled={!okRect || busy} className="rounded-xl bg-accent px-4 py-1.5 font-bold text-white disabled:opacity-40">
          {busy ? '넣는 중...' : '이 부분 넣기'}
        </button>
      </div>
      {error && <p className="px-3 pb-2 font-bold text-help">{error}</p>}
      {big && <p className="px-3 pb-2 text-sm text-white/80">태블릿에서는 문제지 <b>양옆 빈 곳</b>을 손가락으로 끌어 위아래로 움직여요.</p>}
      <div ref={areaRef} className="flex-1 min-h-0 overflow-auto px-3 pb-3">
        {/* 폭 제한은 감싸는 상자에 둬요. 그림에 두면 넓은 화면에서 상자만 넓어져 네모가 실제 자르는 곳보다 크게 그려졌어요 (12/8) */}
        {/* 크게 볼 때는 양옆에 손가락으로 끌어 내릴 빈 곳(48px씩)을 남겨요 */}
        <div className="relative mx-auto w-fit select-none touch-none" style={{ maxWidth: big ? 'min(calc(100% - 96px), 1100px)' : 'min(100%, 1100px)' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <img ref={imgRef} crossOrigin="anonymous" src={sheetUrl(pages[page])} alt={names?.[page] ?? `문제지 ${page + 1}쪽`} draggable={false} className="block h-auto w-auto max-w-full bg-white" style={!big && areaH > 100 ? { maxHeight: areaH } : undefined} />
          {rect && (
            <div
              className="pointer-events-none absolute border-4 border-help bg-help/15"
              style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
