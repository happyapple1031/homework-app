// 빠른 입력: 한 줄에 문제 하나씩 적으면 문제 칸으로 바꿔 줘요.
//
//   1 ③                      → 객관식, 정답 ③
//   2 92, 92개               → 단답형, 정답 "92" 또는 "92개"
//   3 1,000                  → 단답형, 정답 "1,000" (숫자 속 쉼표는 나누지 않아요)
//   4 서술: 모범답안 기준: 꼭 들어갈 내용
//   5 ② 해설: 더하기를 먼저 해요   → 어느 줄이든 "해설:" 뒤는 해설
//   8 45 힌트: 일의 자리부터 더해 봐요 → "힌트:" 뒤는 학생이 도움을 누를 때 먼저 보는 힌트
//   8 45 힌트: … 힌트2: 첫 단계 힌트3: 비슷한 쉬운 문제 → 단계별 힌트 (힌트1:도 돼요)
//   6 서술: 모범답안 기준: … 문제: 왜 그렇게 생각했나요?   → "문제:"는 학생 화면 답 칸 위에 보일 문제 (서술형은 AI 채점에도 씀)
//   2 92 문제: 23 × 4 = ?    → 어느 문제든 "문제:"를 붙이면 태블릿으로 풀 때 답 칸 위에 보여요
//   9 ③ 유형: 받아올림 곱셈  → "유형:" 뒤는 문제 유형(개념). 유형별로 걸린 시간·오답률을 모아 봐요
//  10 36 학습지: 4-(1)      → "학습지:" 뒤는 학습지 번호. 학생 화면·현황판에 앱 번호와 같이 보여요
//  11 546 728 칸: 2          → "칸:" 빈칸 2개 (학생 화면에 답 칸 2개, 순서 상관없이 채점). 정답은 빈칸 수만큼 띄어 써요
//  12 3 5 칸: (1) (2)        → 이름 있는 빈칸 (학습지에 (1)(2)·㉠㉡이 있을 때). 순서까지 맞아야 정답
//  13 15 고르기: 5          → 모두 고르기 (학생 화면에 ①~⑤ 버튼, 여러 개 골라요). 정답은 번호를 붙여서(①⑤ → 15)
//     36÷6→6×6=36→6 / 72÷9→9×8=72→8 잇기: → 세 줄 선 잇기 (왼쪽→가운데→오른쪽)
//  15 나다 순서: 상관없이    → 기호 순서가 달라도 정답 (나다, 다나 모두). "모두 찾아 기호를 쓰세요" 같은 문제에
//  14 874-541→333 / 593-242→351 잇기: → 선 잇기 (맞는 짝끼리 → 또는 ->). "잇기:" 뒤에 오른쪽 카드 차례를 적으면(351 / 333)
//                              그 차례대로, 비워 두면 섞어서 학생 화면에 보여요. 짝이 없는 남는 카드는 왼쪽을 비워요(→999)
//   7 1/2                   → 분수 속 /는 나누지 않아요 (정답을 나눌 땐 " / "처럼 띄어 쓰거나 쉼표)
//   # 로 시작하는 줄은 메모 (무시)
//
// 줄 앞 번호(1, 1., 1), 1번)는 있어도 없어도 돼요. 문제 순서는 줄 순서예요.

import type { QType } from './types'
import { canAnyOrder, expandOrders } from './anyOrder'
import { encodeLinks, matchingProblem, shufflePairs, type Matching } from './matching'

export type ParsedQuestion = {
  line: number // 몇 번째 줄인지 (1부터)
  no: number | null // 줄 앞에 적은 번호
  type: QType
  choice: number | null
  accepted: string[]
  model_answer: string
  rubric: string
  prompt: string
  explanation: string
  hint: string
  hint2: string
  hint3: string
  topic: string
  label: string // 학습지 번호 (예: "4-(1)")
  blanks: string // 빈칸 (예: "2", "(1) (2)"). 없으면 ""
  multi?: number | null // 모두 고르기: 보기 개수 (예: 5 → ①~⑤)
  matching?: Matching | null // 선 잇기 카드 (정답은 accepted에 이은 순서 "21")
  checkNote: string | null // "# ⚠️" 메모가 바로 위에 있던 문제 (학습지 분석이 확인해 달라고 한 것)
}

export type ParseResult = {
  questions: ParsedQuestion[]
  errors: { line: number; text: string; message: string }[]
  warnings: string[]
}

const CIRCLE = '①②③④⑤'
const circleIndex = (s: string) => {
  const i = CIRCLE.indexOf(s)
  if (i >= 0) return i + 1
  return null
}

const SHUFFLE = '섞기' // "잇기:" 뒤가 비었을 때

function splitNumber(line: string): { no: number | null; rest: string } {
  // "1번 ③", "1. 92", "1) 서술: …", "1 ③", "1③"
  const m =
    line.match(/^(\d{1,3})\s*(?:번|[.)．])\s*(.*)$/) ??
    line.match(/^(\d{1,3})\s+(.+)$/) ??
    line.match(/^(\d{1,3})(?=[①②③④⑤])(.*)$/)
  if (m) return { no: Number(m[1]), rest: m[2].trim() }
  return { no: null, rest: line }
}

/** 단답형 정답 나누기: 쉼표·/·|·"또는". 단, 1,000처럼 숫자 속 쉼표는 그대로 */
export function splitAnswers(s: string): string[] {
  const SLASH = '\u0000' // 분수(1/2) 속 /를 잠깐 숨겨요
  return s
    .replace(/(\d)\/(\d)/g, `$1${SLASH}$2`)
    .split(/\s*(?:\/|\||또는)\s*|,(?!\d{3}(?!\d))\s*/)
    .map((x) => x.replaceAll(SLASH, '/').trim())
    .filter(Boolean)
}

/** "모범답안 기준: … 문제: … 해설: … 힌트: …" → 이름표별로 나누기 */
function splitLabels(s: string): { head: string; 기준: string; 문제: string; 해설: string; 힌트: string; 힌트2: string; 힌트3: string; 유형: string; 학습지: string; 칸: string; 고르기: string; 잇기: string } {
  const out = { head: '', 기준: '', 문제: '', 해설: '', 힌트: '', 힌트2: '', 힌트3: '', 유형: '', 학습지: '', 칸: '', 고르기: '', 잇기: '' }
  // "칸:"은 "빈칸:"처럼 낱말 속에 있으면 이름표로 보지 않아요
  const parts = s.split(/\s*(기준|문제|해설|힌트[1-3]?|유형|학습지|(?<![가-힣])칸|(?<![가-힣])고르기|(?<![가-힣])잇기)\s*[:：]\s*/)
  out.head = parts[0].trim()
  for (let i = 1; i < parts.length; i += 2) {
    const key = (parts[i] === '힌트1' ? '힌트' : parts[i]) as '기준' | '문제' | '해설' | '힌트' | '힌트2' | '힌트3' | '유형' | '학습지' | '칸' | '고르기' | '잇기'
    // "고르기:" 뒤가 비어 있어도 고르기로 봐요 (보기 5개)
    out[key] = [out[key], (parts[i + 1] ?? '').trim() || (key === '고르기' ? '5' : key === '잇기' ? SHUFFLE : '')].filter(Boolean).join(' ')
  }
  return out
}

/** "874-541→333 / 593-242→351" + 오른쪽 카드 차례 → 선 잇기. 문제가 있으면 이유 */
function matchingOf(body: string, order: string): { matching: Matching; answer: string } | string {
  const pairs = splitAnswers(body).map((p) => p.split(/\s*(?:→|->|=>|↔)\s*/).map((s) => s.trim()))
  // 왼쪽을 비우면(→반직선 ㄱㄴ) 짝이 없는 남는 카드
  const extras = pairs.filter((p) => p.length === 2 && !p[0] && p[1]).map((p) => p[1])
  const real = pairs.filter((p) => !(p.length === 2 && !p[0] && p[1]))
  // 세 줄 선 잇기 (12/31): "36÷6→6×6=36→6". 차례는 "잇기: 가운데 카드들 → 오른쪽 카드들"
  if (real.length >= 2 && real.every((p) => p.length === 3 && p.every(Boolean))) {
    if (extras.length) return '세 줄 선 잇기에는 남는 카드를 넣을 수 없어요.'
    const r = shufflePairs(real.map((p) => [p[0], p[2]] as [string, string]), [], undefined, real.map((p) => p[1]))
    if (order !== SHUFFLE) {
      const [mid, right, ...more] = order.split(/\s*(?:→|->|=>|↔)\s*/).map(splitAnswers)
      const fits = (cards: string[] | undefined, k: number) => cards?.length === real.length && real.every((p) => cards.includes(p[k]))
      if (more.length || !fits(mid, 1) || !fits(right, 2)) return '"잇기:" 뒤의 카드가 짝과 달라요. "가운데 카드들 → 오른쪽 카드들"로 적거나, 비워 두면 알아서 섞어요.'
      r.matching = { ...r.matching, mid, right }
      r.answer = encodeLinks(real.map((p) => mid.indexOf(p[1]) + 1)) + encodeLinks(real.map((p) => right.indexOf(p[2]) + 1))
    }
    return matchingProblem(r.matching, r.answer) ?? r
  }
  if (real.length < 2 || real.some((p) => p.length !== 2 || !p[0] || !p[1])) return '선 잇기는 맞는 짝을 →로 이어 적어 주세요 (예: 874-541→333 / 593-242→351 잇기:).'
  const shuffled = shufflePairs(real as [string, string][], extras)
  const right = order === SHUFFLE ? null : splitAnswers(order)
  if (right) {
    // 짝에 없는 카드가 더 있으면 남는 카드예요. 적어 준 오른쪽 차례가 짝과 다르면 어느 카드인지 몰라서 알려 줘요
    if ([...real.map((p) => p[1]), ...extras].some((c) => !right.includes(c))) return '"잇기:" 뒤의 카드가 짝의 오른쪽과 달라요. 비워 두면 알아서 섞어요.'
    shuffled.matching.right = right
    shuffled.answer = encodeLinks(real.map((p) => right.indexOf(p[1]) + 1))
  }
  return matchingProblem(shuffled.matching, shuffled.answer) ?? shuffled
}

/** "고르기:" 값 → 보기 개수 (없으면 null) */
function multiOf(v: string): number | null {
  if (!v.trim()) return null
  const n = Number(v.match(/\d/)?.[0] ?? 5)
  return n >= 2 && n <= 9 ? n : 5
}

/** 모두 고르기 정답 "①⑤", "5 1", "1,5" → "15" */
const CIRCLES = '①②③④⑤⑥⑦⑧⑨'
export function multiAnswer(s: string): string {
  const digits = [...s].map((c) => (CIRCLES.includes(c) ? String(CIRCLES.indexOf(c) + 1) : c)).join('').replace(/[\s,]/g, '')
  return /^[1-9]+$/.test(digits) ? [...new Set([...digits])].sort().join('') : s.trim()
}

export function parseQuickInput(text: string): ParseResult {
  const questions: ParsedQuestion[] = []
  const errors: ParseResult['errors'] = []
  const warnings: string[] = []

  const lines = text.split(/\r?\n/)
  // 다른 줄에 번호를 붙였다면, 숫자만 있는 줄("10")은 정답이 빠진 번호로 봐요
  const usesNumbers = lines.some((l) => splitNumber(l.trim()).no != null)

  // "# ⚠️ …" 메모: 정답지가 없다는 메모면 모든 문제, 아니면 바로 아래 문제를 "확인 필요"로 표시해요
  let pendingNote: string | null = null
  let allNeedCheck: string | null = null

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1
    const line = raw.trim()
    if (line.startsWith('# ⚠️')) {
      const note = line.replace(/^#\s*⚠️\s*/, '').trim()
      warnings.push(`⚠️ ${note}`)
      if (/정답지가 없/.test(note)) allNeedCheck = 'AI가 직접 푼 답이에요'
      // "5번(학습지 9-(1)) 확인: 이유" → "이유" (학습지 번호 속 괄호도 있어서 ") 확인:"까지 찾아요)
      else pendingNote = note.replace(/^\d+번(?:\(.*?\))?\s*(?:확인\s*)?[:：]\s*/, '') || note
      return
    }
    if (!line || line.startsWith('#')) return

    const { no, rest } = splitNumber(line)
    if (!rest || (usesNumbers && no == null && /^\d{1,3}[.)번]?$/.test(line))) {
      errors.push({ line: lineNo, text: line, message: '번호 뒤에 정답을 적어 주세요.' })
      return
    }

    // "해설:", "기준:", "문제:" 이름표 나누기
    const ANY = /\s*(?<![가-힣])순서\s*[:：]\s*상관\s*없(?:이|음)/
    const labels = splitLabels(rest.replace(ANY, ''))
    const body = labels.head
    const explanation = labels.해설

    const base = {
      line: lineNo, no, choice: null, accepted: [], model_answer: '', rubric: '', prompt: labels.문제, explanation,
      hint: labels.힌트, hint2: labels.힌트2, hint3: labels.힌트3, topic: labels.유형.slice(0, 30), label: labels.학습지.slice(0, 20), blanks: labels.칸,
      checkNote: pendingNote ?? allNeedCheck,
    }
    pendingNote = null

    // 서술형
    const essay = body.match(/^서술형?\s*[:：]?\s*(.*)$/)
    if (essay) {
      const model = essay[1].trim()
      if (!model) {
        errors.push({ line: lineNo, text: line, message: '서술형은 "서술:" 뒤에 모범답안을 적어 주세요.' })
        return
      }
      questions.push({ ...base, type: 'essay', model_answer: model, rubric: labels.기준 })
      return
    }

    // 객관식: ③ 하나, 또는 "객관식 3" / "객 3"
    const circled = circleIndex(body)
    const choiceWord = body.match(/^객관식?\s*[:：]?\s*([1-5①②③④⑤])$/)
    if (circled || choiceWord) {
      const v = circled ?? circleIndex(choiceWord![1]) ?? Number(choiceWord![1])
      questions.push({ ...base, type: 'choice', choice: v })
      return
    }

    // 선 잇기: 학생 화면에 왼쪽·오른쪽 카드
    if (labels.잇기) {
      const m = matchingOf(body.replace(/^단답형?\s*[:：]?\s*/, ''), labels.잇기)
      if (typeof m === 'string') {
        errors.push({ line: lineNo, text: line, message: m })
        return
      }
      questions.push({ ...base, type: 'short', accepted: [m.answer], blanks: '', matching: m.matching })
      return
    }

    // 모두 고르기: 학생 화면에 번호 버튼 (정답은 번호를 작은 것부터 붙여서)
    const multi = multiOf(labels.고르기)
    if (multi) {
      const ans = multiAnswer(body.replace(/^단답형?\s*[:：]?\s*/, ''))
      if (!/^[1-9]+$/.test(ans)) {
        errors.push({ line: lineNo, text: line, message: '모두 고르기는 정답 번호를 붙여 적어 주세요 (예: 15 또는 ①⑤).' })
        return
      }
      questions.push({ ...base, type: 'short', accepted: [ans], blanks: '', multi })
      return
    }

    // 나머지는 단답형
    const accepted = splitAnswers(body.replace(/^단답형?\s*[:：]?\s*/, ''))
    if (accepted.length === 0) {
      errors.push({ line: lineNo, text: line, message: '정답을 알아보지 못했어요.' })
      return
    }
    const any = ANY.test(rest) && !labels.칸
    if (any && !canAnyOrder(accepted)) warnings.push(`${lineNo}번째 줄: "순서: 상관없이"는 나다·ㄱㄷ처럼 기호 2~5개인 정답에만 쓸 수 있어요.`)
    questions.push({ ...base, type: 'short', accepted: any ? expandOrders(accepted) : accepted })
  })

  // 줄 앞 번호가 건너뛰거나 겹치면 알려 줘요 (그래도 순서는 줄 순서대로)
  const nos = questions.map((q) => q.no).filter((n): n is number => n != null)
  for (let i = 1; i < nos.length; i++) {
    if (nos[i] !== nos[i - 1] + 1) {
      warnings.push(`번호가 ${nos[i - 1]}번 다음에 ${nos[i]}번이에요. 빠진 문제가 없는지 확인해 주세요.`)
      break
    }
  }

  return { questions, errors, warnings }
}
