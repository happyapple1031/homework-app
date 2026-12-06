// 반의 학생 번호 목록 (예: 남학생 1~8번, 여학생 31~37번, 5번 전학)
// DB: classes.student_nos (비어 있으면 예전처럼 1 ~ student_count)

export const MAX_NO = 99 // 번호는 99번까지
export const MAX_STUDENTS = 40 // 한 반 40명까지 (DB도 같은 제한)

export type ClassNumbers = { student_count: number; student_nos?: number[] | null }

/** 반의 번호 목록 (작은 번호부터, 겹침 없이) */
export function classNos(c: ClassNumbers): number[] {
  if (c.student_nos && c.student_nos.length) return sortNos(c.student_nos)
  return Array.from({ length: c.student_count }, (_, i) => i + 1)
}

export function sortNos(list: Iterable<number>): number[] {
  return [...new Set(list)].filter((n) => Number.isInteger(n)).sort((a, b) => a - b)
}

/**
 * "1-8, 31-37" → [1..8, 31..37]
 * 쉼표·띄어쓰기·줄바꿈으로 나누고, 이어진 번호는 -, ~, – 로 적어요.
 * 숫자 하나만 적으면(예: "25") 예전처럼 1~25번으로 봐요.
 */
export function parseNos(text: string): { nos: number[]; error: string | null } {
  const t = text.trim()
  if (!t) return { nos: [], error: '번호를 적어 주세요.' }
  if (/^\d+$/.test(t)) {
    const n = Number(t)
    if (n < 1 || n > MAX_STUDENTS) return { nos: [], error: `학생 수는 1~${MAX_STUDENTS}명까지예요. 번호를 적으려면 1-8, 31-37처럼 적어요.` }
    return { nos: Array.from({ length: n }, (_, i) => i + 1), error: null }
  }
  const out: number[] = []
  for (const raw of t.split(/[,，、\s]+/)) {
    const part = raw.replace(/번/g, '')
    if (!part) continue
    const m = part.match(/^(\d+)(?:[-~–—](\d+))?$/)
    if (!m) return { nos: [], error: `'${raw}'을(를) 알아볼 수 없어요. 1-8, 31-37처럼 적어 주세요.` }
    const a = Number(m[1])
    const b = m[2] != null ? Number(m[2]) : a
    const [lo, hi] = a <= b ? [a, b] : [b, a]
    if (lo < 1 || hi > MAX_NO) return { nos: [], error: `번호는 1~${MAX_NO}번까지 쓸 수 있어요.` }
    for (let n = lo; n <= hi; n++) out.push(n)
  }
  const nos = sortNos(out)
  if (nos.length === 0) return { nos: [], error: '번호를 적어 주세요.' }
  if (nos.length > MAX_STUDENTS) return { nos: [], error: `한 반은 ${MAX_STUDENTS}명까지예요. 지금 ${nos.length}명이에요.` }
  return { nos, error: null }
}

/** [1,2,3,4,6,7,8,31,...,37] → "1~4, 6~8, 31~37번" 의 앞부분 "1~4, 6~8, 31~37" */
export function formatNos(list: number[]): string {
  const s = sortNos(list)
  const parts: string[] = []
  for (let i = 0; i < s.length; ) {
    let j = i
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++
    parts.push(j === i ? `${s[i]}` : j === i + 1 ? `${s[i]}, ${s[j]}` : `${s[i]}~${s[j]}`)
    i = j + 1
  }
  return parts.join(', ')
}

/** 저장할 값: 1부터 빠짐없이 이어지면 목록 없이 학생 수만 (예전 방식과 같게) */
export function toClassFields(nos: number[]): { student_count: number; student_nos: number[] | null } {
  const s = sortNos(nos)
  const plain = s.every((n, i) => n === i + 1)
  return { student_count: s.length, student_nos: plain ? null : s }
}
