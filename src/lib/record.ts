// 학생별 기록 (024 SQL): 선생님 "학생별 기록"과 학생 "내 기록"이 같이 써요
import type { QType } from './types'
import type { Matching } from './matching'

export type RecordQuestion = {
  id: string
  position: number
  label: string | null
  type: QType
  topic: string | null
  answered: boolean
  tries: number // 낸 답 수 (객관식·단답형)
  first_ok: boolean | null // 처음 낸 답이 맞았는지 (숨김이면 null)
  solved: boolean | null // 맞혔는지 (서술형은 선생님이 ○로 확정했는지)
  verdict: 'o' | 'partial' | 'x' | null // 서술형 선생님 확정
  hint: boolean
  help: boolean
}

export type RecordItem = {
  id: string
  title: string
  subject: string | null
  mode: string | null
  is_open: boolean
  created_at: string
  joined_at: string | null
  finished_at: string | null
  hidden: boolean // 열려 있는 시험: 맞고 틀림을 숨겨요 (학생만)
  reviewable: boolean // 내 답 · 정답 · 해설을 볼 수 있는지
  questions: RecordQuestion[]
}

export type RecordReview = {
  question_id: string
  position: number
  label: string | null
  type: QType
  topic: string | null
  multi_choice: number | null
  matching?: Matching | null // 선 잇기 (028 SQL 전에는 없어요)
  prompt_text: string | null
  my_answer: string | null
  my_kind: 'answer' | 'photo' | null
  my_correct: boolean | null
  my_verdict: 'o' | 'partial' | 'x' | null
  choice: number | null
  accepted: string[]
  model_answer: string | null
  explanation: string | null
  explanation_image: string | null
}

/** 문제 하나의 결과: ok(맞힘) · partial(부분) · wrong(틀림) · wait(선생님 확인 중) · none(안 냄) · hidden(시험 중) */
export type Mark = 'ok' | 'partial' | 'wrong' | 'wait' | 'none' | 'hidden'
export function markOf(q: RecordQuestion, hidden: boolean): Mark {
  if (!q.answered) return 'none'
  if (hidden) return 'hidden'
  if (q.type === 'essay') return q.verdict === 'o' ? 'ok' : q.verdict === 'partial' ? 'partial' : q.verdict === 'x' ? 'wrong' : 'wait'
  return q.solved ? 'ok' : 'wrong'
}

export function summarize(item: RecordItem) {
  const qs = item.questions
  const marks = qs.map((q) => markOf(q, item.hidden))
  return {
    total: qs.length,
    answered: qs.filter((q) => q.answered).length,
    ok: marks.filter((m) => m === 'ok').length,
    firstOk: item.hidden ? 0 : qs.filter((q) => q.first_ok === true).length,
    hints: qs.filter((q) => q.hint).length,
    helps: qs.filter((q) => q.help).length,
    marks,
  }
}

export type TopicStat = { topic: string; n: number; firstOk: number; rate: number }

/** 유형별: 처음 낸 답이 맞은 비율 (객관식·단답형, 숨김이 아닌 과제만). 2문제 이상 푼 유형만 */
export function topicStats(items: RecordItem[]): { good: TopicStat[]; practice: TopicStat[] } {
  const by = new Map<string, { n: number; firstOk: number }>()
  for (const it of items) {
    if (it.hidden) continue
    for (const q of it.questions) {
      const t = q.topic?.trim()
      if (!t || q.type === 'essay' || q.first_ok == null) continue
      const s = by.get(t) ?? { n: 0, firstOk: 0 }
      s.n++
      if (q.first_ok) s.firstOk++
      by.set(t, s)
    }
  }
  const all = [...by].filter(([, s]) => s.n >= 2).map(([topic, s]) => ({ topic, ...s, rate: s.firstOk / s.n }))
  return {
    good: all.filter((s) => s.rate >= 0.8).sort((a, b) => b.rate - a.rate || b.n - a.n),
    practice: all.filter((s) => s.rate < 0.6).sort((a, b) => a.rate - b.rate || b.n - a.n),
  }
}

/** 날짜: 12월 9일 (화) */
export function shortDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`
}
