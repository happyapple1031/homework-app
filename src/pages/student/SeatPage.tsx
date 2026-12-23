import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { ensureStudentSession } from '../../lib/studentSession'
import { friendly } from '../../lib/errors'
import { SubjectChip } from '../../components/Subject'
import { classNos } from '../../lib/studentNos'
import { isExam } from '../../lib/types'

// student_nos: 반 번호 목록 (020 SQL 전이면 없어서 1 ~ student_count)
type Room = { title: string; subject?: string | null; is_open: boolean; student_count: number; student_nos?: number[] | null; taken: number[] }

export default function SeatPage() {
  const { code = '' } = useParams()
  const nav = useNavigate()
  const [room, setRoom] = useState<Room | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [moveTo, setMoveTo] = useState<number | null>(null)
  // 이 태블릿을 다른 번호가 쓰고 있을 때: 두 번 물어보고 바꿔요 (step 1 → 2)
  const [change, setChange] = useState<{ from: number; to: number; step: 1 | 2 } | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<number | null>(null) // "N번 맞아요?" 확인 중인 번호

  async function loadRoom() {
    try {
      await ensureStudentSession()
      const { data, error } = await supabase.rpc('get_room', { p_code: code })
      if (error) throw error
      setRoom(data as Room)
    } catch (e) {
      setError(friendly(e))
    }
  }

  useEffect(() => {
    loadRoom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  async function pick(no: number) {
    setBusy(true)
    setError(null)
    setMoveTo(null)
    const { error } = await supabase.rpc('join_seat', { p_code: code, p_no: no })
    setBusy(false)
    if (!error) return nav(`/s/${code}/${no}`)
    if (error.message.startsWith('ALREADY_SEATED:')) {
      const from = Number(error.message.split(':')[1])
      setMoveTo(from)
      // 시험은 친구 답이 보일 수 있어서 선생님만 바꿔 줘요 (서버도 막아요)
      const { data } = await supabase.from('assignments').select('*').eq('room_code', code).maybeSingle()
      if (data && !isExam(data)) return setChange({ from, to: no, step: 1 })
      setError(`${friendly(error)} 번호를 바꾸려면 선생님께 말해 주세요.`)
      return
    }
    setError(friendly(error))
    loadRoom()
  }

  async function switchSeat(to: number) {
    setChange(null)
    setBusy(true)
    setError(null)
    const { error } = await supabase.rpc('switch_seat', { p_code: code, p_no: to })
    setBusy(false)
    if (!error) return nav(`/s/${code}/${to}`)
    setError(friendly(error))
    loadRoom()
  }

  if (!room) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-6 p-6">
        <p className="text-2xl">{error ?? '불러오는 중...'}</p>
        {error && <button onClick={() => nav('/join')} className="rounded-2xl bg-accent text-white text-2xl font-bold px-8 py-4">처음으로</button>}
      </main>
    )
  }

  const nums = classNos(room)

  return (
    <main className="min-h-dvh flex flex-col items-center gap-4 sm:gap-6 p-4 sm:p-6 short:gap-2 short:p-3">
      <button onClick={() => nav('/join')} className="self-start rounded-xl border border-line bg-white px-4 py-2 text-lg font-bold text-ink-soft" title="방 코드 넣는 화면으로">← 이전으로</button>
      <p className="flex flex-wrap items-center justify-center gap-2 text-xl sm:text-2xl text-ink-soft text-center short:text-lg">
        <SubjectChip subject={room.subject} big />
        {room.title}
      </p>
      <h1 className="text-4xl sm:text-5xl font-bold short:text-3xl">🙋 내 번호를 눌러요</h1>
      {!room.is_open && <p className="text-2xl font-bold text-wrong">이 과제는 끝났어요.</p>}
      <p className="min-h-8 text-xl font-bold text-wrong text-center short:min-h-0" role="alert">{error}</p>
      {moveTo && (
        <button onClick={() => nav(`/s/${code}/${moveTo}`)} className="rounded-2xl bg-accent text-white text-2xl font-bold px-8 py-4">
          {moveTo}번으로 돌아가기
        </button>
      )}

      {/* 휴대폰 세로 5칸(56px) · 태블릿 5칸(96px) · 휴대폰 가로 8칸(64px) */}
      <div className="grid grid-cols-5 gap-3 sm:gap-4 short:grid-cols-8 short:gap-2">
        {nums.map((n) => {
          const taken = room.taken.includes(n)
          return (
            <button
              key={n}
              disabled={taken || busy}
              onClick={() => setAsk(n)}
              className="w-14 h-14 text-2xl sm:w-24 sm:h-24 sm:text-4xl short:w-16 short:h-16 short:text-3xl rounded-2xl bg-sky-light font-bold active:bg-sky disabled:bg-white disabled:text-ink-soft/40 disabled:border-2 disabled:border-dashed disabled:border-line flex flex-col items-center justify-center"
            >
              {n}
              {taken && <span className="text-sm sm:text-sm font-normal leading-none">사용 중</span>}
            </button>
          )
        })}
      </div>

      {/* 다른 친구 번호를 잘못 누르지 않게 한 번 더 물어봐요 */}
      {ask != null && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 flex flex-col gap-5 text-center">
            <p className="font-display text-7xl text-accent">{ask}</p>
            <p className="text-2xl font-bold">내 번호가 {ask}번 맞아요?</p>
            <div className="flex gap-3">
              <button onClick={() => setAsk(null)} className="flex-1 rounded-2xl border-2 border-line py-4 text-2xl">아니요</button>
              <button
                onClick={() => {
                  const n = ask
                  setAsk(null)
                  pick(n)
                }}
                disabled={busy}
                className="flex-1 rounded-2xl bg-accent py-4 text-2xl font-bold text-white"
              >
                네, 맞아요
              </button>
            </div>
          </div>
        </div>
      )}
      {change && (
        <ChangeDialog
          key={change.step}
          {...change}
          onNo={() => setChange(null)}
          onYes={() => (change.step === 1 ? setChange({ ...change, step: 2 }) : switchSeat(change.to))}
        />
      )}
    </main>
  )
}

/** "번호를 바꿀까요?" 두 번 묻기. 같은 자리를 빠르게 두 번 눌러 지나치지 않게, 두 번째 [네]는 잠깐 뒤에 켜져요 */
function ChangeDialog({ from, to, step, onNo, onYes }: { from: number; to: number; step: 1 | 2; onNo: () => void; onYes: () => void }) {
  const [ready, setReady] = useState(step === 1)
  useEffect(() => {
    if (ready) return
    const t = window.setTimeout(() => setReady(true), 1000)
    return () => window.clearTimeout(t)
  }, [ready])
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="번호 바꾸기 확인">
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl bg-white p-6 text-center break-keep">
        <p className="flex items-center justify-center gap-4 font-display text-6xl short:text-4xl">
          <span className="text-ink-soft">{from}</span>
          <span className="text-4xl text-ink-soft" aria-hidden="true">→</span>
          <span className="text-accent">{to}</span>
        </p>
        {step === 1 ? (
          <>
            <p className="text-2xl font-bold">이 태블릿은 지금 {from}번이 쓰고 있어요. {to}번으로 바꿀까요?</p>
            <p className="text-lg text-ink-soft">{from}번이 낸 답은 지워지지 않아요.</p>
          </>
        ) : (
          <>
            <p className="text-2xl font-bold">정말 {to}번이 맞아요?</p>
            <p className="text-lg text-ink-soft">친구 번호로 들어가면 안 돼요. 바꾸면 선생님 화면에도 {to}번으로 보여요.</p>
          </>
        )}
        <div className="flex gap-3">
          <button onClick={onNo} className="flex-1 rounded-2xl border-2 border-line py-4 text-2xl">아니요</button>
          <button onClick={onYes} disabled={!ready} className="flex-1 rounded-2xl bg-accent py-4 text-2xl font-bold text-white disabled:opacity-40">
            {step === 1 ? '네, 바꿔요' : `네, ${to}번이에요`}
          </button>
        </div>
      </div>
    </div>
  )
}
