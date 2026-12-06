import { useState } from 'react'
import { MAX_NO, MAX_STUDENTS, formatNos, parseNos, sortNos } from '../lib/studentNos'

// 반의 학생 번호 고르기: 번호판에서 눌러 켜고 끄거나, "1-8, 31-37"처럼 빠르게 적어요
export default function StudentNosPicker({ value, onChange }: { value: number[]; onChange: (nos: number[]) => void }) {
  const [text, setText] = useState('')
  const [textError, setTextError] = useState<string | null>(null)
  const [showHigh, setShowHigh] = useState(value.some((n) => n > 40))
  const on = new Set(value)
  const top = showHigh ? MAX_NO : 40
  const board = Array.from({ length: top }, (_, i) => i + 1)

  function toggle(n: number) {
    const next = new Set(on)
    if (next.has(n)) next.delete(n)
    else {
      if (next.size >= MAX_STUDENTS) return setTextError(`한 반은 ${MAX_STUDENTS}명까지예요.`)
      next.add(n)
    }
    setTextError(null)
    onChange(sortNos(next))
  }

  function applyText() {
    const r = parseNos(text)
    if (r.error) return setTextError(r.error)
    setTextError(null)
    if (r.nos.some((n) => n > 40)) setShowHigh(true)
    onChange(r.nos)
    setText('')
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-1 min-w-[12rem] flex-col gap-1">
          <span className="text-sm text-ink-soft">빠르게 적기 (예: 1-8, 31-37 · 숫자 하나면 1번부터 그 수까지)</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyText()
              }
            }}
            placeholder="1-8, 31-37"
            className="rounded-xl border border-line px-3 py-2 bg-white"
          />
        </label>
        <button type="button" onClick={applyText} className="rounded-xl border-2 border-accent px-4 py-2 font-bold text-accent">
          번호판에 넣기
        </button>
      </div>
      {textError && <p className="text-wrong font-bold" role="alert">{textError}</p>}

      <div>
        <p className="mb-2 text-sm text-ink-soft">우리 반 번호를 눌러 켜요. 다시 누르면 꺼져요.</p>
        <div className="grid grid-cols-8 sm:grid-cols-10 gap-1.5">
          {board.map((n) => {
            const picked = on.has(n)
            return (
              <button
                key={n}
                type="button"
                onClick={() => toggle(n)}
                aria-pressed={picked}
                aria-label={`${n}번 ${picked ? '켜짐' : '꺼짐'}`}
                className={`h-11 rounded-lg text-base font-bold tabular-nums ${
                  picked ? 'bg-accent text-white' : 'bg-white text-ink-soft border border-line'
                }`}
              >
                {picked ? `✓${n}` : n}
              </button>
            )
          })}
        </div>
        {!showHigh && (
          <button type="button" onClick={() => setShowHigh(true)} className="mt-2 text-sm text-ink-soft underline">
            41번 이상도 보기
          </button>
        )}
      </div>

      <p className="rounded-xl bg-white border border-line-soft px-3 py-2">
        {value.length === 0 ? (
          <span className="text-wrong font-bold">아직 고른 번호가 없어요.</span>
        ) : (
          <>
            <b className="tabular-nums">{value.length}명</b>
            <span className="text-ink-soft"> · </span>
            <span className="tabular-nums">{formatNos(value)}번</span>
          </>
        )}
      </p>
    </div>
  )
}
