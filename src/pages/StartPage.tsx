import { Navigate, useNavigate } from 'react-router-dom'

// 첫 화면: 학생인지 선생님인지 골라요.
// 한 번 "학생"을 고른 기기는 다음부터 바로 방 코드 화면(/join)으로 가요. (방 코드 화면의 [← 처음으로]로 다시 고를 수 있어요)
// 📺 크게 띄우기의 QR 코드는 /s/방코드 로 바로 들어가서 이 화면을 거치지 않아요.

const ROLE_KEY = 'homework.role'

export function rememberStudent(on: boolean) {
  try {
    if (on) localStorage.setItem(ROLE_KEY, 'student')
    else localStorage.removeItem(ROLE_KEY)
  } catch { /* 저장이 막힌 브라우저면 매번 고르면 돼요 */ }
}

function isRememberedStudent() {
  try {
    return localStorage.getItem(ROLE_KEY) === 'student'
  } catch {
    return false
  }
}

const CARD =
  'w-full flex flex-col items-center gap-2 rounded-2xl border-4 px-6 py-7 sm:py-9 short:py-4 short:flex-row short:justify-center short:gap-4 active:translate-y-0.5'

export default function StartPage() {
  const nav = useNavigate()
  if (isRememberedStudent()) return <Navigate to="/join" replace />

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center gap-6 p-4 sm:p-6 short:gap-3">
      <div className="text-6xl leading-none short:hidden" aria-hidden="true">🐥</div>
      <h1 className="text-4xl sm:text-5xl font-bold text-center short:text-3xl">누구인가요?</h1>

      <div className="w-full max-w-md flex flex-col gap-4 short:max-w-2xl short:flex-row">
        <button
          onClick={() => {
            rememberStudent(true)
            nav('/join')
          }}
          className={`${CARD} border-accent bg-white`}
        >
          <span className="text-6xl leading-none short:text-5xl" aria-hidden="true">🧒</span>
          <span className="text-4xl font-bold short:text-3xl">학생이에요</span>
          <span className="text-lg text-ink-soft short:hidden">방 코드를 넣고 문제를 풀어요</span>
        </button>

        <button onClick={() => nav('/teacher')} className={`${CARD} border-line bg-sky-light`}>
          <span className="text-6xl leading-none short:text-5xl" aria-hidden="true">👩‍🏫</span>
          <span className="text-4xl font-bold short:text-3xl">선생님이에요</span>
          <span className="text-lg text-ink-soft short:hidden">구글로 로그인해요</span>
        </button>
      </div>
    </main>
  )
}
