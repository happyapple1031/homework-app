import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { friendly } from '../lib/errors'
import { tell } from '../lib/dialog'
import { cellKey, type Cell } from '../lib/derive'
import { formatDuration } from '../lib/timing'
import { sheetLabel, type Question } from '../lib/types'

type HelpItem = { no: number; helpAt: string; going: boolean }
type Group = { q: Question; items: HelpItem[]; firstAt: string }

// 도움 요청을 "문제별"로 묶어서 보여 줘요.
//  - 같은 문제에 2명 이상이면 [📣 다 같이 설명할게요] 한 번으로 정리
//  - 한 명씩: [🏃 가는 중] → 학생 화면에 "선생님이 오고 있어요", [✔ 해결]로 요청 닫기
//  - 그 문제를 이미 맞힌 친구(도우미)도 함께 보여 줘요
export default function HelpPanel(props: {
  assignmentId: string
  questions: Question[]
  cells: Map<string, Cell>
  nos: number[]
  finishedNos: Set<number>
  showHelpers?: boolean // 시험에서는 맞힌 친구를 보여 주지 않아요
  buddyOn?: boolean // 친구 도우미 안내가 켜져 있는지 (3분 넘게 기다린 학생에게 표시)
  now: number
  onChange: () => void
}) {
  const { assignmentId, questions, cells, nos, finishedNos, showHelpers = true, buddyOn = false, onChange } = props
  const [busy, setBusy] = useState<string | null>(null)
  // 현황판은 15초마다 새로 그려서, "⏱ 1분 15초째"가 15초씩 뛰었어요.
  // 기다리는 학생이 있을 때만 이 목록만 1초마다 새로 그려요 (현황판 나머지는 그대로)
  const waiting = [...cells.values()].some((c) => c.help && !c.going)
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => {
    if (!waiting) return
    setTick(Date.now())
    const t = window.setInterval(() => setTick(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [waiting])
  const now = Math.max(props.now, tick)

  const groups: Group[] = []
  for (const q of questions) {
    const items: HelpItem[] = []
    for (const n of nos) {
      const c = cells.get(cellKey(n, q.id))
      if (c?.help && c.helpAt) items.push({ no: n, helpAt: c.helpAt, going: c.going })
    }
    if (items.length) {
      items.sort((a, b) => a.helpAt.localeCompare(b.helpAt))
      groups.push({ q, items, firstAt: items[0].helpAt })
    }
  }
  if (groups.length === 0) return null
  // 많이 몰린 문제 먼저, 같으면 오래 기다린 문제 먼저
  groups.sort((a, b) => b.items.length - a.items.length || a.firstAt.localeCompare(b.firstAt))
  const total = groups.reduce((s, g) => s + g.items.length, 0)

  const helpersFor = (q: Question, except: Set<number>) => {
    const list: number[] = []
    for (const n of nos) {
      if (!except.has(n) && cells.get(cellKey(n, q.id))?.solved) list.push(n)
    }
    return list.sort((a, b) => Number(finishedNos.has(b)) - Number(finishedNos.has(a))).slice(0, 6)
  }

  async function act(key: string, fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(key)
    const { error } = await fn()
    setBusy(null)
    if (error) tell(friendly(error))
    onChange()
  }
  const one = (no: number, q: Question, action: 'going' | 'resolve') =>
    act(`${no}:${q.id}:${action}`, () =>
      supabase.rpc('teacher_help', { p_assignment: assignmentId, p_student_no: no, p_question: q.id, p_action: action }),
    )
  const together = (q: Question) =>
    act(`group:${q.id}`, () => supabase.rpc('teacher_group_explain', { p_assignment: assignmentId, p_question: q.id }))

  return (
    <section className="flex flex-col gap-2" aria-live="polite">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        🙋 도움 요청
        <span className="rounded-full bg-help px-2.5 text-sm tabular-nums text-ink">{total}</span>
      </h3>

      {/* 한 학생 = 한 줄. 같은 문제에 2명 이상이면 묶고 [다 같이 설명] */}
      <ul className="flex flex-col gap-2">
        {groups.map((g) => {
          const nos = new Set(g.items.map((i) => i.no))
          const helpers = showHelpers ? helpersFor(g.q, nos) : []
          const many = g.items.length >= 2
          const qName = (
            <>
              {g.q.position}번 문제
              {sheetLabel(g.q) && <span className="ml-1 text-sm font-normal text-ink-soft">(학습지 {sheetLabel(g.q)})</span>}
            </>
          )
          return (
            <li key={g.q.id} className={`rounded-xl border-2 px-3 py-2 ${many ? 'border-help bg-help/10' : 'border-line-soft'}`}>
              {many && (
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-bold">{qName} · {g.items.length}명</span>
                  <button
                    onClick={() => together(g.q)}
                    disabled={busy === `group:${g.q.id}`}
                    className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50"
                    title="이 학생들 화면에 '선생님이 앞에서 설명해요'가 뜨고, 도움 요청이 정리돼요"
                  >
                    다 같이 설명
                  </button>
                </div>
              )}
              {g.items.map((it) => {
                const wait = Math.max(0, Math.round((now - Date.parse(it.helpAt)) / 1000))
                const late = !it.going && wait >= 180
                return (
                  <div key={it.no} className="flex items-center gap-2 py-1">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <b className="text-xl tabular-nums">{it.no}번</b>
                        {!many && <span className="font-bold">{qName}</span>}
                      </div>
                      <div className={`text-sm tabular-nums ${it.going ? 'font-bold text-accent' : late ? 'font-bold text-wrong' : 'text-ink-soft'}`}>
                        {it.going ? '🏃 가는 중' : `⏱ ${formatDuration(wait)}째`}
                        {buddyOn && late && <span className="ml-1 font-normal text-ink-soft" title="학생 화면에 이 문제를 맞힌 친구 번호가 떠 있어요">· 🤝 친구 안내</span>}
                      </div>
                    </div>
                    {!it.going && (
                      <button
                        onClick={() => one(it.no, g.q, 'going')}
                        disabled={busy === `${it.no}:${g.q.id}:going`}
                        className="shrink-0 rounded-xl border border-accent bg-white px-2.5 py-1.5 text-sm font-bold text-accent disabled:opacity-50"
                        title="학생 화면에 '선생님이 오고 있어요'가 떠요"
                      >
                        가는 중
                      </button>
                    )}
                    <button
                      onClick={() => one(it.no, g.q, 'resolve')}
                      disabled={busy === `${it.no}:${g.q.id}:resolve`}
                      className="shrink-0 rounded-xl border border-line bg-white px-2.5 py-1.5 text-sm font-bold disabled:opacity-50"
                      title="도와줬으면 요청을 닫아요"
                    >
                      해결
                    </button>
                  </div>
                )
              })}
              {helpers.length > 0 && (
                <p className="mt-0.5 text-sm text-ink-soft" title="이 문제를 맞힌 친구 (✔ = 다 푼 친구)">
                  🤝 맞힌 친구 {helpers.map((n) => `${n}번${finishedNos.has(n) ? '✔' : ''}`).join(' · ')}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
