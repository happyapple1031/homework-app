// 단답형 문제를 "선 잇기"로: 켜면 학생 화면에 왼쪽·오른쪽 카드가 나오고 선으로 이어요 (028 SQL).
// 선생님은 맞는 짝끼리 나란히 적어요. 학생에게는 오른쪽 카드를 섞어서 보여 줘요.
import { MATCH_MAX, MATCH_MIN, addPair, cleanMatching, decodeLinks, matchingProblem, pairsOf, removePair, shufflePairs, type Matching } from '../lib/matching'
import { parseBlanks } from '../lib/types'

type Patch = { matching: Matching | null; multi?: null; acceptedText?: string; blanks?: string }

export default function MatchEditor({ matching, acceptedText, blanks, canShuffle = true, onChange }: {
  matching: Matching | null
  acceptedText: string // 첫 줄이 선 잇기 답 ("21"), 그다음 줄은 예전에 글자로 낸 답
  blanks: string
  canShuffle?: boolean // 이미 학생이 낸 답이 있을 수 있는 문제는 섞으면 안 돼요 (낸 답의 뜻이 달라져요)
  onChange: (patch: Patch) => void
}) {
  const [answer = '', ...others] = acceptedText.split('\n')
  const put = (r: { matching: Matching; answer: string }) => onChange({ matching: r.matching, acceptedText: [r.answer, ...others].join('\n') })

  function turnOn() {
    // 전에 칸으로 만든 잇기(칸 이름 = 왼쪽, 정답 = 오른쪽)면 그대로 짝으로 옮겨요
    const names = parseBlanks(blanks)
    const lines = acceptedText.split('\n').map((s) => s.trim()).filter(Boolean)
    const parts = (lines[0] ?? '').split(/\s+/).filter(Boolean)
    const usable = !!names && names.every(Boolean) && names.length === parts.length
    const r = shufflePairs(usable ? names.map((l, i) => [l, parts[i]] as [string, string]) : [['', ''], ['', '']])
    // 이미 글자로 맞게 낸 학생이 틀림이 되지 않게 예전 정답도 남겨요 (선 잇기 답과 헷갈리는 글자는 빼요)
    const keep = usable ? lines.filter((l) => !decodeLinks(l.replace(/[\s,]/g, ''), parts.length)) : []
    onChange({ matching: r.matching, multi: null, blanks: '', acceptedText: [r.answer, ...keep].join('\n') })
  }

  function turnOff() {
    const pairs = pairsOf(matching!, answer).map(([l, r]) => [l, r].map((s) => s.replace(/\s+/g, '')))
    const filled = pairs.every(([l, r]) => l && r)
    onChange({ matching: null, acceptedText: filled ? pairs.map((p) => p[1]).join(' ') : '', blanks: filled ? pairs.map((p) => p[0]).join(' ') : '' })
  }

  const pairs = matching ? pairsOf(matching, answer) : []
  const setText = (i: number, side: 0 | 1, v: string) => {
    const m = { left: [...matching!.left], right: [...matching!.right] }
    if (side === 0) m.left[i] = v
    else m.right[(decodeLinks(answer, m.left.length) ?? [])[i] - 1] = v
    onChange({ matching: m })
  }
  const input = 'min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2'

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-sky-light/60 px-3 py-2">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!!matching} onChange={(e) => (e.target.checked ? turnOn() : turnOff())} />
        <b className="shrink-0">선 잇기</b>
        <span className="text-ink-soft">학생 화면에 카드가 나오고 선으로 이어요</span>
      </label>
      {matching && (
        <>
          <span className="text-sm text-ink-soft">맞는 짝끼리 나란히 적어요. 학생에게는 오른쪽이 섞여서 보여요.</span>
          {pairs.map(([l, r], i) => (
            <div key={i} className="flex items-center gap-2">
              <input value={l} maxLength={30} onChange={(e) => setText(i, 0, e.target.value)} placeholder="874-541" aria-label={`${i + 1}번째 짝 왼쪽`} className={input} />
              <span aria-hidden="true">—</span>
              <input value={r} maxLength={30} onChange={(e) => setText(i, 1, e.target.value)} placeholder="333" aria-label={`${i + 1}번째 짝 오른쪽`} className={input} />
              <button
                type="button"
                disabled={pairs.length <= MATCH_MIN}
                onClick={() => put(removePair(matching, answer, i))}
                aria-label={`${i + 1}번째 짝 빼기`}
                className="shrink-0 rounded-xl border border-line bg-white px-3 py-2 disabled:opacity-40"
              >
                ✕
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" disabled={pairs.length >= MATCH_MAX} onClick={() => put(addPair(matching, answer))} className="rounded-xl border border-line bg-white px-3 py-1.5 font-bold disabled:opacity-40">+ 짝 더하기</button>
            {canShuffle && <button type="button" onClick={() => put(shufflePairs(pairs))} className="rounded-xl border border-line bg-white px-3 py-1.5 font-bold">오른쪽 다시 섞기</button>}
            {!matchingProblem(cleanMatching(matching), answer) && <span className="text-ink-soft break-words">학생 화면 오른쪽 차례: {matching.right.join(' · ')}</span>}
          </div>
        </>
      )}
    </div>
  )
}
