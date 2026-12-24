import { cellKey, type Cell, type EventRow } from './derive'
import { downloadCsv, localTime } from './csv'
import { answerText, type Question } from './types'

const VERDICT = { o: '○', partial: '△', x: '×' } as const

export function recordText(e: EventRow): string {
  switch (e.kind) {
    case 'answer':
      return e.is_correct ? '정답' : '오답'
    case 'help_on':
      return '도움 요청'
    case 'help_off':
      return '도움 취소'
    case 'photo':
      return '서술형 제출'
    case 'ai_grade':
      return e.ai_result?.error ? 'AI 채점 실패' : `AI 채점 ${e.ai_result?.verdict ? VERDICT[e.ai_result.verdict] : ''}`.trim()
    case 'teacher_verdict':
      return `교사 확정 ${e.verdict ? VERDICT[e.verdict] : ''}`.trim()
    case 'finished':
      return '다 풀었어요'
    case 'hint':
      return '힌트 봄'
    case 'help_going':
      return '선생님 출발'
    case 'help_group':
      return '다 같이 설명 들음'
  }
}

export type LogRow = {
  id: number
  studentNo: number
  time: string // 2026-11-27 10:05:33
  question: string // "1번" 또는 ""
  questionId: string | null
  record: string
  kind: EventRow['kind']
  correct: boolean | null // 정답/오답·교사 ○ 이면 true/false, 그 밖은 null
  answer: string
  verdict: string // 교사·AI 판정 기호 (○△×), 없으면 ''
  failed: boolean // AI 채점 실패
}

/** 기록 로그: 입력할 때마다 한 줄 (오래된 것부터) */
export function buildEventLog(questions: Question[], events: EventRow[]): LogRow[] {
  const qById = new Map(questions.map((q) => [q.id, q]))
  return [...events]
    .sort((a, b) => a.id - b.id)
    .map((e) => {
      const q = e.question_id ? qById.get(e.question_id) : undefined
      const answer =
        e.kind === 'answer' && q ? answerText(q.type, e.answer, q.multi_choice, q.matching)
        : e.kind === 'photo' ? (e.answer ?? '(사진/손글씨)')
        : e.kind === 'help_off' && e.answer === 'teacher' ? '(선생님이 해결)'
        : e.kind === 'help_off' && e.answer === 'group' ? '(다 같이 설명)'
        : ''
      const correct = e.kind === 'answer' ? !!e.is_correct : e.kind === 'teacher_verdict' ? e.verdict === 'o' : null
      return {
        id: e.id,
        studentNo: e.student_no,
        time: localTime(e.created_at),
        question: q ? `${q.position}번` : '',
        questionId: e.question_id,
        record: recordText(e),
        kind: e.kind,
        correct,
        answer,
        verdict:
          e.kind === 'teacher_verdict' && e.verdict ? VERDICT[e.verdict]
          : e.kind === 'ai_grade' && e.ai_result?.verdict ? VERDICT[e.ai_result.verdict]
          : '',
        failed: e.kind === 'ai_grade' && !!e.ai_result?.error,
      }
    })
}

export function exportEventLog(title: string, questions: Question[], events: EventRow[]) {
  const rows: (string | number | null)[][] = [['학생 번호', '시각', '과제', '문제', '기록', '낸 답']]
  for (const r of buildEventLog(questions, events)) rows.push([r.studentNo, r.time, title, r.question, r.record, r.answer])
  downloadCsv(`${title}_기록로그_${localTime(new Date().toISOString()).slice(0, 10)}.csv`, rows)
}

export type ResultKind = '안 함' | '정답' | '오답' | '부분' | '확인 대기'

export function resultOf(q: Question, c: Cell | undefined): ResultKind {
  if (!c || (c.attempts === 0 && !c.photo)) return '안 함'
  if (c.solved) return '정답'
  if (q.type === 'essay') {
    if (c.pending) return '확인 대기'
    if (c.verdict === 'partial') return '부분'
  }
  return '오답'
}

export type SummaryRow = {
  studentNo: number
  finishedAt: string // 비어 있으면 아직
  solved: number
  assisted: number // 힌트·도움을 받고 맞힌 문제 수
  perQuestion: { result: ResultKind; attempts: number; seconds: number | null; help: boolean; wait: number | null; assisted: boolean }[]
}

/** 학생별 요약: 한 학생 한 줄 */
export function buildSummary(
  questions: Question[],
  nos: number[],
  cells: Map<string, Cell>,
  durations: Map<string, number>,
  finishedAt: Map<number, string | null>,
  waits: Map<string, number> = new Map(),
): SummaryRow[] {
  const rows: SummaryRow[] = []
  for (const n of nos) {
    const fin = finishedAt.get(n)
    let solved = 0
    let assisted = 0
    const perQuestion = questions.map((q) => {
      const key = cellKey(n, q.id)
      const c = cells.get(key)
      if (c?.solved) solved += 1
      if (c?.solved && c.assisted) assisted += 1
      return {
        result: resultOf(q, c),
        attempts: c?.attempts ?? 0,
        seconds: durations.get(key) ?? null,
        help: !!c?.help,
        wait: waits.get(key) ?? null,
        assisted: !!(c?.solved && c.assisted),
      }
    })
    rows.push({ studentNo: n, finishedAt: fin ? localTime(fin) : '', solved, assisted, perQuestion })
  }
  return rows
}

export function exportSummary(
  title: string,
  questions: Question[],
  nos: number[],
  cells: Map<string, Cell>,
  durations: Map<string, number>,
  finishedAt: Map<number, string | null>,
  waits: Map<string, number> = new Map(),
  firstDurations?: Map<string, number>, // 연습: 첫 답까지 (그러면 durations는 맞힐 때까지)
) {
  const header: string[] = ['학생 번호', '다 푼 시각', '맞힌 문제 수', '그중 힌트·도움 받고 맞힌 수']
  for (const q of questions)
    header.push(
      `${q.position}번 결과`,
      `${q.position}번 시도`,
      ...(firstDurations ? [`${q.position}번 첫 답까지(초)`, `${q.position}번 맞힐 때까지(초)`] : [`${q.position}번 걸린 시간(초)`]),
      `${q.position}번 도움 기다린 시간(초)`,
    )
  const rows: (string | number | null)[][] = [header]
  for (const r of buildSummary(questions, nos, cells, durations, finishedAt, waits)) {
    const row: (string | number | null)[] = [r.studentNo, r.finishedAt, r.solved, r.assisted]
    questions.forEach((q, i) => {
      const p = r.perQuestion[i]
      row.push(p.assisted ? '정답(도움)' : p.result, p.attempts)
      if (firstDurations) row.push(firstDurations.get(cellKey(r.studentNo, q.id)) ?? '')
      row.push(p.seconds ?? '', p.wait ?? '')
    })
    rows.push(row)
  }
  downloadCsv(`${title}_학생별요약_${localTime(new Date().toISOString()).slice(0, 10)}.csv`, rows)
}
