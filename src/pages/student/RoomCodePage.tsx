import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { rememberStudent } from '../StartPage'
import { supabase } from '../../lib/supabase'
import { ensureStudentSession } from '../../lib/studentSession'
import { friendly } from '../../lib/errors'

// 숫자판 버튼 크기: 휴대폰 세로 80px · 태블릿 96px · 휴대폰 가로 64px
const KEY = 'w-20 h-20 sm:w-24 sm:h-24 short:w-16 short:h-16 rounded-2xl'

export default function RoomCodePage() {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nav = useNavigate()

  const press = (d: string) => {
    setError(null)
    setCode((c) => (c.length < 4 ? c + d : c))
  }

  async function start() {
    setBusy(true)
    setError(null)
    try {
      await ensureStudentSession()
      const { error } = await supabase.rpc('get_room', { p_code: code })
      if (error) throw error
      nav(`/s/${code}`)
    } catch (e) {
      setError(friendly(e))
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center gap-6 p-4 sm:p-6 short:gap-2 short:p-3">
      {/* 휴대폰 가로(높이가 낮음)에서는 코드 칸과 숫자판을 옆으로 나란히 */}
      <div className="flex flex-col items-center gap-6 short:flex-row short:gap-10">
        <div className="flex flex-col items-center gap-4 short:gap-2">
          <div className="text-6xl leading-none short:hidden" aria-hidden="true">🐥</div>
          <h1 className="text-4xl sm:text-5xl font-bold short:text-3xl">방 코드를 눌러요</h1>

          <div className="flex gap-3" aria-label="방 코드">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="w-16 h-20 sm:w-20 sm:h-24 short:w-14 short:h-16 rounded-2xl bg-white border-4 border-line flex items-center justify-center text-4xl sm:text-5xl font-bold"
              >
                {code[i] ?? ''}
              </div>
            ))}
          </div>

          <p className="min-h-8 text-xl font-bold text-wrong text-center short:text-base short:min-h-6" role="alert">{error}</p>
        </div>

        <div className="grid grid-cols-3 gap-3 sm:gap-4 short:gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button key={d} onClick={() => press(d)} className={`${KEY} bg-sky-light text-3xl sm:text-4xl font-bold active:bg-sky`}>
              {d}
            </button>
          ))}
          <button onClick={() => { setCode(''); setError(null) }} className={`${KEY} bg-white border-2 border-line text-xl sm:text-2xl text-ink-soft`}>
            지우기
          </button>
          <button onClick={() => press('0')} className={`${KEY} bg-sky-light text-3xl sm:text-4xl font-bold active:bg-sky`}>
            0
          </button>
          <button onClick={start} disabled={code.length < 4 || busy} className={`${KEY} bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40`}>
            {busy ? '...' : '시작'}
          </button>
        </div>
      </div>
      {/* 📒 내 기록: 비밀 숫자로 지금까지 푼 과제 모아 보기 (024) */}
      {/* 숫자판 높이를 바꾸지 않게 위 오른쪽 구석에 (태블릿 가로에서도 스크롤 없이) */}
      <button onClick={() => nav('/record')} className="fixed top-3 right-3 rounded-xl border-2 border-accent bg-white px-3 py-1.5 text-base sm:text-lg font-bold text-accent">
        📒 내 기록 보기
      </button>
      {/* 첫 화면(학생/선생님 고르기)으로: 이 기기의 "학생" 기억을 지우고 다시 골라요 */}
      <button
        onClick={() => {
          rememberStudent(false)
          nav('/')
        }}
        className="fixed top-3 left-3 rounded-xl border border-line bg-white px-3 py-1.5 text-base font-bold text-ink-soft"
      >
        ← 처음으로
      </button>
    </main>
  )
}
