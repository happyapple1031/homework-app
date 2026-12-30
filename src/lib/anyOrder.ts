// 기호 순서 상관없이 (12/30): "나다"가 정답이면 "다나"도 맞게.
// 채점(서버)은 정답 목록에 있는지만 봐요. 그래서 저장할 때 가능한 순서를 모두 정답 목록에 넣고(SQL 필요 없음),
// 화면에는 하나로 모아서 "나다 (순서 상관없이)"로 보여 줘요. 띄어쓰기·쉼표는 채점이 알아서 무시해요.

// 한 글자가 기호 하나인 것만. 숫자는 "15"가 십오일 수도 있어서 빼요 (①⑤는 모두 고르기로)
const KINDS = [/^[ㄱ-ㅎ]+$/, /^[가나다라마바사아자차카타파하]+$/, /^[㉠-㉭]+$/, /^[㉮-㉻]+$/, /^[①-⑳]+$/]
const MAX = 5 // 5개면 120가지

/** "나, 다" → ["나","다"]. 서로 다른 기호 2~5개가 아니면 null */
function symbolsOf(answer: string): string[] | null {
  const t = [...answer.replace(/[\s,，、]/g, '')]
  if (t.length < 2 || t.length > MAX || new Set(t).size !== t.length) return null
  return KINDS.some((k) => k.test(t.join(''))) ? t : null
}

const orders = (xs: string[]): string[] =>
  xs.length <= 1 ? [xs.join('')] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => x + r))

/** 순서 상관없이를 켤 수 있는 정답인지 */
export const canAnyOrder = (answers: string[]) => answers.some((a) => symbolsOf(a))

/** 기호 정답마다 다른 순서도 모두 넣어요. 적은 정답이 먼저 와요 */
export function expandOrders(answers: string[]): string[] {
  const out = [...answers]
  const seen = new Set(answers.map((a) => a.replace(/[\s,，、]/g, '')))
  for (const a of answers) {
    for (const o of symbolsOf(a) ? orders(symbolsOf(a)!) : []) {
      if (seen.has(o)) continue
      seen.add(o)
      out.push(o)
    }
  }
  return out
}

/** 저장된 정답 목록 → 순서만 다른 것을 하나로. 빠진 순서가 있으면(순서가 중요한 문제) 그대로 둬요 */
export function collapseOrders(answers: string[]): { answers: string[]; anyOrder: boolean } {
  const groups = new Map<string, Set<string>>()
  const keyOf = (a: string) => symbolsOf(a)?.sort().join('') ?? null
  for (const a of answers) {
    const k = keyOf(a)
    if (k) groups.set(k, (groups.get(k) ?? new Set()).add(a.replace(/[\s,，、]/g, '')))
  }
  const all = (k: string) => [...k].reduce((n, _, i) => n * (i + 1), 1)
  if (!groups.size || [...groups].some(([k, s]) => s.size !== all(k))) return { answers, anyOrder: false }
  const used = new Set<string>()
  return {
    answers: answers.filter((a) => {
      const k = keyOf(a)
      if (!k) return true
      if (used.has(k)) return false
      used.add(k)
      return true
    }),
    anyOrder: true,
  }
}

/** 문제 글만 보고: "모두 찾아 기호를 쓰세요"면 순서가 상관없고, "큰 것부터 차례로"면 상관있어요 */
export const looksAnyOrder = (prompt: string) =>
  /모두/.test(prompt) && !/순서|차례|부터|먼저|큰|작은|긴|짧은|넓은|좁은|많은|적은|무거운|가벼운|높은|낮은|빠른|느린/.test(prompt)

/** 정답을 보여 줄 글 */
export function answersText(accepted: string[], sep = '  또는  '): string {
  const c = collapseOrders(accepted)
  return c.answers.join(sep) + (c.anyOrder ? ' (순서 상관없이)' : '')
}
