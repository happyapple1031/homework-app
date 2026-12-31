// 단답형 문제를 "선 잇기"로: 켜면 학생 화면에 왼쪽·오른쪽 카드가 나오고 선으로 이어요 (028 SQL).
// 선생님은 맞는 짝끼리 나란히 적어요. 학생에게는 오른쪽 카드를 섞어서 보여 줘요.
// 왼쪽 카드에는 그림을 넣을 수 있고, 오른쪽에는 짝이 없는 "남는 카드"를 더할 수 있어요.
import { useRef, useState } from 'react'
import { friendly } from '../lib/errors'
import { downscale } from '../lib/image'
import {
  MATCH_MAX, MATCH_MIN, addExtra, addMid, addPair, cleanMatching, decodeLinks, dropMid, extrasOf, leftName, linksOf, matchingProblem, midSpotsOf, pairsOf, removeExtra, removePair, shufflePairs,
  type Matching,
} from '../lib/matching'
import { sheetUrl, uploadPromptImage } from '../lib/sheet'
import { parseBlanks } from '../lib/types'
import { CropDialog } from './PromptFields'

type Patch = { matching: Matching | null; multi?: null; acceptedText?: string; blanks?: string }

export default function MatchEditor({ matching, acceptedText, blanks, canShuffle = true, promptImage = null, sheetPages = [], onChange }: {
  matching: Matching | null
  acceptedText: string // 첫 줄이 선 잇기 답 ("21"), 그다음 줄은 예전에 글자로 낸 답
  blanks: string
  canShuffle?: boolean // 이미 학생이 낸 답이 있을 수 있는 문제는 섞으면 안 돼요 (낸 답의 뜻이 달라져요)
  promptImage?: string | null // 이 문제의 그림 (✂️ 카드 그림을 여기서도 잘라요)
  sheetPages?: string[]
  onChange: (patch: Patch) => void
}) {
  const [answer = '', ...others] = acceptedText.split('\n')
  const put = (r: { matching: Matching; answer: string }) => onChange({ matching: r.matching, acceptedText: [r.answer, ...others].join('\n') })
  const [cropping, setCropping] = useState<number | null>(null) // ✂️ 자르는 중인 왼쪽 카드
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(matching) // 사진이 올라가는 동안 고친 글자가 지워지지 않게
  latest.current = matching
  const turnedOff = useRef<Patch | null>(null) // 실수로 껐다 켜도 그림·남는 카드가 그대로

  function turnOn() {
    if (turnedOff.current) return onChange(turnedOff.current)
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
    const m = matching!
    if (m.mid || m.left_images?.some(Boolean) || m.right.length > m.left.length) turnedOff.current = { matching: m, multi: null, blanks: '', acceptedText }
    const pairs = pairsOf(m, answer).map(([, r], i) => [leftName(m, i), r].map((s) => s.replace(/\s+/g, '')))
    const filled = pairs.every(([l, r]) => l && r)
    onChange({ matching: null, acceptedText: filled ? pairs.map((p) => p[1]).join(' ') : '', blanks: filled ? pairs.map((p) => p[0]).join(' ') : '' })
  }

  const pairs = matching ? pairsOf(matching, answer) : []
  const extras = matching ? extrasOf(matching, answer) : []
  const mids = matching ? midSpotsOf(matching, answer) : null // 세 줄이면 짝마다 가운데 카드의 자리
  const [oldMid, setOldMid] = useState<string[] | null>(null) // 가운데 줄을 실수로 껐다 켜도 글자가 그대로 (짝 차례)
  const images = matching?.left_images ?? []
  const setMid = (at: number, v: string) => onChange({ matching: { ...matching!, mid: matching!.mid!.map((s, k) => (k === at ? v : s)) } })
  function toggleMid(on: boolean) {
    if (!on) {
      setOldMid(mids!.map((at) => matching!.mid![at]))
      return put(dropMid(matching!, answer))
    }
    const r = addMid(matching!, answer)
    const spots = midSpotsOf(r.matching, r.answer)!
    if (oldMid?.length === spots.length) spots.forEach((at, i) => (r.matching.mid![at] = oldMid[i]))
    put(r)
  }
  const setLeft = (i: number, v: string) => onChange({ matching: { ...matching!, left: matching!.left.map((s, k) => (k === i ? v : s)) } })
  const setRight = (at: number, v: string) => onChange({ matching: { ...matching!, right: matching!.right.map((s, k) => (k === at ? v : s)) } })
  const setImage = (i: number, path: string | null) => {
    const m = latest.current
    if (!m || i >= m.left.length) return
    onChange({ matching: { ...m, left_images: m.left.map((_, k) => (k === i ? path : (m.left_images?.[k] ?? null))) } })
  }

  async function pickFile(i: number, file: File) {
    setBusy(i)
    setError(null)
    try {
      setImage(i, await uploadPromptImage(await downscale(file, 1000, 0.88)))
    } catch (e) {
      setError(friendly(e))
    } finally {
      setBusy(null)
    }
  }

  const input = 'w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2'
  const small = 'rounded-xl border border-dashed bg-white px-2.5 py-1 text-sm'
  const crops = [...(promptImage ? [promptImage] : []), ...sheetPages]
  const cropNames = [...(promptImage ? ['이 문제 그림'] : []), ...sheetPages.map((_, i) => `${i + 1}쪽`)]

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-sky-light/60 px-3 py-2">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!!matching} onChange={(e) => (e.target.checked ? turnOn() : turnOff())} />
        <b className="shrink-0">선 잇기</b>
        <span className="text-ink-soft">학생 화면에 카드가 나오고 선으로 이어요</span>
      </label>
      {matching && (
        <>
          <span className="text-sm text-ink-soft">맞는 짝끼리 나란히 적어요. 학생에게는 {mids ? '가운데와 오른쪽이' : '오른쪽이'} 섞여서 보여요. 왼쪽 카드에는 그림을 넣어도 돼요.</span>
          {/* 이미 낸 답이 있을 수 있는 문제는 줄 수를 바꾸면 낸 답을 읽을 수 없어요 */}
          {canShuffle && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!mids} disabled={extras.length > 0} onChange={(e) => toggleMid(e.target.checked)} />
              <b className="shrink-0">가운데 줄 넣기</b>
              <span className="text-ink-soft">{extras.length > 0 ? '남는 카드를 빼면 쓸 수 있어요' : '세 줄을 이어요 (나눗셈식 — 곱셈식 — 몫)'}</span>
            </label>
          )}
          {pairs.map(([l, r], i) => (
            <div key={i} className="flex items-start gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <input value={l} maxLength={30} onChange={(e) => setLeft(i, e.target.value)} placeholder={images[i] ? '이름 (안 써도 돼요)' : '874-541'} aria-label={`${i + 1}번째 짝 왼쪽`} className={input} />
                <div className="flex flex-wrap items-center gap-2">
                  {images[i] && <img src={sheetUrl(images[i]!)} alt={`${i + 1}번째 왼쪽 카드 그림`} className="max-h-16 max-w-full rounded-lg border border-line-soft bg-white" />}
                  {crops.length > 0 && (
                    <button type="button" disabled={busy != null} onClick={() => setCropping(i)} aria-label={`${i + 1}번째 왼쪽 카드 그림 잘라 넣기`} className={`${small} border-accent font-bold text-accent`}>
                      ✂️ {images[i] ? '다시 자르기' : '그림 자르기'}
                    </button>
                  )}
                  {images[i] ? (
                    <button type="button" onClick={() => setImage(i, null)} aria-label={`${i + 1}번째 왼쪽 카드 그림 빼기`} className="text-sm text-ink-soft underline">그림 빼기</button>
                  ) : (
                    <label className={`${small} border-line text-accent ${busy != null ? 'opacity-50' : 'cursor-pointer'}`}>
                      {busy === i ? '올리는 중...' : '🖼 사진 넣기'}
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        disabled={busy != null}
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          e.target.value = ''
                          if (f) pickFile(i, f)
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
              <span aria-hidden="true" className="py-2">—</span>
              {mids && (
                <>
                  <div className="min-w-0 flex-1">
                    <input value={matching.mid![mids[i]]} maxLength={30} onChange={(e) => setMid(mids[i], e.target.value)} placeholder="가운데" aria-label={`${i + 1}번째 짝 가운데`} className={input} />
                  </div>
                  <span aria-hidden="true" className="py-2">—</span>
                </>
              )}
              <div className="min-w-0 flex-1">
                <input value={r} maxLength={30} onChange={(e) => setRight((linksOf(matching, answer) ?? [])[i] - 1, e.target.value)} placeholder="333" aria-label={`${i + 1}번째 짝 오른쪽`} className={input} />
              </div>
              <button
                type="button"
                disabled={pairs.length <= MATCH_MIN || busy != null}
                onClick={() => put(removePair(matching, answer, i))}
                aria-label={`${i + 1}번째 짝 빼기`}
                className="shrink-0 rounded-xl border border-line bg-white px-3 py-2 disabled:opacity-40"
              >
                ✕
              </button>
            </div>
          ))}
          {extras.map((at, k) => (
            <div key={`x${k}`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-right text-sm text-ink-soft">남는 카드 (짝 없음)</span>
              <span aria-hidden="true" className="invisible">—</span>
              <div className="min-w-0 flex-1">
                <input value={matching.right[at]} maxLength={30} onChange={(e) => setRight(at, e.target.value)} placeholder="짝이 없는 카드" aria-label={`${k + 1}번째 남는 카드`} className={input} />
              </div>
              <button type="button" onClick={() => put(removeExtra(matching, answer, at))} aria-label={`${k + 1}번째 남는 카드 빼기`} className="shrink-0 rounded-xl border border-line bg-white px-3 py-2">✕</button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" disabled={matching.right.length >= MATCH_MAX} onClick={() => put(addPair(matching, answer))} className="rounded-xl border border-line bg-white px-3 py-1.5 font-bold disabled:opacity-40">+ 짝 더하기</button>
            {!mids && <button type="button" disabled={matching.right.length >= MATCH_MAX} onClick={() => put(addExtra(matching, answer, canShuffle))} className="rounded-xl border border-line bg-white px-3 py-1.5 font-bold disabled:opacity-40" title="오른쪽에만 있고 짝이 없는 카드">+ 남는 카드</button>}
            {canShuffle && <button type="button" onClick={() => put(shufflePairs(pairs, extras.map((at) => matching.right[at]), matching.left_images, mids?.map((at) => matching.mid![at])))} className="rounded-xl border border-line bg-white px-3 py-1.5 font-bold">{mids ? '다시 섞기' : '오른쪽 다시 섞기'}</button>}
            {!matchingProblem(cleanMatching(matching), answer) && <span className="text-ink-soft break-words">학생 화면 {matching.mid && `가운데 차례: ${matching.mid.join(' · ')} / `}오른쪽 차례: {matching.right.join(' · ')}</span>}
          </div>
          {error && <p className="text-sm font-bold text-wrong">{error}</p>}
        </>
      )}
      {cropping != null && (
        <CropDialog
          pages={crops}
          names={cropNames}
          title={`✂️ ${cropping + 1}번째 왼쪽 카드 그림을 네모로 그려요`}
          onClose={() => setCropping(null)}
          onDone={(path) => {
            setImage(cropping, path)
            setCropping(null)
          }}
        />
      )}
    </div>
  )
}
