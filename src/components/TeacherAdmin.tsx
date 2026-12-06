import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { ask } from '../lib/dialog'

type TeacherRow = { email: string; is_admin: boolean; created_at: string }
type RequestRow = { email: string; note: string | null; requested_at: string }

// 교사 넣고 빼기. 관리자에게만 보여요 (관리자가 아니거나 008 SQL을 안 했으면 아무것도 안 그려요)
export default function TeacherAdmin() {
  const [isAdmin, setIsAdmin] = useState(false)
  const [teachers, setTeachers] = useState<TeacherRow[]>([])
  const [requests, setRequests] = useState<RequestRow[]>([])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function load() {
    const [t, r] = await Promise.all([supabase.rpc('list_teachers'), supabase.rpc('list_teacher_requests')])
    if (!t.error) setTeachers(t.data as TeacherRow[])
    if (!r.error) setRequests(r.data as RequestRow[])
  }

  async function answer(r: RequestRow, allow: boolean) {
    if (!allow && !(await ask(`${r.email} 선생님의 등록 요청을 거절할까요?\n(나중에 다시 요청할 수 있어요)`, { ok: '거절', danger: true }))) return
    setError(null)
    setNotice(null)
    const { error } = await supabase.rpc('answer_teacher_request', { p_email: r.email, p_allow: allow })
    if (error) return setError(friendly(error))
    if (allow) setNotice(`${r.email} 선생님을 허용했어요. 그 선생님이 새로고침하면 들어올 수 있어요.`)
    load()
  }

  useEffect(() => {
    supabase.rpc('is_admin').then(({ data }) => {
      if (data === true) {
        setIsAdmin(true)
        load()
      }
    })
  }, [])

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    setBusy(true)
    setError(null)
    setNotice(null)
    const { error } = await supabase.rpc('add_teacher', { p_email: email })
    setBusy(false)
    if (error) return setError(friendly(error))
    setNotice(`${email.trim()} 선생님을 넣었어요. 이제 이 구글 계정으로 교사 화면에 들어올 수 있어요.`)
    setEmail('')
    load()
  }

  async function remove(t: TeacherRow) {
    if (!(await ask(`${t.email} 선생님을 뺄까요?\n\n이 계정은 교사 화면에 더 들어올 수 없어요.\n그 선생님이 만든 반·과제·기록은 지워지지 않고, 다시 넣으면 그대로 보여요.`, { ok: '빼기', danger: true }))) return
    setError(null)
    setNotice(null)
    const { error } = await supabase.rpc('remove_teacher', { p_email: t.email })
    if (error) return setError(friendly(error))
    load()
  }

  if (!isAdmin) return null

  return (
    <details open={requests.length > 0} className={`rounded-2xl bg-white border p-5 ${requests.length ? 'border-help' : 'border-line-soft'}`}>
      <summary className="cursor-pointer text-lg font-bold">
        👩‍🏫 교사 관리 <span className="text-sm font-normal text-ink-soft">· {teachers.length}명 · 관리자만 보여요</span>
        {requests.length > 0 && (
          <span className="ml-2 rounded-full bg-help px-3 py-1 text-sm text-ink">🙋 등록 요청 {requests.length}건</span>
        )}
      </summary>

      <div className="mt-4 flex flex-col gap-4">
        <p className="text-sm text-ink-soft">
          여기 넣은 구글 계정만 교사 화면에 들어올 수 있어요. 선생님마다 자기 반과 과제만 보여요.
        </p>

        {requests.length > 0 && (
          <div className="rounded-xl bg-sky-light/60 p-3">
            <p className="font-bold mb-1">🙋 등록 요청</p>
            <ul className="divide-y divide-sky-light">
              {requests.map((r) => (
                <li key={r.email} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
                  <div className="flex-1 min-w-[200px]">
                    <div className="break-all font-medium">{r.email}</div>
                    <div className="text-sm text-ink-soft">
                      {r.note ? `${r.note} · ` : ''}
                      {new Date(r.requested_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                    </div>
                  </div>
                  <button onClick={() => answer(r, true)} className="rounded-xl bg-accent text-white px-4 py-2 font-bold">허용</button>
                  <button onClick={() => answer(r, false)} className="rounded-xl px-3 py-2 text-sm text-ink-soft hover:text-wrong hover:bg-wrong-bg">거절</button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <ul className="divide-y divide-sky-light">
          {teachers.map((t) => (
            <li key={t.email} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="flex-1 min-w-0 break-all">{t.email}</span>
              {t.is_admin ? (
                <span className="text-sm rounded-full bg-sky px-3 py-1">관리자</span>
              ) : (
                <button onClick={() => remove(t)} className="rounded-xl px-2 py-1 text-sm text-ink-soft hover:text-wrong hover:bg-wrong-bg">
                  빼기
                </button>
              )}
            </li>
          ))}
        </ul>

        <form onSubmit={add} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 flex-1 min-w-[220px]">
            <span className="text-sm text-ink-soft">넣을 선생님의 구글 이메일</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="예: teacher@school.kr"
              autoComplete="off"
              className="rounded-xl border border-line px-3 py-2 bg-white"
            />
          </label>
          <button disabled={busy || !email.trim()} className="rounded-xl bg-accent text-white px-4 py-2 font-bold disabled:opacity-40">
            {busy ? '넣는 중...' : '교사 넣기'}
          </button>
        </form>

        {notice && <p className="text-sm text-accent font-bold">{notice}</p>}
        {error && <p className="text-sm text-wrong">{error}</p>}
      </div>
    </details>
  )
}
