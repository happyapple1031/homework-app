// 단답형 문제를 "모두 고르기"로: 켜면 학생 화면에 ①~⑤ 버튼이 나오고 여러 개 골라요 (023 SQL).
// 정답은 번호를 눌러 골라요. 작은 번호부터 붙여서 정답 칸에 넣어요 (①⑤ → "15").
const CIRCLED9 = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨']

const pickedOf = (acceptedText: string) => {
  const first = acceptedText.split('\n')[0]?.replace(/[\s,]/g, '') ?? ''
  return /^[1-9]+$/.test(first) ? [...new Set([...first].map(Number))] : []
}

export default function MultiPicker({ multi, acceptedText, onChange }: {
  multi: number | null
  acceptedText: string
  onChange: (patch: { multi: number | null; acceptedText?: string; blanks?: string }) => void
}) {
  const picked = pickedOf(acceptedText)
  const set = (ks: number[]) => onChange({ multi, acceptedText: [...ks].sort((a, b) => a - b).join('') })
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-sky-light/60 px-3 py-2">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={!!multi}
          onChange={(e) =>
            e.target.checked
              ? // 이미 번호로 된 정답("15", "51")이면 그대로 둬요 (예전에 "51"로 낸 학생이 틀림이 되지 않게)
                onChange(picked.length ? { multi: 5, blanks: '' } : { multi: 5, acceptedText: '', blanks: '' })
              : onChange({ multi: null })
          }
        />
        <b>모두 고르기</b>
        <span className="text-ink-soft">학생 화면에 ①~⑤ 버튼이 나오고 여러 개 골라요</span>
      </label>
      {!!multi && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="w-12 text-sm text-ink-soft">정답</span>
          {CIRCLED9.slice(0, multi).map((c, i) => {
            const k = i + 1
            const on = picked.includes(k)
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => set(on ? picked.filter((x) => x !== k) : [...picked, k])}
                className={`w-11 h-11 rounded-full text-2xl border ${on ? 'bg-accent text-white border-accent' : 'bg-white border-line-soft'}`}
              >
                {c}
              </button>
            )
          })}
          <span className="text-sm text-ink-soft">{picked.length ? `${picked.length}개` : '눌러서 골라요'}</span>
        </div>
      )}
    </div>
  )
}
