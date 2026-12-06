import { useEffect, useRef, useState } from 'react'
import Cropper from 'cropperjs'
import 'cropperjs/dist/cropper.css'
import { canvasToBlob, downscale } from '../lib/image'

const BTN = 'flex-1 rounded-2xl text-lg sm:text-2xl font-bold py-4 sm:py-5 short:py-2 short:text-lg disabled:opacity-40'

// 서술형 사진: 크롭(네모 틀) → 회전 → 다시 찍기/제출. 올리기 전에 크기를 줄여요.
export default function PhotoCapture(props: {
  file: File
  onRetake: (file: File) => void
  onClose: () => void
  onSubmit: (blob: Blob) => Promise<void>
}) {
  const { file, onRetake, onClose, onSubmit } = props
  const imgRef = useRef<HTMLImageElement>(null)
  const cropperRef = useRef<Cropper | null>(null)
  const retakeRef = useRef<HTMLInputElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 원본(1200만 화소 등)을 먼저 줄여서 태블릿이 버벅이지 않게
  useEffect(() => {
    let url: string | null = null
    let alive = true
    setSrc(null)
    downscale(file, 2000, 0.9)
      .then((blob) => {
        if (!alive) return
        url = URL.createObjectURL(blob)
        setSrc(url)
      })
      .catch((e) => setError(String(e.message ?? e)))
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file])

  useEffect(() => {
    if (!src || !imgRef.current) return
    const c = new Cropper(imgRef.current, {
      viewMode: 1,
      dragMode: 'none',
      autoCropArea: 0.85,
      background: false,
      checkOrientation: false,
      zoomable: false,
      movable: false,
      rotatable: true,
      guides: false,
      center: false,
      toggleDragModeOnDblclick: false,
    })
    cropperRef.current = c
    return () => {
      c.destroy()
      cropperRef.current = null
    }
  }, [src])

  async function submit() {
    const c = cropperRef.current
    if (!c) return
    setBusy(true)
    setError(null)
    try {
      const canvas = c.getCroppedCanvas({ maxWidth: 1600, maxHeight: 1600, fillColor: '#fff', imageSmoothingQuality: 'high' })
      const blob = await canvasToBlob(canvas, 0.8)
      await onSubmit(blob)
    } catch (e) {
      setError(String((e as Error)?.message ?? e))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-ink/90 flex flex-col">
      <div className="flex items-center justify-between gap-4 p-4 short:py-2 text-white">
        <p className="text-lg sm:text-2xl short:text-base font-bold">파란 동그라미를 끌어서 답 부분만 네모 안에 넣어요</p>
        <button onClick={onClose} disabled={busy} className="shrink-0 rounded-xl bg-white/15 px-4 sm:px-5 py-2 sm:py-3 text-lg sm:text-xl">닫기</button>
      </div>
      <p className="px-4 -mt-2 mb-2 text-base sm:text-lg text-sky short:hidden">이름 칸은 네모 밖으로 빼 주세요.</p>

      <div className="flex-1 min-h-0 px-4">
        {src ? (
          <img ref={imgRef} src={src} alt="찍은 답안" className="block max-w-full" />
        ) : (
          <p className="text-white text-2xl text-center mt-20">{error ?? '사진 준비 중...'}</p>
        )}
      </div>

      {error && src && <p className="px-4 pt-2 text-xl font-bold text-help">{error}</p>}

      <div className="flex gap-2 sm:gap-3 p-3 sm:p-4 short:py-2">
        <button
          onClick={() => cropperRef.current?.rotate(90)}
          disabled={busy || !src}
          className={`${BTN} bg-white text-ink`}
        >
          ↻ 돌리기
        </button>
        <button onClick={() => retakeRef.current?.click()} disabled={busy} className={`${BTN} bg-white text-ink`}>
          📷 다시<span className="hidden sm:inline"> 찍기</span>
        </button>
        <button onClick={submit} disabled={busy || !src} className={`${BTN} bg-accent text-white`}>
          {busy ? '보내는 중...' : '제출'}
        </button>
      </div>
      <input
        ref={retakeRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) onRetake(f)
        }}
      />
    </div>
  )
}
