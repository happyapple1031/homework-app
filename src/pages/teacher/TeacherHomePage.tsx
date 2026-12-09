import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { friendly } from '../../lib/errors'
import { SubjectChip } from '../../components/Subject'
import TeacherAdmin from '../../components/TeacherAdmin'
import { ask, askText } from '../../lib/dialog'
import { removeUnusedPromptImages, removeUnusedSheetFiles } from '../../lib/sheet'
import { classNos, formatNos, toClassFields } from '../../lib/studentNos'
import StudentNosPicker from '../../components/StudentNosPicker'
import ClassStudentsDialog from '../../components/ClassStudentsDialog'

type ClassRow = { id: string; name: string; student_count: number; student_nos?: number[] | null; created_at: string }

// 번호가 1번부터 이어지면 student_nos 없이 저장해요 (020 SQL 전에도 반을 만들 수 있게)
function classPayload(nos: number[], hadList: boolean) {
  const f = toClassFields(nos)
  return f.student_nos || hadList ? f : { student_count: f.student_count }
}
type AssignmentRow = { id: string; class_id: string; title: string; room_code: string; is_open: boolean; created_at: string; subject?: string | null; mode?: string | null }

// 과제에 딸린 파일 지우기 (가능한 만큼). 실패해도 과제는 지울 수 있게, 문제가 있으면 false를 돌려줘요
async function cleanupFiles(assignmentId: string): Promise<boolean> {
  try {
    await deleteAssignmentFiles(assignmentId)
    return true
  } catch (e) {
    console.warn('사진 파일 정리 실패', e)
    return false
  }
}

// 과제 하나를 DB에서 지워요. 권한 때문에 아무것도 안 지워지면(0줄) 오류로 알려요
async function deleteAssignmentRow(id: string) {
  const { data, error } = await supabase.from('assignments').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('이 과제를 지울 권한이 없어요. 과제를 만든 교사 계정으로 다시 로그인해 주세요.')
}

// 과제에 딸린 파일 지우기: answer-photos/과제ID/… 전부 + 이 과제의 해설 사진
async function deleteAssignmentFiles(assignmentId: string) {
  const photos = supabase.storage.from('answer-photos')
  const paths: string[] = []
  async function walk(prefix: string) {
    const { data, error } = await photos.list(prefix, { limit: 1000 })
    if (error) throw error
    for (const item of data ?? []) {
      const p = `${prefix}/${item.name}`
      if (item.id) paths.push(p) // 파일
      else await walk(p) // 폴더
    }
  }
  await walk(assignmentId)
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await photos.remove(paths.slice(i, i + 100))
    if (error) throw error
  }

  const { data: keys } = await supabase.from('answer_keys').select('explanation_image').eq('assignment_id', assignmentId)
  const images = (keys ?? []).map((k) => k.explanation_image as string | null).filter((p): p is string => !!p)
  if (images.length) {
    // [복사해서 새 과제]로 만든 다른 과제가 같은 해설 사진을 쓰고 있으면 남겨 둬요
    const { data: others } = await supabase
      .from('answer_keys')
      .select('explanation_image')
      .in('explanation_image', images)
      .neq('assignment_id', assignmentId)
    const stillUsed = new Set((others ?? []).map((k) => k.explanation_image as string))
    const removable = images.filter((p) => !stillUsed.has(p))
    if (removable.length) await supabase.storage.from('explanations').remove(removable)
  }

  // 문제지 사진 (018 SQL 전이면 칸이 없어서 조용히 넘어가요)
  const { data: a } = await supabase.from('assignments').select('sheet_pages').eq('id', assignmentId).maybeSingle()
  const pages = (a?.sheet_pages as string[] | null | undefined) ?? []
  await removeUnusedSheetFiles(pages, assignmentId)

  // 문제마다 넣은 그림 (019 SQL 전이면 칸이 없어서 조용히 넘어가요)
  const { data: qs } = await supabase.from('questions').select('prompt_image').eq('assignment_id', assignmentId)
  const imgs = (qs ?? []).map((q) => q.prompt_image as string | null).filter((x): x is string => !!x)
  await removeUnusedPromptImages(imgs, assignmentId)
}

export default function TeacherHomePage() {
  const [classes, setClasses] = useState<ClassRow[]>([])
  const [assignments, setAssignments] = useState<AssignmentRow[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [newNos, setNewNos] = useState<number[]>(() => Array.from({ length: 25 }, (_, i) => i + 1))
  const [editNos, setEditNos] = useState<{ id: string; nos: number[]; error?: string } | null>(null) // 번호 고치는 중인 반
  const [error, setError] = useState<string | null>(null) // 반 만들기 칸 오류
  const [banner, setBanner] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null) // 지우기 결과 (화면 위에)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [studentsOf, setStudentsOf] = useState<ClassRow | null>(null) // 👤 학생별 기록을 연 반
  const [subjectFilter, setSubjectFilter] = useState<Record<string, string>>({}) // 반마다 골라 본 과목 ('' = 전체)

  async function load() {
    const [c, a] = await Promise.all([
      supabase.from('classes').select('*').order('created_at'),
      supabase.from('assignments').select('*').order('created_at', { ascending: false }),
    ])
    setClasses((c.data ?? []) as ClassRow[])
    setAssignments((a.data ?? []) as AssignmentRow[])
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  async function createClass(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (newNos.length === 0) return setError('우리 반 번호를 하나 이상 골라 주세요.')
    const { error } = await supabase.from('classes').insert({ name: name.trim(), ...classPayload(newNos, false) })
    if (error) return setError(nosError(error))
    setName('')
    load()
  }

  // 020 SQL 전이면 번호 목록 칸이 없어요
  function nosError(e: unknown) {
    const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e)
    return /student_nos/.test(m) ? '번호 목록을 저장하려면 Supabase에서 020 SQL을 먼저 실행해야 해요.' : friendly(e)
  }

  async function saveNos(c: ClassRow) {
    if (!editNos) return
    if (editNos.nos.length === 0) return setEditNos({ ...editNos, error: '우리 반 번호를 하나 이상 골라 주세요.' })
    const { data, error } = await supabase.from('classes').update(classPayload(editNos.nos, !!c.student_nos?.length)).eq('id', c.id).select('id')
    if (error) return setEditNos({ ...editNos, error: nosError(error) })
    if (!data || data.length === 0) return setEditNos({ ...editNos, error: '이 반을 고칠 권한이 없어요.' })
    setEditNos(null)
    setBanner({ tone: 'ok', text: `'${c.name}' 번호를 고쳤어요: ${formatNos(editNos.nos)}번 (${editNos.nos.length}명). 이미 지난 과제의 기록은 그대로 남아요.` })
    load()
  }

  // 과제 지우기: 학생 사진·해설 사진을 먼저 지우고, 과제를 지우면 기록·자리·문제는 함께 지워져요
  async function removeAssignment(a: AssignmentRow) {
    if (!(await ask(`'${a.title}' 과제를 지울까요?\n\n학생 기록, 답안 사진, 해설 사진이 모두 지워지고 되돌릴 수 없어요.\n필요하면 먼저 현황판에서 엑셀로 내려받아 두세요.`, { ok: '지우기', danger: true }))) return
    setBanner(null)
    setDeleting(a.id)
    try {
      const filesOk = await cleanupFiles(a.id)
      await deleteAssignmentRow(a.id)
      await load()
      setBanner(
        filesOk
          ? { tone: 'ok', text: `'${a.title}' 과제를 지웠어요.` }
          : { tone: 'warn', text: `'${a.title}' 과제를 지웠어요. 다만 답안 사진 일부는 지우지 못했어요 (학생에게는 보이지 않아요).` },
      )
    } catch (e) {
      setBanner({ tone: 'error', text: `'${a.title}' 과제를 지우지 못했어요: ${friendly(e)}` })
    } finally {
      setDeleting(null)
    }
  }

  // 반 지우기: 그 반의 과제(기록·사진 포함)도 모두 지워져요
  async function removeClass(c: ClassRow) {
    const list = assignments.filter((a) => a.class_id === c.id)
    const msg = list.length
      ? `'${c.name}' 반을 지울까요?\n\n이 반의 과제 ${list.length}개와 학생 기록, 답안 사진이 모두 지워지고 되돌릴 수 없어요.\n필요하면 먼저 각 과제 현황판에서 엑셀로 내려받아 두세요.`
      : `'${c.name}' 반을 지울까요?`
    if (!(await ask(msg, { ok: '지우기', danger: true }))) return
    if (list.length && (await askText(`정말 지우려면 반 이름 '${c.name}'을(를) 그대로 적어 주세요.`, { ok: '반 지우기', danger: true, placeholder: c.name }))?.trim() !== c.name) {
      setBanner({ tone: 'warn', text: '반 이름이 달라서 지우지 않았어요.' })
      return
    }
    setBanner(null)
    setDeleting(c.id)
    try {
      let filesOk = true
      for (const a of list) filesOk = (await cleanupFiles(a.id)) && filesOk
      const { data, error } = await supabase.from('classes').delete().eq('id', c.id).select('id')
      if (error) throw error
      if (!data || data.length === 0) throw new Error('이 반을 지울 권한이 없어요.')
      await load()
      setBanner(
        filesOk
          ? { tone: 'ok', text: `'${c.name}' 반을 지웠어요.` }
          : { tone: 'warn', text: `'${c.name}' 반을 지웠어요. 다만 답안 사진 일부는 지우지 못했어요.` },
      )
    } catch (e) {
      setBanner({ tone: 'error', text: `'${c.name}' 반을 지우지 못했어요: ${friendly(e)}` })
    } finally {
      setDeleting(null)
    }
  }

  if (loading) return <main className="p-8">불러오는 중...</main>

  const row = (a: AssignmentRow) => (
    <li key={a.id} className="flex items-center gap-2">
      {/* 휴대폰에서는 제목이 한 줄, 코드·상태가 그 아래 줄 */}
      <Link to={`/teacher/assignment/${a.id}`} className="flex-1 min-w-0 flex flex-wrap items-center gap-x-4 gap-y-1 py-3 hover:bg-sky-light/50 rounded-xl px-2">
        <span className="basis-full sm:basis-auto sm:flex-1 flex items-center gap-2 text-lg font-bold break-keep">
          <SubjectChip subject={a.subject} />
          {a.mode === 'exam' && <span className="shrink-0 rounded-full bg-ink px-2.5 py-0.5 text-sm font-bold text-white">시험</span>}
          {a.title}
        </span>
        <span className="text-ink-soft whitespace-nowrap">코드 <b className="text-ink tabular-nums tracking-wider">{a.room_code}</b></span>
        <span className={`text-sm rounded-full px-3 py-1 ${a.is_open ? 'bg-sky text-ink' : 'bg-sky-light text-ink-soft'}`}>
          {a.is_open ? '● 진행 중' : '마감'}
        </span>
        <span className="text-sm text-ink-soft whitespace-nowrap sm:w-20 sm:text-right">{new Date(a.created_at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}</span>
      </Link>
      <button
        onClick={() => removeAssignment(a)}
        disabled={deleting === a.id}
        className="shrink-0 rounded-xl px-2 py-1 text-sm text-ink-soft hover:text-wrong hover:bg-wrong-bg disabled:opacity-40"
        aria-label={`${a.title} 지우기`}
        title="과제 지우기"
      >
        {deleting === a.id ? '지우는 중...' : '🗑 지우기'}
      </button>
    </li>
  )

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6 flex flex-col gap-6 sm:gap-8">
      <h1 className="text-3xl font-bold">내 반과 과제</h1>

      {banner && (
        <div
          role={banner.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3 font-bold ${
            banner.tone === 'ok' ? 'border-accent/40 bg-ok-bg' : banner.tone === 'warn' ? 'border-help bg-help/15' : 'border-wrong bg-wrong-bg text-wrong'
          }`}
        >
          <span className="flex-1">{banner.tone === 'ok' ? '✅' : '⚠️'} {banner.text}</span>
          <button onClick={() => setBanner(null)} className="shrink-0 text-sm font-normal underline">닫기</button>
        </div>
      )}

      {classes.map((c) => {
        const all = assignments.filter((a) => a.class_id === c.id)
        // 과목이 2가지 이상 섞였으면 과목별로 골라 볼 수 있어요
        const subjects = [...new Set(all.map((a) => a.subject?.trim()).filter((x): x is string => !!x))].sort()
        const pickedSubject = subjects.includes(subjectFilter[c.id] ?? '') ? subjectFilter[c.id] : ''
        const list = pickedSubject ? all.filter((a) => a.subject?.trim() === pickedSubject) : all
        const openList = list.filter((a) => a.is_open)
        const closedList = list.filter((a) => !a.is_open)
        return (
          <section key={c.id} className="rounded-2xl bg-white border border-line-soft p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-bold">
                {c.name} <span className="text-base font-normal text-ink-soft">· {formatNos(classNos(c))}번 ({classNos(c).length}명)</span>
              </h2>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                <button
                  onClick={() => setStudentsOf(c)}
                  className="rounded-xl px-2 py-1 text-sm font-bold text-ink hover:bg-sky-light"
                  title="번호를 누르면 그 학생이 푼 과제를 모아 봐요"
                >
                  👤 학생별 기록
                </button>
                <button
                  onClick={() => setEditNos(editNos?.id === c.id ? null : { id: c.id, nos: classNos(c) })}
                  className="rounded-xl px-2 py-1 text-sm text-ink-soft hover:bg-sky-light"
                  title="전학 오고 갈 때 번호를 고쳐요"
                >
                  🔢 번호 고치기
                </button>
                <button
                  onClick={() => removeClass(c)}
                  disabled={deleting === c.id}
                  className="rounded-xl px-2 py-1 text-sm text-ink-soft hover:text-wrong hover:bg-wrong-bg disabled:opacity-40"
                  title="반 지우기 (이 반의 과제도 모두 지워져요)"
                >
                  {deleting === c.id ? '지우는 중...' : '🗑 반 지우기'}
                </button>
                <Link to={`/teacher/class/${c.id}/new`} className="rounded-xl bg-accent text-white px-4 py-2 font-bold">
                  + 새 과제
                </Link>
              </div>
            </div>
            {editNos?.id === c.id && (
              <div className="rounded-2xl bg-sky-light p-4 flex flex-col gap-3">
                <p className="font-bold">'{c.name}' 학생 번호 고치기</p>
                <p className="text-sm text-ink-soft">새로 만드는 과제부터 바뀐 번호로 보여요. 이미 답을 낸 학생의 지난 기록은 번호를 빼도 그대로 남아요.</p>
                <StudentNosPicker value={editNos.nos} onChange={(nos) => setEditNos({ id: c.id, nos })} />
                {editNos.error && <p className="text-wrong font-bold" role="alert">{editNos.error}</p>}
                <div className="flex gap-2 justify-end">
                  <button onClick={() => setEditNos(null)} className="rounded-xl border-2 border-line bg-white px-4 py-2">취소</button>
                  <button onClick={() => saveNos(c)} className="rounded-xl bg-accent text-white px-4 py-2 font-bold">번호 저장</button>
                </div>
              </div>
            )}
            {subjects.length >= 2 && (
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={`${c.name} 과목`}>
                {['', ...subjects].map((sj) => (
                  <button
                    key={sj || 'all'}
                    role="tab"
                    aria-selected={pickedSubject === sj}
                    onClick={() => setSubjectFilter((f) => ({ ...f, [c.id]: sj }))}
                    className={`rounded-full px-3 py-1 text-sm font-bold ${pickedSubject === sj ? 'bg-ink text-white' : 'bg-sky-light text-ink'}`}
                  >
                    {sj || '전체'}
                  </button>
                ))}
              </div>
            )}
            {list.length === 0 ? (
              <p className="text-ink-soft">아직 과제가 없어요.</p>
            ) : (
              <>
                {openList.length > 0 ? (
                  <ul className="divide-y divide-sky-light">{openList.map(row)}</ul>
                ) : (
                  <p className="text-ink-soft">진행 중인 과제가 없어요.</p>
                )}
                {closedList.length > 0 && (
                  <details className="rounded-xl bg-sky-light/40 px-3 py-2">
                    <summary className="cursor-pointer text-ink-soft font-medium py-1">마감한 과제 {closedList.length}개 보기</summary>
                    <ul className="divide-y divide-sky-light mt-1">{closedList.map(row)}</ul>
                  </details>
                )}
              </>
            )}
          </section>
        )
      })}

      {/* 반이 이미 있으면 가끔 쓰는 칸이라 접어 둬요 */}
      <details open={classes.length === 0} className="group rounded-2xl bg-white border border-line-soft p-5 open:bg-sky-light open:border-transparent">
        <summary className="cursor-pointer list-none text-lg font-bold group-open:mb-3">
          {classes.length === 0 ? '먼저 반을 만들어요' : '+ 반 추가'}
        </summary>
        <form onSubmit={createClass} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            <span className="text-sm text-ink-soft">반 이름</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 3학년 2반" required className="max-w-xs rounded-xl border border-line px-3 py-2 bg-white" />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-sm text-ink-soft">학생 번호 (중간에 없는 번호는 꺼요)</span>
            <StudentNosPicker value={newNos} onChange={setNewNos} />
          </div>
          <button className="self-start rounded-xl bg-accent text-white px-4 py-2 font-bold">반 만들기</button>
        </form>
        <p className="mt-2 text-sm text-ink-soft">학생 이름은 저장하지 않아요. 번호만 써요.</p>
        {error && <p className="mt-2 text-wrong">{error}</p>}
      </details>

      <TeacherAdmin />

      {studentsOf && (
        <ClassStudentsDialog classId={studentsOf.id} className={studentsOf.name} nos={classNos(studentsOf)} onClose={() => setStudentsOf(null)} />
      )}
    </main>
  )
}
