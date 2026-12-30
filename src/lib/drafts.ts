// 과제 만들기 화면의 "문제 칸" 하나. 사진·한 줄 입력·지난 과제·직접 만들기 모두 이 모양으로 목록에 들어가요.
import type { ParsedQuestion } from './quickInput'
import { canAnyOrder, collapseOrders, expandOrders, looksAnyOrder } from './anyOrder'
import { cleanMatching, matchingProblem, matchingText, type Matching } from './matching'
import { CIRCLED, blanksMismatch, blanksText, parseBlanks, type QType } from './types'

export type DraftSource = 'manual' | 'text' | 'photo' | 'past'

export type Draft = {
  key: number
  type: QType
  choice: number | null
  acceptedText: string // 줄마다 정답 하나
  numericOverride: boolean | null // null이면 자동
  anyOrder: boolean | null // 기호 순서 상관없이 (나다 = 다나). null이면 자동: 문제 글에 "모두"가 있을 때
  prompt: string // 문제 글: 학생 화면 답 칸 위에 보여요(019). 서술형은 AI 채점에도 써요
  promptImage: string | null // 문제 그림 (문제지에서 잘라 넣기)
  autoImage?: string | null // AI 위치로 저절로 자른 그림이면 그 경로 (promptImage와 같을 때만 "🤖 확인해 주세요" 표시)
  model_answer: string
  rubric: string
  explanation: string
  explanation_image: string | null
  hint: string // 힌트 1 (생각하는 방법)
  hint2: string // 힌트 2 (첫 단계 보여 주기)
  hint3: string // 힌트 3 (비슷한 쉬운 문제)
  topic: string
  label: string // 학습지 번호 (예: "4-(1)"). 학생 화면·현황판에 같이 보여요
  blanks: string // 빈칸: "" = 답 칸 하나, "2" = 이름 없는 빈칸 2개(순서 상관없이), "(1) (2)" = 이름 있는 빈칸(순서대로)
  multi: number | null // 모두 고르기: 보기 개수(①~⑤면 5). 학생 화면에 번호 버튼을 여러 개 골라요 (023 SQL)
  matching: Matching | null // 선 잇기: 왼쪽·오른쪽 카드. 정답 첫 줄이 이은 순서 (예: "21") (028 SQL)
  source: DraftSource // 어디서 왔는지 (목록에 작게 표시)
  checkNote: string | null // AI가 확인해 달라고 한 이유 (확인하면 null)
  open: boolean // 펼쳐서 고치는 중인지
}

export const SOURCE_LABEL: Record<DraftSource, string> = {
  manual: '✏️ 직접',
  text: '⚡ 한 줄 입력',
  photo: '📷 사진에서',
  past: '📋 지난 과제',
}

let nextKey = 1
export const newDraft = (type: QType = 'choice', source: DraftSource = 'manual'): Draft => ({
  key: nextKey++,
  type,
  choice: null,
  acceptedText: '',
  numericOverride: null,
  anyOrder: null,
  prompt: '',
  promptImage: null,
  model_answer: '',
  rubric: '',
  explanation: '',
  explanation_image: null,
  hint: '',
  hint2: '',
  hint3: '',
  topic: '',
  label: '',
  blanks: '',
  multi: null,
  matching: null,
  source,
  checkNote: null,
  open: false,
})

/** 한 줄 입력·사진 분석 결과 → 문제 칸 */
export const draftFromParsed = (p: ParsedQuestion, source: DraftSource): Draft => ({
  ...newDraft(p.type, source),
  choice: p.choice,
  acceptedText: collapseOrders(p.accepted).answers.join('\n'),
  anyOrder: collapseOrders(p.accepted).anyOrder || null,
  model_answer: p.model_answer,
  rubric: p.rubric,
  prompt: p.prompt,
  explanation: p.explanation,
  hint: p.hint,
  hint2: p.hint2,
  hint3: p.hint3,
  topic: p.topic,
  label: p.label,
  blanks: p.blanks,
  multi: p.multi ?? null,
  matching: p.matching ?? null,
  checkNote: p.checkNote,
})

/** 저장된 과제의 문제(questions + answer_keys 한 줄) → 문제 칸 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const draftFromStored = (row: any, key: any): Draft => ({
  ...newDraft(row.type as QType, 'past'),
  choice: key?.choice ?? null,
  acceptedText: collapseOrders((key?.accepted as string[] | undefined) ?? []).answers.join('\n'),
  anyOrder: collapseOrders((key?.accepted as string[] | undefined) ?? []).anyOrder,
  numericOverride: row.type === 'short' ? !!row.numeric_input : null,
  prompt: row.prompt_text ?? key?.prompt ?? '',
  promptImage: row.prompt_image ?? null,
  model_answer: key?.model_answer ?? '',
  rubric: key?.rubric ?? '',
  explanation: key?.explanation ?? '',
  explanation_image: key?.explanation_image ?? null,
  hint: key?.hint ?? '',
  hint2: key?.hint2 ?? '',
  hint3: key?.hint3 ?? '',
  topic: row.topic ?? '',
  label: row.label ?? '',
  blanks: blanksText(row.blanks),
  multi: row.type === 'short' ? (row.multi_choice ?? null) : null,
  matching: row.type === 'short' ? (row.matching ?? null) : null,
})

/** 아직 아무것도 안 적은 문제 칸인지 */
export const isBlank = (d: Draft) =>
  !d.choice && !d.acceptedText.trim() && !d.model_answer.trim() && !d.rubric.trim() && !d.prompt.trim() && !d.promptImage &&
  !d.explanation.trim() && !d.explanation_image && !d.hint.trim() && !d.hint2.trim() && !d.hint3.trim() && !d.topic.trim() && !d.label.trim() && !d.blanks.trim() && !d.matching

export const acceptedList = (d: Draft) => d.acceptedText.split('\n').map((s) => s.trim()).filter(Boolean)

/** 기호 순서 상관없이를 켤 수 있는 문제인지 (빈칸·모두 고르기·선 잇기는 따로 채점해요) */
export const orderable = (d: Draft) => d.type === 'short' && !d.multi && !d.matching && !d.blanks.trim() && canAnyOrder(acceptedList(d))
export const isAnyOrder = (d: Draft) => orderable(d) && (d.anyOrder ?? looksAnyOrder(d.prompt))

/** 숫자 키패드에는 쉼표가 없어서, "1,000"이 정답이면 "1000"도 정답으로 넣어요 */
export const withPlainNumbers = (list: string[]) => {
  const out = [...list]
  for (const a of list) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(a)) {
      const plain = a.replace(/,/g, '')
      if (!out.includes(plain)) out.push(plain)
    }
  }
  return out
}
const autoNumeric = (d: Draft) => {
  const list = acceptedList(d)
  return list.length > 0 && list.every((s) => /^-?[\d.,\s]+$/.test(s))
}
export const isNumeric = (d: Draft) => d.numericOverride ?? autoNumeric(d)

/** 꼭 채워야 하는 칸이 비었으면 그 이유 */
export function missingOf(d: Draft): string | null {
  if (d.type === 'choice' && !d.choice) return '정답 번호를 골라 주세요'
  if (d.type === 'short' && d.matching) return matchingProblem(cleanMatching(d.matching), acceptedList(d)[0] ?? '')
  if (d.type === 'short' && acceptedList(d).length === 0) return '정답을 적어 주세요'
  if (d.type === 'short' && d.multi && !acceptedList(d).every((a) => /^[1-9]+$/.test(a))) return '모두 고르기는 정답 번호를 눌러 골라 주세요'
  if (d.type === 'short' && !d.multi && d.blanks.trim()) {
    const b = parseBlanks(d.blanks)
    if (!b) return '빈칸은 개수(2~10)나 이름 2개 이상으로 적어 주세요 (예: 2 또는 (1) (2))'
    const bad = blanksMismatch(b, acceptedList(d))
    if (bad) return bad
  }
  if (d.type === 'essay' && !d.model_answer.trim()) return '모범답안을 적어 주세요'
  return null
}

/** 접힌 한 줄에 보여 줄 정답 요약 */
export function answerSummary(d: Draft): string {
  if (d.type === 'choice') return d.choice ? `정답 ${CIRCLED[d.choice - 1]}` : ''
  if (d.type === 'short' && d.matching) return missingOf(d) ? '' : `[선 잇기] ${matchingText(cleanMatching(d.matching), acceptedList(d)[0] ?? '')}`
  if (d.type === 'short' && d.multi) return `[모두 고르기] ${acceptedList(d).map((a) => [...a].map((c) => CIRCLED[Number(c) - 1] ?? c).join('')).join(' 또는 ')}`
  if (d.type === 'short') {
    const b = parseBlanks(d.blanks)
    const head = b ? `[빈칸 ${b.length}${b.every((x) => !x) ? '' : `: ${b.join(' ')}`}] ` : ''
    return head + acceptedList(d).join(' 또는 ') + (isAnyOrder(d) ? ' (순서 상관없이)' : '')
  }
  return d.model_answer.trim()
}

export function compactHints(d: { hint: string; hint2: string; hint3: string }) {
  const hs = [d.hint, d.hint2, d.hint3].map((h) => h.trim()).filter(Boolean)
  return { hint: hs[0] ?? '', hint2: hs[1] ?? '', hint3: hs[2] ?? '' }
}

/** 과제를 만든 뒤 문제마다 따로 적는 것 (019 SQL: questions.prompt_text·prompt_image) */
export const promptPatch = (d: Draft) => ({ prompt_text: d.prompt.trim() || null, prompt_image: d.promptImage })

/** 저장할 때 보내는 모양 (create_assignment) */
export const toPayload = (d: Draft) => ({
  type: d.type,
  choice: d.type === 'choice' ? d.choice : null,
  accepted: d.type === 'short' ? withPlainNumbers(isAnyOrder(d) ? expandOrders(acceptedList(d)) : acceptedList(d)) : [],
  numeric_input: d.type === 'short' && !d.multi && !d.matching ? isNumeric(d) : false,
  prompt: d.type === 'essay' ? d.prompt : null,
  model_answer: d.type === 'essay' ? d.model_answer : null,
  rubric: d.type === 'essay' ? d.rubric : null,
  explanation: d.explanation,
  explanation_image: d.explanation_image,
  // 힌트는 빈칸을 건너뛰고 앞에서부터 채워요 (1이 비고 2만 있으면 2가 1이 돼요)
  ...compactHints(d),
  topic: d.topic,
  label: d.label,
  blanks: d.type === 'short' && !d.multi && !d.matching ? parseBlanks(d.blanks) : null,
})
