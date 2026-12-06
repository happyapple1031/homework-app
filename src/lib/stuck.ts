import { cellKey, type Cell, type EventRow } from './derive'
import type { Question } from './types'

// "도움 요청은 안 했지만 막힌 것 같은 학생" 찾기
//
// 1) 오래 멈춤: 마지막으로 뭔가 한 뒤(답 내기·도움·힌트 등) 기준 시간이 지나도록 아무 입력이 없음
//    기준 시간 = max(선생님이 정한 분, 그 문제의 반 보통 시간 × 2)
// 2) 여러 번 틀림: 한 문제를 3번 이상 틀리고 아직 못 맞힘
// 3) 연속 틀림(헛바퀴): 최근에 답한 STREAK문제의 "처음 답"이 모두 틀림.
//    문제 유형이 적혀 있으면 같은 유형끼리 먼저 봐요 ("받아올림 곱셈 3문제 연속"). 유형이 없어도 문제 순서대로 봐요.
//    계속 틀리는 아이일수록 도움을 잘 안 눌러요 (Kai & Heffernan 2018)
// 이미 🙋 도움을 요청 중이거나, 다 풀었거나, 과제가 마감됐으면 빼요.
// 멈춘 문제는 "아직 안 푼 첫 문제"로 추정해요 (아이들은 대부분 순서대로 풀어요).

export type StuckItem = {
  no: number
  q: Question
  reason: 'idle' | 'wrong' | 'streak'
  idleSec: number // 마지막 입력 뒤로 지난 초
  thresholdSec: number
  wrongCount: number
  since: string // 마지막 입력 시각 (확인 표시를 이 시각에 묶어요)
  streak?: { qs: Question[]; topic: string | null } // reason이 'streak'일 때: 연속으로 처음에 틀린 문제들
}

const ACTIVITY = new Set<EventRow['kind']>(['answer', 'photo', 'help_on', 'help_off', 'hint', 'help_group'])
export const WRONG_LIMIT = 3
export const STREAK = 3

export function findStuck(opts: {
  events: EventRow[]
  seats: { student_no: number; user_id: string | null; joined_at: string | null; finished_at: string | null }[]
  questions: Question[]
  cells: Map<string, Cell>
  medianByQ: Map<string, number | null>
  minMinutes: number
  now: number
  exam?: boolean // 시험: 틀린 횟수는 보지 않고, 안 푼 문제에서 오래 멈췄는지만 봐요
}): StuckItem[] {
  const { events, seats, questions, cells, medianByQ, minMinutes, now, exam = false } = opts
  const lastAt = new Map<number, string>()
  for (const e of events) {
    if (!ACTIVITY.has(e.kind)) continue
    const prev = lastAt.get(e.student_no)
    if (!prev || e.created_at > prev) lastAt.set(e.student_no, e.created_at)
  }
  const ordered = [...questions].sort((a, b) => a.position - b.position)
  const qById = new Map(questions.map((q) => [q.id, q]))

  // 학생마다 문제별 "처음 낸 답"을 시간 순서대로 (객관식·단답형만)
  const firsts = new Map<number, { q: Question; ok: boolean; at: string }[]>()
  for (const e of [...events].sort((a, b) => (a.created_at < b.created_at ? -1 : 1))) {
    if (e.kind !== 'answer' || e.is_correct == null || !e.question_id) continue
    const q = qById.get(e.question_id)
    if (!q || q.type === 'essay') continue
    const list = firsts.get(e.student_no) ?? []
    if (list.some((x) => x.q.id === q.id)) continue
    list.push({ q, ok: e.is_correct, at: e.created_at })
    firsts.set(e.student_no, list)
  }
  // 끝에서 STREAK개가 모두 틀렸으면 그 문제들
  const tailWrong = (list: { q: Question; ok: boolean; at: string }[]) => {
    const tail = list.slice(-STREAK)
    return tail.length === STREAK && tail.every((x) => !x.ok) ? tail : null
  }
  const streakOf = (no: number): { qs: Question[]; topic: string | null; at: string } | null => {
    const list = firsts.get(no) ?? []
    // 같은 유형끼리 (가장 최근에 끝난 것)
    const byTopic = new Map<string, typeof list>()
    for (const x of list) {
      const t = x.q.topic?.trim()
      if (!t) continue
      byTopic.set(t, [...(byTopic.get(t) ?? []), x])
    }
    let best: { qs: Question[]; topic: string | null; at: string } | null = null
    for (const [t, l] of byTopic) {
      const tail = tailWrong(l)
      if (tail && (!best || tail[tail.length - 1].at > best.at)) best = { qs: tail.map((x) => x.q), topic: t, at: tail[tail.length - 1].at }
    }
    if (best) return best
    const tail = tailWrong(list)
    return tail ? { qs: tail.map((x) => x.q), topic: null, at: tail[tail.length - 1].at } : null
  }

  const out: StuckItem[] = []
  for (const s of seats) {
    if (!s.user_id || s.finished_at) continue
    const cellOf = (q: Question) => cells.get(cellKey(s.student_no, q.id))
    if (ordered.some((q) => cellOf(q)?.help)) continue // 이미 도움 요청 중

    const since = lastAt.get(s.student_no) ?? s.joined_at
    if (!since) continue

    // 여러 번 틀린 문제가 있으면 그게 먼저
    const wrongQ = !exam && ordered.find((q) => {
      const c = cellOf(q)
      return c && !c.solved && q.type !== 'essay' && c.attempts >= WRONG_LIMIT
    })
    const idleSec = Math.max(0, Math.round((now - Date.parse(since)) / 1000))
    if (wrongQ) {
      out.push({ no: s.student_no, q: wrongQ, reason: 'wrong', idleSec, thresholdSec: 0, wrongCount: cellOf(wrongQ)!.attempts, since })
      continue
    }

    // 연속 틀림: 확인 표시는 그 연속의 마지막 답 시각에 묶어요 (새로 또 연속으로 틀리면 다시 나와요)
    const streak = !exam ? streakOf(s.student_no) : null
    if (streak) {
      const last = streak.qs[streak.qs.length - 1]
      out.push({ no: s.student_no, q: last, reason: 'streak', idleSec, thresholdSec: 0, wrongCount: cellOf(last)?.attempts ?? 0, since: streak.at, streak: { qs: streak.qs, topic: streak.topic } })
      continue
    }

    // 멈춘 문제: 아직 안 푼 첫 문제 → 없으면 틀린 채 남은 첫 문제
    const untouched = ordered.find((q) => {
      const c = cellOf(q)
      return !c || (c.attempts === 0 && !c.photo)
    })
    const unsolved = ordered.find((q) => {
      const c = cellOf(q)
      return c && !c.solved && !c.pending && (c.attempts > 0 || c.photo)
    })
    const q = exam ? untouched : untouched ?? unsolved
    if (!q) continue // 남은 건 선생님 확인을 기다리는 서술형뿐

    const typical = medianByQ.get(q.id)
    const thresholdSec = Math.max(minMinutes * 60, typical != null ? typical * 2 : 0)
    if (idleSec >= thresholdSec) {
      out.push({ no: s.student_no, q, reason: 'idle', idleSec, thresholdSec, wrongCount: cellOf(q)?.attempts ?? 0, since })
    }
  }
  // 오래 멈춘 학생 먼저
  return out.sort((a, b) => b.idleSec - a.idleSec)
}
