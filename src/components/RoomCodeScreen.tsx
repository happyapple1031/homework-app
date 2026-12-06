import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

// 📺 크게 띄우기: TV·칠판 화면용. 방 코드 + 학생 주소 + QR (태블릿 카메라로 찍으면 바로 번호 고르기 화면)
export default function RoomCodeScreen({ code, title, onClose }: { code: string; title: string; onClose: () => void }) {
  const base = window.location.origin
  const joinUrl = `${base}/s/${code}`
  const [qr, setQr] = useState<string | null>(null)

  useEffect(() => {
    QRCode.toDataURL(joinUrl, { width: 520, margin: 1, color: { dark: '#3b2a1a', light: '#ffffff' } }).then(setQr).catch(() => setQr(null))
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    document.documentElement.requestFullscreen?.().catch(() => {})
    return () => {
      window.removeEventListener('keydown', onKey)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [joinUrl, onClose])

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-bg p-6 text-center" role="dialog" aria-modal="true" aria-label="방 코드 크게 보기">
      <button onClick={onClose} className="absolute right-4 top-4 rounded-xl border border-line bg-white px-4 py-2 text-lg">닫기 ✕</button>
      <p className="text-3xl font-bold text-ink-soft break-keep">✏️ {title}</p>
      <div className="flex flex-wrap items-center justify-center gap-10">
        <div>
          <p className="text-3xl text-ink-soft">방 코드</p>
          <p className="font-display text-[min(22vw,12rem)] leading-none tracking-[0.15em] text-accent">{code}</p>
        </div>
        {qr && (
          <div className="rounded-2xl bg-white p-4 shadow-md">
            <img src={qr} alt={`${code}번 방으로 바로 들어가는 QR 코드`} className="h-[min(40vh,320px)] w-[min(40vh,320px)]" />
            <p className="mt-2 text-lg text-ink-soft">📷 카메라로 찍으면 바로 들어가요</p>
          </div>
        )}
      </div>
      <p className="text-2xl text-ink-soft">
        또는 <b className="text-ink">{base.replace(/^https?:\/\//, '')}</b> 에서 방 코드를 눌러요
      </p>
    </div>
  )
}
