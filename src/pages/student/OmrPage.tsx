import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { ensureStudentSession } from '../../lib/studentSession'
import { friendly } from '../../lib/errors'
import { cellKey, deriveCells, emptyCell, type Cell, type EventRow } from '../../lib/derive'
import { CIRCLED, CIRCLED9, TYPE_LABEL, answerText, correctText, explanationImageUrl, isExam, multiPicked, sheetLabel, type Question, type ReviewItem } from '../../lib/types'
import PhotoCapture from '../../components/PhotoCapture'
import HandwritingPad from '../../components/HandwritingPad'
import MatchLines from '../../components/MatchLines'
import HintDialog from '../../components/HintDialog'
import { SubjectChip } from '../../components/Subject'
import SheetViewer from '../../components/SheetViewer'
import { sheetUrl } from '../../lib/sheet'

type Assignment = { id: string; title: string; is_open: boolean; subject?: string | null; mode?: string | null; peer_help?: boolean | null; sheet_pages?: string[] | null }

// 도움을 요청하고 이만큼 기다렸는데 선생님이 아직 못 오면, 그 문제를 맞힌 친구를 알려 줘요
const BUDDY_AFTER_SEC = 180

export default function OmrPage() {
  const { code = '', no = '' } = useParams()
  const studentNo = Number(no)
  const nav = useNavigate()

  const [seatId, setSeatId] = useState<string | null>(null)
  const [assignment, setAssignment] = useState<Assignment | null>(null)
  const [questions, setQuestions] = useState<Question[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [finished, setFinished] = useState(false)
  const finishedRef = useRef(false) // 실시간 신호를 받을 때 지금 상태를 알려고
  finishedRef.current = finished
  const [review, setReview] = useState<Record<string, ReviewItem> | null>(null)
  const [reviewFailed, setReviewFailed] = useState(false) // 정답·해설을 못 불러옴 (인터넷)
  const reviewSeq = useRef(0)
  const [fatal, setFatal] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [confirmBack, setConfirmBack] = useState(false) // "← 이전으로" 확인 창
  const [celebrate, setCelebrate] = useState(false) // [다 풀었어요] 직후 축하 창
  const [joinedAt, setJoinedAt] = useState<string | null>(null)
  const [nudgeDismissed, setNudgeDismissed] = useState<string | null>(null) // 이 시각 이후 입력이 없으면 다시 안 띄움
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = (msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3000)
  }

  const loadEvents = useCallback(async (sid: string) => {
    const { data } = await supabase.from('events').select('*').eq('seat_id', sid).order('id')
    if (data) setEvents(data as EventRow[])
  }, [])

  // 선생님이 문제를 고쳤을 수 있어서 문제도 새로 불러와요 (12/30)
  const loadQuestions = useCallback(async (aid: string) => {
    const { data } = await supabase.from('questions').select('*').eq('assignment_id', aid).order('position')
    if (data?.length) setQuestions(data as Question[])
  }, [])

  // 정답·해설 불러오기. 인터넷이 잠깐 끊긴 것이면 두 번 더 해 보고, 그래도 안 되면 [다시 불러오기] 버튼을 보여 줘요 (12/30)
  const loadReview = useCallback(async (sid: string) => {
    const seq = ++reviewSeq.current
    setReviewFailed(false)
    let { data, error } = await supabase.rpc('get_review', { p_seat: sid })
    for (const wait of [1000, 3000]) {
      if (!error || /NOT_FINISHED|NOT_CLOSED/.test(error.message)) break
      await new Promise((ok) => setTimeout(ok, wait))
      if (seq !== reviewSeq.current) return // 그사이 새로 부른 것이 있으면 그쪽에 맡겨요
      ;({ data, error } = await supabase.rpc('get_review', { p_seat: sid }))
    }
    if (seq !== reviewSeq.current) return
    if (error) {
      if (/NOT_FINISHED|NOT_CLOSED/.test(error.message)) setReview(null) // 아직 볼 때가 아니에요
      else setReviewFailed(true) // 이미 보이던 정답은 그대로 둬요
      return
    }
    const map: Record<string, ReviewItem> = {}
    for (const r of data as ReviewItem[]) map[r.question_id] = r
    setReview(map)
  }, [])

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null
    let cancelled = false
    ;(async () => {
      try {
        await ensureStudentSession()
        const { data, error } = await supabase.rpc('join_seat', { p_code: code, p_no: studentNo })
        if (error) throw error
        const { seat_id, assignment_id } = data as { seat_id: string; assignment_id: string }

        const [a, q, s, ev] = await Promise.all([
          supabase.from('assignments').select('*').eq('id', assignment_id).single(),
          supabase.from('questions').select('*').eq('assignment_id', assignment_id).order('position'),
          supabase.from('seats').select('finished_at,joined_at').eq('id', seat_id).single(),
          supabase.from('events').select('*').eq('seat_id', seat_id).order('id'),
        ])
        if (a.error) throw a.error
        if (q.error) throw q.error
        if (cancelled) return

        const fin = !!s.data?.finished_at
        setSeatId(seat_id)
        setAssignment(a.data as Assignment)
        setQuestions((q.data ?? []) as Question[])
        setEvents((ev.data ?? []) as EventRow[])
        setFinished(fin)
        setJoinedAt(s.data?.joined_at ?? null)
        if (fin || !a.data.is_open) loadReview(seat_id)

        // 태블릿 화면이 꺼졌다 켜지거나 연결이 다시 붙으면, 그동안 놓친 것(마감·선생님 확정 등)을 새로 불러와요
        const refresh = async () => {
          const [a2, s2] = await Promise.all([
            supabase.from('assignments').select('*').eq('id', assignment_id).single(),
            supabase.from('seats').select('finished_at').eq('id', seat_id).single(),
          ])
          if (cancelled) return
          if (a2.data) setAssignment(a2.data as Assignment)
          if (s2.data) setFinished(!!s2.data.finished_at)
          await Promise.all([loadEvents(seat_id), loadQuestions(assignment_id)])
          if (s2.data?.finished_at || a2.data?.is_open === false) loadReview(seat_id)
          else setReview(null)
        }
        refreshRef.current = refresh

        let subscribedOnce = false
        channel = supabase
          .channel(`student-${seat_id}`)
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'assignments', filter: `id=eq.${assignment_id}` }, (payload) => {
            const next = payload.new as Assignment
            // 마감·다시 열기, 선생님이 문제지 사진을 넣거나 뺐을 때
            setAssignment((prev) => (prev ? { ...prev, is_open: next.is_open, sheet_pages: next.sheet_pages ?? prev.sheet_pages } : prev))
            loadReview(seat_id) // 마감되면 해설이 열리고, 다시 열리면(다 풀지 않은 경우) 닫혀요
          })
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter: `seat_id=eq.${seat_id}` }, () => {
            loadEvents(seat_id)
          })
          // 선생님이 [다시 풀게 하기]를 누르면 바로 다시 풀 수 있게 열어요 (12/30)
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'seats', filter: `id=eq.${seat_id}` }, (payload) => {
            if (!finishedRef.current || (payload.new as { finished_at?: string | null }).finished_at !== null) return
            setFinished(false)
            setCelebrate(false)
            showToast('선생님이 다시 풀 수 있게 열어 줬어요!')
            refresh()
          })
          // 선생님이 정답을 고쳐서 다시 채점하면 내 기록이 바뀌어요
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'events', filter: `seat_id=eq.${seat_id}` }, () => {
            loadEvents(seat_id)
          })
          .subscribe((status) => {
            if (status !== 'SUBSCRIBED') return
            if (subscribedOnce) refresh() // 다시 붙었을 때만
            subscribedOnce = true
          })
      } catch (e) {
        if (!cancelled) setFatal(friendly(e))
      }
    })()
    return () => {
      cancelled = true
      if (channel) supabase.removeChannel(channel)
    }
  }, [code, studentNo, loadEvents, loadReview, loadQuestions])

  // 화면이 다시 보이면 새로 불러오기
  const refreshRef = useRef<(() => Promise<void>) | null>(null)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshRef.current?.()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [])

  const exam = isExam(assignment) // 시험: 맞고 틀림·도움 없이, 마감 뒤에 결과
  const cells = useMemo(() => deriveCells(events, exam), [events, exam])
  const cellOf = (q: Question): Cell => cells.get(cellKey(studentNo, q.id)) ?? emptyCell()

  // 도움 요청 중이면 "지금 몇 번째인지"를 15초마다 확인해요 (다른 친구 요청이 끝나면 순서가 당겨져요)
  const [queue, setQueue] = useState<Record<string, { position: number; total: number }>>({})
  const [now, setNow] = useState(() => Date.now())
  const anyHelp = useMemo(() => [...cells.values()].some((c) => c.help), [cells])
  useEffect(() => {
    if (!seatId || !anyHelp) return setQueue({})
    let alive = true
    const load = async () => {
      const { data } = await supabase.rpc('help_queue', { p_seat: seatId })
      if (!alive || !Array.isArray(data)) return
      const m: Record<string, { position: number; total: number }> = {}
      for (const r of data as { question_id: string; position: number; total: number }[]) m[r.question_id] = r
      setQueue(m)
    }
    load()
    const t = window.setInterval(load, 15_000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [seatId, anyHelp, events])
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])

  const isOpen = assignment?.is_open ?? true
  const locked = finished || !isOpen
  const answeredCount = questions.filter((q) => {
    const c = cellOf(q)
    return c.attempts > 0 || c.photo
  }).length
  const allAnswered = questions.length > 0 && answeredCount === questions.length
  const leftQs = questions.filter((q) => {
    const c = cellOf(q)
    return !(c.attempts > 0 || c.photo)
  })
  // 막 시작했을 때 [1번]~[12번]이 다 떠서 어수선하지 않게: 남은 게 6개 이하거나 절반 넘게 냈을 때만 보여요
  const showLeft = leftQs.length <= 6 || answeredCount * 2 >= questions.length
  // [아직 안 낸 문제]를 누르면 그 문제로 가서 잠깐 반짝여요
  const [jumpTo, setJumpTo] = useState<string | null>(null)
  const goTo = (qid: string) => {
    const el = document.getElementById(`q-${qid}`)
    // 위에 붙어 있는 배너("선생님이 오고 있어요")가 있으면 그 아래에 문제가 오게
    const bar = document.querySelector<HTMLElement>('[data-top-banner]')
    const sticky = bar && getComputedStyle(bar).position === 'sticky'
    if (el && sticky) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - bar.offsetHeight - 24, behavior: 'smooth' })
    else el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setJumpTo(qid)
    window.setTimeout(() => setJumpTo((cur) => (cur === qid ? null : cur)), 2500)
  }

  // 5분 넘게 아무 입력이 없으면 "도움을 눌러도 돼요"를 살짝 띄워요 (도움 요청 중이거나 다 풀었으면 안 띄움)
  const lastActivity = useMemo(() => {
    let last = joinedAt
    for (const e of events) {
      if (['answer', 'photo', 'help_on', 'help_off', 'hint', 'help_group'].includes(e.kind) && (!last || e.created_at > last)) last = e.created_at
    }
    return last
  }, [events, joinedAt])
  const hasUnsolved = questions.some((q) => {
    const c = cellOf(q)
    return !c.solved && !c.pending
  })
  // 선생님이 [🏃 가는 중]을 누른 문제: 화면 맨 위에 큰 배너로 (문제 카드 안 글만으로는 잘 안 보여서)
  const goingQs = locked ? [] : questions.filter((q) => {
    const c = cellOf(q)
    return c.help && c.going
  })
  const showNudge =
    !exam && !locked && !anyHelp && hasUnsolved && !!lastActivity && nudgeDismissed !== lastActivity && now - Date.parse(lastActivity) >= 5 * 60_000

  async function run(qid: string, fn: () => PromiseLike<{ error: { message: string } | null }>) {
    if (!seatId) return
    setBusy((b) => ({ ...b, [qid]: true }))
    // 인터넷이 멈춰도 버튼이 ⏳에 갇히지 않게 20초까지만 기다려요 (답이 들어갔으면 아래 loadEvents에서 보여요)
    const { error } = await Promise.race([
      Promise.resolve(fn()),
      new Promise<{ error: { message: string } }>((ok) => setTimeout(() => ok({ error: { message: 'Failed to fetch' } }), 20_000)),
    ])
    setBusy((b) => ({ ...b, [qid]: false }))
    if (error) showToast(friendly(error))
    await loadEvents(seatId)
  }

  const submit = (q: Question, answer: string) =>
    run(q.id, async () => {
      // 선 잇기 답은 "몇 번째 카드"라서, 선생님이 카드를 고친 뒤 예전 화면으로 내면 맞게 이어도 틀림이 돼요 → 내기 전에 확인
      if (q.matching) {
        const { data } = await supabase.from('questions').select('matching').eq('id', q.id).maybeSingle()
        const now = data?.matching as Question['matching']
        if (now && JSON.stringify([now.left, now.mid, now.right]) !== JSON.stringify([q.matching.left, q.matching.mid, q.matching.right])) {
          setQuestions((qs) => qs.map((x) => (x.id === q.id ? { ...x, matching: now } : x)))
          return { error: { message: 'MATCHING_CHANGED' } }
        }
      }
      return supabase.rpc('submit_answer', { p_seat: seatId, p_question: q.id, p_answer: answer })
    })

  // 서술형: 사진 올리기 → 제출 기록 → AI 1차 채점 요청(기다리지 않음)
  async function submitPhoto(q: Question, blob: Blob) {
    if (!seatId || !assignment) return
    const path = `${assignment.id}/${seatId}/${q.id}/${Date.now()}.jpg`
    const up = await supabase.storage.from('answer-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (up.error) throw new Error(friendly(up.error))
    const { data, error } = await supabase.rpc('submit_photo', { p_seat: seatId, p_question: q.id, p_path: path })
    if (error) throw new Error(friendly(error))
    supabase.functions.invoke('grade-essay', { body: { event_id: (data as { event_id: number }).event_id } })
    showToast('답을 냈어요! 선생님이 확인할 거예요.')
    await loadEvents(seatId)
  }

  // 서술형: 타자로 낸 답 → 제출 기록 → AI 1차 채점 요청(기다리지 않음)
  async function submitEssayText(q: Question, text: string) {
    if (!seatId) return
    const { data, error } = await supabase.rpc('submit_essay_text', { p_seat: seatId, p_question: q.id, p_text: text })
    if (error) throw new Error(friendly(error))
    supabase.functions.invoke('grade-essay', { body: { event_id: (data as { event_id: number }).event_id } })
    showToast('답을 냈어요! 선생님이 확인할 거예요.')
    await loadEvents(seatId)
  }

  const toggleHelp = (q: Question) =>
    run(q.id, () => supabase.rpc('toggle_help', { p_seat: seatId, p_question: q.id }))

  async function finish() {
    if (!seatId) return
    setConfirmFinish(false)
    const { error } = await supabase.rpc('finish_assignment', { p_seat: seatId })
    if (error) return showToast(friendly(error))
    setFinished(true)
    setCelebrate(true)
    await loadEvents(seatId)
    await loadReview(seatId)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  if (fatal) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-6 p-6 text-center">
        <p className="text-2xl font-bold">{fatal}</p>
        <button onClick={() => nav(`/s/${code}`)} className="rounded-2xl bg-accent text-white text-2xl font-bold px-8 py-4">번호 다시 고르기</button>
      </main>
    )
  }
  if (!assignment) {
    return <main className="min-h-dvh flex items-center justify-center text-2xl">불러오는 중...</main>
  }

  // 선생님이 문제지 사진을 붙였으면: 가로 화면은 왼쪽 문제지 · 오른쪽 답, 세로 화면은 위에 문제지
  // 문제마다 문제 글·그림이 있으면 답 칸 위에 보여 주고, 문제지 전체는 버튼으로만
  const hasPrompts = questions.some((q) => q.prompt_text?.trim() || q.prompt_image)
  const sheet = assignment.sheet_pages ?? []
  const hasSheet = sheet.length > 0 && !hasPrompts

  return (
    <main className={`mx-auto p-4 sm:p-6 ${hasSheet ? 'max-w-[1500px]' : 'max-w-3xl pb-[50vh]'}`}>
      {/* 번호 고르는 화면으로. 낸 답은 저장돼 있어서, 내 번호를 다시 누르면 이어서 풀어요 */}
      <button
        onClick={() => setConfirmBack(true)}
        className="mb-3 rounded-xl border border-line bg-white px-4 py-2 text-lg font-bold text-ink-soft"
      >
        ← 이전으로
      </button>
      <header className="flex items-center justify-between gap-4 mb-4">
        <h1 className="flex flex-wrap items-center gap-2 text-3xl sm:text-4xl font-bold break-keep">
          <SubjectChip subject={assignment.subject} big />
          <span>✏️ {assignment.title}</span>
        </h1>
        <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
          <span className="rounded-full bg-accent text-white text-xl sm:text-2xl font-bold px-4 sm:px-5 py-2">{studentNo}번</span>
          {/* 📒 내 기록: 누르면 바로 열려요. 이 태블릿이 잡은 내 자리로 확인하고, 과제가 열려 있을 때만 (026) */}
          {seatId && isOpen && (
            <button
              onClick={() => nav('/record', { state: { seat: seatId, code, no: studentNo } })}
              className="rounded-full border-2 border-accent bg-white px-3 py-1.5 text-base sm:text-lg font-bold text-accent whitespace-nowrap"
            >
              📒 내 기록
            </button>
          )}
        </div>
      </header>

      {/* 얼마나 남았는지 위에서 바로 보여요 (끝이 보이면 끝까지 하기 쉬워요) */}
      {questions.length > 0 && (
        <div className="mb-4 flex items-center gap-3">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={questions.length}
            aria-valuenow={answeredCount}
            aria-label="답을 낸 문제"
            className="h-5 flex-1 overflow-hidden rounded-full border border-line bg-white"
          >
            <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(answeredCount / questions.length) * 100}%` }} />
          </div>
          <span className="shrink-0 text-xl font-bold tabular-nums">
            {allAnswered ? '🎉 다 냈어요!' : `${answeredCount} / ${questions.length} 문제`}
          </span>
        </div>
      )}

      {/* 문제지가 붙어 있도록, 아래 여백(키보드 자리)은 이 묶음 안에 둬요 */}
      <div className={hasSheet ? 'lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(420px,1fr)] lg:items-start lg:gap-6' : ''}>
      {hasSheet && (
        <aside className="sticky top-0 z-10 -mx-1 mb-4 bg-bg px-1 pt-1 lg:top-2 lg:mx-0 lg:mb-0 lg:h-[calc(100dvh-1rem)] lg:px-0 lg:pt-0">
          <SheetViewer pages={sheet} />
        </aside>
      )}
      <div className={hasSheet ? 'pb-[50vh]' : ''}>

      {hasPrompts && sheet.length > 0 && (
        <div className="mb-4">
          <SheetViewer pages={sheet} compact />
        </div>
      )}

      {!isOpen && (
        <p className="mb-4 rounded-2xl bg-sky p-4 text-2xl font-bold text-center">과제가 끝났어요. 정답과 해설을 확인해요.</p>
      )}
      {isOpen && finished && (
        <p className="mb-4 rounded-2xl bg-sky p-4 text-2xl font-bold text-center">
          {exam ? '다 냈어요! 👏 선생님이 마감하면 결과와 해설을 볼 수 있어요.' : '다 풀었어요! 정답과 해설을 확인해요. 👏'}
        </p>
      )}
      {/* 정답·해설이 아직 안 왔을 때: 말없이 비어 있지 않게 */}
      {locked && !(exam && isOpen) && !review && (
        <div role="status" className="mb-4 flex flex-col items-center gap-3 rounded-2xl border-2 border-line bg-white p-4 text-center text-xl font-bold break-keep">
          {reviewFailed ? (
            <>
              <p>정답과 해설을 불러오지 못했어요. 낸 답은 그대로 있어요.</p>
              <button onClick={() => seatId && loadReview(seatId)} className="rounded-2xl bg-accent px-8 py-4 text-2xl font-bold text-white">🔄 다시 불러오기</button>
            </>
          ) : (
            <p>⏳ 정답과 해설을 불러오는 중...</p>
          )}
        </div>
      )}
      {exam && isOpen && !finished && (
        <p className="mb-4 rounded-2xl border-2 border-line bg-white p-3 text-lg sm:text-xl font-bold text-center">📝 시험이에요. 답은 [다 풀었어요]를 누르기 전까지 고칠 수 있어요.</p>
      )}

      {goingQs.length > 0 && (
        <div
          className={`${hasSheet ? 'lg:sticky lg:top-2' : 'sticky top-2'} z-20 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-accent px-5 py-4 text-white shadow-lg ring-4 ring-accent/25`}
          role="status"
          aria-live="polite"
          data-top-banner
        >
          <span className="text-4xl motion-safe:animate-bounce" aria-hidden>🏃</span>
          <div className="min-w-0 flex-1">
            <p className="text-2xl sm:text-3xl font-bold">선생님이 오고 있어요!</p>
            <p className="text-lg">자리에서 기다려 주세요.</p>
          </div>
          {goingQs.map((q) => (
            <button
              key={q.id}
              onClick={() => goTo(q.id)}
              className="shrink-0 rounded-xl bg-white px-4 py-2 text-xl font-bold text-accent-dark"
            >
              {q.position}번 문제 보기
            </button>
          ))}
        </div>
      )}

      {showNudge && (
        <div className={`${hasSheet ? 'lg:sticky lg:top-2' : 'sticky top-2'} z-10 mb-4 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-help bg-white p-4 shadow-md`} role="status">
          <p className="flex-1 min-w-[200px] text-xl font-bold">🤔 어려운 문제가 있나요? 그 문제의 <span className="whitespace-nowrap">🙋 도움</span>을 눌러도 돼요.</p>
          <button onClick={() => setNudgeDismissed(lastActivity)} className="rounded-xl border-2 border-line px-4 py-2 text-lg">
            괜찮아요
          </button>
        </div>
      )}

      <ol className="flex flex-col gap-3">
        {questions.map((q) => (
          <QuestionRow
            key={q.id}
            highlight={jumpTo === q.id}
            q={q}
            cell={cellOf(q)}
            locked={locked}
            busy={!!busy[q.id]}
            review={review?.[q.id] ?? null}
            onSubmit={(a) => submit(q, a)}
            onPhoto={(b) => submitPhoto(q, b)}
            onEssayText={(t) => submitEssayText(q, t)}
            onHelp={() => toggleHelp(q)}
            seatId={seatId}
            queue={queue[q.id] ?? null}
            now={now}
            exam={exam}
            peerHelp={!exam && assignment.peer_help !== false}
            sheetPages={sheet}
          />
        ))}
      </ol>

      {!locked && (
        <div className="mt-8 flex flex-col items-center gap-2">
          <button
            onClick={() => setConfirmFinish(true)}
            disabled={!allAnswered}
            className="w-full max-w-md rounded-2xl bg-accent text-white text-3xl font-bold py-5 disabled:opacity-40"
          >
            다 풀었어요
          </button>
          {!allAnswered && (
            <>
              <p className="text-xl text-ink-soft">모든 문제에 답을 내면 누를 수 있어요 ({answeredCount}/{questions.length})</p>
              {/* 아직 안 낸 문제: 누르면 그 문제로 가요 */}
              {showLeft && <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-lg font-bold">아직 안 낸 문제</span>
                {leftQs.slice(0, 12).map((q) => (
                  <button
                    key={q.id}
                    onClick={() => goTo(q.id)}
                    className="min-w-14 rounded-xl border-2 border-help bg-white px-3 py-2 text-xl font-bold"
                  >
                    {q.position}번
                  </button>
                ))}
                {leftQs.length > 12 && <span className="text-lg text-ink-soft">외 {leftQs.length - 12}문제</span>}
              </div>}
            </>
          )}
        </div>
      )}

      </div>
      </div>

      {/* 다 풀었을 때: 끝까지 해낸 것을 크게 축하해요 (마지막 기억이 좋게) */}
      {celebrate && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4 sm:p-6" role="dialog" aria-modal="true" aria-label="다 풀었어요">
          <div className="relative w-full max-w-md overflow-hidden rounded-3xl bg-white p-6 text-center sm:p-8">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex justify-around text-3xl">
              {['🎉', '⭐', '🎊', '✨', '🌟', '🎉'].map((e, i) => (
                <span key={i} className="celebrate-fall" style={{ animationDelay: `${i * 0.15}s` }}>{e}</span>
              ))}
            </div>
            <div className="celebrate-pop text-7xl sm:text-8xl">🏆</div>
            <p className="mt-3 text-3xl font-bold sm:text-4xl">끝까지 해냈어요!</p>
            <p className="mt-3 text-xl text-ink-soft break-keep">
              {/* 맞힌 수는 보여 주지 않아요: 많이 틀린 아이도 끝까지 한 것을 축하받게 */}
              {exam
                ? `${questions.length}문제 모두 냈어요. 결과는 선생님이 마감하면 볼 수 있어요.`
                : `${questions.length}문제 모두 냈어요. 이제 정답과 해설을 보며 다시 생각해 봐요.`}
            </p>
            <button autoFocus onClick={() => setCelebrate(false)} className="mt-6 w-full rounded-2xl bg-accent py-4 text-2xl font-bold text-white">
              {exam ? '확인' : '정답과 해설 보기'}
            </button>
          </div>
        </div>
      )}

      {/* 실수로 눌렀을 때 쉽게 돌아오게: "계속 풀기"를 크고 눈에 띄게 */}
      {confirmBack && (
        <div className="fixed inset-0 bg-ink/40 flex items-center justify-center p-4 sm:p-6 z-30" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl p-6 sm:p-8 short:p-5 short:gap-3 max-w-md w-full flex flex-col gap-6 text-center">
            <p className="text-2xl sm:text-3xl font-bold break-keep">번호 고르는 화면으로 갈까요?</p>
            <p className="text-xl text-ink-soft break-keep">낸 답은 그대로 있어요. 내 번호를 다시 누르면 이어서 풀 수 있어요.</p>
            <div className="flex gap-4">
              <button onClick={() => nav(`/s/${code}`)} className="flex-1 rounded-2xl border-2 border-line text-2xl py-4">이전으로</button>
              <button autoFocus onClick={() => setConfirmBack(false)} className="flex-1 rounded-2xl bg-accent text-white text-2xl font-bold py-4">✏️ 계속 풀기</button>
            </div>
          </div>
        </div>
      )}
      {confirmFinish && (
        <div className="fixed inset-0 bg-ink/40 flex items-center justify-center p-4 sm:p-6 z-20">
          <div className="bg-white rounded-2xl p-6 sm:p-8 short:p-5 short:gap-3 max-w-md w-full flex flex-col gap-6 text-center">
            <p className="text-2xl font-bold">다 풀었나요?</p>
            <p className="text-xl text-ink-soft">{exam ? '누르면 답을 더 고칠 수 없어요. 결과는 선생님이 마감한 뒤에 볼 수 있어요.' : '누르면 답을 더 고칠 수 없고, 정답과 해설이 나와요.'}</p>
            <div className="flex gap-4">
              <button onClick={() => setConfirmFinish(false)} className="flex-1 rounded-2xl border-2 border-line text-2xl py-4">아직이요</button>
              <button onClick={finish} className="flex-1 rounded-2xl bg-accent text-white text-2xl font-bold py-4">다 풀었어요</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 w-max max-w-[90vw] text-center rounded-2xl bg-ink text-white text-lg sm:text-xl px-6 py-4 z-30">
          {toast}
        </div>
      )}
    </main>
  )
}

/** 답 칸 위에 보이는 문제 글·그림 (선생님이 넣은 과제만). 그림을 누르면 크게 */
// small: 타자 칸 바로 위에 둘 때 (화면 키보드가 올라와도 같이 보이게 그림을 작게)
function QuestionPrompt({ q, small = false }: { q: Question; small?: boolean }) {
  const [big, setBig] = useState(false)
  const text = q.prompt_text?.trim()
  if (!text && !q.prompt_image) return null
  return (
    <div className={`${small ? '' : 'mb-3 '}flex flex-col items-start gap-2`}>
      {text && <p className={`whitespace-pre-wrap break-keep font-bold leading-relaxed ${small ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl'}`}>{text}</p>}
      {q.prompt_image && (
        <button type="button" onClick={() => setBig(true)} className="rounded-xl border border-line-soft bg-white p-1" aria-label={`${q.position}번 그림 크게 보기`}>
          <img src={sheetUrl(q.prompt_image)} alt={`${q.position}번 문제 그림`} className={`${small ? 'max-h-[25vh]' : 'max-h-[45vh]'} w-auto max-w-full rounded-lg`} />
        </button>
      )}
      {big && q.prompt_image && (
        <div className="fixed inset-0 z-50 flex flex-col bg-ink/95" role="dialog" aria-modal="true" aria-label={`${q.position}번 그림 크게 보기`} onClick={() => setBig(false)}>
          <div className="flex justify-end p-3">
            <button type="button" onClick={() => setBig(false)} className="h-11 rounded-xl bg-white px-5 text-lg font-bold text-ink">닫기</button>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-auto p-3">
            <img src={sheetUrl(q.prompt_image)} alt={`${q.position}번 문제 그림`} className="max-h-full max-w-full rounded-lg bg-white" />
          </div>
        </div>
      )}
    </div>
  )
}

// 교사 화면 "👀 학생 화면 미리 보기"에서도 써요 (StudentPreview)
export function QuestionRow(props: {
  highlight?: boolean
  q: Question
  cell: Cell
  locked: boolean
  busy: boolean
  review: ReviewItem | null
  onSubmit: (answer: string) => void
  onPhoto: (blob: Blob) => Promise<void>
  onEssayText: (text: string) => Promise<void>
  onHelp: () => void
  seatId: string | null
  queue: { position: number; total: number } | null
  now: number
  exam: boolean
  peerHelp: boolean
  sheetPages?: string[] // 문제지 사진: 서술형 손글씨 판에서 문제 글·그림이 없을 때 보여 줘요
}) {
  const { highlight, q, cell, locked, busy, review, onSubmit, onPhoto, onEssayText, onHelp, seatId, queue, now, exam, peerHelp, sheetPages } = props
  const [hintOpen, setHintOpen] = useState(false)
  const [askCall, setAskCall] = useState(false) // "선생님을 부를까요?" 확인 중
  // 🙋 버튼: 힌트가 있고 아직 요청 전이면 힌트부터, 이미 요청 중이면 취소.
  // 힌트 창이 없으면 잘못 누른 것일 수 있어서 부르기 전에 한 번 더 물어봐요
  const pressHelp = () => {
    if (!exam && !cell.help && q.has_hint && seatId) setHintOpen(true) // 시험에서는 힌트 없이 바로 선생님을 불러요
    else if (!cell.help) setAskCall(true)
    else onHelp()
  }
  // 선생님이 못 오고 있으면(도움 요청 3분 뒤, 가는 중 아님) 이 문제를 맞힌 친구 번호를 받아요 (30초마다 새로)
  const waitedSec = cell.help && cell.helpAt ? (now - Date.parse(cell.helpAt)) / 1000 : 0
  const buddyTime = peerHelp && !locked && cell.help && !cell.going && waitedSec >= BUDDY_AFTER_SEC
  const [buddies, setBuddies] = useState<number[]>([])
  const tick = Math.floor(now / 30_000)
  useEffect(() => {
    if (!buddyTime || !seatId) return setBuddies([])
    let alive = true
    supabase.rpc('help_buddies', { p_seat: seatId, p_question: q.id }).then(({ data }) => {
      if (alive && Array.isArray(data)) setBuddies(data as number[])
    })
    return () => {
      alive = false
    }
  }, [buddyTime, seatId, q.id, tick])

  // 선생님이 "다 같이 설명"한 지 5분 안이면 앞을 보라고 알려요
  const groupNow = !!cell.groupAt && !cell.solved && !cell.help && now - Date.parse(cell.groupAt) < 5 * 60_000
  const [text, setText] = useState(cell.solved ? '' : cell.lastAnswer ?? '')
  const [pick, setPick] = useState<string | null>(null) // 객관식: 고른 보기 (아직 안 냄)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [drawing, setDrawing] = useState(false) // 화면 손글씨 판 열림
  const [typing, setTyping] = useState(false) // 타자 칸 열림
  const [essayText, setEssayText] = useState('')
  const [sending, setSending] = useState(false)
  const [essayError, setEssayError] = useState<string | null>(null)

  async function sendEssayText() {
    if (!essayText.trim()) return
    setSending(true)
    setEssayError(null)
    try {
      await onEssayText(essayText)
      setTyping(false)
      setEssayText('')
    } catch (e) {
      setEssayError(String((e as Error)?.message ?? e))
    } finally {
      setSending(false)
    }
  }
  const cameraRef = useRef<HTMLInputElement>(null)
  const disabled = cell.solved || locked || busy
  const matching = q.type === 'short' ? q.matching : null
  // ⌨️ 타자 칸이 열려 있으면 문제 글·그림을 답 칸 바로 위로 옮겨요 (키보드가 올라와도 문제와 답이 같이 보이게)
  const typingOpen = q.type === 'essay' && typing && !cell.solved && !locked

  return (
    <li
      id={`q-${q.id}`}
      className={`scroll-mt-4 rounded-2xl border-2 p-4 transition-shadow ${highlight ? 'ring-4 ring-help/60 ' : ''}${
        cell.help ? 'bg-white border-help' : cell.solved ? 'bg-ok-bg/60 border-accent/30' : !exam && (cell.attempts > 0 || cell.verdict === 'x') ? 'bg-white border-wrong/40' : 'bg-white border-line-soft'
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="w-16 sm:w-20 shrink-0">
          <div className="font-display text-3xl sm:text-4xl">{q.position}번</div>
          {sheetLabel(q) && (
            <div className="mt-0.5 mb-1 inline-block rounded-xl bg-sky-light px-1.5 text-sm sm:text-base font-bold leading-snug break-keep" title="학습지에 적힌 번호">📄 {sheetLabel(q)}</div>
          )}
          <div className="text-sm sm:text-base text-ink-soft">{matching ? '선 잇기' : TYPE_LABEL[q.type]}</div>
        </div>

        {/* 휴대폰 세로에서는 답 칸이 번호 아래 줄로 내려가요 */}
        <div className="flex-1 basis-full min-w-0 sm:basis-auto sm:min-w-[260px]">
          {!typingOpen && <QuestionPrompt q={q} />}
          {q.type === 'choice' && (
            // 보기를 고르고 [확인]을 눌러야 내요 (잘못 누른 것이 오답으로 남지 않게)
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {CIRCLED.map((c, i) => {
                const val = String(i + 1)
                const picked = !cell.solved && !locked && pick === val
                const submitted = pick == null && cell.lastAnswer === val
                // 시험: 낸 답은 맞고 틀림 없이 버터색으로만 표시해요
                return (
                  <button
                    key={val}
                    disabled={disabled}
                    onClick={() => setPick(pick === val ? null : val)}
                    aria-label={`${i + 1}번 보기`}
                    aria-pressed={picked}
                    className={`w-13 h-13 text-3xl sm:w-16 sm:h-16 sm:text-4xl rounded-full leading-none border-2 ${
                      picked
                        ? 'bg-white border-accent text-accent ring-4 ring-accent/30'
                        : submitted
                          ? exam
                            ? 'bg-sky border-sky text-ink'
                            : cell.lastCorrect
                            ? 'bg-accent text-white border-accent'
                            : 'bg-wrong-bg border-wrong text-wrong'
                          : 'bg-sky-light border-line-soft'
                    } disabled:opacity-60 ${submitted ? 'disabled:opacity-100' : ''}`}
                  >
                    {c}
                  </button>
                )
              })}
              {!cell.solved && !locked && (
                <button
                  disabled={disabled || pick == null}
                  onClick={() => {
                    if (pick) onSubmit(pick)
                    setPick(null)
                  }}
                  className="shrink-0 h-13 sm:h-16 px-5 rounded-xl bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40"
                >
                  {busy ? '⏳' : '확인'}
                </button>
              )}
            </div>
          )}

          {matching && (
            <MatchLines
              key={JSON.stringify([matching.left, matching.mid, matching.right])} // 카드가 바뀌면 그리던 선을 비워요
              matching={matching}
              answer={cell.lastAnswer}
              solved={cell.solved}
              wrong={!exam && cell.attempts > 0 && !cell.solved}
              busy={busy}
              disabled={disabled}
              showSubmit={!cell.solved && !locked}
              onSubmit={onSubmit}
            />
          )}

          {q.type === 'short' && !matching && !!q.multi_choice && (
            <MultiChoiceInputs q={q} n={q.multi_choice} cell={cell} busy={busy} disabled={disabled} exam={exam} showSubmit={!cell.solved && !locked} onSubmit={onSubmit} />
          )}

          {q.type === 'short' && !matching && !q.multi_choice && q.blanks && q.blanks.length >= 2 && (
            <BlankInputs q={q} blanks={q.blanks} cell={cell} busy={busy} disabled={disabled} showSubmit={!cell.solved && !locked} onSubmit={onSubmit} />
          )}

          {q.type === 'short' && !matching && !q.multi_choice && !(q.blanks && q.blanks.length >= 2) && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (text.trim()) onSubmit(text)
              }}
            >
              <input
                value={cell.solved ? cell.lastAnswer ?? '' : text}
                onChange={(e) => setText(e.target.value)}
                disabled={disabled}
                inputMode={q.numeric_input ? 'numeric' : 'text'}
                enterKeyHint="done"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-label={`${q.position}번 답`}
                onFocus={(e) => {
                  const el = e.currentTarget
                  // 화면 키보드가 올라온 뒤 입력 칸을 가운데로
                  setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350)
                }}
                className="min-w-0 flex-1 sm:flex-none sm:w-44 h-16 rounded-xl border-2 border-line px-4 text-3xl disabled:bg-sky-light"
              />
              {!cell.solved && !locked && (
                <button disabled={disabled || !text.trim()} className="shrink-0 h-16 px-5 sm:px-6 rounded-xl bg-accent text-white text-2xl font-bold disabled:opacity-40">
                  {busy ? '⏳' : '확인'}
                </button>
              )}
            </form>
          )}

          {q.type === 'essay' && (
            <>
              {!cell.solved && !locked ? (
                <div className="flex flex-wrap gap-2">
                  {/* 버튼을 누르는 순간 바로 카메라를 열어야 아이패드에서도 동작해요 */}
                  <button
                    onClick={() => cameraRef.current?.click()}
                    disabled={busy}
                    className="h-16 px-4 sm:px-5 rounded-xl bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40"
                  >
                    📷 찍기
                  </button>
                  <button
                    onClick={() => setDrawing(true)}
                    disabled={busy}
                    className="h-16 px-4 sm:px-5 rounded-xl bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40"
                  >
                    ✏️ 손글씨
                  </button>
                  <button
                    onClick={() => setTyping((t) => !t)}
                    disabled={busy}
                    className={`h-16 px-4 sm:px-5 rounded-xl text-xl sm:text-2xl font-bold border-2 border-accent disabled:opacity-40 ${typing ? 'bg-white text-accent' : 'bg-accent text-white'}`}
                  >
                    ⌨️ 타자
                  </button>
                </div>
              ) : (
                <span className="text-xl text-ink-soft">{cell.photo ? '✅ 답을 냈어요' : '—'}</span>
              )}
              {cell.photo && !cell.solved && !locked && !typing && (
                <p className="mt-2 text-base text-ink-soft">다시 내고 싶으면 위 버튼을 눌러요.</p>
              )}
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) setPhotoFile(f)
                }}
              />
            </>
          )}
          {/* 결과는 답 칸 바로 아래에 (줄이 넘쳐 도움 버튼이 밀려나지 않게) */}
          <Status q={q} cell={cell} exam={exam} review={review} />
        </div>

        {!cell.solved && !locked && (
          <button
            onClick={pressHelp}
            disabled={busy}
            className={`ml-auto h-16 px-4 sm:px-5 rounded-xl text-lg sm:text-xl font-bold whitespace-nowrap border-2 ${cell.help ? 'bg-help border-help text-ink' : 'bg-white border-help text-ink'}`}
          >
            {exam ? (cell.help ? '🙋 부르는 중' : '🙋 선생님 불러요') : cell.help ? '🙋 요청 중' : '🙋 도움'}
          </button>
        )}
      </div>

      {/* 기다리는 동안 안내 */}
      {cell.help && !locked && (
        <div className={`mt-3 rounded-xl px-4 py-3 text-lg font-bold ${cell.going ? 'bg-accent text-white' : 'bg-help/25 text-ink'}`} role="status">
          {cell.going ? (
            <>🏃 선생님이 오고 있어요!</>
          ) : (
            <>
              🙋 선생님이 순서대로 갈게요{queue ? ` (지금 ${queue.position}번째)` : ''}
              <span className="block text-base font-normal">그동안 다른 문제를 먼저 풀어도 돼요.</span>
              {buddies.length > 0 && (
                <span className="mt-2 block rounded-xl bg-white px-3 py-2 text-lg">
                  🤝 선생님이 조금 바빠요. <b>{buddies.map((n) => `${n}번`).join(', ')}</b> 친구가 이 문제를 맞혔어요. 가서 물어봐도 돼요!
                  <span className="block text-base font-normal text-ink-soft">친구에게는 답 말고, 어떻게 풀었는지 물어봐요.</span>
                </span>
              )}
            </>
          )}
        </div>
      )}
      {groupNow && !locked && (
        <div className="mt-3 rounded-xl bg-help/25 px-4 py-3 text-lg font-bold text-ink" role="status">
          📣 선생님이 앞에서 이 문제를 설명해요. 앞을 봐 주세요!
        </div>
      )}
      {!exam && q.has_hint && cell.hintSeen && !cell.solved && !locked && !cell.help && seatId && (
        <button onClick={() => setHintOpen(true)} className="mt-2 text-base text-accent underline">💡 힌트 다시 보기</button>
      )}
      {askCall && !cell.help && !cell.solved && !locked && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="선생님 부르기 확인">
          <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl bg-white p-6 text-center">
            <div className="text-5xl short:hidden" aria-hidden="true">🙋</div>
            <p className="text-2xl font-bold break-keep">{q.position}번 문제, 선생님을 부를까요?</p>
            <div className="flex gap-3">
              <button onClick={() => setAskCall(false)} className="flex-1 rounded-2xl border-2 border-line py-4 text-2xl">아니요</button>
              <button
                onClick={() => {
                  setAskCall(false)
                  onHelp()
                }}
                disabled={busy}
                className="flex-1 rounded-2xl bg-accent py-4 text-2xl font-bold text-white disabled:opacity-50"
              >
                네, 불러요
              </button>
            </div>
          </div>
        </div>
      )}
      {hintOpen && seatId && (
        <HintDialog
          seatId={seatId}
          questionId={q.id}
          position={q.position}
          hintCount={q.hint_count ?? (q.has_hint ? 1 : 0)}
          seenStep={cell.hintStep}
          seenAt={cell.hintAt}
          onCallTeacher={() => {
            setHintOpen(false)
            if (!cell.help) onHelp()
          }}
          onClose={() => setHintOpen(false)}
        />
      )}

      {typingOpen && (
        <div className="mt-4 flex flex-col gap-2">
          <QuestionPrompt q={q} small />
          <textarea
            value={essayText}
            onChange={(e) => setEssayText(e.target.value)}
            disabled={sending}
            rows={4}
            maxLength={1000}
            placeholder="여기에 답을 써요"
            aria-label={`${q.position}번 서술형 답`}
            onFocus={(e) => {
              const el = e.currentTarget
              setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350)
            }}
            className="w-full rounded-xl border-2 border-line p-4 text-2xl leading-relaxed disabled:bg-sky-light"
          />
          {essayError && <p className="text-xl font-bold text-wrong">{essayError}</p>}
          <div className="flex justify-end gap-2">
            <button onClick={() => setTyping(false)} disabled={sending} className="h-14 px-5 rounded-xl border-2 border-line text-xl">
              닫기
            </button>
            <button
              onClick={sendEssayText}
              disabled={sending || !essayText.trim()}
              className="h-14 px-6 rounded-xl bg-accent text-white text-xl font-bold disabled:opacity-40"
            >
              {sending ? '보내는 중...' : '제출'}
            </button>
          </div>
        </div>
      )}

      {review && (
        <div className="mt-4 rounded-xl bg-sky-light p-4 text-lg sm:text-xl flex flex-col gap-2 break-words">
          <div className="flex flex-wrap gap-x-8 gap-y-1">
            <span>내 답: <b>{answerText(q.type, cell.lastAnswer, q.multi_choice, q.matching)}</b></span>
            <span>정답: <b className="text-accent">{correctText(q.type, review, q.multi_choice, q.matching)}</b></span>
          </div>
          {review.explanation && <p className="whitespace-pre-wrap">💡 {review.explanation}</p>}
          {review.explanation_image && (
            <img src={explanationImageUrl(review.explanation_image)} alt={`${q.position}번 해설 사진`} className="max-h-96 w-auto rounded-xl bg-white" />
          )}
        </div>
      )}

      {photoFile && (
        <PhotoCapture
          file={photoFile}
          onRetake={setPhotoFile}
          onClose={() => setPhotoFile(null)}
          onSubmit={async (blob) => {
            await onPhoto(blob)
            setPhotoFile(null)
          }}
        />
      )}

      {drawing && (
        <HandwritingPad
          problem={{ position: q.position, text: q.prompt_text, image: q.prompt_image, sheet: sheetPages }}
          onClose={() => setDrawing(false)}
          onSubmit={async (blob) => {
            await onPhoto(blob)
            setDrawing(false)
          }}
        />
      )}
    </li>
  )
}

/** 모두 고르기: 번호를 여러 개 눌러 고르고 [확인]. 작은 번호부터 붙여 보내요 (①⑤ → "15") */
function MultiChoiceInputs({ n, cell, busy, disabled, exam, showSubmit, onSubmit }: {
  q: Question
  n: number
  cell: Cell
  busy: boolean
  disabled: boolean
  exam: boolean
  showSubmit: boolean
  onSubmit: (answer: string) => void
}) {
  const [picks, setPicks] = useState<number[]>([])
  const submitted = multiPicked(cell.lastAnswer)
  const choosing = picks.length > 0 // 고르는 중이면 낸 답 표시는 잠깐 숨겨요
  const toggle = (k: number) => setPicks((ps) => (ps.includes(k) ? ps.filter((x) => x !== k) : [...ps, k].sort((a, b) => a - b)))
  return (
    <div>
      {showSubmit && <p className="mb-1.5 text-base sm:text-lg font-bold text-ink-soft">알맞은 것을 <u>모두</u> 눌러요</p>}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {CIRCLED9.slice(0, Math.min(9, Math.max(2, n))).map((c, i) => {
          const k = i + 1
          const picked = showSubmit && picks.includes(k)
          const was = !choosing && submitted.includes(k)
          return (
            <button
              key={k}
              type="button"
              disabled={disabled}
              onClick={() => toggle(k)}
              aria-label={`${k}번 보기`}
              aria-pressed={picked}
              className={`w-13 h-13 text-3xl sm:w-16 sm:h-16 sm:text-4xl rounded-full leading-none border-2 ${
                picked
                  ? 'bg-accent-dark border-accent-dark text-white ring-4 ring-accent/30'
                  : was
                    ? exam
                      ? 'bg-sky border-sky text-ink'
                      : cell.lastCorrect
                        ? 'bg-accent text-white border-accent'
                        : 'bg-wrong-bg border-wrong text-wrong'
                    : 'bg-sky-light border-line-soft'
              } disabled:opacity-60 ${was ? 'disabled:opacity-100' : ''}`}
            >
              {c}
            </button>
          )
        })}
        {showSubmit && (
          <button
            type="button"
            disabled={disabled || picks.length === 0}
            onClick={() => {
              onSubmit(picks.join(''))
              setPicks([])
            }}
            className="shrink-0 h-13 sm:h-16 px-5 rounded-xl bg-accent text-white text-xl sm:text-2xl font-bold disabled:opacity-40"
          >
            {busy ? '⏳' : '확인'}
          </button>
        )}
      </div>
    </div>
  )
}

/** 빈칸이 여러 개인 문제: 칸마다 답 하나씩 넣으면 띄어 써서 하나로 보내요 ("546 728") */
function BlankInputs({ q, blanks, cell, busy, disabled, showSubmit, onSubmit }: {
  q: Question
  busy: boolean
  blanks: string[]
  cell: Cell
  disabled: boolean
  showSubmit: boolean
  onSubmit: (answer: string) => void
}) {
  const n = blanks.length
  const split = (s: string | null | undefined) => {
    const p = (s ?? '').trim().split(/\s+/).filter(Boolean)
    return p.length === n ? p : Array<string>(n).fill('')
  }
  const [parts, setParts] = useState<string[]>(() => split(cell.solved ? '' : cell.lastAnswer))
  const refs = useRef<(HTMLInputElement | null)[]>([])
  const shown = cell.solved ? split(cell.lastAnswer) : parts
  const clean = parts.map((p) => p.replace(/\s+/g, ''))
  const full = clean.every(Boolean)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        // 빈 칸이 남았으면 그 칸으로 옮겨 가요
        const empty = clean.findIndex((p) => !p)
        if (empty >= 0) return refs.current[empty]?.focus()
        onSubmit(clean.join(' '))
      }}
    >
      <p className="mb-1.5 text-base sm:text-lg font-bold text-ink-soft">빈칸 {n}개 · 한 칸에 답 하나씩</p>
      <div className="flex flex-wrap items-center gap-2">
        {blanks.map((name, i) => (
          <label key={i} className="flex items-center gap-1.5">
            {name.trim() && <span className="text-xl sm:text-2xl font-bold">{name}</span>}
            <input
              ref={(el) => { refs.current[i] = el }}
              value={shown[i] ?? ''}
              onChange={(e) => setParts((ps) => ps.map((p, j) => (j === i ? e.target.value : p)))}
              disabled={disabled}
              inputMode={q.numeric_input ? 'numeric' : 'text'}
              enterKeyHint={i < n - 1 ? 'next' : 'done'}
              onKeyDown={(e) => {
                // 키보드의 [다음]/엔터: 다음 칸으로
                if (e.key === 'Enter' && i < n - 1) {
                  e.preventDefault()
                  refs.current[i + 1]?.focus()
                }
              }}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={`${q.position}번 ${name.trim() || `${i + 1}번째`} 빈칸`}
              onFocus={(e) => {
                const el = e.currentTarget
                setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350)
              }}
              className="w-24 sm:w-28 h-16 rounded-xl border-2 border-line px-3 text-3xl text-center disabled:bg-sky-light"
            />
          </label>
        ))}
        {showSubmit && (
          <button disabled={disabled || !full} className="shrink-0 h-16 px-5 sm:px-6 rounded-xl bg-accent text-white text-2xl font-bold disabled:opacity-40">
            {busy ? '⏳' : '확인'}
          </button>
        )}
      </div>
    </form>
  )
}

function Status({ q, cell, exam, review }: { q: Question; cell: Cell; exam: boolean; review: ReviewItem | null }) {
  const base = 'mt-2 inline-block text-lg sm:text-xl font-bold whitespace-nowrap rounded-full px-3.5 py-1'
  if (exam) {
    // 시험: 마감 뒤에만 결과, 그 전에는 냈는지만
    if (review) {
      const ok = q.type === 'essay' ? review.my_verdict : review.my_correct == null ? null : review.my_correct ? 'o' : 'x'
      if (ok === 'o') return <span className="mt-2 inline-block text-lg sm:text-xl font-bold whitespace-nowrap text-accent-dark">⭕ 맞았어요!</span>
      if (ok === 'partial') return <span className={`${base} bg-partial text-ink`}>△</span>
      if (ok === 'x') return <span className={`${base} bg-wrong-bg text-wrong`}>✗</span>
      return null
    }
    if (cell.attempts > 0 || cell.photo) return <span className={`${base} text-ink-soft`}>✓ 답을 적었어요</span>
    return null
  }
  if (cell.solved) return <span className="mt-2 inline-block text-lg sm:text-xl font-bold whitespace-nowrap text-accent-dark">⭕ 맞았어요!</span>
  if (q.type === 'essay') {
    if (cell.pending) return <span className={`${base} text-ink-soft`}>⏳ 선생님 확인 중</span>
    if (cell.verdict === 'partial') return <span className={`${base} bg-partial text-ink`}>△ 조금만 더</span>
    if (cell.verdict === 'x') return <span className={`${base} bg-wrong-bg text-wrong`}>✗ 다시 해 봐요</span>
    return null
  }
  if (cell.attempts > 0) return <span className={`${base} bg-wrong-bg text-wrong`}>✗ 다시 해 봐요</span>
  return null
}
