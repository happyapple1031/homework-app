import { fnErrorText } from '../../lib/fnError'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { friendly } from '../../lib/errors'
import { cellKey, deriveCells, emptyCell, type Cell, type EventRow } from '../../lib/derive'
import { TYPE_LABEL, answerText, sheetLabel, type Question } from '../../lib/types'
import WrongRateChart from '../../components/WrongRateChart'
import HelpPanel from '../../components/HelpPanel'
import { computeDurations, computeWaitInside, computeWaits, formatDuration, median } from '../../lib/timing'
import { exportEventLog, exportSummary } from '../../lib/exportCsv'
import { LogView, SummaryView } from '../../components/RecordViews'
import SummaryCards from '../../components/SummaryCards'
import SubmitStatus, { countStudent } from '../../components/SubmitStatus'
import StuckPanel, { useStuckMinutes } from '../../components/StuckPanel'
import { findStuck } from '../../lib/stuck'
import TopicStats from '../../components/TopicStats'
import EditKeysDialog from '../../components/EditKeysDialog'
import StudentPreview from '../../components/StudentPreview'
import SheetPagesDialog from '../../components/SheetPagesDialog'
import RoomCodeScreen from '../../components/RoomCodeScreen'
import { ask, tell } from '../../lib/dialog'
import { SubjectChip, SubjectPicker } from '../../components/Subject'
import { cleanSubject, isExam } from '../../lib/types'
import { useHelpAlert, useHelpSound } from '../../lib/helpAlert'
import { classNos, sortNos } from '../../lib/studentNos'

const VIEWS = [
  { id: 'board', label: '📊 수업 중' },
  { id: 'essay', label: '📝 서술형 확인' },
  { id: 'after', label: '📈 수업 뒤 돌아보기' },
] as const

type Assignment = {
  id: string
  class_id: string
  title: string
  room_code: string
  is_open: boolean
  subject?: string | null // 013 SQL 전에는 없어요
  mode?: string | null // 'practice' | 'exam' (014 SQL 전에는 없어요)
  peer_help?: boolean | null // 선생님이 못 갈 때 친구 도우미 (016 SQL 전에는 없어요)
  sheet_pages?: string[] | null // 학생 화면에 띄울 문제지 사진 (018 SQL 전에는 없어요)
  classes: { name: string; student_count: number; student_nos?: number[] | null }
}
type Seat = { id: string; student_no: number; user_id: string | null; joined_at: string | null; finished_at: string | null }

export default function BoardPage() {
  const { id = '' } = useParams()
  const [assignment, setAssignment] = useState<Assignment | null>(null)
  const [questions, setQuestions] = useState<Question[]>([])
  const [seats, setSeats] = useState<Seat[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [live, setLive] = useState(false)
  const [loaded, setLoaded] = useState(false) // 기록을 처음 다 불러왔는지 (알림은 그 뒤부터)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'board' | 'essay' | 'after'>('board')
  const [afterView, setAfterView] = useState<'summary' | 'log'>('summary')
  const [now, setNow] = useState(() => Date.now())
  const [editing, setEditing] = useState(false)
  const [previewing, setPreviewing] = useState(false) // 👀 학생 화면 미리 보기
  const [showCode, setShowCode] = useState(false)
  const [editingSheet, setEditingSheet] = useState(false) // 문제지 사진 창
  const [fixing, setFixing] = useState<{ no: number; qid: string } | null>(null) // 서술형 확정 바꾸기 창
  const [peek, setPeek] = useState<Peek | null>(null) // 촘촘히 보기에서 누른 칸 (태블릿은 마우스를 못 올려서)
  const [editingSubject, setEditingSubject] = useState<string | null>(null) // 과목 바꾸기 창 (null이면 닫힘)
  const refetchTimer = useRef<number | undefined>(undefined)

  // 도움 요청 "몇 분째 기다리는 중"을 15초마다 새로 그려요
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(t)
  }, [])

  const loadLive = useCallback(async () => {
    const [s, e, m] = await Promise.all([
      supabase.from('seats').select('id,student_no,user_id,joined_at,finished_at').eq('assignment_id', id),
      supabase.from('events').select('*').eq('assignment_id', id).order('id'),
      // 시험 채점 결과 (교사만 읽는 표). 014 SQL 전이거나 연습 과제면 비어 있어요
      supabase.from('answer_marks').select('event_id,is_correct').eq('assignment_id', id),
    ])
    if (s.data) setSeats(s.data as Seat[])
    if (e.data) {
      const marks = new Map(((m.data ?? []) as { event_id: number; is_correct: boolean }[]).map((r) => [r.event_id, r.is_correct]))
      setEvents((e.data as EventRow[]).map((ev) => (marks.has(ev.id) ? { ...ev, is_correct: marks.get(ev.id)! } : ev)))
    }
    setLoaded(true)
  }, [id])

  // 실시간 신호가 여러 개 몰려오면 한 번만 다시 불러와요
  const scheduleRefetch = useCallback(() => {
    window.clearTimeout(refetchTimer.current)
    refetchTimer.current = window.setTimeout(loadLive, 250)
  }, [loadLive])

  useEffect(() => {
    ;(async () => {
      const [a, q] = await Promise.all([
        supabase.from('assignments').select('*,classes(*)').eq('id', id).single(),
        supabase.from('questions').select('*').eq('assignment_id', id).order('position'),
      ])
      if (a.error) return setError(friendly(a.error))
      setAssignment(a.data as unknown as Assignment)
      setQuestions((q.data ?? []) as Question[])
      await loadLive()
    })()

    const channel = supabase
      .channel(`board-${id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter: `assignment_id=eq.${id}` }, scheduleRefetch)
      // 정답을 고쳐서 다시 채점하면 기록이 바뀌어요
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `assignment_id=eq.${id}` }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'seats', filter: `assignment_id=eq.${id}` }, scheduleRefetch)
      .subscribe((status) => {
        setLive(status === 'SUBSCRIBED')
        if (status === 'SUBSCRIBED') loadLive() // 연결이 끊겼다 다시 붙으면 놓친 기록을 채워요
      })

    const onVisible = () => document.visibilityState === 'visible' && loadLive()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [id, loadLive, scheduleRefetch])

  const exam = isExam(assignment)
  const [showMarks, setShowMarks] = useState(true) // 시험: 격자에 맞고 틀림 보기 (TV에 띄울 땐 감추기)
  // 촘촘히 보기: 칸을 좁게 해서 문제가 많아도 한 화면에. 정하지 않았으면 문제가 10개 넘을 때 저절로 켜요 (이 기기에 기억)
  const [densePref, setDensePref] = useState<'on' | 'off' | null>(() => {
    const v = localStorage.getItem('board-dense')
    return v === 'on' || v === 'off' ? v : null
  })
  const cells = useMemo(() => deriveCells(events, exam), [events, exam])
  const seatByNo = useMemo(() => new Map(seats.map((s) => [s.student_no, s])), [seats])
  const pendingEssays = useMemo(() => {
    const qById = new Map(questions.map((q) => [q.id, q]))
    const list: PendingItem[] = []
    for (const [key, cell] of cells) {
      if (!cell.pending) continue
      const [no, qid] = key.split(':')
      const q = qById.get(qid)
      if (q) list.push({ no: Number(no), q, cell })
    }
    return list.sort((a, b) => (a.cell.photoAt ?? '').localeCompare(b.cell.photoAt ?? ''))
  }, [cells, questions])
  // 걸린 시간: 연습은 맞힐 때까지(못 맞혔으면 마지막 답까지), 시험은 첫 답까지
  const durations = useMemo(() => computeDurations(events, seats, !exam), [events, seats, exam])
  // 첫 답까지 (기록 로그의 "(첫 답 n)", 엑셀, "막힌 것 같아요" 기준)
  const firstDurations = useMemo(() => computeDurations(events, seats, false), [events, seats])
  const helpWaits = useMemo(() => computeWaits(events), [events])
  // 기록 로그: 지금 기다리는 중인 시간까지 더해서 보여 줘요
  const helpWaitsNow = useMemo(() => computeWaits(events, now), [events, now])
  const waitInside = useMemo(() => computeWaitInside(events, seats, now, !exam), [events, seats, now, exam])
  const typicalWait = useMemo(() => median(helpWaits.each), [helpWaits])
  const medianByQ = useMemo(() => medianOf(durations, questions), [durations, questions])
  // "막힌 것 같아요"는 마지막 입력 뒤 멈춘 시간을 보니, 다음 입력까지 걸리는 보통 시간(첫 답 기준)과 비교해요
  const medianFirstByQ = useMemo(() => medianOf(firstDurations, questions), [firstDurations, questions])
  const countByQ = useMemo(() => {
    const m = new Map<string, number>()
    for (const key of durations.keys()) {
      const qid = key.slice(key.indexOf(':') + 1)
      m.set(qid, (m.get(qid) ?? 0) + 1)
    }
    return m
  }, [durations])
  const finishedNos = useMemo(() => new Set(seats.filter((s) => s.finished_at).map((s) => s.student_no)), [seats])
  const finishedAt = useMemo(() => new Map(seats.map((s) => [s.student_no, s.finished_at])), [seats])
  const [stuckMin, setStuckMin] = useStuckMinutes()
  const dense = densePref ? densePref === 'on' : questions.length > DENSE_AFTER
  const toggleDense = () => {
    const v = dense ? 'off' : 'on'
    localStorage.setItem('board-dense', v)
    setDensePref(v)
  }
  const stuck = useMemo(
    () => findStuck({ events, seats, questions, cells, medianByQ: medianFirstByQ, minMinutes: stuckMin, now, exam }),
    [events, seats, questions, cells, medianByQ, stuckMin, now, exam],
  )

  // 도움 요청 알림: 소리(켜기·끄기) + 탭 제목에 기다리는 수
  const [soundOn, setSoundOn] = useHelpSound()
  useHelpAlert({ cells, title: assignment?.title ?? '과제 진행 현황', now, soundOn, ready: loaded })

  async function setOpen(open: boolean) {
    if (!open && !(await ask('과제를 마감할까요?\n학생들은 더 입력할 수 없고, 정답과 해설이 열려요.\n(나중에 [다시 열기]로 되돌릴 수 있어요)', { ok: '마감하기' }))) return
    const { error } = await supabase.from('assignments').update({ is_open: open }).eq('id', id)
    if (error) return tell(friendly(error))
    setAssignment((a) => (a ? { ...a, is_open: open } : a))
  }

  // 연습 ↔ 시험: 학생 답이 생기기 전에만 바꿀 수 있어요 (DB도 막아요)
  async function changeMode(mode: 'practice' | 'exam') {
    if (events.some((e) => e.kind === 'answer' || e.kind === 'photo')) return tell('학생이 이미 답을 내서 연습/시험을 바꿀 수 없어요.\n바꾸려면 [복사해서 새 과제]로 새로 만들어 주세요.')
    const msg = mode === 'exam'
      ? '시험으로 바꿀까요?\n학생에게 맞고 틀림이 바로 보이지 않고, 힌트·도움이 꺼져요. 결과와 해설은 마감한 뒤에 보여요.'
      : '연습으로 바꿀까요?\n학생이 답을 내면 바로 맞고 틀림이 보이고, 힌트를 쓸 수 있어요.'
    if (!(await ask(msg, { ok: mode === 'exam' ? '시험으로' : '연습으로' }))) return
    const { error } = await supabase.from('assignments').update({ mode }).eq('id', id)
    if (error) return tell(/MODE_LOCKED/.test(error.message) ? '학생이 이미 답을 내서 바꿀 수 없어요.' : `바꾸지 못했어요: ${friendly(error)}`)
    setAssignment((a) => (a ? { ...a, mode } : a))
  }

  // 선생님이 못 갈 때(도움 요청 3분 뒤) 학생 화면에 "n번 친구가 맞혔어요" 안내
  async function togglePeerHelp() {
    const on = assignment?.peer_help === false
    const { error } = await supabase.from('assignments').update({ peer_help: on }).eq('id', id)
    if (error) return tell(`바꾸지 못했어요: ${friendly(error)}`)
    setAssignment((a) => (a ? { ...a, peer_help: on } : a))
    tell(on ? '친구 도우미 안내를 켰어요.\n도움을 요청하고 3분이 지나도 선생님이 못 가면, 그 문제를 맞힌 친구 번호가 학생 화면에 떠요.' : '친구 도우미 안내를 껐어요.')
  }

  async function saveSubject(value: string) {
    const subj = cleanSubject(value) || null
    const { error } = await supabase.from('assignments').update({ subject: subj }).eq('id', id)
    if (error) return tell(`과목을 저장하지 못했어요: ${friendly(error)}`)
    setAssignment((a) => (a ? { ...a, subject: subj } : a))
    setEditingSubject(null)
  }

  async function releaseSeat(seat: Seat) {
    if (!(await ask(`${seat.student_no}번 자리를 풀까요?\n다른 태블릿에서 ${seat.student_no}번으로 다시 들어올 수 있어요. 기록은 그대로 남아요.`, { ok: '자리 풀기' }))) return
    const { error } = await supabase.from('seats').update({ user_id: null }).eq('id', seat.id)
    if (error) return tell(friendly(error))
    loadLive()
  }

  // [다 풀었어요]를 누른 학생이 못 맞힌 문제를 다시 풀 수 있게 (12/30). 낸 답과 맞힌 문제는 그대로예요
  async function reopenSeat(seat: Seat) {
    const what = exam
      ? '[다 풀었어요]를 다시 누를 때까지 답을 고칠 수 있어요. 낸 답은 그대로 남아요.'
      : '아직 못 맞힌 문제만 다시 풀 수 있어요. 낸 답과 맞힌 문제는 그대로 남아요.\n정답과 해설을 이미 봤을 수 있어요.'
    if (!(await ask(`${seat.student_no}번이 다시 풀게 할까요?\n${what}`, { ok: '다시 풀게 하기' }))) return
    const { data, error } = await supabase.from('seats').update({ finished_at: null }).eq('id', seat.id).select('id')
    if (error) return tell(friendly(error))
    if (!data?.length) return tell('바꾸지 못했어요. 화면을 새로고침하고 다시 해 주세요.')
    loadLive()
  }

  if (error) return <main className="p-8 text-wrong">{error}</main>
  if (!assignment) return <main className="p-8">불러오는 중...</main>

  // 반 번호 + 이 과제에 자리·기록이 있는 번호 (번호를 뺀 전학생의 지난 기록도 남게)
  const nums = sortNos([...classNos(assignment.classes), ...seats.map((s) => s.student_no), ...events.map((e) => e.student_no).filter((n): n is number => n != null)])
  // 격자에는 들어왔거나 기록이 있는 학생만 줄로 보여 주고, 나머지 번호는 맨 아래 한 줄에 모아요
  const activeNos = new Set<number>(seats.filter((s) => s.user_id || s.finished_at).map((s) => s.student_no))
  for (const e of events) if (e.student_no != null) activeNos.add(e.student_no)
  const rowNos = nums.filter((n) => activeNos.has(n))
  const idleNos = nums.filter((n) => !activeNos.has(n))
  const joined = seats.filter((s) => s.user_id).length
  const done = seats.filter((s) => s.finished_at).length
  const helpAny = [...cells.values()].some((c) => c.help)
  const marksOn = !exam || showMarks // 시험에서 맞고 틀림을 감추면 맞은 개수도 감춰요
  const showStuck = assignment.is_open && joined > 0

  return (
    <main className="p-4 sm:p-6 flex flex-col gap-4">
      {/* 머리줄: 과제 이름 · 방 코드 · 자주 쓰는 버튼 둘 · 나머지는 [⋯] 안에 */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px]">
          <p className="text-sm text-ink-soft">
            {assignment.classes.name}
            <span className="mx-1.5">·</span>
            <span className={assignment.is_open ? 'font-bold text-accent' : 'font-bold text-ink-soft'}>{assignment.is_open ? '진행 중' : '마감됨'}</span>
            <span className="mx-1.5">·</span>
            <span className={live ? 'text-accent' : 'font-bold text-wrong'}>{live ? '● 실시간' : '○ 연결 중...'}</span>
          </p>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl sm:text-3xl font-bold break-keep">
            <SubjectChip subject={assignment.subject} />
            {exam && <span className="inline-flex shrink-0 items-center rounded-full bg-ink px-2.5 py-0.5 text-sm font-bold text-white">시험</span>}
            {assignment.title}
          </h1>
        </div>
        <div className="rounded-2xl bg-white border border-line-soft px-4 py-1.5 text-center">
          <div className="text-sm text-ink-soft">방 코드</div>
          <div className="text-3xl sm:text-4xl font-bold tracking-[0.2em] text-accent leading-tight">{assignment.room_code}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSoundOn(!soundOn)}
            aria-pressed={soundOn}
            className={`rounded-xl border px-3 py-2.5 font-bold ${soundOn ? 'border-line bg-white text-ink' : 'border-line bg-sky-light/60 text-ink-soft'}`}
            title={soundOn ? '새 도움 요청이 오면 소리로 알려요 (3분 넘게 기다리면 한 번 더). 누르면 꺼요' : '소리 알림이 꺼져 있어요. 누르면 켜요 (탭 제목의 기다리는 수는 계속 보여요)'}
          >
            {soundOn ? '🔔 알림 켜짐' : '🔕 알림 꺼짐'}
          </button>
          <button onClick={() => setShowCode(true)} className="rounded-xl border border-line bg-white px-4 py-2.5 font-bold" title="TV·칠판 화면에 방 코드와 QR을 크게 띄워요">
            크게 띄우기
          </button>
          {assignment.is_open ? (
            <button onClick={() => setOpen(false)} className="rounded-xl bg-ink text-white px-5 py-2.5 font-bold">마감</button>
          ) : (
            <button onClick={() => setOpen(true)} className="rounded-xl bg-accent text-white px-5 py-2.5 font-bold">다시 열기</button>
          )}
          <button onClick={() => setEditing(true)} className="rounded-xl border border-line bg-white px-4 py-2.5 font-bold" title="정답·문제 글·힌트를 고쳐요. 고치면 학생 답을 다시 채점해요">
            ✏️ 정답 고치기
          </button>
          <button onClick={() => setPreviewing(true)} className="rounded-xl border border-line bg-white px-4 py-2.5 font-bold" title="학생 태블릿에 보이는 문제 화면을 그대로 보고, 잘못된 문제를 바로 고쳐요">
            👀 학생 화면
          </button>
          <MoreMenu>
            <MenuItem onClick={() => setEditingSubject(assignment.subject ?? '')}>과목 바꾸기</MenuItem>
            <MenuItem onClick={() => setEditingSheet(true)}>📄 문제지 사진{assignment.sheet_pages?.length ? ` (${assignment.sheet_pages.length}쪽)` : ''}</MenuItem>
            <MenuItem onClick={() => changeMode(exam ? 'practice' : 'exam')}>{exam ? '연습으로 바꾸기' : '시험으로 바꾸기'}</MenuItem>
            {!exam && <MenuItem onClick={() => togglePeerHelp()}>{assignment.peer_help === false ? '친구 도우미 안내 켜기' : '친구 도우미 안내 끄기'}</MenuItem>}
            <Link to={`/teacher/class/${assignment.class_id}/new?from=${assignment.id}`} className="rounded-xl px-3 py-2 text-left hover:bg-sky-light" title="이 과제의 문제를 그대로 가져와서 새 과제를 만들어요 (다른 반이나 다음 해에)">
              복사해서 새 과제
            </Link>
            <div className="my-1 border-t border-line-soft" />
            <div className="px-3 pt-1 text-sm text-ink-soft">엑셀로 내려받기</div>
            <MenuItem onClick={() => exportSummary(assignment.title, questions, nums, cells, durations, finishedAt, helpWaits.waits, exam ? undefined : firstDurations)}>학생별 요약</MenuItem>
            <MenuItem onClick={() => exportEventLog(assignment.title, questions, events)}>기록 로그</MenuItem>
          </MoreMenu>
        </div>
      </div>

      {editing && (
        <EditKeysDialog
          questions={questions}
          sheetPages={assignment.sheet_pages ?? []}
          onClose={() => setEditing(false)}
          onSaved={(qs) => {
            setQuestions(qs)
            scheduleRefetch()
          }}
        />
      )}
      {previewing && (
        <StudentPreview
          questions={questions}
          exam={exam}
          sheetPages={assignment.sheet_pages ?? []}
          onClose={() => setPreviewing(false)}
          onSaved={(qs) => {
            setQuestions(qs)
            scheduleRefetch()
          }}
        />
      )}
      {editingSheet && (
        <SheetPagesDialog
          assignmentId={assignment.id}
          initial={assignment.sheet_pages ?? []}
          onClose={() => setEditingSheet(false)}
          onSaved={(pages) => {
            setAssignment((a) => (a ? { ...a, sheet_pages: pages } : a))
            setEditingSheet(false)
            tell(pages.length ? `문제지 ${pages.length}쪽을 붙였어요. 학생 화면에 바로 보여요.` : '문제지를 뺐어요. 학생 화면에는 답 칸만 보여요.')
          }}
        />
      )}
      {editingSubject !== null && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="과목 바꾸기">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 flex flex-col gap-4">
            <h2 className="text-xl font-bold">과목 바꾸기</h2>
            <SubjectPicker value={editingSubject} onChange={setEditingSubject} />
            <p className="text-sm text-ink-soft">아무것도 고르지 않으면 과목 없이 저장돼요.</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setEditingSubject(null)} className="rounded-xl border border-line px-4 py-2">취소</button>
              <button onClick={() => saveSubject(editingSubject)} className="rounded-xl bg-accent px-5 py-2 font-bold text-white">저장</button>
            </div>
          </div>
        </div>
      )}
      {fixing && (() => {
        const q = questions.find((x) => x.id === fixing.qid)
        const cell = cells.get(cellKey(fixing.no, fixing.qid))
        if (!q || !cell || !cell.lastPhotoId) return null
        const now = cell.verdict ? { o: '○ 맞음', partial: '△ 부분', x: '× 틀림' }[cell.verdict] : '아직 확정 안 함'
        const grading = cell.pending // 새로 낸 답을 채점하는 중 (확정 바꾸기가 아니라)
        const title = grading ? `${fixing.no}번 서술형 채점` : '확정 바꾸기'
        return (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label={title} onClick={() => setFixing(null)}>
            <div className="w-full max-w-md rounded-2xl bg-white p-4 flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold">{title}</h2>
                <button onClick={() => setFixing(null)} className="rounded-xl border border-line px-3 py-1">닫기</button>
              </div>
              {grading ? (
                <p className="text-sm">AI 1차 채점을 참고해서 ○△× 중 하나를 눌러요. ×·△면 학생이 다시 낼 수 있어요.</p>
              ) : (
                <p className="text-sm">지금 확정: <b>{now}</b> · 잘못 눌렀으면 아래에서 다시 골라요. ×·△로 바꾸면 학생이 다시 낼 수 있어요.</p>
              )}
              <EssayCard item={{ no: fixing.no, q, cell }} onDone={() => { setFixing(null); scheduleRefetch() }} />
            </div>
          </div>
        )
      })()}
      {showCode && <RoomCodeScreen code={assignment.room_code} title={assignment.title} onClose={() => setShowCode(false)} />}

      <SummaryCards
        questions={questions}
        cells={cells}
        nos={nums}
        joined={joined}
        done={done}
        medianByQ={medianByQ}
        typicalWait={typicalWait}
        exam={exam}
      />

      {/* 보기 고르기: 수업 중 / 서술형 확인 / 수업 뒤 돌아보기. 칸 색 안내도 같은 줄에 두어 칸 표가 위로 올라오게 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1 self-start rounded-xl bg-white border border-line-soft p-1" role="tablist" aria-label="보기">
        {VIEWS.map((v) => {
          const count = v.id === 'essay' ? pendingEssays.length : 0
          return (
            <button
              key={v.id}
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={`flex items-center gap-1.5 rounded-xl px-4 py-2 font-bold ${view === v.id ? 'bg-sky-light text-ink' : 'text-ink-soft hover:text-ink'}`}
            >
              {v.label}
              {count > 0 && <span className="rounded-full bg-accent px-2 text-sm tabular-nums text-white">{count}</span>}
            </button>
          )
        })}
      </div>
      {view === 'board' && (
        <div className="flex items-center gap-2">
          <button
            onClick={toggleDense}
            aria-pressed={dense}
            className={`rounded-xl border px-3 py-1.5 text-sm font-bold ${dense ? 'border-accent bg-ok-bg text-accent-dark' : 'border-line bg-white text-ink-soft'}`}
            title="칸을 좁게 해서 문제가 많아도 한 화면에 보여요. 칸에는 기호만, 칸을 누르면 글자 설명과 학생이 쓴 답이 보여요"
          >
            {dense ? '▦ 촘촘히 보는 중' : '▦ 촘촘히 보기'}
          </button>
          <Legend />
        </div>
      )}
      </div>

      {view === 'essay' && (
        pendingEssays.length === 0 ? (
          <p className="rounded-2xl border border-line-soft bg-white p-6 text-ink-soft">확인할 서술형 답이 없어요. 학생이 서술형 답을 내면 여기에 모여요. 이미 확정한 답을 바꾸려면 📊 수업 중 격자에서 그 칸을 눌러요.</p>
        ) : (
          <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(340px,1fr))]">
            {pendingEssays.map((it) => (
              <EssayCard key={it.cell.lastPhotoId} item={it} onDone={scheduleRefetch} />
            ))}
          </div>
        )
      )}

      {view === 'after' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-1 self-start rounded-xl bg-white border border-line-soft p-1" role="tablist" aria-label="돌아보기">
            {([['summary', '학생별 요약'], ['log', '기록 로그']] as const).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={afterView === id}
                onClick={() => setAfterView(id)}
                className={`rounded-xl px-3 py-1 text-sm font-bold ${afterView === id ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {afterView === 'summary' && (
            <>
              <SummaryView
                questions={questions}
                nos={nums}
                cells={cells}
                durations={durations}
                finishedAt={finishedAt}
                waits={helpWaits.waits}
              />
              <TopicStats questions={questions} cells={cells} events={events} durations={durations} nos={nums} />
              <WrongRateChart questions={questions} cells={cells} nos={nums} />
            </>
          )}
          {afterView === 'log' && <LogView questions={questions} events={events} timing={{ durations, first: exam ? undefined : firstDurations, waits: helpWaitsNow.waits, waitInside, medianByQ, now }} />}
        </div>
      )}

      {/* 수업 중: 넓은 화면은 왼쪽 "지금 갈 학생", 오른쪽 격자. 좁은 화면에서는 위아래로 */}
      {view === 'board' && (
      <>
      <SubmitStatus questions={questions} cells={cells} nos={nums} finishedNos={finishedNos} idleNos={idleNos} />
      <div className="grid gap-4 lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)] items-start">
        <aside
          className="lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto rounded-2xl border border-line-soft bg-white p-4 flex flex-col gap-4"
          aria-label="지금 갈 학생"
        >
          <h2 className="text-xl font-bold">지금 갈 학생</h2>
          <HelpPanel
            assignmentId={assignment.id}
            questions={questions}
            cells={cells}
            nos={nums}
            finishedNos={finishedNos}
            showHelpers={!exam}
            buddyOn={!exam && assignment.peer_help !== false}
            now={now}
            onChange={scheduleRefetch}
          />
          {showStuck && (
            <StuckPanel
              assignmentId={assignment.id}
              items={stuck}
              cells={cells}
              nos={nums}
              finishedNos={finishedNos}
              showHelpers={!exam}
              minMinutes={stuckMin}
              onMinMinutes={setStuckMin}
            />
          )}
          {!helpAny && !showStuck && (
            <p className="text-ink-soft">지금은 갈 학생이 없어요.</p>
          )}
          {pendingEssays.length > 0 && (
            <button onClick={() => setView('essay')} className="flex items-center justify-between rounded-xl bg-sky-light/70 px-3 py-2.5 text-left font-bold">
              <span>📝 확인할 서술형 {pendingEssays.length}개</span>
              <span className="text-accent">보기 →</span>
            </button>
          )}
        </aside>

        <div className="min-w-0 flex flex-col gap-4">
      {exam && (
        <button onClick={() => setShowMarks(!showMarks)} className="self-start text-sm text-ink-soft underline" title="TV에 현황판을 띄울 때는 감춰 두세요">
          {showMarks ? '격자에서 맞고 틀림 감추기' : '격자에 맞고 틀림 보기'}
        </button>
      )}
      <>

      <div className="overflow-auto rounded-2xl border border-line-soft bg-white max-h-[75vh]">
        <table className="border-collapse text-center min-w-full">
          <thead className="sticky top-0 z-10 bg-sky-light">
            <tr>
              <th className="sticky left-0 z-20 bg-sky-light px-3 py-2 text-left whitespace-nowrap">번호{marksOn && ' · 맞은 개수'}</th>
              {questions.map((q) => (
                dense ? (
                  <th
                    key={q.id}
                    className="w-9 min-w-9 px-0.5 py-2 font-bold tabular-nums"
                    title={[`${q.position}번`, sheetLabel(q) && `학습지 ${sheetLabel(q)}`, q.topic && `유형: ${q.topic}`, q.type === 'essay' && '서술형'].filter(Boolean).join(' · ')}
                  >
                    {q.position}
                    {q.type === 'essay' && <div className="text-xs font-normal text-ink-soft">서술</div>}
                  </th>
                ) : (
                <th key={q.id} className="px-2 py-2 min-w-[84px] font-bold">
                  {q.position}번
                  {sheetLabel(q) && <div className="mx-auto max-w-[110px] truncate text-sm font-bold text-ink" title="학습지 번호">📄 {sheetLabel(q)}</div>}
                  {/* 대부분 단답형·객관식이라 서술형만 따로 표시해요 */}
                  {q.type === 'essay' && <div className="text-sm font-normal text-ink-soft">{TYPE_LABEL[q.type]}</div>}
                  {q.topic && <div className="mx-auto max-w-[110px] truncate text-sm font-normal text-ink" title={q.topic}>🏷 {q.topic}</div>}
                  {/* 3명 넘게 풀어서 의미 있는 값일 때만 보여요 */}
                  {medianByQ.get(q.id) != null && (countByQ.get(q.id) ?? 0) >= 3 && (
                    <div className="text-sm font-normal text-ink-soft" title="이 문제에 걸린 시간의 가운데 값 (바로 앞 입력부터 이 문제 첫 입력까지)">
                      ⏱ 보통 {formatDuration(medianByQ.get(q.id)!)}
                    </div>
                  )}
                </th>
                )
              ))}
            </tr>
          </thead>
          <tbody>
            {rowNos.length === 0 && (
              <tr>
                <td colSpan={questions.length + 1} className="px-3 py-6 text-ink-soft">
                  아직 들어온 학생이 없어요. 학생이 방 코드로 들어오면 여기에 한 줄씩 생겨요.
                </td>
              </tr>
            )}
            {rowNos.map((n) => {
              const seat = seatByNo.get(n)
              const score = countStudent(n, questions, cells)
              return (
                <tr key={n} className="border-t border-line-soft">
                  <th className="sticky left-0 bg-white px-3 py-2 text-left whitespace-nowrap">
                    <span className="inline-block min-w-7 text-xl font-bold tabular-nums">{n}</span>
                    {/* 맞은 개수: 옆으로 넘겨도 번호와 함께 붙어 있어요 */}
                    {marksOn && (
                      <span
                        className="ml-1.5 inline-block rounded-lg bg-ok-cell px-2 py-0.5 font-bold tabular-nums text-accent-dark"
                        title={`${questions.length}문제 중 ${score.correct}문제 맞음${score.pending ? ` · 서술형 ${score.pending}개는 아직 확인 전` : ''}`}
                      >
                        ○ {score.correct}<span className="font-normal">/{questions.length}</span>
                      </span>
                    )}
                    {marksOn && score.pending > 0 && <span className="ml-1 text-sm font-bold text-ink-soft" title="선생님 확인을 기다리는 서술형">📝{score.pending}</span>}
                    {seat?.finished_at && <span className="ml-1.5 text-sm text-accent font-bold">{dense ? '✔' : '✔ 완료'}</span>}
                    {/* 두 버튼은 위아래로: 번호 칸이 넓어져서 문제 칸을 가리지 않게 */}
                    <span className={`ml-1.5 inline-flex flex-col items-start align-middle ${dense ? 'text-xs' : 'text-sm'}`}>
                      {seat?.user_id && (
                        <button onClick={() => releaseSeat(seat)} className="py-0.5 text-ink-soft/70 underline" title="이 번호를 다른 태블릿에서 다시 들어올 수 있게 풀어요">
                          {dense ? '풀기' : '자리 풀기'}
                        </button>
                      )}
                      {/* 모두 맞힌 학생은 다시 풀 문제가 없어서 안 보여요 (시험은 결과가 드러나지 않게 늘 보여요) */}
                      {seat?.finished_at && assignment.is_open && (exam || score.correct < questions.length) && (
                        <button onClick={() => reopenSeat(seat)} className="py-0.5 font-bold text-accent-dark underline" title="[다 풀었어요]를 누른 학생이 못 맞힌 문제를 다시 풀 수 있게 열어요">
                          {dense ? '다시' : '다시 풀게 하기'}
                        </button>
                      )}
                    </span>
                  </th>
                  {questions.map((q) => (
                    <GridCell
                      dense={dense}
                      exam={exam}
                      showMarks={showMarks}
                      key={q.id}
                      q={q}
                      cell={cells.get(cellKey(n, q.id)) ?? emptyCell()}
                      onFix={() => setFixing({ no: n, qid: q.id })}
                      onPeek={(el, lines) => setPeek((p) => (p?.el === el ? null : { el, title: `${n}번 학생 · ${q.position}번 문제`, lines }))}
                    />
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {peek && <PeekBox peek={peek} onClose={() => setPeek(null)} />}

      </>
        </div>
      </div>
      </>
      )}
    </main>
  )
}

/** 문제별 걸린 시간의 가운데 값. 답한 학생이 3명 미만이면 들쭉날쭉해서 없음(null)으로 둬요 */
const MIN_FOR_MEDIAN = 3
function medianOf(d: Map<string, number>, questions: Question[]): Map<string, number | null> {
  const m = new Map<string, number | null>()
  for (const q of questions) {
    const secs: number[] = []
    for (const [key, sec] of d) if (key.endsWith(`:${q.id}`)) secs.push(sec)
    m.set(q.id, secs.length >= MIN_FOR_MEDIAN ? median(secs) : null)
  }
  return m
}

/** 문제가 이보다 많으면 처음에 촘촘히 보기로 열어요 */
const DENSE_AFTER = 10

type Peek = { el: HTMLElement; title: string; lines: string[] }

/** 촘촘히 보기에서 누른 칸 옆에 뜨는 작은 상자. 바깥을 누르거나 넘기면 닫혀요 */
function PeekBox({ peek, onClose }: { peek: Peek; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useEffect(() => {
    const r = peek.el.getBoundingClientRect()
    const box = ref.current?.getBoundingClientRect()
    const w = box?.width ?? 200
    const h = box?.height ?? 80
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))
    // 아래에 자리가 없으면 칸 위에
    const top = r.bottom + 6 + h > window.innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6
    setPos({ left, top })
  }, [peek])
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || peek.el.contains(t)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('resize', onClose)
    }
  }, [peek, onClose])
  return (
    <div
      ref={ref}
      role="status"
      className="fixed z-40 max-w-[min(280px,90vw)] rounded-xl border border-line bg-white px-3 py-2 text-left shadow-lg"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
    >
      <div className="text-sm font-bold text-ink-soft">{peek.title}</div>
      {peek.lines.map((l, i) => (
        <div key={i} className={i === 0 ? 'font-bold' : 'break-all text-lg'}>{l}</div>
      ))}
    </div>
  )
}

function GridCell({ q, cell, exam = false, showMarks = true, dense = false, onFix, onPeek }: { q: Question; cell: Cell; exam?: boolean; showMarks?: boolean; dense?: boolean; onFix?: () => void; onPeek?: (el: HTMLElement, lines: string[]) => void }) {
  // 서술형 칸은 눌러서 바로 채점해요: 확인 필요면 ○△× 확정, 확정한 칸이면 확정 바꾸기
  const fixable = q.type === 'essay' && (!!cell.verdict || cell.pending) && !!cell.lastPhotoId && !!onFix && !cell.help
  const fixProps = fixable
    ? { onClick: onFix, role: 'button', tabIndex: 0, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') onFix!() }, title: cell.pending ? '눌러서 바로 채점하기' : '눌러서 확정 바꾸기' }
    : {}
  const fixCls = fixable ? ' cursor-pointer hover:brightness-95' : ''
  const last = q.type !== 'essay' && cell.lastAnswer != null ? answerText(q.type, cell.lastAnswer, q.multi_choice, q.matching) : ''
  // 촘촘히 보기는 칸에 기호만 있어서, 누르면 글자 설명과 학생이 쓴 답을 보여 줘요
  const peekProps = (full: string, answer: string) =>
    dense && !fixable && full && onPeek
      ? {
          onClick: (e: React.MouseEvent<HTMLElement>) => onPeek(e.currentTarget, [full, ...(answer ? [`쓴 답: ${answer}`] : [])]),
          role: 'button',
          tabIndex: 0,
          onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPeek(e.currentTarget, [full, ...(answer ? [`쓴 답: ${answer}`] : [])]) } },
          className: ' cursor-pointer hover:brightness-95',
        }
      : null
  let cls = ''
  let label = ''
  if (exam && !cell.help && !(q.type === 'essay' && cell.pending) && (cell.attempts > 0 || cell.photo)) {
    // 시험: 마지막 답 기준 ○/✗ (감추기면 ✓만). 고친 횟수는 안 보여요
    if (!showMarks) {
      cls = 'bg-sky-light text-ink font-bold'
      label = '✓'
    } else if (cell.solved) {
      cls = 'bg-ok-cell text-accent-dark font-bold'
      label = '○'
    } else if (q.type === 'essay' && cell.verdict === 'partial') {
      cls = 'bg-partial text-ink font-bold'
      label = '△'
    } else {
      cls = 'bg-wrong-cell text-wrong-dark font-bold'
      label = '✗'
    }
    const examFull = showMarks ? ({ '○': '○ 맞음', '△': '△ 확정', '✗': '✗ 틀림' } as Record<string, string>)[label] ?? label : '✓ 답을 냄'
    const pp = peekProps(examFull, showMarks ? last : '')
    const { className: ppCls = '', ...ppRest } = pp ?? {}
    return (
      <td className={`${dense ? 'px-0.5' : 'px-1.5'} py-2 border-l border-line-soft ${cls}${fixCls}${ppCls}`} title={last && showMarks ? `마지막 답: ${last}` : undefined} {...fixProps} {...ppRest}>
        <div className="text-lg leading-tight whitespace-nowrap">{label}</div>
        {last && showMarks && !dense && <div className="mt-0.5 text-sm font-normal text-ink truncate max-w-[96px] mx-auto">{last}</div>}
      </td>
    )
  }
  if (cell.help) {
    cls = 'bg-help text-ink font-bold'
    label = cell.going ? '🏃 가는 중' : '🙋 도움'
  } else if (q.type === 'essay' && cell.pending) {
    cls = 'bg-white text-accent font-bold outline-2 -outline-offset-4 outline-dashed outline-accent'
    label = '📝 확인 필요'
  } else if (cell.solved) {
    cls = 'bg-ok-cell text-accent-dark font-bold'
    label = (cell.attempts > 1 ? `○ ${cell.attempts}번째` : '○') + (cell.assisted ? ' 💡' : '')
    if (q.type === 'essay') label += ' 확정'
  } else if (q.type === 'essay' && cell.verdict === 'partial') {
    cls = 'bg-partial text-ink font-bold'
    label = '△ 확정'
  } else if (cell.attempts > 0) {
    cls = 'bg-wrong-cell text-wrong-dark font-bold'
    label = q.type === 'essay' ? '✗ 확정' : `✗ ${cell.attempts}`
  }
  // 촘촘히: 기호만 (○2 = 2번째에 맞힘, ✗3 = 3번 틀림, 글자 설명과 쓴 답은 칸을 누르면 상자로)
  const full = label
  if (dense) label = denseLabel(q, cell, label)
  const { className: ppCls = '', ...ppRest } = peekProps(full && peekText(q, cell), last) ?? {}
  return (
    <td
      className={`${dense ? 'px-0.5' : 'px-1.5'} py-2 border-l border-line-soft ${cls}${fixCls}${ppCls}`}
      title={[dense && full, last && `마지막 답: ${last}`].filter(Boolean).join(' · ') || undefined}
      {...fixProps}
      {...ppRest}
    >
      <div className={`leading-tight whitespace-nowrap ${dense ? 'text-base' : 'text-lg'}`}>{label}</div>
      {last && !dense && <div className="mt-0.5 text-sm font-normal text-ink truncate max-w-[96px] mx-auto">{last}</div>}
    </td>
  )
}

/** 촘촘히 보기에서 칸을 눌렀을 때 상자에 쓰는 말 (칸 색 안내와 같은 말로) */
function peekText(q: Question, cell: Cell): string {
  if (cell.help) return cell.going ? '🏃 도와주러 가는 중' : '🙋 도움 요청'
  if (q.type === 'essay' && cell.pending) return '📝 서술형 확인 필요'
  if (cell.solved) {
    if (q.type === 'essay') return '○ 정답 (확정)'
    return (cell.attempts > 1 ? `○ ${cell.attempts}번째에 맞힘` : '○ 한 번에 맞힘') + (cell.assisted ? ' · 💡 힌트·도움을 받고' : '')
  }
  if (q.type === 'essay' && cell.verdict === 'partial') return '△ 부분 정답 (확정)'
  return q.type === 'essay' ? '✗ 오답 (확정)' : `✗ ${cell.attempts}번 틀림`
}

function denseLabel(q: Question, cell: Cell, label: string): string {
  if (!label) return ''
  if (cell.help) return cell.going ? '🏃' : '🙋'
  if (q.type === 'essay' && cell.pending) return '📝'
  if (cell.solved) return (cell.attempts > 1 && q.type !== 'essay' ? `○${cell.attempts}` : '○') + (cell.assisted ? '💡' : '')
  if (q.type === 'essay' && cell.verdict === 'partial') return '△'
  return q.type === 'essay' ? '✗' : `✗${cell.attempts}`
}

// 칸에 기호·글자가 있어서 색 안내는 접어 두고, 필요할 때만 펼쳐요
function Legend() {
  // 바깥을 누르면 닫혀요
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.removeAttribute('open')
    }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [])
  return (
    <details ref={ref} className="relative text-sm">
      <summary className="cursor-pointer list-none rounded-xl border border-line bg-white px-3 py-1.5 text-ink-soft">칸 색 안내</summary>
      <div className="absolute right-0 z-30 mt-2 flex w-[min(560px,90vw)] flex-wrap gap-2 rounded-2xl border border-line bg-white p-3 shadow-lg">
        <span className="rounded px-2 py-1 bg-white border border-line-soft">빈칸: 아직 안 함</span>
        <span className="rounded px-2 py-1 bg-ok-cell text-accent-dark font-bold">○ 정답 (몇 번째에 맞혔는지)</span>
        <span className="rounded px-2 py-1 bg-ok-cell text-accent-dark font-bold">○ 💡 힌트·도움을 받고 맞힘</span>
        <span className="rounded px-2 py-1 bg-wrong-cell text-wrong-dark font-bold">✗ 오답 (틀린 횟수)</span>
        <span className="rounded px-2 py-1 bg-help text-ink font-bold">🙋 도움 요청 · 🏃 가는 중</span>
        <span className="rounded px-2 py-1 bg-white text-accent font-bold outline-2 -outline-offset-2 outline-dashed outline-accent">📝 서술형 확인 필요</span>
        <span className="rounded px-2 py-1 bg-partial text-ink font-bold">△ 부분 정답 (교사 확정)</span>
        <span className="rounded px-2 py-1 bg-white border border-line-soft">서술형 칸을 누르면 바로 채점(확인 필요)하거나 확정을 바꿔요</span>
        <span className="rounded px-2 py-1 bg-white border border-line-soft">▦ 촘촘히 보기: ○2 = 2번째에 맞힘 · ✗3 = 3번 틀림. 칸을 누르면 글자 설명과 학생이 쓴 답이 보여요</span>
      </div>
    </details>
  )
}

// [⋯] 더보기: 가끔 쓰는 버튼을 모아 둬요. 바깥을 누르거나 하나를 고르면 닫혀요
function MoreMenu({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.removeAttribute('open')
    }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [])
  return (
    <details ref={ref} className="relative">
      <summary className="flex h-[46px] w-[46px] cursor-pointer list-none items-center justify-center rounded-xl border border-line bg-white text-xl font-bold" aria-label="더보기" title="더보기">
        ⋯
      </summary>
      <div
        className="absolute right-0 z-30 mt-1 flex w-56 flex-col rounded-2xl border border-line-soft bg-white p-1.5 shadow-lg"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) ref.current?.removeAttribute('open')
        }}
      >
        {children}
      </div>
    </details>
  )
}

const MenuItem = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="rounded-xl px-3 py-2 text-left hover:bg-sky-light">
    {children}
  </button>
)

type PendingItem = { no: number; q: Question; cell: Cell }

// 서술형 확인 카드: 학생 사진(또는 타자 답) + AI 판단 + ○ △ × 확정
function EssayCard({ item, onDone }: { item: PendingItem; onDone: () => void }) {
  const { no, q, cell } = item
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [zoom, setZoom] = useState(false)

  const typed = cell.lastAnswer // 타자로 낸 답이면 글, 사진·손글씨면 null

  useEffect(() => {
    if (!cell.lastPhotoPath || typed != null) return
    supabase.storage
      .from('answer-photos')
      .createSignedUrl(cell.lastPhotoPath, 60 * 60)
      .then(({ data }) => setUrl(data?.signedUrl ?? null))
  }, [cell.lastPhotoPath, typed])

  async function decide(v: 'o' | 'partial' | 'x') {
    setBusy(true)
    const { error } = await supabase.rpc('teacher_verdict', { p_photo_event: cell.lastPhotoId, p_verdict: v })
    setBusy(false)
    if (error) return tell(friendly(error))
    onDone()
  }

  // 2분이 지나도 AI 결과가 없으면 기다리지 말라고 알려 줘요 (함수 배포·키 문제일 때)
  const [aiLate, setAiLate] = useState(false)
  useEffect(() => {
    setAiLate(false)
    if (cell.ai || !cell.photoAt) return
    const left = new Date(cell.photoAt).getTime() + 120_000 - Date.now()
    if (left <= 0) return setAiLate(true)
    const t = window.setTimeout(() => setAiLate(true), left)
    return () => window.clearTimeout(t)
  }, [cell.ai, cell.photoAt])

  // [AI 다시 시도]: 채점 함수를 교사 계정으로 다시 불러요
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  async function retryAi() {
    setRetrying(true)
    setRetryError(null)
    const { error } = await supabase.functions.invoke('grade-essay', { body: { event_id: cell.lastPhotoId } })
    if (error) {
      setRetryError(await fnErrorText(error, 'grade-essay', '잠시 뒤 다시 누르거나, 선생님이 바로 채점해 주세요.'))
    }
    setRetrying(false)
    onDone()
  }

  const ai = cell.ai
  const aiLabel = ai?.verdict ? { o: '○ 맞음', partial: '△ 부분', x: '× 틀림' }[ai.verdict] : null

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-sky-light/60 p-3">
      {/* 한 줄: 누구의 몇 번 문제인지 + AI 판단 */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="font-bold text-lg">
          {no}번 · {q.position}번 문제
          {cell.attempts > 1 && <span className="ml-1.5 text-sm font-normal text-ink-soft">({cell.attempts}번째)</span>}
        </span>
        {ai && !ai.error && aiLabel && (
          <span className="rounded-full bg-white px-2.5 py-0.5 text-sm font-bold" title="AI 1차 판단 (확정은 선생님이 해요)">
            🤖 {aiLabel} <span className="font-normal text-ink-soft">{Math.round((ai.confidence ?? 0) * 100)}%</span>
          </span>
        )}
      </div>

      {typed != null ? (
        <p className="rounded-xl bg-white px-3 py-2 text-left whitespace-pre-wrap break-words line-clamp-4" title={typed}>{typed}</p>
      ) : (
        <button onClick={() => setZoom(true)} className="bg-white rounded-xl overflow-hidden w-full h-56 flex items-center justify-center" title="크게 보기">
          {url ? <img src={url} alt={`${no}번 학생 ${q.position}번 답안`} className="max-w-full max-h-full" /> : <span className="text-ink-soft">사진 불러오는 중</span>}
        </button>
      )}

      {!ai ? (
        aiLate ? (
          <p className="text-sm text-wrong">🤖 AI 응답이 없어요. 직접 판단해 주세요. <span className="opacity-70">(grade-essay 함수 배포와 GEMINI_API_KEY를 확인해 보세요)</span></p>
        ) : (
          <p className="text-sm text-ink-soft">🤖 AI가 살펴보는 중...</p>
        )
      ) : ai.error ? (
        <p className="text-sm text-wrong">🤖 AI 채점 실패: 직접 판단해 주세요. <span className="opacity-70">({ai.error.slice(0, 80)})</span></p>
      ) : (
        <details className="text-sm">
          <summary className="cursor-pointer text-ink-soft">AI가 읽은 글 · 이유 보기</summary>
          <p className="mt-1"><span className="text-ink-soft">읽은 글:</span> {ai.read_text}</p>
          <p><span className="text-ink-soft">이유:</span> {ai.reason}</p>
        </details>
      )}
      {(aiLate || ai?.error) && (
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={retryAi} disabled={retrying} className="rounded-xl border border-accent px-3 py-1 text-sm font-bold text-accent disabled:opacity-40">
            {retrying ? '다시 채점하는 중...' : '🔄 AI 다시 시도'}
          </button>
          {retryError && <span className="text-sm text-wrong break-all">{retryError.slice(0, 200)}</span>}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        <button disabled={busy} onClick={() => decide('o')} className="h-12 rounded-xl bg-accent text-white text-2xl font-bold disabled:opacity-40" aria-label="맞음">○</button>
        <button disabled={busy} onClick={() => decide('partial')} className="h-12 rounded-xl bg-partial text-ink text-2xl font-bold border border-ink/20 disabled:opacity-40" aria-label="부분 정답">△</button>
        <button disabled={busy} onClick={() => decide('x')} className="h-12 rounded-xl bg-wrong-bg text-wrong text-2xl font-bold border border-wrong/30 disabled:opacity-40" aria-label="틀림">×</button>
      </div>

      {zoom && url && (
        <div className="fixed inset-0 z-50 bg-ink/90 flex items-center justify-center p-6" onClick={() => setZoom(false)}>
          <img src={url} alt="크게 본 답안" className="max-w-full max-h-full bg-white" />
        </div>
      )}
    </div>
  )
}
