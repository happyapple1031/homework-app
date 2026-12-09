// 📒 학생 "내 기록": 이 반에서 내 번호로 푼 과제 모아 보기
//  - 과제 화면 번호 옆 [📒 내 기록]을 누르면 아무것도 넣지 않고 바로 열려요 (026 SQL: 이 태블릿이 잡은 내 자리로)
//    과제가 열려 있을 때만 (수업 중, 선생님이 보고 있을 때). 화면 사이로 넘기는 값: { seat, code, no }
//  - (숨겨 둔 기능) 비밀 숫자 카드의 QR: /record#c=반&n=번호&p=비밀 숫자 (024·025 SQL)
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { ensureStudentSession } from '../../lib/studentSession'
import { friendly } from '../../lib/errors'
import type { RecordItem, RecordReview } from '../../lib/record'
import StudentRecord from '../../components/StudentRecord'

type Fail = { ok: false; reason: 'no_room' | 'no_pin' | 'locked' | 'wrong'; wait_sec?: number }
type Ok = { ok: true; class_name: string; no: number; items: RecordItem[] }
type FromTask = { seat: string; code: string; no: number }

function cardFailText(f: Fail): string {
  if (f.reason === 'locked') return `너무 많이 틀렸어요. ${Math.max(1, Math.ceil((f.wait_sec ?? 600) / 60))}분 뒤에 다시 해 봐요.`
  return '이 카드로는 열 수 없어요. 과제 화면의 [📒 내 기록]을 눌러요.'
}

// 카드 QR: #c=반&n=번호&p=비밀 숫자
function readCard(): { classId: string; no: number; pin: string } | null {
  const h = new URLSearchParams(window.location.hash.slice(1))
  const c = h.get('c') ?? '', n = h.get('n') ?? '', p = h.get('p') ?? ''
  return /^[0-9a-f-]{36}$/i.test(c) && /^\d{1,2}$/.test(n) && /^\d{4}$/.test(p) ? { classId: c, no: Number(n), pin: p } : null
}

export default function RecordPage() {
  const nav = useNavigate()
  const task = (useLocation().state ?? null) as FromTask | null
  const card = useRef(readCard()).current
  const [data, setData] = useState<Ok | null>(null)
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false) // 개발 모드에서 두 번 불려도 한 번만

  useEffect(() => {
    if (started.current) return
    started.current = true
    ;(async () => {
      try {
        await ensureStudentSession()
        if (task?.seat) {
          const { data, error } = await supabase.rpc('my_record_seat', { p_seat: task.seat })
          if (error) throw error
          setData(data as Ok)
        } else if (card) {
          window.history.replaceState(null, '', '/record') // 주소창에서 비밀 숫자를 지워요
          const { data, error } = await supabase.rpc('my_record_class', { p_class: card.classId, p_no: card.no, p_pin: card.pin })
          if (error) throw error
          const r = data as Ok | Fail
          if (r.ok) setData(r)
          else setError(cardFailText(r))
        } else {
          setError('과제 화면에서 번호 옆 [📒 내 기록]을 눌러요.')
        }
      } catch (e) {
        const msg = friendly(e)
        setError(msg === '이 과제는 끝났어요.' ? '과제가 열려 있을 때만 볼 수 있어요.' : msg)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadReview(assignmentId: string): Promise<RecordReview[]> {
    if (task?.seat) {
      const { data, error } = await supabase.rpc('my_record_review_seat', { p_seat: task.seat, p_assignment: assignmentId })
      if (error) throw error
      return (data ?? []) as RecordReview[]
    }
    const { data, error } = await supabase.rpc('my_record_review_class', { p_class: card!.classId, p_no: card!.no, p_pin: card!.pin, p_assignment: assignmentId })
    if (error) throw error
    const r = data as { ok: true; items: RecordReview[] } | Fail
    if (!r.ok) throw new Error(cardFailText(r))
    return r.items
  }

  const back = () => (task ? nav(`/s/${task.code}/${task.no}`) : nav('/join'))
  const backLabel = task ? '← 문제로 돌아가기' : '← 처음으로'

  if (!data) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-5 p-6 text-center">
        <div className="text-6xl" aria-hidden="true">📒</div>
        <h1 className="text-4xl font-bold">내 기록</h1>
        {error ? <p className="max-w-md text-2xl font-bold text-wrong" role="alert">{error}</p> : <p className="text-2xl text-ink-soft">불러오는 중...</p>}
        <button onClick={back} className="rounded-2xl border-2 border-line bg-white px-6 py-3 text-xl font-bold">{backLabel}</button>
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6 pb-24 flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <button onClick={back} className="rounded-xl border-2 border-line bg-white px-4 py-2 text-lg font-bold">{backLabel}</button>
        <h1 className="mr-auto text-3xl sm:text-4xl font-bold break-keep">📒 내 기록</h1>
        <span className="rounded-full bg-accent px-4 py-2 text-xl font-bold text-white">{data.class_name} · {data.no}번</span>
      </header>
      <StudentRecord items={data.items} loadReview={loadReview} />
    </main>
  )
}
