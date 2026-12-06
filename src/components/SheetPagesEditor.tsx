import { useState } from 'react'
import { friendly } from '../lib/errors'
import { sheetUrl, uploadSheetFiles } from '../lib/sheet'

// 문제지 사진 넣기·순서 바꾸기·빼기 (새 과제 만들기, 현황판 [⋯] → 문제지 사진)
// 사진은 고르자마자 올리고, 경로 목록만 위로 알려 줘요. 저장은 부모가 해요.
export default function SheetPagesEditor({ value, onChange, disabled = false }: {
  value: string[]
  onChange: (pages: string[]) => void
  disabled?: boolean
}) {
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = progress !== null

  async function add(files: File[]) {
    setError(null)
    setProgress('준비 중...')
    try {
      const paths = await uploadSheetFiles(files, setProgress)
      onChange([...value, ...paths])
    } catch (e) {
      setError(friendly(e))
    } finally {
      setProgress(null)
    }
  }
  function move(i: number, dir: -1 | 1) {
    const j = i + dir
    if (j < 0 || j >= value.length) return
    const next = [...value]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ol className="flex flex-wrap gap-3">
          {value.map((p, i) => (
            <li key={p} className="flex w-32 flex-col items-center gap-1 rounded-xl border border-line-soft bg-white p-1.5">
              <img src={sheetUrl(p)} alt={`문제지 ${i + 1}쪽`} className="h-36 w-auto rounded-lg border border-line-soft object-contain" />
              <div className="flex w-full items-center justify-between text-sm">
                <button type="button" onClick={() => move(i, -1)} disabled={disabled || i === 0} className="rounded px-1.5 disabled:opacity-30" aria-label={`${i + 1}쪽 앞으로`}>◀</button>
                <b>{i + 1}쪽</b>
                <button type="button" onClick={() => move(i, 1)} disabled={disabled || i === value.length - 1} className="rounded px-1.5 disabled:opacity-30" aria-label={`${i + 1}쪽 뒤로`}>▶</button>
              </div>
              <button type="button" onClick={() => onChange(value.filter((x) => x !== p))} disabled={disabled} className="text-sm text-ink-soft underline">빼기</button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className={`rounded-xl border border-dashed border-accent bg-white px-4 py-2 text-sm font-bold text-accent ${busy || disabled ? 'opacity-50' : 'cursor-pointer'}`}>
          {busy ? progress : value.length ? '+ 쪽 더 넣기' : '📄 문제지 사진·PDF 넣기'}
          <input
            type="file"
            accept="image/*,application/pdf,.pdf"
            multiple
            hidden
            disabled={busy || disabled}
            onChange={(e) => {
              const fs = [...(e.target.files ?? [])]
              e.target.value = ''
              if (fs.length) add(fs)
            }}
          />
        </label>
        <span className="text-sm text-ink-soft">PDF는 쪽마다 사진으로 바꿔서 올려요. <b>정답지는 넣지 마세요</b> (학생에게 보여요).</span>
      </div>
      {error && <p className="text-sm font-bold text-wrong">{error}</p>}
    </div>
  )
}
