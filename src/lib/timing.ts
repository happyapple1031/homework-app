import { cellKey, type EventRow } from './derive'

// 문제별 걸린 시간 (기획서 5장, 2026-11-27 고침)
//
// 학생마다 "그 문제를 붙잡고 있었다는 신호"를 시간 순으로 늘어놓아요.
//   신호 = 답 제출(answer) · 서술형 제출(photo) · 도움 요청(help_on) · 힌트 보기(hint)
// 두 신호 사이의 시간은 "뒤에 온 신호의 문제"에 쓴 시간으로 봐요.
// 걸린 시간 = 그 문제에 쓴 시간을 "처음 답을 낼 때까지" 모두 더한 것.
//
// 예) 10:00 2번 답 → 10:01 3번 도움 요청 → 10:02 4번 답 → 10:06 3번 답
//     3번 = (10:00~10:01) + (10:02~10:06) = 5분   ← 기다리는 동안 4번 푼 1분은 빼요
//     4번 = (10:01~10:02) = 1분                   ← 3번에서 막힌 시간이 4번에 섞이지 않아요
// 첫 신호는 자리에 들어온 시각(seats.joined_at)부터 세요.
//
// 언제까지 셀까 (2026-12-02):
//   untilCorrect = false → 처음 답을 낼 때까지 (시험 모드, "첫 답까지")
//   untilCorrect = true  → 맞힐 때까지 (연습 모드). 못 맞혔으면 마지막으로 답을 낸 때까지.
//     서술형은 맞고 틀림을 선생님이 나중에 정하니, 마지막으로 낸 답까지 세요 (○ 확정되면 더 못 내요).
//   예) 10:03 2번 90(틀림) → 힌트 3번 → 10:05 2번 92(맞음): 첫 답까지 5초, 맞힐 때까지 약 2분 20초

export type SeatTime = { student_no: number; joined_at: string | null }

const SIGNAL = new Set<EventRow['kind']>(['answer', 'photo', 'help_on', 'hint'])
const SUBMIT = new Set<EventRow['kind']>(['answer', 'photo'])

/**
 * 학생 한 명의 신호를 시간 순으로 훑으며 구간을 문제에 나눠 줘요 (걸린 시간·그중 기다림이 같이 씀).
 * measure(a, b) = a~b 구간에서 셀 초. 문제별로 "마지막으로 답을 낸 때까지" 쌓인 값을 돌려줘요.
 */
function walk(list: EventRow[], joinedAt: string | null, untilCorrect: boolean, measure: (a: number, b: number) => number): Map<string, number> {
  let prev: string | null = joinedAt
  const spent = new Map<string, number>() // 문제별로 쌓인 시간
  const rec = new Map<string, number>() // 답을 낼 때마다 그때까지 쌓인 시간
  const done = new Set<string>() // 더는 세지 않는 문제
  for (const e of list) {
    if (!SIGNAL.has(e.kind)) continue
    const qid = e.question_id!
    if (prev && !done.has(qid)) {
      const a = Date.parse(prev)
      const b = Date.parse(e.created_at)
      if (b > a) spent.set(qid, (spent.get(qid) ?? 0) + measure(a, b))
    }
    if (SUBMIT.has(e.kind) && !done.has(qid)) {
      rec.set(qid, spent.get(qid) ?? 0)
      if (!untilCorrect || (e.kind === 'answer' && e.is_correct === true)) done.add(qid)
    }
    prev = e.created_at
  }
  return rec
}

function groupByStudent(events: EventRow[]): Map<number, EventRow[]> {
  const byStudent = new Map<number, EventRow[]>()
  for (const e of events) {
    if (!e.question_id) continue
    const list = byStudent.get(e.student_no) ?? []
    list.push(e)
    byStudent.set(e.student_no, list)
  }
  for (const list of byStudent.values()) list.sort((a, b) => a.id - b.id)
  return byStudent
}

/** cellKey(번호, 문제) → 걸린 초. untilCorrect면 맞힐 때까지(연습), 아니면 첫 답까지 */
export function computeDurations(events: EventRow[], seats: SeatTime[], untilCorrect = false): Map<string, number> {
  const joined = new Map(seats.map((s) => [s.student_no, s.joined_at]))
  const out = new Map<string, number>()
  for (const [no, list] of groupByStudent(events)) {
    for (const [qid, sec] of walk(list, joined.get(no) ?? null, untilCorrect, (a, b) => (b - a) / 1000)) out.set(cellKey(no, qid), Math.round(sec))
  }
  return out
}

/**
 * 걸린 시간 중 "도움 요청이 걸려 있던" 시간 (computeDurations와 같은 구간에서 셈)
 * 예) 2번 도움 요청 10:20 → (아무 입력 없음) → 선생님 해결 10:50 → 6번 답 10:54
 *     6번 걸린 시간 34분, 그중 도움 기다림 30분 → 실제로 붙잡은 시간은 약 4분
 * 어느 문제의 요청이든 학생 한 명의 기다림 구간을 합쳐서(겹치면 한 번만) 셉니다.
 * 아직 끝나지 않은 요청은 now(없으면 지금)까지로 봐요.
 */
export function computeWaitInside(events: EventRow[], seats: SeatTime[], now: number = Date.now(), untilCorrect = false): Map<string, number> {
  const joined = new Map(seats.map((s) => [s.student_no, s.joined_at]))
  const out = new Map<string, number>()
  for (const [no, all] of groupByStudent(events)) {
    // 1) 기다림 구간 만들기: help_on → help_going / help_off (문제별)
    const open = new Map<string, number>()
    const windows: [number, number][] = []
    for (const e of all) {
      const t = Date.parse(e.created_at)
      if (e.kind === 'help_on') open.set(e.question_id!, t)
      else if ((e.kind === 'help_going' || e.kind === 'help_off') && open.has(e.question_id!)) {
        windows.push([open.get(e.question_id!)!, t])
        open.delete(e.question_id!)
      }
    }
    for (const t of open.values()) windows.push([t, now])
    if (windows.length === 0) continue
    // 겹치는 구간은 합쳐요
    windows.sort((a, b) => a[0] - b[0])
    const merged: [number, number][] = []
    for (const w of windows) {
      const last = merged[merged.length - 1]
      if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1])
      else merged.push([w[0], w[1]])
    }
    const overlap = (a: number, b: number) => merged.reduce((s, [x, y]) => s + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0)

    // 2) computeDurations와 같은 방식으로 구간을 문제에 나눠 주면서 겹친 시간을 셈
    for (const [qid, s] of walk(all, joined.get(no) ?? null, untilCorrect, (a, b) => overlap(a, b) / 1000)) {
      const sec = Math.round(s)
      if (sec > 0) out.set(cellKey(no, qid), sec)
    }
  }
  return out
}

/**
 * 도움 기다린 시간: 도움 요청부터 선생님이 출발(help_going)하거나 요청이 끝날(help_off) 때까지.
 * now를 주면 아직 기다리는 중인 요청도 지금까지 센 시간을 더해요.
 * waits: cellKey → 기다린 초 합계 / each: 끝난 요청 하나하나의 기다린 초 (반 평균 계산용)
 */
export function computeWaits(events: EventRow[], now?: number): { waits: Map<string, number>; each: number[] } {
  const waits = new Map<string, number>()
  const each: number[] = []
  const open = new Map<string, number>() // cellKey → 요청 시각(ms)
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (!e.question_id) continue
    const key = cellKey(e.student_no, e.question_id)
    const t = Date.parse(e.created_at)
    if (e.kind === 'help_on') open.set(key, t)
    else if ((e.kind === 'help_going' || e.kind === 'help_off') && open.has(key)) {
      const sec = Math.max(0, Math.round((t - open.get(key)!) / 1000))
      waits.set(key, (waits.get(key) ?? 0) + sec)
      each.push(sec)
      open.delete(key)
    }
  }
  if (now != null) {
    for (const [key, t] of open) waits.set(key, (waits.get(key) ?? 0) + Math.max(0, Math.round((now - t) / 1000)))
  }
  return { waits, each }
}

/** 가운데 값 (한두 명이 오래 딴짓해도 덜 흔들려요) */
export function median(nums: number[]): number | null {
  if (nums.length === 0) return null
  const s = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

export function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}초`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m >= 10 || s === 0) return `${m}분`
  return `${m}분 ${s}초`
}
