// 힌트 1·2·3 입력 칸 (과제 만들기·정답 고치기 공통)
// 1 생각하는 방법 → 2 첫 단계 보여 주기 → 3 비슷한 쉬운 문제. 앞 칸이 비어 있으면 뒤 칸은 저장되지 않아요.
const STEPS = [
  { label: '힌트 1 · 생각하는 방법', ph: '예: 일의 자리부터 곱해 봐요' },
  { label: '힌트 2 · 첫 단계 보여 주기', ph: '예: 3×4=12니까 2를 쓰고 1을 올려요' },
  { label: '힌트 3 · 비슷한 쉬운 문제', ph: '예: 13×4를 먼저 해 볼까요?' },
]

export default function HintFields({ values, onChange }: { values: [string, string, string]; onChange: (i: 0 | 1 | 2, v: string) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm text-ink-soft">
        힌트 (선택 · 연습 과제에서 학생이 🙋을 누르면 1부터 차례로 보여요. 다음 힌트는 1분 뒤에 열려요)
      </legend>
      {STEPS.map((s, i) => {
        const off = i > 0 && !values[i - 1].trim()
        return (
          <label key={i} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
            <span className={`text-sm sm:w-44 shrink-0 ${off ? 'text-ink-soft/60' : 'text-ink-soft'}`}>{s.label}</span>
            <input
              value={values[i]}
              onChange={(e) => onChange(i as 0 | 1 | 2, e.target.value)}
              placeholder={off ? '앞 힌트를 먼저 적어요' : s.ph}
              disabled={off && !values[i]}
              className="flex-1 rounded-xl border border-line px-3 py-2 disabled:bg-sky-light/40"
            />
          </label>
        )
      })}
    </fieldset>
  )
}
