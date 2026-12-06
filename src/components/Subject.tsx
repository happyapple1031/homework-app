import { useState } from 'react'
import { SUBJECTS } from '../lib/types'

/** 과목 이름표 (교사 홈·현황판·학생 화면 제목 옆). 과목이 없으면 아무것도 안 그려요 */
export function SubjectChip({ subject, big = false }: { subject?: string | null; big?: boolean }) {
  if (!subject?.trim()) return null
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full bg-sky-light font-bold text-ink ${big ? 'px-3 py-0.5 text-lg sm:text-xl' : 'px-2.5 py-0.5 text-sm'}`}>
      {subject.trim()}
    </span>
  )
}

/** 과목 고르기: 국어·수학·사회·과학·영어 버튼 + 기타(직접 적기). 다시 누르면 고르지 않은 상태 */
export function SubjectPicker({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  const isPreset = (SUBJECTS as readonly string[]).includes(value)
  const [otherOpen, setOther] = useState(false)
  // 짐작한 과목이 버튼에 없는 과목(예: 도덕)이어도 '기타'가 켜져 보여요
  const other = otherOpen || (!!value && !isPreset)

  const btn = (on: boolean) =>
    `rounded-xl px-3.5 py-2 font-bold border ${on ? 'bg-accent text-white border-accent' : 'bg-white border-line text-ink'}`

  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="과목">
      {SUBJECTS.map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          onClick={() => {
            setOther(false)
            onChange(value === s ? '' : s)
          }}
          className={btn(value === s)}
        >
          {s}
        </button>
      ))}
      <button
        type="button"
        role="radio"
        aria-checked={other}
        onClick={() => {
          setOther(!other)
          if (other || isPreset) onChange('')
        }}
        className={btn(other)}
      >
        기타
      </button>
      {other && (
        <input
          value={isPreset ? '' : value}
          onChange={(e) => onChange(e.target.value.slice(0, 10))}
          placeholder="예: 도덕, 창체"
          maxLength={10}
          autoFocus
          className="w-36 rounded-xl border border-line bg-white px-3 py-2"
          aria-label="과목 직접 적기"
        />
      )}
    </div>
  )
}
