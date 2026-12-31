// 학습지·정답지 사진(PDF) → Gemini 분석 → 빠른 입력 글로 바꾸기
// 결과를 빠른 입력 칸에 넣어서, 선생님이 미리 보기로 확인·수정한 뒤 문제 칸을 채워요.

import { fnErrorText } from './fnError'
import { supabase } from './supabase'
import { downscale } from './image'
import { CIRCLED } from './types'
import { canAnyOrder } from './anyOrder'
import { CARD_IMAGE_NOTE, encodeLinks, matchingProblem, type Matching } from './matching'

type AiQuestion = {
  no: number | null
  label: string
  type: 'choice' | 'short' | 'essay'
  choice: number | null
  answers: string[]
  model_answer: string
  rubric: string
  prompt: string
  explanation: string
  hint?: string
  hints?: string[] // 힌트 1~3단계 (함수를 다시 붙여 넣기 전에는 없어요)
  topic?: string // 문제 유형 (12/5 함수를 다시 붙여 넣기 전에는 없어요)
  needs_check: boolean
  note: string
  // 함수를 다시 붙여 넣기 전(예전 버전)에는 아래 값이 없어요
  format?: 'normal' | 'multi_choice' | 'matching' | 'ordering' | 'show_work'
  work?: string // AI가 답 쓰기 전에 쓴 풀이
  choices?: number[] // 모두 고르기의 정답 번호들
  blanks?: string[] // 빈칸 이름들 (이름 없는 칸은 ""). 2개 이상이면 학생 화면에 답 칸이 여러 개
  // 선 잇기 카드 (12/24 함수를 다시 붙여 넣기 전에는 없어요): 위에서부터 인쇄된 차례
  match_left?: string[]
  match_right?: string[]
  match_links?: number[] // 왼쪽 카드마다 이어지는 오른쪽 카드의 순서 (1부터)
  // 문제 위치 (12/8 함수를 다시 붙여 넣기 전에는 없어요): 몇 번째 파일(0부터)·몇 쪽(0부터)의 어느 네모인지
  file?: number | null
  page?: number | null
  box?: number[] | null // [ymin, xmin, ymax, xmax], 쪽 전체 = 0~1000
  // 세 줄 선 잇기: 서버는 두 문제로 나눠 보내고, 앱이 하나로 합치면서 채워요 (joinTriples)
  match_mid?: string[]
  match_mid_links?: number[]
  match_boxes?: (number[] | null)[] // 선 잇기 왼쪽 그림 카드의 위치 (match_left 차례, box와 같은 쪽). 12/30 함수부터
}
/** 나누는 방법: number = 학습지 번호 하나가 한 문제(기본), blank = 빈칸마다 한 문제 */
export type SplitMode = 'number' | 'blank'

export type WorksheetResult = {
  title: string
  has_answer_key: boolean
  questions: AiQuestion[]
  model?: string // 실제로 읽은 모델
  fallback?: string | null // 똑똑한 모델이 안 돼서 기본 모델로 읽었을 때 그 이유
  split?: SplitMode // 어떻게 나눴는지 (예전 함수는 없음 = 빈칸마다)
}

const MAX_PDF = 8 * 1024 * 1024

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(new Error('파일을 읽지 못했어요'))
    r.readAsDataURL(blob)
  })
}

// 빈 파일(0바이트)로 들어오는 경우:
//  - Claude 앱 안 브라우저 창에서 파일을 고를 때 (2026-11-29 확인: 다운로드 폴더 PDF도 0바이트로 들어옴)
//  - OneDrive "온라인 전용(구름 표시)" 파일, 다운로드가 덜 끝난 파일
const EMPTY_HELP =
  '파일 내용이 비어서 들어왔어요. 크롬·엣지 같은 보통 브라우저에서 이 화면을 열고 다시 올려 주세요 ' +
  '(Claude 앱 안 브라우저 창에서는 파일이 비어서 올라갈 수 있어요). ' +
  'OneDrive 파일이라면 마우스 오른쪽 버튼 → [항상 이 디바이스에 유지]를 한 뒤 올려요.'

const BROKEN_HELP =
  'PDF 내용이 망가졌거나 덜 받아져서 읽을 수 없어요. 크롬·엣지 같은 보통 브라우저에서 이 화면을 열고 다시 올려 주세요. ' +
  '그래도 안 되면 PDF를 다시 내려받거나, OneDrive 파일이면 마우스 오른쪽 버튼 → [항상 이 디바이스에 유지]를 한 뒤 올려요.'

const CUT_HELP =
  '이 PDF는 끝까지 다 내려받아지지 않았어요(중간에 끊겼어요). 처음 받았던 곳에서 다시 내려받은 뒤 올려 주세요. ' +
  '다운로드 폴더에 "미확인 ….crdownload" 파일이 있으면 받다 만 파일이에요.'

async function prepare(file: File): Promise<{ mime: string; data: string }> {
  if (file.size === 0) throw new Error(`${file.name}: ${EMPTY_HELP}`)
  const name = file.name.toLowerCase()
  if (name.endsWith('.hwp') || name.endsWith('.hwpx')) throw new Error(`${file.name}: 한글 파일은 바로 못 읽어요. 한글에서 [파일 → PDF로 저장하기]를 한 다음 그 PDF를 올려 주세요.`)
  let out: { mime: string; data: string }
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
    if (file.size > MAX_PDF) throw new Error(`${file.name}: PDF는 8MB까지만 올릴 수 있어요`)
    // 진짜 PDF는 "%PDF"로 시작해요. 크기는 있는데 내용이 비었거나(0으로 채워짐) 망가진 파일을 미리 막아요
    const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
    if (!String.fromCharCode(...head).includes('%PDF')) throw new Error(`${file.name}: ${BROKEN_HELP}`)
    // 끝까지 받아진 PDF는 끝부분에 "%%EOF"가 있어요. 없으면 내려받기가 중간에 끊긴 파일이에요
    // (2026-11-30: 정답지 PDF가 12KB에서 끊겨서 AI가 "망가진 파일"이라며 문제지까지 함께 거절했어요)
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 4096)).arrayBuffer())
    if (!String.fromCharCode(...tail).includes('%%EOF')) throw new Error(`${file.name}: ${CUT_HELP}`)
    out = { mime: 'application/pdf', data: await toBase64(file) }
  } else {
    if (!file.type.startsWith('image/')) throw new Error(`${file.name}: 사진이나 PDF만 올릴 수 있어요`)
    // 글씨가 읽힐 만큼만 남기고 줄여요 (긴 변 2000px)
    const small = await downscale(file, 2000, 0.85)
    out = { mime: 'image/jpeg', data: await toBase64(small) }
  }
  if (!out.data) throw new Error(`${file.name}: ${EMPTY_HELP}`)
  return out
}

export async function analyzeWorksheet(files: File[], hint: string, split: SplitMode = 'number', topics: string[] = []): Promise<WorksheetResult> {
  const prepared = await Promise.all(files.map(prepare))
  const { data, error } = await supabase.functions.invoke('parse-worksheet', { body: { files: prepared, hint, split, topics } })
  if (error) throw new Error(await fnErrorText(error, 'parse-worksheet', '학습지를 2~3쪽씩 나눠서 올려 주세요.'))
  const r = data as WorksheetResult
  return split === 'number' ? { ...r, questions: joinTriples(r.questions) } : r
}

/** 카드 묶음이 3개인 선 잇기(나눗셈식-곱셈식-몫)는 AI가 "7-(1)", "7-(2)" 두 문제로 나눠 줘요. 학습지처럼 한 문제(세 줄)로 합쳐요 (12/31).
 *  왼쪽 카드가 똑같고 카드 수가 모두 맞을 때만. 아니면 두 문제 그대로 둬요 */
export function joinTriples(questions: AiQuestion[]): AiQuestion[] {
  const out: AiQuestion[] = []
  for (let i = 0; i < questions.length; i++) {
    const a = questions[i]
    const b = questions[i + 1]
    const ma = matchingFromAi(a)
    const mb = b && a.no != null && a.no === b.no && questions.filter((q) => q.no === a.no).length === 2 ? matchingFromAi(b) : null
    const joined = ma && mb && JSON.stringify(ma.matching.left) === JSON.stringify(mb.matching.left) ? joinTwo(a, b) : null
    if (joined && matchingFromAi(joined)) {
      out.push(joined)
      i++
    } else out.push(a)
  }
  return out
}

function joinTwo(a: AiQuestion, b: AiQuestion): AiQuestion {
  const both = (x: string | undefined, y: string | undefined) => [...new Set([oneLine(x ?? ''), oneLine(y ?? '')])].filter(Boolean).join(' ')
  // 두 문제 글에 똑같이 있는 문장(원래 발문)만 남겨요
  const sentences = (s: string) => oneLine(s).split(/(?<=[.?!])\s+/)
  const common = sentences(a.prompt ?? '').filter((s) => s && sentences(b.prompt ?? '').includes(s)).join(' ')
  return {
    ...a,
    label: a.label.replace(/\s*-?\s*\(1\)$/, '') || String(a.no ?? ''),
    prompt: common || '관계있는 것끼리 이어 보세요.',
    work: both(a.work, b.work),
    explanation: both(a.explanation, b.explanation),
    note: both(a.note, b.note),
    needs_check: a.needs_check || b.needs_check,
    match_mid: a.match_right,
    match_mid_links: a.match_links,
    match_right: b.match_right,
    match_links: b.match_links,
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

// ①~⑳ → 1~20, ㉠~㉭ → ㄱ~ㅎ, ㉮~㉻ → 가~하 (학생은 동그라미 글자를 치기 어려워서 보통 글자도 정답으로)
const JAMO = 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'
const SYLL = '가나다라마바사아자차카타파하'
export function plainCircled(s: string): string {
  return [...s]
    .map((ch) => {
      const c = ch.codePointAt(0)!
      if (c >= 0x2460 && c <= 0x2473) return String(c - 0x2460 + 1)
      if (c >= 0x3260 && c <= 0x326d) return JAMO[c - 0x3260]
      if (c >= 0x326e && c <= 0x327b) return SYLL[c - 0x326e]
      return ch
    })
    .join('')
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs]
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]))
}

/** 단답형 정답 목록 정리: 모두 고르기는 번호를 붙여 쓰고(순서 상관없이), 동그라미 글자는 보통 글자도 넣어요 */
export function shortAnswers(q: Pick<AiQuestion, 'format' | 'choices' | 'answers'>): string[] {
  let list: string[]
  const choices = [...new Set(q.choices ?? [])].filter((n) => n >= 1 && n <= 9).sort((a, b) => a - b)
  if (q.format === 'multi_choice' && choices.length > 0) {
    // 숫자 키패드로 "15"처럼 붙여 써요. 2~3개면 어떤 순서로 써도 맞게 (①⑤ → 15, 51)
    const orders = choices.length <= 3 ? permutations(choices) : [choices]
    list = orders.map((p) => p.join(''))
  } else {
    list = q.answers.map(oneLine)
  }
  const out: string[] = []
  for (const a of list) {
    // 쉼표는 한 줄 입력에서 정답을 나눠요. 1,000 같은 수 속 쉼표 말고는 빼요 ("1,5" → "15")
    const noComma = a.replace(/\s*,(?!\d{3}(?!\d))\s*/g, '')
    for (const v of [noComma, plainCircled(noComma)]) if (v && !out.includes(v)) out.push(v)
  }
  return out
}

/**
 * 빈칸 → 한 줄 입력의 "칸:" 값 ("2" 또는 "(1) (2)"). 칸이 하나면 "".
 * 함수가 빈칸을 안 알려 준 경우(예전 함수)에도, 학습지 번호마다 나눴고 정답이 모두 숫자 여러 개면 그 개수로 정해요.
 * 두 번째 값: 빈칸 수와 정답 조각 수가 달라서 확인이 필요한지
 */
export function blanksOf(q: Pick<AiQuestion, 'type' | 'blanks'>, answers: string[], split?: SplitMode): [string, boolean] {
  if (q.type !== 'short' || answers.length === 0) return ['', false]
  const counts = [...new Set(answers.map((a) => a.split(/\s+/).filter(Boolean).length))]
  const n = counts.length === 1 ? counts[0] : 0
  const names = (q.blanks ?? []).map((b) => b.replace(/\s+/g, ''))
  if (names.length >= 2) {
    if (names.length !== n) return n >= 2 ? [String(n), true] : ['', true]
    return [names.every((b) => !b) ? String(n) : names.map((b, i) => b || `${i + 1}`).join(' '), false]
  }
  if (split !== 'blank' && n >= 2 && answers.every((a) => /^[\d\s,./-]+$/.test(a))) return [String(n), false]
  return ['', false]
}

/** AI가 읽은 잇기 문제 → 선 잇기 카드. 왼쪽 그림 카드는 "그림 1"로 (그림은 선생님이 ✂️로 넣어요).
 *  오른쪽이 그림이거나 짝이 안 맞으면 null (예전처럼 답 칸으로) */
export function matchingFromAi(q: Pick<AiQuestion, 'type' | 'format' | 'match_left' | 'match_right' | 'match_links' | 'match_mid' | 'match_mid_links'>): { matching: Matching; answer: string } | null {
  if (q.type !== 'short' || q.format !== 'matching' || !q.match_left || !q.match_right || !q.match_links) return null
  // 한 줄 입력에서 나누는 기호로 쓰는 글자는 빼요 (1,000과 1/2은 그대로)
  const card = (s: string) => oneLine(s.replace(/,(?!\d{3}(?!\d))|→|↔|->|=>|\||또는|(?<!\d)\/|\/(?!\d)|#/g, ' ').replace(/([가-힣]\d?)\s*[:：]/g, '$1 ')).slice(0, 30)
  const triple = q.match_mid && q.match_mid_links
  const matching: Matching = { left: q.match_left.map(card), ...(triple ? { mid: q.match_mid!.map(card) } : {}), right: q.match_right.map(card) }
  if ([...(matching.mid ?? []), ...matching.right].some((s) => /^\[?그림/.test(s))) return null
  const answer = (triple ? encodeLinks(q.match_mid_links!) : '') + encodeLinks(q.match_links)
  return matchingProblem(matching, answer) ? null : { matching, answer }
}

const FORMAT_NOTE: Record<string, string> = {
  multi_choice: '모두 고르기: 학생 화면에 번호 버튼을 여러 개 골라요',
  matching: '잇기: 이어지는 답을 위에서부터 차례로 썼어요',
  ordering: '순서 쓰기: 기호를 붙여 써요',
  show_work: '풀이 과정 쓰기: 서술형으로 풀이와 답을 함께 내요',
}

/** 모두 찾아 기호 쓰기(ㄱㄷ, 나다): 순서가 달라도 맞게. 순서 쓰기(ordering)는 순서가 중요해서 그대로 */
const anyOrderFromAi = (q: AiQuestion) => q.type === 'short' && q.format === 'multi_choice' && !q.choices?.length && (q.blanks ?? []).length < 2 && canAnyOrder(shortAnswers(q))

/** 분석 결과 → 빠른 입력 글 (확인이 필요한 문제는 "# ⚠️" 메모를 위에 붙여요) */
export function toQuickInputText(r: WorksheetResult): string {
  const lines: string[] = []
  if (r.model) {
    lines.push(
      r.fallback
        ? `# 🤖 ${r.model}로 읽었어요 (더 똑똑한 모델이 안 돼서 기본 모델로 읽었어요)`
        : `# 🤖 ${r.model}로 읽었어요`,
    )
  }
  if (!r.has_answer_key) lines.push('# ⚠️ 정답지가 없어서 AI가 직접 푼 답이에요. 정답을 하나씩 꼭 확인해 주세요. (💭 줄은 AI의 풀이예요)')
  const labelOf = (q: AiQuestion) => oneLine(q.label || (q.no ? String(q.no) : '')).replace(/번$/, '').slice(0, 20)
  // 앱 번호와 학습지 번호가 한 곳이라도 다르면 모든 문제에 학습지 번호를 붙여요
  const showLabels = r.questions.some((q, i) => labelOf(q) && labelOf(q) !== String(i + 1))
  r.questions.forEach((q, i) => {
    const n = i + 1
    const label = labelOf(q)
    const hs = (q.hints?.length ? q.hints : q.hint ? [q.hint] : []).map(oneLine).filter(Boolean).slice(0, 3)
    const exp =
      (q.explanation ? ` 해설: ${oneLine(q.explanation)}` : '') +
      (hs[0] ? ` 힌트: ${hs[0]}` : '') + (hs[1] ? ` 힌트2: ${hs[1]}` : '') + (hs[2] ? ` 힌트3: ${hs[2]}` : '')
    let body = ''
    let blanks = ''
    let blanksOff = false
    if (q.type === 'choice') body = q.choice ? CIRCLED[q.choice - 1] : ''
    else if (q.type === 'short') {
      const answers = shortAnswers(q)
      body = answers.join(' / ')
      ;[blanks, blanksOff] = blanksOf(q, answers, r.split)
    }
    else {
      // AI가 모범답안을 기준 칸에 적는 경우가 있어서, 모범답안이 비면 기준을 모범답안으로 써요
      const model = oneLine(q.model_answer) || oneLine(q.rubric)
      const rubric = q.model_answer.trim() ? oneLine(q.rubric) : ''
      body = model ? `서술: ${model}` : ''
      if (model && rubric) body += ` 기준: ${rubric}`
    }
    const at = `${n}번${label && label !== String(n) ? `(학습지 ${label})` : ''}`
    if (!r.has_answer_key && q.work?.trim()) lines.push(`# 💭 ${at} 풀이: ${oneLine(q.work)}`)
    // 선 잇기: "874-541→333 / 593-242→351 잇기: 351 / 333" (잇기: 뒤는 학습지에 인쇄된 오른쪽 차례)
    const match = r.split === 'number' ? matchingFromAi(q) : null
    // 카드 묶음이 3개인 선 잇기(나눗셈식-곱셈식-몫)는 AI가 두 문제로 나눠요 (12/31 함수부터)
    const splitMatch = !!match && q.no != null && r.questions.some((o, k) => k !== i && o.no === q.no && !!matchingFromAi(o))
    const formatNote =
      match ? [match.matching.mid ? '세 줄 선 잇기예요. 짝이 맞는지 봐 주세요' : splitMatch ? '세 묶음 선 잇기라 두 문제로 나눴어요' : '', match.matching.left.some((s) => /^그림/.test(s)) ? CARD_IMAGE_NOTE : ''].filter(Boolean).join(' · ') : q.format === 'matching' && r.split !== 'number' ? '잇기를 한 줄씩 나눴어요'
      : anyOrderFromAi(q) ? '기호 순서가 달라도 맞게 해 뒀어요'
      : q.format && q.format !== 'normal' ? FORMAT_NOTE[q.format] : ''
    const note = [oneLine(q.note), formatNote].filter(Boolean).join(' · ')
    if (match) {
      const { left, mid, right } = match.matching
      body = left.map((l, i) => `${l}→${mid ? `${mid[q.match_mid_links![i] - 1]}→` : ''}${right[q.match_links![i] - 1]}`).join(' / ')
      blanksOff = false
    }
    if (body && blanksOff) {
      lines.push(`# ⚠️ ${at} 확인: 빈칸 수와 정답 개수가 달라요. 학습지의 빈칸 수를 확인해 주세요`)
    } else if (!body) {
      lines.push(`# ⚠️ ${at}: 정답을 찾지 못했어요. 직접 적어 주세요.`)
    } else if (q.needs_check && (q.note.trim() || r.has_answer_key)) {
      // 정답지가 없을 때는 맨 위에 한 번만 알리고, 이유가 있는 문제만 따로 표시해요
      lines.push(`# ⚠️ ${at} 확인: ${note || '정답지와 다르게 읽었을 수 있어요'}`)
    } else if (formatNote && q.format !== 'show_work' && !(q.format === 'multi_choice' && q.choices?.length)) {
      lines.push(`# ⚠️ ${at} 확인: ${formatNote}`)
    }
    const sheet = showLabels && label ? ` 학습지: ${label}` : ''
    // 문제 유형: 같은 유형끼리 묶어서 "받아올림 곱셈 3문제 연속 틀림"처럼 알려 줘요
    const topicPart = body && q.topic?.trim() ? ` 유형: ${oneLine(q.topic).replace(/[:：]/g, ' ').slice(0, 30)}` : ''
    // 모두 고르기(①~⑤)는 학생 화면에 번호 버튼으로. 정답은 작은 번호부터 붙인 하나만 (예: 15)
    const isMulti = q.type === 'short' && q.format === 'multi_choice' && (q.choices?.length ?? 0) > 0
    if (isMulti) body = [...new Set(q.choices!)].filter((n) => n >= 1 && n <= 9).sort((a, b) => a - b).join('')
    const blankPart = match ? ` 잇기: ${match.matching.mid ? `${match.matching.mid.join(' / ')} → ` : ''}${match.matching.right.join(' / ')}` : isMulti ? ' 고르기: 5' : blanks ? ` 칸: ${blanks}` : body && anyOrderFromAi(q) ? ' 순서: 상관없이' : ''
    // 문제 글: 학생 화면 답 칸 위에 보여요 (태블릿으로 풀 때). 이름표로 잘못 나뉘지 않게 ":"는 바꿔요
    const promptPart = body && q.prompt?.trim() ? ` 문제: ${oneLine(q.prompt).replace(/[:：]/g, ' ')}` : ''
    lines.push(`${n} ${body}${blankPart}${sheet}${topicPart}${promptPart}${exp}`.trimEnd())
  })
  return lines.join('\n')
}
