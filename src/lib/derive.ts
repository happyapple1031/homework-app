// 기록 로그(events)에서 "지금 상태"를 계산해요. 상태를 따로 저장하지 않아요.

export type AiResult = {
  read_text?: string
  verdict?: 'o' | 'partial' | 'x'
  reason?: string
  confidence?: number
  error?: string
}

export type EventRow = {
  id: number
  assignment_id: string
  question_id: string | null
  seat_id: string
  student_no: number
  kind:
    | 'answer'
    | 'help_on'
    | 'help_off'
    | 'photo'
    | 'ai_grade'
    | 'teacher_verdict'
    | 'finished'
    | 'hint' // 학생이 힌트를 봄
    | 'help_going' // 선생님이 도와주러 출발
    | 'help_group' // 선생님이 다 같이 설명 (그 뒤 help_off가 따라와요)
  answer: string | null
  is_correct: boolean | null
  photo_path: string | null
  ai_result: AiResult | null
  verdict: 'o' | 'partial' | 'x' | null
  created_at: string
}

export type Cell = {
  attempts: number // 객관식·단답형: 답을 낸 횟수 / 서술형: 사진을 낸 횟수
  solved: boolean
  firstCorrect: boolean | null // 처음 낸 답이 맞았는지 (서술형은 교사의 첫 확정). 아직 없으면 null
  lastAnswer: string | null
  lastCorrect: boolean | null
  help: boolean
  helpAt: string | null
  going: boolean // 선생님이 가는 중
  groupAt: string | null // 마지막으로 "다 같이 설명"을 받은 시각
  hintSeen: boolean
  hintStep: number // 본 힌트 중 가장 높은 단계 (0 = 안 봄)
  assisted: boolean // 맞히기 전에 힌트를 봤거나 도움을 요청했거나 다 같이 설명을 들었는지 (💡)
  hintAt: string | null // 그 단계를 처음 본 시각
  // 서술형
  photo: boolean // 사진을 한 번이라도 냈는지
  pending: boolean // 마지막 사진을 교사가 아직 확정하지 않음
  verdict: 'o' | 'partial' | 'x' | null // 교사가 마지막으로 확정한 결과
  lastPhotoId: number | null
  lastPhotoPath: string | null
  photoAt: string | null
  ai: AiResult | null // 마지막 사진에 대한 AI 판단 (교사 화면에서만 들어옴)
  firstVerdictPath: string | null // 처음 확정한 답안 (오답률 계산용)
}

export const emptyCell = (): Cell => ({
  attempts: 0,
  solved: false,
  firstCorrect: null,
  lastAnswer: null,
  lastCorrect: null,
  help: false,
  helpAt: null,
  going: false,
  groupAt: null,
  hintSeen: false,
  hintStep: 0,
  assisted: false,
  hintAt: null,
  photo: false,
  pending: false,
  verdict: null,
  lastPhotoId: null,
  lastPhotoPath: null,
  photoAt: null,
  ai: null,
  firstVerdictPath: null,
})

export const cellKey = (studentNo: number, questionId: string) => `${studentNo}:${questionId}`

// exam(시험): 답을 고친 횟수만 세고, 마지막 답으로 맞힘을 정해요. 처음 답 대신 마지막 답이 결과예요.
export function deriveCells(events: EventRow[], exam = false): Map<string, Cell> {
  const map = new Map<string, Cell>()
  const sorted = [...events].sort((a, b) => a.id - b.id)
  for (const e of sorted) {
    if (!e.question_id) continue
    const key = cellKey(e.student_no, e.question_id)
    const c = map.get(key) ?? emptyCell()
    switch (e.kind) {
      case 'answer':
        c.attempts += 1
        c.lastAnswer = e.answer
        c.lastCorrect = e.is_correct
        if (exam) {
          // 학생 화면에서는 결과가 비어 있어요(null). 교사 화면은 answer_marks로 채워져 와요
          c.firstCorrect = e.is_correct == null ? null : e.is_correct
          c.solved = e.is_correct === true
          break
        }
        if (c.firstCorrect === null) c.firstCorrect = !!e.is_correct
        if (e.is_correct) c.solved = true
        break
      case 'help_on':
        if (!c.solved) c.assisted = true
        c.help = true
        c.helpAt = e.created_at
        c.going = false
        break
      case 'help_off':
        c.help = false
        c.helpAt = null
        c.going = false
        break
      case 'help_going':
        if (c.help) c.going = true
        break
      case 'help_group':
        if (!c.solved) c.assisted = true
        c.groupAt = e.created_at
        break
      case 'hint': {
        if (!c.solved) c.assisted = true
        c.hintSeen = true
        const step = /^[1-3]$/.test(e.answer ?? '') ? Number(e.answer) : 1 // 예전 기록은 단계가 비어 있어요 = 1
        if (step > c.hintStep) {
          c.hintStep = step
          c.hintAt = e.created_at
        }
        break
      }
      case 'photo': // 서술형 제출 (사진·화면 손글씨·타자 공통). 타자면 answer에 글이 있어요
        c.attempts += 1
        c.photo = true
        c.lastAnswer = e.answer
        c.pending = true
        c.lastPhotoId = e.id
        c.lastPhotoPath = e.photo_path
        c.photoAt = e.created_at
        c.ai = null
        break
      case 'ai_grade':
        if (e.photo_path && e.photo_path === c.lastPhotoPath) c.ai = e.ai_result
        break
      case 'teacher_verdict':
        // 확정을 바꿀 수 있어요: 마지막 확정이 결과예요.
        // 오답률(처음 결과)은 처음 확정한 답안의 "마지막" 확정으로 봐요 (잘못 누른 것을 고치면 같이 고쳐져요)
        if (c.firstVerdictPath === null) c.firstVerdictPath = e.photo_path ?? ''
        if ((e.photo_path ?? '') === c.firstVerdictPath) c.firstCorrect = e.verdict === 'o'
        if (e.photo_path === c.lastPhotoPath) c.pending = false
        c.verdict = e.verdict
        c.solved = e.verdict === 'o'
        break
    }
    map.set(key, c)
  }
  return map
}
