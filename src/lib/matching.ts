// 선 잇기 문제 (028 SQL): 왼쪽 카드와 오른쪽 카드를 하나씩 이어요.
//
// 답은 "왼쪽 카드마다 이은 오른쪽 카드의 순서"를 붙인 글자예요.
//   왼쪽 874-541 · 593-242, 오른쪽 351 · 333 → 정답 "21" (첫째는 오른쪽 2번째, 둘째는 1번째)
// 카드 글자로 보내지 않는 이유: 채점이 띄어쓰기를 무시해서 "1 11"과 "11 1"이 같아져 버려요.
//
// 오른쪽에는 짝이 없는 "남는 카드"가 있어도 돼요 (왼쪽 3장, 오른쪽 4장).
//
// 세 줄 선 잇기 (12/31): 나눗셈식 - 곱셈식 - 몫처럼 가운데 줄(mid)이 있으면 왼쪽→가운데→오른쪽으로 이어요.
//   답은 "왼쪽 카드마다 이은 가운데 카드의 순서" + "왼쪽 카드마다 (가운데를 거쳐) 닿은 오른쪽 카드의 순서" (3쌍이면 "321231")
//   세 줄은 카드 수가 모두 같아야 하고, 남는 카드는 쓸 수 없어요.
//
// 왼쪽 카드에는 그림을 넣을 수 있어요 (left_images, 그림이 없는 카드는 null). 그림이 있으면 글자는 비워도 돼요.

export type Matching = { left: string[]; mid?: string[]; right: string[]; left_images?: (string | null)[] }
type Made = { matching: Matching; answer: string }

/** AI가 읽은 그림 카드에 그림이 아직 없을 때 / 저절로 잘라 넣었을 때 "확인 필요"에 보여 줄 말 */
export const CARD_IMAGE_NOTE = '왼쪽 그림 카드에 ✂️로 그림을 넣어 주세요'
export const CARD_IMAGE_DONE = '🤖 AI가 저절로 자른 카드 그림이에요. 잘렸거나 다른 카드가 섞였으면 다시 잘라 주세요'

export const MATCH_MIN = 2
export const MATCH_MAX = 10
const DIGITS = '1234567890' // 10번째는 0

/** 이은 순서(1부터) → 답 글자 */
export const encodeLinks = (links: number[]) => links.map((n) => DIGITS[n - 1] ?? '').join('')

/** 답 글자 → 이은 순서. 왼쪽 n장·오른쪽 m장짜리 답이 아니면 null */
export function decodeLinks(answer: string | null | undefined, n: number, m = n): number[] | null {
  const t = (answer ?? '').trim()
  if (t.length !== n) return null
  const links = [...t].map((c) => DIGITS.indexOf(c) + 1)
  return links.every((k) => k >= 1 && k <= m) && new Set(links).size === n ? links : null
}

/** 이 문제의 답 글자 → 왼쪽 카드마다 닿은 오른쪽 카드의 순서 (세 줄이면 가운데를 거쳐서) */
export function linksOf(m: Matching, answer: string | null | undefined): number[] | null {
  const n = m.left.length
  if (!m.mid) return decodeLinks(answer, n, m.right.length)
  return midLinksOf(m, answer) && decodeLinks((answer ?? '').trim().slice(n), n, m.right.length)
}

/** 세 줄 선 잇기: 왼쪽 카드마다 이은 가운데 카드의 순서 (두 줄이거나 답이 이상하면 null) */
export function midLinksOf(m: Matching, answer: string | null | undefined): number[] | null {
  const n = m.left.length
  const t = (answer ?? '').trim()
  return m.mid && t.length === n * 2 ? decodeLinks(t.slice(0, n), n, m.mid.length) : null
}

/** 이은 순서 → 답 글자. mids는 세 줄일 때만 */
const encodeAll = (mids: number[] | null, links: number[]) => (mids ? encodeLinks(mids) : '') + encodeLinks(links)

/** 왼쪽 카드 이름: 글자가 없는 그림 카드는 "그림 1" */
export const leftName = (m: Matching, i: number) => m.left[i]?.trim() || (m.left_images?.[i] ? `그림 ${i + 1}` : '')

/** 학생·선생님에게 보여 줄 답: "874-541→333 · 593-242→351" (예전에 숫자로 쓴 답은 그대로) */
export function matchingText(m: Matching, answer: string): string {
  const links = linksOf(m, answer)
  const mids = midLinksOf(m, answer)
  return links ? m.left.map((_, i) => `${leftName(m, i)}→${mids ? `${m.mid![mids[i] - 1]}→` : ''}${m.right[links[i] - 1]}`).join(' · ') : answer
}

const isIdentity = (links: number[]) => links.every((k, i) => k === i + 1)

/** 정답 순서. 답이 이상하면 차례대로 이은 것으로 봐요 */
const linksOr = (m: Matching, answer: string) => linksOf(m, answer) ?? m.left.map((_, i) => i + 1)

/** 가운데 줄의 정답 순서 (두 줄이면 null) */
const midsOr = (m: Matching, answer: string) => (m.mid ? (midLinksOf(m, answer) ?? m.left.map((_, i) => i + 1)) : null)

/** 카드 n장을 섞은 자리: order[자리] = 그 자리에 놓을 카드. 앞의 n장이 차례 그대로면 문제가 안 되니까 뒤집어요 */
function shuffledOrder(count: number, n: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  if (count > 1 && isIdentity(Array.from({ length: n }, (_, i) => order.indexOf(i) + 1))) order.reverse()
  return order
}

/** 짝 목록(과 남는 카드) → 오른쪽을 섞은 문제와 정답. 오른쪽이 정답 차례 그대로면 문제가 안 되니까 꼭 섞어요 */
export function shufflePairs(pairs: [string, string][], extras: string[] = [], images?: (string | null)[], mids?: string[]): Made {
  const cards = [...pairs.map((p) => p[1]), ...extras]
  const order = shuffledOrder(cards.length, pairs.length)
  const midOrder = mids ? shuffledOrder(mids.length, mids.length) : null
  const linksIn = (o: number[]) => pairs.map((_, i) => o.indexOf(i) + 1)
  return {
    matching: {
      left: pairs.map((p) => p[0]),
      ...(midOrder ? { mid: midOrder.map((i) => mids![i]) } : {}),
      right: order.map((i) => cards[i]),
      ...(images ? { left_images: images } : {}),
    },
    answer: encodeAll(midOrder && linksIn(midOrder), linksIn(order)),
  }
}

/** 정답대로 이은 짝 목록 */
export function pairsOf(m: Matching, answer: string): [string, string][] {
  const links = linksOr(m, answer)
  return m.left.map((l, i) => [l, m.right[links[i] - 1] ?? ''])
}

/** 왼쪽 카드마다 짝인 가운데 카드의 자리 (0부터). 두 줄이면 null */
export const midSpotsOf = (m: Matching, answer: string): number[] | null => midsOr(m, answer)?.map((k) => k - 1) ?? null

/** 두 줄 → 세 줄: 빈 가운데 카드를 넣어요 */
export function addMid(m: Matching, answer: string): Made {
  const order = shuffledOrder(m.left.length, m.left.length)
  return { matching: { ...m, mid: m.left.map(() => '') }, answer: encodeAll(m.left.map((_, i) => order.indexOf(i) + 1), linksOr(m, answer)) }
}

/** 세 줄 → 두 줄: 가운데 줄을 빼요 */
export function dropMid(m: Matching, answer: string): Made {
  const { mid: _, ...rest } = m
  return { matching: rest, answer: encodeLinks(linksOr(m, answer)) }
}

/** 짝이 없는 오른쪽 카드의 자리 (0부터) */
export function extrasOf(m: Matching, answer: string): number[] {
  const used = new Set(linksOr(m, answer))
  return m.right.map((_, i) => i).filter((i) => !used.has(i + 1))
}

/** 짝을 하나 더해요 (오른쪽 카드는 아무 자리에나) */
export function addPair(m: Matching, answer: string): Made {
  const insert = (cards: string[], links: number[]) => {
    let at = Math.floor(Math.random() * (cards.length + 1))
    const build = (p: number) => [...links.map((k) => (k > p ? k + 1 : k)), p + 1]
    if (isIdentity(build(at))) at = 0
    return { cards: [...cards.slice(0, at), '', ...cards.slice(at)], links: build(at) }
  }
  const r = insert(m.right, linksOr(m, answer))
  const mids = midsOr(m, answer)
  const mid = mids && insert(m.mid!, mids)
  return {
    matching: { left: [...m.left, ''], ...(mid ? { mid: mid.cards } : {}), right: r.cards, ...(m.left_images ? { left_images: [...m.left_images, null] } : {}) },
    answer: encodeAll(mid && mid.links, r.links),
  }
}

/** 오른쪽 카드 하나를 빼요 (자리는 0부터) */
function dropRight(m: Matching, links: number[], at: number): Made {
  return {
    matching: { ...m, right: m.right.filter((_, k) => k !== at) },
    answer: encodeLinks(links.map((k) => (k > at + 1 ? k - 1 : k))),
  }
}

/** i번째 짝을 빼요 */
export function removePair(m: Matching, answer: string, i: number): Made {
  const links = linksOr(m, answer)
  const keep = <T,>(a: T[]) => a.filter((_, k) => k !== i)
  const rest: Matching = { left: keep(m.left), right: m.right, ...(m.left_images ? { left_images: keep(m.left_images) } : {}) }
  const two = dropRight(rest, keep(links), links[i] - 1)
  const mids = midsOr(m, answer)
  if (!mids) return two
  const at = mids[i]
  return {
    matching: { ...two.matching, mid: m.mid!.filter((_, k) => k !== at - 1) },
    answer: encodeLinks(keep(mids).map((k) => (k > at ? k - 1 : k))) + two.answer,
  }
}

/** 남는 카드를 하나 더해요. 이미 학생이 낸 답이 있을 수 있으면(shuffle=false) 맨 아래에 둬서 낸 답의 뜻이 그대로예요 */
export function addExtra(m: Matching, answer: string, shuffle: boolean): Made {
  const links = linksOr(m, answer)
  const at = shuffle ? Math.floor(Math.random() * (m.right.length + 1)) : m.right.length
  const right = [...m.right]
  right.splice(at, 0, '')
  return { matching: { ...m, right }, answer: encodeLinks(links.map((k) => (k > at ? k + 1 : k))) }
}

/** 남는 카드를 빼요 (자리는 0부터) */
export const removeExtra = (m: Matching, answer: string, at: number): Made => dropRight(m, linksOr(m, answer), at)

const same = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/** 저장하면 안 되는 이유 (괜찮으면 null) */
export function matchingProblem(m: Matching, answer: string): string | null {
  const n = m.left.length
  if (n < MATCH_MIN || n > MATCH_MAX) return `선 잇기는 ${MATCH_MIN}~${MATCH_MAX}쌍이어야 해요`
  if (m.right.length < n) return '선 잇기의 오른쪽 카드가 모자라요'
  if (m.mid && (m.mid.length !== n || m.right.length !== n)) return '세 줄 선 잇기는 세 줄의 카드 수가 같아야 해요'
  if (m.right.length > MATCH_MAX) return `선 잇기의 오른쪽 카드는 ${MATCH_MAX}장까지예요`
  if (m.left.some((_, i) => !leftName(m, i)) || [...(m.mid ?? []), ...m.right].some((s) => !s.trim())) return '선 잇기의 빈 카드를 채워 주세요'
  // 똑같은 카드가 있으면 바르게 이어도 틀림이 될 수 있어요 (그림이 있는 카드는 그림으로 구분돼요)
  const words = m.left.filter((_, i) => !m.left_images?.[i]).map(same)
  if (new Set(words).size !== words.length || [m.mid ?? [], m.right].some((cards) => new Set(cards.map(same)).size !== cards.length)) return '선 잇기에 똑같은 카드가 있어요. 카드는 서로 달라야 해요'
  if (!linksOf(m, answer)) return '선 잇기의 짝을 다시 확인해 주세요'
  return null
}

export const cleanMatching = (m: Matching): Matching => ({
  // 저장한 뒤 돌아오는 차례(mid, left, right)와 같게
  ...(m.mid ? { mid: m.mid.map((s) => s.trim().slice(0, 30)) } : {}),
  left: m.left.map((s) => s.trim().slice(0, 30)),
  right: m.right.map((s) => s.trim().slice(0, 30)),
  ...(m.left_images?.some(Boolean) ? { left_images: m.left.map((_, i) => m.left_images?.[i] ?? null) } : {}),
})
