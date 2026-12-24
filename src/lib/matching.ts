// 선 잇기 문제 (028 SQL): 왼쪽 카드와 오른쪽 카드를 하나씩 이어요.
//
// 답은 "왼쪽 카드마다 이은 오른쪽 카드의 순서"를 붙인 글자예요.
//   왼쪽 874-541 · 593-242, 오른쪽 351 · 333 → 정답 "21" (첫째는 오른쪽 2번째, 둘째는 1번째)
// 카드 글자로 보내지 않는 이유: 채점이 띄어쓰기를 무시해서 "1 11"과 "11 1"이 같아져 버려요.

export type Matching = { left: string[]; right: string[] }

export const MATCH_MIN = 2
export const MATCH_MAX = 10
const DIGITS = '1234567890' // 10번째는 0

/** 이은 순서(1부터) → 답 글자 */
export const encodeLinks = (links: number[]) => links.map((n) => DIGITS[n - 1] ?? '').join('')

/** 답 글자 → 이은 순서. n쌍짜리 답이 아니면 null */
export function decodeLinks(answer: string | null | undefined, n: number): number[] | null {
  const t = (answer ?? '').trim()
  if (t.length !== n) return null
  const links = [...t].map((c) => DIGITS.indexOf(c) + 1)
  return links.every((k) => k >= 1 && k <= n) && new Set(links).size === n ? links : null
}

/** 학생·선생님에게 보여 줄 답: "874-541→333 · 593-242→351" (예전에 숫자로 쓴 답은 그대로) */
export function matchingText(m: Matching, answer: string): string {
  const links = decodeLinks(answer, m.left.length)
  return links ? m.left.map((l, i) => `${l}→${m.right[links[i] - 1]}`).join(' · ') : answer
}

const isIdentity = (links: number[]) => links.every((k, i) => k === i + 1)

/** 짝 목록 → 오른쪽을 섞은 문제와 정답. 오른쪽이 정답 차례 그대로면 문제가 안 되니까 꼭 섞어요 */
export function shufflePairs(pairs: [string, string][]): { matching: Matching; answer: string } {
  const n = pairs.length
  const order = pairs.map((_, i) => i) // order[자리] = 그 자리에 놓을 짝
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  if (n > 1 && order.every((v, i) => v === i)) order.reverse()
  return {
    matching: { left: pairs.map((p) => p[0]), right: order.map((i) => pairs[i][1]) },
    answer: encodeLinks(pairs.map((_, i) => order.indexOf(i) + 1)),
  }
}

/** 정답대로 이은 짝 목록 */
export function pairsOf(m: Matching, answer: string): [string, string][] {
  const links = decodeLinks(answer, m.left.length) ?? m.left.map((_, i) => i + 1)
  return m.left.map((l, i) => [l, m.right[links[i] - 1] ?? ''])
}

/** 짝을 하나 더해요 (오른쪽 카드는 아무 자리에나) */
export function addPair(m: Matching, answer: string): { matching: Matching; answer: string } {
  const n = m.left.length
  const links = decodeLinks(answer, n) ?? m.left.map((_, i) => i + 1)
  let at = Math.floor(Math.random() * (n + 1))
  const build = (p: number) => [...links.map((k) => (k > p ? k + 1 : k)), p + 1]
  if (isIdentity(build(at))) at = 0
  const right = [...m.right]
  right.splice(at, 0, '')
  return { matching: { left: [...m.left, ''], right }, answer: encodeLinks(build(at)) }
}

/** i번째 짝을 빼요 */
export function removePair(m: Matching, answer: string, i: number): { matching: Matching; answer: string } {
  const links = decodeLinks(answer, m.left.length) ?? m.left.map((_, k) => k + 1)
  const gone = links[i]
  return {
    matching: { left: m.left.filter((_, k) => k !== i), right: m.right.filter((_, k) => k !== gone - 1) },
    answer: encodeLinks(links.filter((_, k) => k !== i).map((k) => (k > gone ? k - 1 : k))),
  }
}

const same = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/** 저장하면 안 되는 이유 (괜찮으면 null) */
export function matchingProblem(m: Matching, answer: string): string | null {
  const n = m.left.length
  if (n < MATCH_MIN || n > MATCH_MAX || m.right.length !== n) return `선 잇기는 ${MATCH_MIN}~${MATCH_MAX}쌍이어야 해요`
  if ([...m.left, ...m.right].some((s) => !s.trim())) return '선 잇기의 빈 카드를 채워 주세요'
  // 똑같은 카드가 있으면 바르게 이어도 틀림이 될 수 있어요
  if (new Set(m.left.map(same)).size !== n || new Set(m.right.map(same)).size !== n) return '선 잇기에 똑같은 카드가 있어요. 카드는 서로 달라야 해요'
  if (!decodeLinks(answer, n)) return '선 잇기의 짝을 다시 확인해 주세요'
  return null
}

export const cleanMatching = (m: Matching): Matching => ({
  left: m.left.map((s) => s.trim().slice(0, 30)),
  right: m.right.map((s) => s.trim().slice(0, 30)),
})
