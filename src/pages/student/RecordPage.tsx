// 📒 학생 "내 기록" (024 SQL): 우리 반 방 코드 + 내 번호 + 비밀 숫자 4자리 → 지금까지 푼 과제 모아 보기
//  - 과제 화면의 [📒 내 기록]으로 오면 방 코드·번호가 채워져 있어서 비밀 숫자만 넣어요 (/record?code=1234&no=5)
//  - 비밀 숫자는 이 화면에만 잠깐 기억해요 (저장하지 않아요). 5번 틀리면 10분 동안 잠겨요
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { ensureStudentSession } from '../../lib/studentSession'
import { friendly } from '../../lib/errors'
import type { RecordItem, RecordReview } from '../../lib/record'
import StudentRecord from '../../components/StudentRecord'

type Fail = { ok: false; reason: 'no_room' | 'no_pin' | 'locked' | 'wrong'; left?: number; wait_sec?: number }
type Ok = { ok: true; class_name: string; no: number; items: RecordItem[] }

function failText(f: Fail): string {
  if (f.reason === 'no_room') return '그런 방 코드가 없어요. 우리 반 과제의 방 코드를 넣어요.'
  if (f.reason === 'no_pin') return '아직 비밀 숫자가 없어요. 선생님께 받아요.'
  if (f.reason === 'locked') return `너무 많이 틀렸어요. ${Math.max(1, Math.ceil((f.wait_sec ?? 600) / 60))}분 뒤에 다시 해 봐요.`
  return `비밀 숫자가 달라요. ${f.left ?? 0}번 더 해 볼 수 있어요.`
}

const INPUT = 'h-16 w-full rounded-2xl border-4 border-line bg-white px-4 text-center text-4xl font-bold tracking-[0.3em] tabular-nums'

export default function RecordPage() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const fixed = /^\d{4}$/.test(params.get('code') ?? '') && Number(params.get('no')) > 0 // 과제 화면에서 왔어요
  const [code, setCode] = useState(params.get('code') ?? '')
  const [no, setNo] = useState(params.get('no') ?? '')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<Ok | null>(null)
  const [editing, setEditing] = useState(!fixed)

  const ready = /^\d{4}$/.test(code) && Number(no) >= 1 && Number(no) <= 99 && /^\d{4}$/.test(pin)

  async function open(e: React.FormEvent) {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      await ensureStudentSession()
      const { data, error } = await supabase.rpc('my_record', { p_code: code, p_no: Number(no), p_pin: pin })
      if (error) throw error
      const r = data as Ok | Fail
      if (!r.ok) {
        setError(failText(r))
        setPin('')
      } else setData(r)
    } catch (err) {
      setError(friendly(err))
    } finally {
      setBusy(false)
    }
  }

  async function loadReview(assignmentId: string): Promise<RecordReview[]> {
    const { data, error } = await supabase.rpc('my_record_review', { p_code: code, p_no: Number(no), p_pin: pin, p_assignment: assignmentId })
    if (error) throw error
    const r = data as { ok: true; items: RecordReview[] } | Fail
    if (!r.ok) throw new Error(failText(r))
    return r.items
  }

  function leave() {
    setData(null)
    setPin('')
    nav(fixed ? `/s/${code}/${no}` : '/join')
  }

  if (data) {
    return (
      <main className="mx-auto max-w-4xl p-4 sm:p-6 pb-24 flex flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-3xl sm:text-4xl font-bold break-keep">📒 내 기록</h1>
          <span className="rounded-full bg-accent px-4 py-2 text-xl font-bold text-white">{data.class_name} · {data.no}번</span>
          <button onClick={leave} className="rounded-xl border-2 border-line bg-white px-4 py-2 text-lg font-bold">나가기</button>
        </header>
        <StudentRecord items={data.items} loadReview={loadReview} />
      </main>
    )
  }

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center gap-6 p-4 sm:p-6">
      <button onClick={() => nav(fixed ? `/s/${code}/${no}` : '/join')} className="fixed top-3 left-3 rounded-xl border border-line bg-white px-3 py-1.5 text-base font-bold text-ink-soft">
        ← 이전으로
      </button>
      <div className="text-6xl leading-none" aria-hidden="true">📒</div>
      <h1 className="text-4xl sm:text-5xl font-bold">내 기록 보기</h1>

      <form onSubmit={open} className="flex w-full max-w-sm flex-col gap-4">
        {editing ? (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-xl font-bold">우리 반 방 코드 (아무 과제나)</span>
              <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="off" className={INPUT} aria-label="방 코드" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xl font-bold">내 번호</span>
              <input value={no} onChange={(e) => setNo(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" autoComplete="off" className={INPUT} aria-label="내 번호" />
            </label>
          </>
        ) : (
          <p className="flex items-center justify-center gap-3 text-2xl font-bold">
            <span className="rounded-full bg-accent px-4 py-1.5 text-white">{no}번</span>
            <button type="button" onClick={() => setEditing(true)} className="text-base font-normal text-ink-soft underline">번호 바꾸기</button>
          </p>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-xl font-bold">🔑 비밀 숫자 4자리</span>
          <input
            value={pin}
            onChange={(e) => {
              setError(null)
              setPin(e.target.value.replace(/\D/g, '').slice(0, 4))
            }}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus={!editing}
            className={INPUT}
            aria-label="비밀 숫자"
          />
          <span className="text-base text-ink-soft">선생님께 받은 카드에 있어요. 친구에게 보여 주지 않아요.</span>
        </label>
        <p className="min-h-8 text-xl font-bold text-wrong text-center" role="alert">{error}</p>
        <button disabled={!ready || busy} className="h-16 rounded-2xl bg-accent text-2xl font-bold text-white disabled:opacity-40">
          {busy ? '여는 중...' : '내 기록 열기'}
        </button>
      </form>
    </main>
  )
}
