import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { removeUnusedSheetFiles } from '../lib/sheet'
import SheetPagesEditor from './SheetPagesEditor'

// 현황판 [⋯] → 문제지 사진: 이미 만든 과제에 문제지를 넣거나 바꾸기
// 저장하면 학생 화면에 바로 나타나요 (과제 바뀜을 실시간으로 받아요)
export default function SheetPagesDialog({ assignmentId, initial, onClose, onSaved }: {
  assignmentId: string
  initial: string[]
  onClose: () => void
  onSaved: (pages: string[]) => void
}) {
  const [pages, setPages] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const uploadedHere = useRef(new Set<string>())

  function change(next: string[]) {
    for (const p of next) if (!initial.includes(p)) uploadedHere.current.add(p)
    setPages(next)
  }
  function cancel() {
    removeUnusedSheetFiles([...uploadedHere.current], assignmentId)
    onClose()
  }
  async function save() {
    setSaving(true)
    setError(null)
    const { error } = await supabase.from('assignments').update({ sheet_pages: pages }).eq('id', assignmentId)
    setSaving(false)
    if (error) {
      return setError(/sheet_pages/.test(error.message) ? 'Supabase에서 018 SQL을 먼저 실행해 주세요.' : friendly(error))
    }
    // 빠진 사진: 원래 있던 것 + 이번에 올렸다가 뺀 것 (다른 과제가 쓰면 남겨요)
    const dropped = [...new Set([...initial, ...uploadedHere.current])].filter((p) => !pages.includes(p))
    removeUnusedSheetFiles(dropped, assignmentId)
    onSaved(pages)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="문제지 사진">
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 flex flex-col gap-4">
        <h2 className="text-xl font-bold">📄 문제지 사진</h2>
        <p className="text-sm text-ink-soft">
          종이 없이 <b>태블릿으로 문제를 보고 풀 때</b> 넣어요. 저장하면 학생 화면에 문제지와 답 칸이 같이 보여요.
          모두 빼고 저장하면 지금처럼 답 칸만 보여요.
        </p>
        <SheetPagesEditor value={pages} onChange={change} disabled={saving} />
        {error && <p className="text-sm font-bold text-wrong">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={cancel} disabled={saving} className="rounded-xl border border-line px-4 py-2">취소</button>
          <button onClick={save} disabled={saving} className="rounded-xl bg-accent px-5 py-2 font-bold text-white disabled:opacity-50">
            {saving ? '저장 중...' : '저장'}
          </button>
        </div>
      </div>
    </div>
  )
}
