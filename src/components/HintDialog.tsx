import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'

// 학생이 🙋 도움을 누르면: 선생님을 부르기 전에 힌트부터 보여 줘요 (정답은 보여 주지 않아요)
// 힌트는 3단계까지: 1 생각하는 방법 → 2 첫 단계 → 3 비슷한 쉬운 문제
// 다음 힌트는 앞 힌트를 본 지 1분이 지나야 열려요 (먼저 스스로 해 보게. 서버도 같은 규칙으로 막아요)
const STEP_NAME = ['생각하는 방법', '첫 단계', '비슷한 쉬운 문제']
export const HINT_WAIT_SEC = 60

export default function HintDialog(props: {
  seatId: string
  questionId: string
  position: number
  hintCount: number // 이 문제의 힌트 단계 수 (1~3)
  seenStep: number // 이미 본 가장 높은 단계 (0 = 아직 안 봄)
  seenAt: string | null // 그 단계를 처음 본 시각
  onCallTeacher: () => void
  onClose: () => void
}) {
  const { seatId, questionId, position, onCallTeacher, onClose } = props
  const hintCount = Math.max(1, Math.min(3, props.hintCount || 1))
  const [hints, setHints] = useState<string[]>([])
  const [lastAt, setLastAt] = useState<number | null>(props.seenAt ? Date.parse(props.seenAt) : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])

  async function fetchStep(step: number): Promise<string | null> {
    const { data, error } = await supabase.rpc('get_hint', { p_seat: seatId, p_question: questionId, p_step: step })
    if (error) {
      setError(friendly(error))
      return null
    }
    return String(data)
  }

  async function next() {
    const step = hints.length + 1
    setBusy(true)
    setError(null)
    const h = await fetchStep(step)
    setBusy(false)
    if (h == null) return
    setHints((hs) => [...hs, h])
    if (step > props.seenStep) setLastAt(Date.now())
  }

  // 이미 본 힌트가 있으면 열자마자 그 단계까지 다시 불러와요 (다시 보기는 기록되지 않아요)
  const started = useRef(false)
  useEffect(() => {
    if (started.current || props.seenStep <= 0) return
    started.current = true
    ;(async () => {
      setBusy(true)
      const list: string[] = []
      for (let s = 1; s <= Math.min(props.seenStep, hintCount); s++) {
        const h = await fetchStep(s)
        if (h == null) break
        list.push(h)
      }
      setHints(list)
      setBusy(false)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const waitLeft = lastAt ? Math.min(HINT_WAIT_SEC, Math.max(0, Math.ceil((lastAt + HINT_WAIT_SEC * 1000 - now) / 1000))) : 0
  const nextNo = hints.length + 1
  const nextJosa = nextNo === 2 ? '는' : '은' // 힌트 2는 / 힌트 3은
  const more = hints.length > 0 && hints.length < hintCount

  return (
    <div className="fixed inset-0 z-30 bg-ink/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`${position}번 힌트`}>
      <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl bg-white p-6 sm:p-8 flex flex-col gap-5 text-center short:p-4 short:gap-3">
        {hints.length === 0 ? (
          <>
            <div className="text-5xl short:hidden" aria-hidden="true">💡</div>
            <p className="text-2xl font-bold">{position}번, 힌트를 먼저 볼까요?</p>
            <p className="text-lg text-ink-soft">
              {hintCount > 1 ? `힌트가 ${hintCount}개 있어요. 하나씩 봐요.` : '힌트를 봐도 모르겠으면 선생님을 부를 수 있어요.'}
            </p>
            {error && <p className="text-lg font-bold text-wrong">{error}</p>}
            <div className="flex flex-col gap-3">
              <button onClick={next} disabled={busy} className="rounded-2xl bg-accent py-4 text-2xl font-bold text-white disabled:opacity-50">
                {busy ? '...' : hintCount > 1 ? '💡 힌트 1 보기' : '💡 힌트 보기'}
              </button>
              <button onClick={onCallTeacher} className="rounded-2xl border-2 border-help bg-white py-3 text-xl font-bold text-ink">
                🙋 바로 선생님 부르기
              </button>
              <button onClick={onClose} className="text-ink-soft underline">닫기</button>
            </div>
          </>
        ) : (
          <>
            <p className="text-lg font-bold text-ink-soft">💡 {position}번 힌트</p>
            <ol className="flex flex-col gap-3 text-left">
              {hints.map((h, i) => (
                <li key={i} className={`rounded-2xl px-4 py-4 ${i === hints.length - 1 ? 'bg-sky-light' : 'bg-sky-light/40'}`}>
                  {hintCount > 1 && <div className="mb-1 text-base font-bold text-ink-soft">힌트 {i + 1} · {STEP_NAME[i]}</div>}
                  <p className="text-2xl leading-relaxed whitespace-pre-wrap break-keep">{h}</p>
                </li>
              ))}
            </ol>
            {error && <p className="text-lg font-bold text-wrong">{error}</p>}
            <div className="flex flex-col gap-3">
              <button onClick={onClose} className="rounded-2xl bg-accent py-4 text-2xl font-bold text-white">
                👍 이제 해 볼게요
              </button>
              {more && (
                <button
                  onClick={next}
                  disabled={busy || waitLeft > 0}
                  className="rounded-2xl border-2 border-accent bg-white py-3 text-xl font-bold text-accent disabled:border-line disabled:text-ink-soft"
                >
                  {waitLeft > 0 ? `💡 힌트 ${nextNo}${nextJosa} ${waitLeft}초 뒤에 (먼저 해 봐요)` : `💡 힌트 ${nextNo} 보기`}
                </button>
              )}
              <button onClick={onCallTeacher} className="rounded-2xl border-2 border-help bg-white py-3 text-xl font-bold text-ink">
                🙋 그래도 도와주세요
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
