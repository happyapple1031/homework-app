import { useState } from 'react'
import { sheetUrl } from '../lib/sheet'

// 학생 화면의 문제지 (선생님이 문제지 사진을 붙인 과제만, 018 SQL)
//  - 가로 화면(lg 이상): 왼쪽에 붙어 있고, 오른쪽에서 답을 내요
//  - 세로 화면: 위에 붙어 있고(화면의 약 40%), [접기]로 줄일 수 있어요
//  - [－][＋]로 크게·작게, [⛶ 크게 보기]는 화면 가득
const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3]

export default function SheetViewer({ pages, compact = false }: { pages: string[]; compact?: boolean }) {
  const [zi, setZi] = useState(0)
  const [folded, setFolded] = useState(false)
  const [full, setFull] = useState(false)
  const zoom = ZOOMS[zi]

  const zoomBtns = (dark = false) => {
    const btn = `h-10 w-10 rounded-xl text-2xl font-bold leading-none disabled:opacity-30 ${dark ? 'bg-white/15 text-white' : 'border border-line bg-white'}`
    return (
      <>
        <button type="button" onClick={() => setZi((i) => Math.max(0, i - 1))} disabled={zi === 0} className={btn} aria-label="작게">－</button>
        <span className={`w-12 text-center text-sm tabular-nums ${dark ? 'text-white' : 'text-ink-soft'}`}>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZi((i) => Math.min(ZOOMS.length - 1, i + 1))} disabled={zi === ZOOMS.length - 1} className={btn} aria-label="크게">＋</button>
      </>
    )
  }

  const imgs = (
    <div className="flex flex-col items-start gap-3 p-2" style={{ width: `${zoom * 100}%` }}>
      {pages.map((p, i) => (
        <img key={p} src={sheetUrl(p)} alt={`문제지 ${i + 1}쪽`} className="block w-full max-w-none rounded-lg border border-line-soft bg-white" />
      ))}
    </div>
  )

  const fullView = full && (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink/95" role="dialog" aria-modal="true" aria-label="문제지 크게 보기">
      <div className="flex items-center gap-2 p-3 text-white">
        <b className="mr-auto text-xl">📄 문제지</b>
        {zoomBtns(true)}
        <button type="button" onClick={() => setFull(false)} className="ml-2 h-10 rounded-xl bg-white px-4 text-lg font-bold text-ink">닫기</button>
      </div>
      <div className="flex-1 overflow-auto">{imgs}</div>
    </div>
  )

  // 문제마다 문제가 보이는 과제: 문제지는 버튼 하나로 (누르면 화면 가득)
  if (compact) {
    return (
      <>
        <button type="button" onClick={() => setFull(true)} className="rounded-2xl border-2 border-line bg-white px-4 py-2.5 text-lg font-bold shadow-sm">
          📄 문제지 전체 보기{pages.length > 1 && <span className="ml-1 text-base font-normal text-ink-soft">{pages.length}쪽</span>}
        </button>
        {fullView}
      </>
    )
  }

  return (
    <>
      <div className="flex h-full flex-col overflow-hidden rounded-2xl border-2 border-line bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-line-soft bg-sky-light/60 px-3 py-2">
          <b className="mr-auto text-lg">📄 문제지{pages.length > 1 && <span className="ml-1 text-base font-normal text-ink-soft">{pages.length}쪽</span>}</b>
          {!folded && zoomBtns()}
          {!folded && (
            <button type="button" onClick={() => setFull(true)} className="h-10 rounded-xl border border-line bg-white px-3 font-bold">⛶ 크게 보기</button>
          )}
          <button type="button" onClick={() => setFolded((f) => !f)} className="h-10 rounded-xl border border-line bg-white px-3 font-bold lg:hidden">
            {folded ? '펴기 ▾' : '접기 ▴'}
          </button>
        </div>
        {!folded && <div className="h-[38dvh] overflow-auto lg:h-auto lg:flex-1">{imgs}</div>}
      </div>

      {fullView}
    </>
  )
}
