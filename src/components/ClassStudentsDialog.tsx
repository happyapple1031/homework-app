// 교사 홈 반의 [👤 학생별 기록] (024 SQL)
//  - 👤 학생별 기록: 번호를 누르면 그 학생이 이 반에서 푼 과제의 기록을 모두 봐요
//  - 🔑 내 기록 비밀 숫자: 학생이 "내 기록"을 볼 때 넣는 4자리. 만들기 · 새로 만들기 · 카드 인쇄
//    카드마다 QR(025): 태블릿 카메라로 찍으면 바로 내 기록이 열려요 (/record#c=반&n=번호&p=비밀 숫자)
//  2026-12-09: 학생은 과제 화면 [📒 내 기록]으로 비밀 숫자 없이 열게 바꿔서(026) 비밀 숫자 탭은 숨겨 둬요.
//    다시 쓰려면 SHOW_PINS 를 true 로 (025 SQL도 실행해야 QR이 열려요)
const SHOW_PINS = false
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { ask } from '../lib/dialog'
import type { RecordItem, RecordReview } from '../lib/record'
import StudentRecord from './StudentRecord'

type Pin = { no: number; pin: string }

export default function ClassStudentsDialog({ classId, className, nos, onClose }: { classId: string; className: string; nos: number[]; onClose: () => void }) {
  const [tab, setTab] = useState<'record' | 'pins'>('record')
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-bg" role="dialog" aria-modal="true" aria-label={`${className} 학생별 기록`}>
      <div className="sticky top-0 z-10 border-b border-line-soft bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 p-3 sm:px-6">
          <h2 className="mr-auto text-xl sm:text-2xl font-bold">{className}{!SHOW_PINS && ' · 👤 학생별 기록'}</h2>
          {SHOW_PINS && <div className="flex gap-1 rounded-xl bg-sky-light p-1" role="tablist">
            {([['record', '👤 학생별 기록'], ['pins', '🔑 내 기록 비밀 숫자']] as const).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`rounded-lg px-3 py-1.5 font-bold ${tab === id ? 'bg-white shadow-sm' : 'text-ink-soft'}`}
              >
                {label}
              </button>
            ))}
          </div>}
          <button onClick={onClose} className="rounded-xl bg-ink px-4 py-2 font-bold text-white">닫기</button>
        </div>
      </div>
      <div className="mx-auto max-w-4xl p-4 sm:p-6 pb-24">
        {tab === 'record' ? <RecordTab classId={classId} nos={nos} /> : <PinsTab classId={classId} className={className} nos={nos} />}
      </div>
    </div>
  )
}

function RecordTab({ classId, nos }: { classId: string; nos: number[] }) {
  const [no, setNo] = useState<number | null>(null)
  const [items, setItems] = useState<RecordItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (no == null) return
    let alive = true
    setItems(null)
    setError(null)
    supabase.rpc('teacher_student_record', { p_class: classId, p_no: no }).then(({ data, error }) => {
      if (!alive) return
      if (error) setError(friendly(error))
      else setItems((data ?? []) as RecordItem[])
    })
    return () => {
      alive = false
    }
  }, [classId, no])

  async function loadReview(assignmentId: string): Promise<RecordReview[]> {
    const { data, error } = await supabase.rpc('teacher_student_review', { p_class: classId, p_no: no, p_assignment: assignmentId })
    if (error) throw error
    return (data ?? []) as RecordReview[]
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="mb-2 text-ink-soft">번호를 누르면 그 학생이 이 반에서 푼 과제를 모두 모아 봐요.</p>
        <div className="flex flex-wrap gap-1.5" aria-label="학생 번호">
          {nos.map((n) => (
            <button
              key={n}
              onClick={() => setNo(n)}
              aria-pressed={no === n}
              className={`h-12 min-w-12 rounded-xl border-2 px-2 text-lg font-bold tabular-nums ${no === n ? 'border-accent bg-accent text-white' : 'border-line-soft bg-white'}`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      {no != null && (
        <section className="flex flex-col gap-3">
          <h3 className="text-2xl font-bold">{no}번 기록</h3>
          {error && <p className="font-bold text-wrong" role="alert">{error}</p>}
          {!error && !items && <p className="text-ink-soft">불러오는 중...</p>}
          {items && <StudentRecord key={no} items={items} loadReview={loadReview} teacher />}
        </section>
      )}
    </div>
  )
}

function PinsTab({ classId, className, nos }: { classId: string; className: string; nos: number[] }) {
  const [pins, setPins] = useState<Pin[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('student_pins').select('student_no, pin').eq('class_id', classId).then(({ data, error }) => {
      if (error) setError(friendly(error))
      else setPins((data ?? []).map((r) => ({ no: r.student_no as number, pin: r.pin as string })))
    })
  }, [classId])

  async function make(only?: number[]) {
    setBusy(true)
    setError(null)
    const { data, error } = await supabase.rpc('teacher_make_pins', { p_class: classId, p_nos: only ?? null })
    setBusy(false)
    if (error) return setError(friendly(error))
    setPins(data as Pin[])
  }

  const byNo = new Map((pins ?? []).map((p) => [p.no, p.pin]))
  const missing = nos.filter((n) => !byNo.has(n))
  const printable = nos.filter((n) => byNo.has(n))

  async function print() {
    // 팝업이 막히지 않게 창부터 열고, QR은 그다음에 만들어 넣어요
    const w = window.open('', '_blank')
    if (!w) return setError('새 창이 막혀 있어요. 브라우저에서 팝업을 허용해 주세요.')
    w.document.write('<p style="font-family:sans-serif">카드를 만드는 중...</p>')
    const qrs = await Promise.all(
      printable.map((n) => QRCode.toDataURL(`${location.origin}/record#c=${classId}&n=${n}&p=${byNo.get(n)}`, { margin: 1, width: 240 })),
    )
    const cards = printable
      .map(
        (n, i) =>
          `<div class="card"><img src="${qrs[i]}" alt=""><div class="txt"><div class="cls">${esc(className)}</div><div class="no">${n}번</div><div class="pin">비밀 숫자 <b>${byNo.get(n)}</b></div><div class="how">📷 QR을 찍으면 열려요<br>🤫 친구에게 비밀</div></div></div>`,
      )
      .join('')
    w.document.open()
    w.document.write(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(className)} 내 기록 카드</title><style>
      @page { size: A4; margin: 10mm; }
      body { font-family: "Malgun Gothic", sans-serif; margin: 0; word-break: keep-all; }
      .grid { display: grid; grid-template-columns: repeat(3, 1fr); }
      .card { display: flex; align-items: center; gap: 8px; border: 1px dashed #999; padding: 8px 10px; height: 44mm; box-sizing: border-box; break-inside: avoid; }
      .card img { width: 30mm; height: 30mm; flex: none; }
      .cls { font-size: 9pt; color: #555; }
      .no { font-size: 20pt; font-weight: bold; line-height: 1.1; }
      .pin { font-size: 10pt; margin: 2px 0 4px; } .pin b { display: block; font-size: 18pt; letter-spacing: 3px; }
      .how { font-size: 7.5pt; color: #555; line-height: 1.35; }
    </style></head><body><div class="grid">${cards}</div><script>window.onload = () => setTimeout(() => print(), 200)</script></body></html>`)
    w.document.close()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl bg-sky-light p-4 text-base leading-relaxed">
        <p className="font-bold">학생이 "📒 내 기록"을 볼 때 넣는 4자리 숫자예요.</p>
        <p>카드를 인쇄해서 잘라 나눠 주세요. 학생은 <b>카드의 QR을 태블릿 카메라로 찍으면</b> 바로 내 기록이 열려요. 친구 번호로는 볼 수 없도록, 5번 틀리면 그 번호는 10분 동안 잠겨요.</p>
        <p>잃어버린 학생은 그 번호의 [새로]를 누르면 새 숫자로 바뀌어요 (전 숫자는 더 못 써요).</p>
      </div>
      {error && <p className="font-bold text-wrong" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {missing.length > 0 && (
          <button onClick={() => make()} disabled={busy || !pins} className="rounded-xl bg-accent px-4 py-2 font-bold text-white disabled:opacity-40">
            🔑 {pins && pins.length === 0 ? '비밀 숫자 만들기' : `아직 없는 ${missing.length}명 만들기`}
          </button>
        )}
        <button onClick={print} disabled={printable.length === 0} className="rounded-xl border-2 border-accent bg-white px-4 py-2 font-bold text-accent disabled:opacity-40">
          🖨 카드 인쇄
        </button>
      </div>
      {!pins && !error && <p className="text-ink-soft">불러오는 중...</p>}
      {pins && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {nos.map((n) => (
            <li key={n} className="flex items-center gap-2 rounded-xl border border-line-soft bg-white px-3 py-2">
              <span className="w-12 text-lg font-bold tabular-nums">{n}번</span>
              <span className="flex-1 font-mono text-xl tracking-widest tabular-nums">{byNo.get(n) ?? <span className="text-sm text-ink-soft">없음</span>}</span>
              {byNo.has(n) && (
                <button
                  onClick={async () => {
                    if (await ask(`${n}번 비밀 숫자를 새로 만들까요?\n전 숫자로는 더 볼 수 없어요.`, { ok: '새로 만들기' })) make([n])
                  }}
                  disabled={busy}
                  className="rounded-lg px-2 py-1 text-sm text-ink-soft underline disabled:opacity-40"
                >
                  새로
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
