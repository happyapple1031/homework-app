// 👀 학생 화면 미리 보기: 학생 태블릿에 보이는 문제 칸을 그대로 보여 줘요.
// 답을 내 봐도 기록되지 않아요 (자리·기록 없음). 문제마다 [✏️ 이 문제 고치기]로 바로 고쳐요.
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { emptyCell } from '../lib/derive'
import { answerText, type Question } from '../lib/types'
import { QuestionRow } from '../pages/student/OmrPage'
import EditKeysDialog from './EditKeysDialog'

type Key = { question_id: string; choice: number | null; accepted: string[] | null }

// 서버 채점(norm)과 같게: 띄어쓰기·쉼표를 빼고 비교. 이름 없는 빈칸은 순서 상관없이
const norm = (s: string) => s.toLowerCase().replace(/[\s,，、]/g, '')
function looksRight(q: Question, key: Key | undefined, answer: string): boolean | null {
  if (!key) return null
  if (q.type === 'choice') return key.choice != null && norm(answer) === String(key.choice)
  if (q.type !== 'short') return null
  const accepted = key.accepted ?? []
  const unordered = !!q.blanks && q.blanks.length >= 2 && q.blanks.every((b) => !b.trim())
  const parts = (s: string) => s.trim().split(/\s+/).map(norm).sort().join(' ')
  return accepted.some((a) => (unordered ? parts(a) === parts(answer) : norm(a) === norm(answer)))
}

export default function StudentPreview({ questions, exam, sheetPages, onClose, onSaved }: {
  questions: Question[]
  exam: boolean
  sheetPages: string[]
  onClose: () => void
  onSaved: (questions: Question[]) => void
}) {
  const [keys, setKeys] = useState<Map<string, Key>>(new Map())
  const [tried, setTried] = useState<Record<string, { answer: string; ok: boolean | null }>>({})
  const [fixing, setFixing] = useState<Question | null>(null)
  const [ver, setVer] = useState(0) // 고친 뒤 문제 칸을 새로 그려요
  // 고치는 창에 넘기는 목록은 같은 배열로 (새 배열이면 창이 고친 내용을 처음부터 다시 읽어요)
  const fixingList = useMemo(() => (fixing ? [fixing] : []), [fixing])

  useEffect(() => {
    supabase
      .from('answer_keys')
      .select('question_id,choice,accepted')
      .in('question_id', questions.map((q) => q.id))
      .then(({ data }) => setKeys(new Map(((data as Key[]) ?? []).map((k) => [k.question_id, k]))))
  }, [questions, ver])

  // Esc로 닫기 (고치는 창이 떠 있을 땐 그 창 먼저)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !fixing) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [fixing, onClose])

  const noop = async () => {}
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-bg" role="dialog" aria-modal="true" aria-label="학생 화면 미리 보기">
      <div className="sticky top-0 z-30 border-b border-line-soft bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
          <h2 className="text-xl font-bold">👀 학생 화면 미리 보기</h2>
          <span className="text-sm text-ink-soft">답을 내 봐도 기록되지 않아요. 잘못된 곳은 문제 아래 [✏️ 이 문제 고치기]</span>
          <button onClick={onClose} className="ml-auto rounded-xl bg-ink px-4 py-2 font-bold text-white">닫기</button>
        </div>
      </div>

      <div className="mx-auto max-w-3xl p-4 sm:p-6 pb-24">
        <div className="flex flex-col gap-3">
          {questions.map((q) => {
            const t = tried[q.id]
            return (
              <div key={`${q.id}:${ver}`} className="flex flex-col gap-1.5">
                <ol>
                <QuestionRow
                  q={q}
                  cell={emptyCell()}
                  locked={false}
                  busy={false}
                  review={null}
                  onSubmit={(a) => setTried((m) => ({ ...m, [q.id]: { answer: a, ok: looksRight(q, keys.get(q.id), a) } }))}
                  onPhoto={noop}
                  onEssayText={noop}
                  onHelp={() => {}}
                  seatId={null}
                  queue={null}
                  now={Date.now()}
                  exam={exam}
                  peerHelp={false}
                  sheetPages={sheetPages}
                />
                </ol>
                <div className="flex flex-wrap items-center gap-2 px-1">
                  {t && (
                    <span className={`rounded-full px-3 py-1 text-sm font-bold ${t.ok == null ? 'bg-sky-light text-ink' : t.ok ? 'bg-ok-bg text-accent-dark' : 'bg-wrong-bg text-wrong'}`}>
                      미리 보기: "{answerText(q.type, t.answer, q.multi_choice, q.matching)}" → {t.ok == null ? '선생님이 채점해요' : t.ok ? '○ 정답으로 채점돼요' : '✗ 오답으로 채점돼요'}
                    </span>
                  )}
                  <button onClick={() => setFixing(q)} className="ml-auto rounded-xl border border-line bg-white px-3 py-1.5 text-sm font-bold">
                    ✏️ {q.position}번 고치기
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {fixing && (
        <EditKeysDialog
          questions={fixingList}
          sheetPages={sheetPages}
          startOpen
          onClose={() => setFixing(null)}
          onSaved={(qs) => {
            const fixed = qs[0]
            onSaved(questions.map((q) => (q.id === fixed.id ? fixed : q)))
            setTried((m) => {
              const n = { ...m }
              delete n[fixed.id]
              return n
            })
            setVer((v) => v + 1)
          }}
        />
      )}
    </div>
  )
}
