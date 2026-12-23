// 서버 함수(Edge Function)가 실패했을 때 선생님이 알아볼 수 있는 한글 안내로 바꿔요.
// 우리 함수가 보낸 설명({ error })이 있으면 그걸 쓰고, 없으면(Supabase가 함수를 끊음) 상태 번호로 짐작해요.
// 원인을 찾을 수 있게 번호는 끝에 남겨요.

const OURS: Record<string, string> = {
  NOT_TEACHER: '등록된 교사 계정만 쓸 수 있어요.',
  unauthorized: '로그인이 풀렸어요. 새로고침한 뒤 다시 로그인해 주세요.',
}

// tooBig: 파일이 크거나 오래 걸려서 멈췄을 때, 그 화면에서 할 수 있는 일
export async function fnErrorText(error: unknown, fnName: string, tooBig: string): Promise<string> {
  const e = error as { name?: string; message?: string; context?: unknown }
  if (e?.name === 'FunctionsFetchError') return '서버에 연결하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.'
  const res = e?.context instanceof Response ? e.context : null
  if (!res) return e?.message || '알 수 없는 오류가 났어요. 잠시 뒤 다시 눌러 주세요.'

  const body = await res.json().catch(() => null)
  if (typeof body?.error === 'string' && body.error) return OURS[body.error] ?? body.error

  const code = ` (오류 ${res.status})`
  switch (res.status) {
    case 546: // 메모리·계산 시간 한도를 넘음
      return `파일이 크거나 쪽수가 많아서 AI가 읽다가 멈췄어요. ${tooBig}${code}`
    case 504: // 150초 안에 답을 못 함
      return `시간이 너무 오래 걸려서 멈췄어요. ${tooBig}${code}`
    case 413:
      return `파일이 너무 커요. ${tooBig}${code}`
    case 401:
      return OURS.unauthorized + code
    case 404:
      return `서버 함수(${fnName})가 아직 배포되지 않았어요.${code}`
    case 429:
      return `지금 요청이 너무 많아요. 1분쯤 뒤에 다시 눌러 주세요.${code}`
    default:
      return `서버가 잠깐 멈췄어요. 잠시 뒤 다시 눌러 주세요. 계속 이러면 이 번호를 알려 주세요.${code}`
  }
}
