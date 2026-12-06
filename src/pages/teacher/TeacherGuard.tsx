import { Suspense, useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabase'
import { friendly } from '../../lib/errors'

type State = 'loading' | 'out' | 'notTeacher' | 'ok'

// 교사 화면 문지기: 구글 로그인 + 허용 목록(teachers)에 있는 이메일만 통과
export default function TeacherGuard() {
  const [state, setState] = useState<State>('loading')
  const [session, setSession] = useState<Session | null>(null)

  useEffect(() => {
    let alive = true
    async function check(s: Session | null) {
      setSession(s)
      if (!s || s.user.is_anonymous) return alive && setState('out')
      const { data } = await supabase.rpc('is_teacher')
      if (alive) setState(data ? 'ok' : 'notTeacher')
    }
    supabase.auth.getSession().then(({ data }) => check(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      // 콜백 안에서 바로 supabase를 부르면 멈출 수 있어서 한 박자 뒤에
      setTimeout(() => check(s), 0)
    })
    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [])

  const login = () =>
    supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/teacher` },
    })

  const logout = () => supabase.auth.signOut()

  // ← 이전으로: 앱 안에서 온 곳이 있으면 거기로, 주소로 바로 들어왔으면 교사 홈으로
  const nav = useNavigate()
  const location = useLocation()
  const atHome = location.pathname.replace(/\/+$/, '') === '/teacher'
  const goBack = () => {
    if (location.key !== 'default' && window.history.length > 1) nav(-1)
    else nav('/teacher')
  }

  if (state === 'loading') {
    return <main className="min-h-dvh flex items-center justify-center text-xl">확인하는 중...</main>
  }

  if (state === 'out') {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-6 p-6">
        <h1 className="text-3xl font-bold">선생님 화면</h1>
        <p className="text-ink-soft">구글 계정으로 로그인해 주세요.</p>
        <button onClick={login} className="rounded-xl bg-white border-2 border-line px-6 py-3 text-lg font-bold flex items-center gap-3">
          <span className="text-2xl">G</span> 구글로 로그인
        </button>
        <p className="max-w-sm text-center text-sm text-ink-soft">
          처음 오신 선생님도 구글로 로그인하면 <b>교사 등록 요청</b>을 보낼 수 있어요. 관리자 선생님이 허용하면 바로 쓸 수 있어요.
        </p>
        <BackToStudent />
      </main>
    )
  }

  if (state === 'notTeacher') {
    return <NotTeacher email={session?.user.email ?? ''} onLogout={logout} />
  }

  return (
    <div className="min-h-dvh">
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 py-3 bg-white border-b border-line-soft">
        <div className="flex min-w-0 items-center gap-3">
          {!atHome && (
            <button
              onClick={goBack}
              className="shrink-0 rounded-xl border border-line bg-white px-3 py-1.5 font-bold"
              title="이전 화면으로 돌아가요"
            >
              ← 이전으로
            </button>
          )}
          <Link to="/teacher" className="font-display text-xl whitespace-nowrap">🐥 과제 진행 현황</Link>
        </div>
        <div className="flex items-center gap-4 text-sm text-ink-soft min-w-0">
          <span className="hidden sm:inline truncate">{session?.user.email}</span>
          <button onClick={logout} className="underline">로그아웃</button>
        </div>
      </header>
      <Suspense fallback={<main className="p-8">불러오는 중...</main>}>
        <Outlet />
      </Suspense>
    </div>
  )
}

// 등록되지 않은 구글 계정: 관리자에게 교사 등록을 요청할 수 있어요
function NotTeacher({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [status, setStatus] = useState<'loading' | 'none' | 'pending' | 'unavailable'>('loading')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.rpc('my_teacher_request').then(({ data, error }) => {
      if (error) return setStatus('unavailable') // 008 SQL을 아직 안 했을 때
      if (data === 'teacher') return window.location.reload()
      setStatus(data === 'pending' ? 'pending' : 'none')
    })
  }, [])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.rpc('request_teacher', { p_note: note })
    setBusy(false)
    if (error) return setError(friendly(error))
    setStatus('pending')
  }

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-bold">등록되지 않은 계정이에요</h1>
      <p className="text-ink-soft">
        <b className="break-all">{email}</b> 계정은 아직 교사로 등록되어 있지 않아요.
      </p>

      {status === 'none' && (
        <form onSubmit={send} className="w-full max-w-sm flex flex-col gap-3 rounded-2xl bg-white border border-line-soft p-5 text-left">
          <label className="flex flex-col gap-1">
            <span className="text-sm text-ink-soft">관리자 선생님이 알아볼 수 있게 적어 주세요 (선택)</span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={100}
              placeholder="예: 3학년 1반 김선생"
              className="rounded-xl border border-line px-3 py-2 bg-white"
            />
          </label>
          <button disabled={busy} className="rounded-xl bg-accent text-white px-6 py-3 font-bold disabled:opacity-40">
            {busy ? '보내는 중...' : '🙋 교사 등록 요청하기'}
          </button>
          {error && <p className="text-sm text-wrong">{error}</p>}
        </form>
      )}

      {status === 'pending' && (
        <div className="max-w-sm rounded-2xl bg-sky-light p-5">
          <p className="font-bold">✉️ 등록 요청을 보냈어요</p>
          <p className="mt-1 text-sm text-ink-soft">관리자 선생님이 허용하면 들어올 수 있어요. 허용된 뒤 새로고침해 주세요.</p>
          <button onClick={() => window.location.reload()} className="mt-3 rounded-xl border border-line bg-white px-4 py-2 text-sm font-bold">
            ↻ 새로고침
          </button>
        </div>
      )}

      {status === 'unavailable' && <p className="text-sm text-ink-soft">관리자 선생님께 등록을 부탁해 주세요.</p>}

      <button onClick={onLogout} className="text-ink-soft underline">다른 계정으로 로그인</button>
      <BackToStudent />
    </main>
  )
}

// 학생이 첫 화면에서 "선생님이에요"를 잘못 눌렀을 때 돌아가는 큰 버튼 (학생/선생님 고르기 화면으로)
function BackToStudent() {
  return (
    <Link
      to="/"
      replace
      className="mt-4 rounded-2xl border-2 border-line bg-sky-light px-8 py-4 text-xl font-bold active:bg-sky"
    >
      ← 처음 화면으로 돌아가기
    </Link>
  )
}
