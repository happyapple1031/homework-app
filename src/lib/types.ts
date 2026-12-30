import { answersText } from './anyOrder'
import { supabase } from './supabase'
import { matchingText, type Matching } from './matching'

export type QType = 'choice' | 'short' | 'essay'

export type Question = {
  id: string
  position: number
  type: QType
  numeric_input: boolean
  has_hint?: boolean // 힌트가 있는지만 (힌트 내용은 학생이 도움을 누를 때 받아요)
  hint_count?: number // 힌트 단계 수 0~3 (015 SQL 전에는 없어요 → has_hint면 1)
  topic?: string | null // 문제 유형(개념), 예: "받아올림 곱셈"
  label?: string | null // 학습지 번호, 예: "4-(1)" (010 SQL 전에는 없어요)
  blanks?: string[] | null // 빈칸 이름들. 2개 이상이면 답 칸을 여러 개로 (012 SQL 전에는 없어요)
  prompt_text?: string | null // 답 칸 위에 보일 문제 글 (019 SQL 전에는 없어요)
  prompt_image?: string | null // 답 칸 위에 보일 문제 그림 경로 ('explanations' 저장소)
  multi_choice?: number | null // 모두 고르기: 보기 개수(①~⑤면 5). 학생 화면에 번호 버튼을 여러 개 골라요 (023 SQL)
  matching?: Matching | null // 선 잇기: 왼쪽·오른쪽 카드 (028 SQL 전에는 없어요)
}

// ---------- 과목 ----------
/** 과제 만들기에서 버튼으로 고르는 과목 (그 밖에는 "기타"로 직접 적어요) */
export const SUBJECTS = ['국어', '수학', '사회', '과학', '영어'] as const
const SUBJECT_HINTS: [RegExp, string][] = [
  [/수학|수익|산수/, '수학'],
  [/국어|받아쓰기|독서/, '국어'],
  [/사회/, '사회'],
  [/과학|실험/, '과학'],
  [/영어|english/i, '영어'],
  [/도덕/, '도덕'],
  [/음악/, '음악'],
  [/미술/, '미술'],
  [/체육/, '체육'],
]
/** 과제 이름·학습지 제목에서 과목 짐작하기 ("3-2 수학 1단원" → "수학") */
export function guessSubject(text: string): string | null {
  for (const [re, s] of SUBJECT_HINTS) if (re.test(text)) return s
  return null
}
const LAST_SUBJECT = 'homework.lastSubject'
export const lastSubject = () => localStorage.getItem(LAST_SUBJECT) || ''
export const rememberSubject = (s: string) => (s ? localStorage.setItem(LAST_SUBJECT, s) : localStorage.removeItem(LAST_SUBJECT))
export const cleanSubject = (s: string | null | undefined) => (s ?? '').trim().slice(0, 10)

// ---------- 빈칸 여러 개 ----------
// 선생님은 "2"(이름 없는 빈칸 2개, 순서 상관없이) 또는 "(1) (2)"(이름 있는 빈칸, 순서대로)처럼 적어요.

/** 적은 글 → 빈칸 이름 목록 (빈칸이 2개 이상일 때만, 아니면 null) */
export function parseBlanks(text: string): string[] | null {
  const t = text.trim()
  if (!t) return null
  if (/^\d+$/.test(t)) {
    const n = Number(t)
    return n >= 2 && n <= 10 ? Array<string>(n).fill('') : null
  }
  const names = t.split(/[\s,，]+/).filter(Boolean).slice(0, 10).map((s) => s.slice(0, 10))
  return names.length >= 2 ? names : null
}

/** 빈칸 이름 목록 → 적는 글 */
export const blanksText = (b: string[] | null | undefined) =>
  !b || b.length < 2 ? '' : b.every((x) => !x.trim()) ? String(b.length) : b.join(' ')

/** 이름 없는 빈칸이면 순서 상관없이 채점해요 */
export const blanksUnordered = (b: string[] | null | undefined) => !!b && b.length >= 2 && b.every((x) => !x.trim())

/** 띄어 쓴 답 조각 수 ("546 728" → 2) */
export const partCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length

/** 빈칸이 있는데 정답 조각 수가 다르면 그 이유 */
export function blanksMismatch(blanks: string[] | null, accepted: string[]): string | null {
  if (!blanks) return null
  const n = blanks.length
  const bad = accepted.find((a) => partCount(a) !== n)
  return bad ? `빈칸이 ${n}개예요. 정답도 ${n}개를 띄어 써 주세요 (예: ${Array.from({ length: n }, (_, i) => 546 + i * 182).join(' ')})` : null
}

/** 과제 종류: 연습(바로 채점·도움) / 시험(결과는 마감 뒤, 도움 없음) */
export type Mode = 'practice' | 'exam'
export const isExam = (a: { mode?: string | null } | null | undefined) => a?.mode === 'exam'

export type ReviewItem = {
  question_id: string
  choice: number | null
  accepted: string[]
  model_answer: string | null
  explanation: string | null
  explanation_image: string | null
  my_correct?: boolean | null // 시험: 내 마지막 답이 맞았는지 (마감 뒤에만 와요)
  my_verdict?: 'o' | 'partial' | 'x' | null // 시험 서술형: 선생님 확정
}

export const CIRCLED = ['①', '②', '③', '④', '⑤']
export const CIRCLED9 = [...CIRCLED, '⑥', '⑦', '⑧', '⑨']

export const TYPE_LABEL: Record<QType, string> = {
  choice: '객관식',
  short: '단답형',
  essay: '서술형',
}

export const VERDICT_LABEL = { o: '○', partial: '△', x: '×' } as const

/** 모두 고르기 답 "15" → "①⑤" (숫자가 아니면 그대로) */
export function multiText(answer: string): string {
  const t = answer.replace(/[\s,]/g, '')
  return /^[1-9]+$/.test(t) ? [...t].map((c) => CIRCLED[Number(c) - 1] ?? c).join('') : answer
}

/** 모두 고르기 답 → 고른 번호들 ("51" → [1, 5]) */
export function multiPicked(answer: string | null | undefined): number[] {
  const t = (answer ?? '').replace(/[\s,]/g, '')
  return /^[1-9]+$/.test(t) ? [...new Set([...t].map(Number))].sort((a, b) => a - b) : []
}

/** 학생에게 보여 줄 "내 답" 글자 */
export function answerText(type: QType, answer: string | null, multi?: number | null, matching?: Matching | null): string {
  if (type === 'essay') return answer ?? '손글씨로 냈어요'
  if (answer == null) return '—'
  if (type === 'choice') return CIRCLED[Number(answer) - 1] ?? answer
  if (matching) return matchingText(matching, answer)
  if (multi) return multiText(answer)
  return answer
}

/** 해설 화면에 보여 줄 정답 글자 */
export function correctText(type: QType, r: ReviewItem, multi?: number | null, matching?: Matching | null): string {
  if (type === 'choice') return r.choice ? CIRCLED[r.choice - 1] : '—'
  if (type === 'short' && matching) return matchingText(matching, r.accepted[0] ?? '—')
  if (type === 'short' && multi) return multiText(r.accepted[0] ?? '—')
  if (type === 'short') return answersText(r.accepted)
  return r.model_answer ?? '—'
}

export const explanationImageUrl = (path: string) =>
  supabase.storage.from('explanations').getPublicUrl(path).data.publicUrl

/** 학습지 번호: 앱 번호와 다를 때만 (예: 앱 5번 = 학습지 "4-(2)") */
export function sheetLabel(q: { position: number; label?: string | null }): string | null {
  const l = q.label?.trim().replace(/번$/, '')
  return l && l !== String(q.position) ? l : null
}
