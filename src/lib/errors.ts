// DB 함수가 보낸 오류 코드를 아이와 선생님이 읽을 수 있는 말로 바꿔요.

const MSG: Record<string, string> = {
  MATCHING_CHANGED: '선생님이 문제를 고쳤어요. 새 카드를 보고 다시 이어 주세요.',
  NO_ROOM: '그런 방 코드가 없어요. 다시 확인해 볼까요?',
  CLOSED: '이 과제는 끝났어요.',
  TAKEN: '이미 사용 중인 번호예요. 선생님께 말해 주세요.',
  BAD_NO: '번호를 다시 골라 주세요.',
  LOCKED: '이미 맞힌 문제예요.',
  FINISHED: '이미 다 풀었어요.',
  NOT_FINISHED: '아직 다 풀지 않았어요.',
  NOT_DONE: '아직 답을 안 낸 문제가 있어요.',
  EMPTY: '답을 입력해 주세요.',
  TOO_LONG: '답이 너무 길어요.',
  NO_SEAT: '처음 화면에서 다시 들어와 주세요.',
  NO_AUTH: '처음 화면에서 다시 들어와 주세요.',
  NOT_TEACHER: '등록된 교사 계정이 아니에요.',
  NO_CLASS: '반을 찾을 수 없어요.',
  NO_QUESTIONS: '문제를 하나 이상 추가해 주세요.',
  NO_CODE: '방 코드를 만들 수 없어요. 다시 시도해 주세요.',
  BAD_TYPE: '이 문제는 다른 방법으로 답을 내요.',
  BAD_PATH: '사진을 다시 찍어 주세요.',
  TOO_MANY_PHOTOS: '사진을 너무 많이 냈어요. 선생님께 말해 주세요.',
  NO_EVENT: '그 답안을 찾을 수 없어요. 새로고침해 주세요.',
  BAD_VERDICT: '○ △ × 중에서 골라 주세요.',
  NO_HINT: '이 문제는 힌트가 없어요. 선생님을 불러 주세요.',
  HINT_WAIT: '조금만 더 스스로 해 보고 다음 힌트를 봐요.',
  HINT_LOCKED: '앞 힌트부터 차례로 봐요.',
  EXAM: '시험에서는 힌트를 볼 수 없어요.',
  EXAM_SEAT: '시험에서는 번호를 바꿀 수 없어요. 선생님께 말해 주세요.',
  NOT_CLOSED: '선생님이 마감하면 결과를 볼 수 있어요.',
  MODE_LOCKED: '학생이 이미 답을 내서 연습/시험을 바꿀 수 없어요.',
  BAD_ACTION: '다시 시도해 주세요.',
  NOT_ADMIN: '관리자만 교사를 넣고 뺄 수 있어요.',
  BAD_EMAIL: '이메일 주소를 다시 확인해 주세요.',
  ALREADY_TEACHER: '이미 등록된 교사예요.',
  NO_TEACHER: '그런 교사가 없어요. 새로고침해 주세요.',
  IS_ADMIN: '관리자는 앱에서 뺄 수 없어요.',
  NO_REQUEST: '그 요청은 이미 처리됐어요. 새로고침해 주세요.',
}

export function friendly(err: unknown): string {
  const msg = String((err as { message?: string })?.message ?? err)
  if (msg.startsWith('ALREADY_SEATED:')) return `이 태블릿은 이미 ${msg.split(':')[1]}번으로 들어와 있어요.`
  if (msg.startsWith('BAD_QUESTION:')) return `${msg.split(':')[1]}번 문제의 정답을 확인해 주세요.`
  if (msg.startsWith('HAS_ANSWERS:')) return `${msg.split(':')[1]}번은 학생이 이미 답을 내서 단답형·서술형을 바꿀 수 없어요.`
  if (/switch_seat/.test(msg)) return '아직 번호를 바꿀 수 없어요. 선생님께 말해 주세요. (027 SQL 실행 필요)'
  if (/change_question_type/.test(msg)) return 'Supabase에서 022 SQL을 먼저 실행해 주세요.'
  if (/my_record_seat|my_record_review_seat/.test(msg)) return 'Supabase에서 026 SQL을 먼저 실행해 주세요.'
  if (/my_record_class|my_record_review_class/.test(msg)) return 'Supabase에서 025 SQL을 먼저 실행해 주세요.'
  if (/teacher_student_re|my_record|teacher_make_pins|student_pins/.test(msg)) return 'Supabase에서 024 SQL을 먼저 실행해 주세요.'
  if (msg === 'NO_ASSIGNMENT') return '그 과제를 찾을 수 없어요.'
  if (MSG[msg]) return MSG[msg]
  if (/anonymous sign-ins are disabled/i.test(msg)) return '학생 접속이 아직 켜지지 않았어요. 선생님께 알려 주세요.'
  if (/bucket not found/i.test(msg)) return '사진 저장소가 아직 없어요. 선생님께 알려 주세요. (002_essay.sql 실행 필요)'
  if (/payload too large|exceeded the maximum allowed size/i.test(msg)) return '사진이 너무 커요. 다시 찍어 주세요.'
  if (/row-level security/i.test(msg)) return '사진을 올릴 권한이 없어요. 처음 화면에서 다시 들어와 주세요.'
  if (/failed to fetch|network/i.test(msg)) return '인터넷 연결을 확인해 주세요.'
  return `문제가 생겼어요 (${msg})`
}
