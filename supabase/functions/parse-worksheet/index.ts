// 학습지·정답지 사진(PDF)을 Gemini로 읽어 과제 초안(문제 목록)을 만드는 Edge Function
// - 교사(teachers 표에 있는 이메일)만 쓸 수 있어요.
// - 학생 정보는 오가지 않아요. 결과는 저장하지 않고 교사 화면에 초안으로만 돌려줘요.
// - Gemini API 키는 Supabase 비밀값(GEMINI_API_KEY)에만 있어요.
// - 더 똑똑한 모델(GEMINI_PARSE_MODEL, 기본 gemini-pro-latest)과 기본 모델(GEMINI_MODEL, 기본 gemini-flash-latest)을
//   동시에 불러서, 똑똑한 모델이 성공하면 그 결과를, 실패하거나 늦으면 기본 모델 결과를 써요.

import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type InFile = { mime: string; data: string } // data = base64
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const MAX_FILES = 8
const MAX_SHEET_PAGES = 20 // 위치 찾기(locate)는 ② 문제지 사진 쪽 수만큼
const MAX_TOTAL_B64 = 14_000_000 // base64 글자 수 (원본 약 10MB)
// Edge Function은 150초쯤 지나면 끊겨요. 두 모델을 동시에 부르고, 둘 다 이 시간 안에 끝나야 해요.
// (2026-11-30: 차례로 부르니 20문제 PDF에서 Pro 90초 + Flash 55초가 모두 모자랐어요)
const MODEL_TIMEOUT_MS = 125_000
const BROKEN_FILE =
  '파일 내용이 망가져서 AI가 읽지 못했어요. 크롬·엣지 같은 보통 브라우저에서 이 화면을 열고 다시 올려 주세요 ' +
  '(Claude 앱 안 브라우저 창에서는 파일이 제대로 안 올라가요). OneDrive 파일이면 [항상 이 디바이스에 유지]를 한 뒤 올려요.'
const GEMINI_REJECTED =
  'AI(구글 Gemini)가 올린 파일을 읽지 못했어요. 파일이 여러 개면 하나씩 올려서 어느 파일이 문제인지 찾아 주세요. ' +
  '덜 받아진 PDF일 수 있으니 다시 내려받아 보고, 그래도 안 되면 학습지를 사진(JPG)으로 찍거나 화면을 캡처해서 올려 주세요.'
// 문제 모양: 보통 / 모두 고르기 / 잇기 / 순서 쓰기 / 풀이 과정 쓰기
const FORMATS = ['normal', 'multi_choice', 'matching', 'ordering', 'show_work']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    let serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    if (!serviceKey) {
      try {
        const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
        serviceKey = keys.default ?? Object.values(keys)[0] ?? ''
      } catch { /* 아래에서 오류 */ }
    }
    if (!serviceKey) return json({ error: 'server key missing' }, 500)
    const geminiKey = Deno.env.get('GEMINI_API_KEY')
    if (!geminiKey) return json({ error: 'GEMINI_API_KEY 비밀값이 등록되지 않았어요' }, 500)
    const smartModel = (Deno.env.get('GEMINI_PARSE_MODEL') ?? 'gemini-pro-latest').trim()
    const baseModel = (Deno.env.get('GEMINI_MODEL') ?? 'gemini-flash-latest').trim()
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } })

    // 교사만
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: u, error: ue } = await admin.auth.getUser(token)
    if (ue || !u.user || u.user.is_anonymous || !u.user.email) return json({ error: 'unauthorized' }, 401)
    // 교사 허용 목록은 DB 함수 is_teacher()로 확인해요 (부른 사람의 로그인으로 실행).
    // 서버 키에는 teachers 표를 읽을 권한을 주지 않았어요.
    const asUser = createClient(url, serviceKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data: isTeacher, error: te } = await asUser.rpc('is_teacher')
    if (te) return json({ error: `teacher check: ${te.message}` }, 500)
    if (!isTeacher) return json({ error: 'NOT_TEACHER' }, 403)

    const body = await req.json()
    const files: InFile[] = Array.isArray(body.files) ? body.files : []
    const hint = typeof body.hint === 'string' ? body.hint.slice(0, 500) : ''
    // 나누는 방법: number = 학습지 번호 하나가 한 문제(기본), blank = 빈칸마다 한 문제
    const split: 'number' | 'blank' = body.split === 'blank' ? 'blank' : 'number'
    // 선생님이 전에 쓴 문제 유형 이름들 (같은 개념이면 같은 이름을 쓰게)
    const topics: string[] = Array.isArray(body.topics)
      ? [...new Set(body.topics.map((t: unknown) => String(t ?? '').trim().slice(0, 30)).filter(Boolean))].slice(0, 40) as string[]
      : []
    const promptText = buildPrompt(split, hint, topics)
    // mode = 'locate' (12/9): 이미 만든 문제들이 문제지 사진 어디에 있는지만 찾아요 (② 문제지 사진은 20쪽까지)
    const locate = body.mode === 'locate'
    const maxFiles = locate ? MAX_SHEET_PAGES : MAX_FILES
    if (files.length === 0) return json({ error: '파일이 없어요' }, 400)
    if (files.length > maxFiles) return json({ error: `파일은 ${maxFiles}개까지 올릴 수 있어요` }, 400)
    let total = 0
    for (const f of files) {
      if (!ALLOWED.includes(f.mime) || typeof f.data !== 'string') return json({ error: '사진(JPG·PNG)이나 PDF만 올릴 수 있어요' }, 400)
      // 빈 파일(0바이트)은 Gemini가 "file data is empty" 오류를 내요. OneDrive 온라인 전용 파일이 흔한 원인
      if (f.data.length === 0) return json({ error: '파일이 비어 있어요. OneDrive 파일이면 [항상 이 디바이스에 유지]를 고른 뒤 다시 올려 주세요.' }, 400)
      // 진짜 PDF는 "%PDF"로 시작해요 (base64로 "JVBER"). 아니면 망가졌거나 덜 받아진 파일이에요
      if (f.mime === 'application/pdf' && !f.data.startsWith('JVBER')) return json({ error: BROKEN_FILE }, 400)
      total += f.data.length
    }
    if (total > MAX_TOTAL_B64) return json({ error: '파일이 너무 커요. 장 수를 줄여 주세요' }, 400)
    // 문제가 생기면 원인을 알 수 있게 파일 종류·크기만 기록해요 (내용은 남기지 않아요)
    console.log(`files: ${files.map((f) => `${f.mime} ${Math.round((f.data.length * 0.75) / 1024)}KB${f.mime === 'application/pdf' ? ` pdf-head=${f.data.startsWith('JVBER')}` : ''}`).join(', ')}`)

    if (locate) {
      const targets = cleanTargets(body.questions)
      if (targets.length === 0) return json({ error: '찾을 문제가 없어요' }, 400)
      const lp = buildLocatePrompt(targets)
      // 위치 찾기도 똑똑한 모델 먼저, 안 되면 기본 모델
      const models = smartModel && smartModel !== baseModel ? [smartModel, baseModel] : [baseModel]
      const tries = models.map((m) => locateOnce(geminiKey, m, files, lp, MODEL_TIMEOUT_MS, targets))
      tries.forEach((p) => p.catch(() => { /* 아래에서 처리 */ }))
      let last = ''
      for (const p of tries) {
        try {
          return json(await p)
        } catch (e) {
          last = String((e as Error)?.message ?? e).slice(0, 200)
          console.error(`locate failed: ${last}`)
        }
      }
      if (/초 안에 답이 없었어요/.test(last)) return json({ error: 'AI가 문제지를 다 보기 전에 시간이 끝났어요. 잠시 뒤 다시 눌러 주세요.' }, 504)
      return json({ error: `문제 위치를 찾지 못했어요 (${last})` }, 502)
    }

    // 두 모델을 동시에 불러요. 똑똑한 모델(Pro)이 성공하면 그 결과, 실패하거나 늦으면 기본 모델(Flash) 결과를 써요.
    if (!smartModel || smartModel === baseModel) {
      return json({ ...(await analyze(geminiKey, baseModel, files, promptText, MODEL_TIMEOUT_MS, 0)), fallback: null, split })
    }
    const baseP = analyze(geminiKey, baseModel, files, promptText, MODEL_TIMEOUT_MS, 0)
    baseP.catch(() => { /* 아래에서 기다릴 때 처리해요 */ })
    let fallback: string
    try {
      return json({ ...(await analyze(geminiKey, smartModel, files, promptText, MODEL_TIMEOUT_MS, null)), fallback: null, split })
    } catch (e) {
      fallback = String((e as Error)?.message ?? e).slice(0, 200)
      console.error(`smart model failed (${smartModel}): ${fallback}`)
    }
    try {
      return json({ ...(await baseP), fallback, split })
    } catch (e) {
      const msg = String((e as Error)?.message ?? e)
      console.error(`base model failed (${baseModel}): ${msg.slice(0, 200)}`)
      // 두 모델 모두 "파일이 망가졌다"고 하면: 여러 파일 중 하나가 덜 받아졌거나 망가진 경우가 많아요
      // (2026-11-30: 끝이 잘린 정답지 PDF 하나 때문에 문제지까지 함께 거절됨)
      if (/empty, corrupted, or malformed|file data/i.test(msg)) return json({ error: GEMINI_REJECTED }, 502)
      if (/초 안에 답이 없었어요/.test(msg)) {
        return json({ error: 'AI가 학습지를 다 읽기 전에 시간이 끝났어요. 학습지를 2~3쪽씩 나눠서 올려 주세요.' }, 504)
      }
      throw e
    }
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500)
  }
})

// 나누는 방법에 따라 규칙 1과 잇기 규칙이 달라져요
// (2026-11-30: 빈칸마다 나누니 20문제 학습지가 40문제가 됐어요 → 기본은 학습지 번호 하나 = 한 문제)
const RULE1_NUMBER = `1. 학습지에 적힌 큰 번호 하나를 문제 하나로 만드세요. 학습지가 20번까지 있으면 문제도 꼭 20개입니다. (카드 묶음이 3개인 선 잇기만 예외로 나눠요. 규칙 3의 "matching")
   - no에는 학습지 번호(정수), label에는 그 번호("4")를 쓰세요.
   - 한 번호 안에 (1)(2) 소문항이나 빈칸이 여러 개여도 나누지 마세요. 답은 이렇게 하나로 만드세요:
     · 세로셈 빈칸 채우기처럼 칸이 많고 마지막 계산 결과가 있으면, 마지막 결과 하나만 답으로 하고 note에 "마지막 결과만 답으로 했어요"라고 쓰세요.
     · 그 밖에는 각 답을 (1)(2) 순서, 없으면 위→아래·왼쪽→오른쪽 순서로 한 칸씩 띄어 써서 answers 한 개로 만드세요 (예: "843 456"). type은 "short".
       그리고 blanks에 답을 쓰는 칸마다 하나씩 칸 이름을 넣으세요 (answers의 띄어 쓴 답 개수와 같게).
       학습지에 칸 이름 (1)(2)·㉠㉡·㉮㉯·가나 가 인쇄되어 있으면 그 이름을 그대로(예: ["(1)", "(2)"], ["㉠", "㉡"]),
       칸 이름이 인쇄되어 있지 않으면 빈 글자로(예: ["", ""]) 쓰세요. "위", "오른쪽" 같은 자리 이름은 만들지 마세요.
       다만 곱셈표처럼 가로 화살표(→)와 세로 화살표(↓)가 있고 빈칸이 각 화살표 방향 끝에 있으면, 학생이 칸을 찾을 수 있게 칸 이름을 "→", "↓"로 쓰세요 (answers의 답 순서와 같게, 예: answers "546 728", blanks ["→", "↓"]).
       학생 앱은 칸을 그 개수만큼 따로 보여 줘요. 이름이 없으면 순서 상관없이 채점해요.
   - 칸이 하나이거나 마지막 결과 하나만 답으로 했으면 blanks는 비우세요.
   - 보기 고르기와 빈칸이 섞여 있으면 보기 번호를 수로 써서 같은 방법으로 합치세요 (예: ② 와 15 → "2 15", blanks 2개).`
const RULE1_BLANK = `1. 문제지에 적힌 번호 순서대로, 학생이 답을 내야 하는 칸마다 문제 하나로 만드세요.
   - 한 문제에 빈칸이 여러 개면 반드시 빈칸마다 나누세요. no에는 학습지 번호(정수)를 그대로 쓰세요.
   - label에는 학생이 학습지에서 그 칸을 찾을 수 있는 짧은 이름(20자 이내)을 꼭 쓰세요.
     빈칸이 하나면 "4", 학습지에 (1)(2)가 있으면 "4-(1)", 번호가 없는 빈칸 여러 개면 "5-위", "5-아래 왼쪽", "5-㉠"처럼 자리를 쓰세요.
   - 빈칸 순서는 학습지의 (1)(2) 순서, 없으면 위→아래, 왼쪽→오른쪽.`
const MATCHING_NUMBER = `   - "matching" (선으로 잇기): 나누지 말고 한 문제로. answers에는 위(왼쪽) 항목부터 차례로, 이어지는 쪽에 적힌 기호나 수를 띄어 써서 하나로 (예: "ㄴ ㄷ ㄱ", "2958 3096 2504"). blanks에는 왼쪽 항목 이름을 짧게(10자 이내, 띄어쓰기 없이) 차례로 쓰세요 (예: ["23×4", "31×5", "42×2"]).
     그리고 학생이 앱에서 직접 선을 그을 수 있게 카드도 쓰세요.
     match_left: 왼쪽(위쪽) 카드에 적힌 글자를 인쇄된 차례대로. match_right: 오른쪽(아래쪽) 카드에 적힌 글자를 인쇄된 차례대로 (정답 차례로 바꾸지 마세요).
     match_links: 왼쪽 카드마다 이어지는 오른쪽 카드가 몇 번째인지(첫 번째가 1).
     예: 왼쪽이 위부터 874-541, 593-242이고 오른쪽이 위부터 351, 333이면 match_left ["874-541", "593-242"], match_right ["351", "333"], match_links [2, 1].
     한쪽만 그림(도형·그래프 등)이면 그림 쪽을 match_left로 하고 "그림 1", "그림 2"처럼 위에서부터 이름을 붙이세요.
     이때 match_boxes에 그 그림 카드마다 네모 [ymin, xmin, ymax, xmax]를 match_left와 같은 차례로 쓰세요 (규칙 12의 box와 같은 쪽, 쪽 전체 0~1000). 카드 하나의 그림과 그 안의 글자만 넣고, 옆 카드·잇는 점·문제 번호는 넣지 마세요. 그림 카드가 없으면 match_boxes는 비우세요.
     오른쪽에 짝이 없는 카드가 더 있어도 match_right에 모두 쓰세요. 왼쪽 카드는 모두 짝이 있어야 하니, 글자끼리인데 왼쪽이 더 많으면 양쪽을 바꿔 쓰세요.
     양쪽이 모두 그림이거나, 한 카드에 선이 여러 개 이어지면 match_left·match_right·match_links를 모두 비우세요.
     카드 묶음이 3개일 때만 두 문제로 나누세요. 묶음은 서로 잇는 카드들의 모임(열)이에요. 예: 나눗셈식 묶음 - 곱셈식 묶음 - 몫 묶음. 한 묶음에 카드가 3장씩 있어도 묶음이 2개(왼쪽·오른쪽)면 나누지 마세요.
     · 첫 문제는 첫째 묶음과 둘째 묶음, 다음 문제는 첫째 묶음과 셋째 묶음을 잇는 문제로 만드세요. 셋째 묶음과의 짝은 둘째 묶음을 거쳐 이어지는 카드예요.
     · 두 문제 모두 no는 학습지 번호 그대로, label은 "7-(1)", "7-(2)"처럼, format은 "matching"으로 하고 answers·blanks·match_left·match_right·match_links를 각각 따로 쓰세요. box는 둘 다 그 번호 전체의 네모예요.
     · prompt는 무엇과 무엇을 잇는지 알 수 있게 나눠 쓰세요 (예: "나눗셈식과 관계있는 곱셈식을 이어 보세요.", "나눗셈식과 몫을 이어 보세요."). 정답은 쓰지 마세요.
     · 예: 묶음이 [36÷6=□, 72÷9=□, 35÷7=□], [7×5=35, 9×8=72, 6×6=36], [5, 6, 8]이면 첫 문제의 match_links는 [3, 2, 1], 다음 문제의 match_links는 [2, 3, 1].`
const MATCHING_BLANK = `   - "matching" (선으로 잇기): 왼쪽(위쪽) 항목마다 문제 하나로 나누세요. label은 "9-(1)"처럼, answers에는 그 항목과 이어지는 쪽에 적힌 수·낱말·기호를 쓰세요. 카드 묶음(열)이 3개면 왼쪽 항목마다 둘째 묶음의 답과 셋째 묶음의 답을 따로 한 문제씩으로 나누고, prompt에 무엇을 찾는지 쓰세요.`

function buildPrompt(split: 'number' | 'blank', hint: string, topics: string[] = []) {
  return PROMPT.replace('{{RULE1}}', split === 'blank' ? RULE1_BLANK : RULE1_NUMBER)
    .replace('{{MATCHING}}', split === 'blank' ? MATCHING_BLANK : MATCHING_NUMBER) +
    (topics.length ? `\n\n선생님이 전에 쓴 문제 유형 이름: ${topics.join(', ')}\n같은 개념이면 이 이름을 글자 그대로 topic에 쓰세요.\n` : '') +
    (hint ? `\n\n선생님 메모: ${hint}\n` : '')
}

const PROMPT = `당신은 초등학교 3학년 담임교사를 돕는 보조 교사입니다.
첨부한 사진/PDF는 학습지(또는 교과서·수학익힘) 문제지이고, 정답지가 함께 있을 수도 있습니다.
학생들은 종이에 풀고 앱에는 "답만" 입력합니다. 앱에 넣을 문제 목록을 만들어 주세요.

먼저 has_answer_key: 첨부에 정답지(정답·풀이가 적힌 쪽)가 있는지 판단하세요.

규칙:
{{RULE1}}
2. type:
   - "choice": ①~⑤ 보기 중 하나만 고르는 문제. choice에 정답 번호(1~5).
   - "short": 수·낱말·짧은 말로 답하는 문제. answers에 인정할 답을 모두 (예: "92", "92개" / "삼각형"). 단위가 붙을 수 있으면 단위 있는 것과 없는 것 둘 다 넣으세요.
     answers 한 개 안에는 쉼표(,)를 쓰지 마세요. 1000 이상의 수만 "1,000"처럼 쓸 수 있어요.
   - "essay": "까닭을 쓰시오", "설명하시오", "어떻게 생각하나요"처럼 문장으로 쓰는 문제.
     model_answer에는 3학년이 쓸 만한 모범답안 문장을 반드시 쓰고, rubric에는 채점할 때 꼭 들어가야 할 핵심 내용을 짧게 쓰세요. (두 칸을 섞지 마세요)
3. format (앱에 바로 넣기 어려운 문제 모양):
   - "multi_choice" (알맞은 것을 모두 고르기): type은 "short", choices에 정답 보기 번호를 모두(예: [1, 5]). 보기가 ㄱ·ㄴ·ㄷ이면 choices는 비우고 answers에 "ㄱㄷ"처럼 순서대로 붙여 쓰세요.
{{MATCHING}}
   - "ordering" (순서대로 기호 쓰기): type은 "short", answers에 기호를 띄우지 말고 붙여서 순서대로(예: "㉢㉣㉡㉠").
   - "show_work" (풀이 과정을 쓰고 답 구하기): type은 "essay". 학생이 풀이와 답을 함께 내요.
     model_answer에는 3학년이 쓸 만한 풀이 과정과 답을 함께(예: "653×4=2612, 734+734+734=2202, 2612+2202=4814 답: 4814"),
     rubric에는 꼭 맞아야 할 것을 짧게(예: "답 4814. ㉠과 ㉡을 각각 구하는 식이 있어야 함") 쓰세요.
   - 그 밖에는 "normal".
4. work에는 답을 쓰기 전에 그 칸의 풀이를 먼저 짧게 쓰세요 (예: "23×4: 3×4=12, 20×4=80, 12+80=92").
   - 정답지가 있으면 정답지에서 읽은 답을 work에 옮기고, 반드시 정답지의 답을 쓰세요.
   - 정답지가 없으면 직접 풀되, 계산은 한 자리씩 차근차근 하고 거꾸로 한 번 더 확인(검산)한 뒤 answers·choice를 쓰세요. needs_check는 true.
   - work는 계산식 위주로 100자 이내.
5. 그림·도형·수 모형·표·화살표를 보고 풀어야 하거나, 글씨가 흐려 확실하지 않거나, 답이 여러 가지일 수 있으면 needs_check를 true로 하고 note에 그 이유를 짧게 쓰세요.
   (그냥 직접 풀었다는 이유만으로는 note를 쓰지 마세요)
6. prompt에는 학생 태블릿 화면의 답 칸 위에 보여 줄 문제를 학습지에 적힌 그대로 옮기세요 (서술형 AI 채점에도 씁니다).
   - 발문과 식을 그대로 (예: "23 × 4 = ?", "□ 안에 알맞은 수를 써넣으세요. 182 × 3 = □"). 문제 앞 번호는 빼세요.
   - 객관식 보기도 한 줄로 이어서 (예: "25 + 17은 얼마일까요? ① 32 ② 41 ③ 42 ④ 52").
   - 그림·도형·표·수 모형은 옮길 수 없으니 "[그림]"처럼만 쓰세요. 정답이나 풀이는 절대 쓰지 마세요. 150자 이내.
7. hints에는 막힌 3학년에게 차례로 보여 줄 힌트를 3단계로, 단계마다 한 문장씩 쓰세요. 어느 단계에도 정답이나 답의 숫자를 절대 쓰지 마세요.
   - 1단계 "생각하는 방법": 어떻게 시작할지만 (예: "일의 자리부터 곱해 봐요", "그림에서 색칠한 칸을 세어 봐요")
   - 2단계 "첫 단계 보여 주기": 풀이의 맨 첫 계산이나 첫 단계만 보여 주기. 마지막 답에 가까운 계산은 쓰지 마세요 (예: "3×4=12니까 일의 자리에 2를 쓰고 1을 올려요")
   - 3단계 "비슷한 쉬운 문제": 수를 바꾼 더 쉬운 문제를 하나 내기 (예: "13×4를 먼저 해 볼까요?")
   - 서술형은 1·2단계만 써도 돼요.
8. explanation에는 3학년이 이해할 수 있는 짧은 해설을 쓰세요. 정답지에 풀이가 있으면 그것을 짧게 옮기세요. 없으면 빈칸.
9. title에는 학습지 제목이나 "수학익힘 42쪽"처럼 쪽수를 알 수 있으면 적고, 모르면 빈칸.
10. 학생 이름이나 개인정보가 보이면 절대 옮기지 마세요.
11. topic에는 이 문제가 다루는 개념(문제 유형)을 선생님이 쓰는 말로 짧게(15자 이내) 쓰세요 (예: "받아올림 있는 곱셈", "들이 단위 바꾸기", "중심 문장 찾기").
   - 같은 개념이면 이 학습지 안에서 글자 하나 다르지 않게 똑같은 이름을 쓰세요. (같은 이름끼리 묶어서 어떤 유형을 어려워하는지 봐요)
   - 너무 잘게 나누지 말고, 학습지 하나에 2~5가지 정도가 되게 하세요.
12. 문제 위치 (앱이 문제마다 그림을 잘라 학생 화면에 보여 줘요): 문제지 쪽에 있는 문제마다 file, page, box를 쓰세요.
   - file: 그 문제가 있는 첨부 파일의 순서(첫 파일이 0). page: 그 파일이 PDF면 몇 번째 쪽인지(첫 쪽이 0), 사진이면 0.
   - box: 그 쪽에서 이 문제가 차지하는 네모 [ymin, xmin, ymax, xmax]. 쪽 전체를 가로·세로 0~1000으로 본 정수.
   - 문제 번호부터 발문·식·그림·표·보기·답 쓰는 칸까지 이 문제에 딸린 것을 모두 넣고, 다른 번호의 문제는 넣지 마세요.
   - 빈칸마다 나눈 문제여도 같은 학습지 번호면 그 번호 전체의 네모를 쓰세요.
   - 정답지 쪽의 위치는 쓰지 마세요. 위치를 잘 모르겠으면 box를 비우세요.`

// 풀이(work)가 답(answers)보다 먼저 나오게 순서를 정해요. (먼저 풀고 나서 답을 쓰게)
const QUESTION_PROPS = [
  'no', 'label', 'prompt', 'format', 'work', 'type', 'choice', 'choices', 'answers', 'blanks',
  'match_left', 'match_right', 'match_links',
  'model_answer', 'rubric', 'explanation', 'hints', 'topic', 'needs_check', 'note', 'file', 'page', 'box', 'match_boxes',
]
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    has_answer_key: { type: 'BOOLEAN' },
    title: { type: 'STRING' },
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          no: { type: 'INTEGER' },
          label: { type: 'STRING' },
          prompt: { type: 'STRING' },
          format: { type: 'STRING', enum: FORMATS },
          work: { type: 'STRING' },
          type: { type: 'STRING', enum: ['choice', 'short', 'essay'] },
          choice: { type: 'INTEGER' },
          choices: { type: 'ARRAY', items: { type: 'INTEGER' } },
          answers: { type: 'ARRAY', items: { type: 'STRING' } },
          blanks: { type: 'ARRAY', items: { type: 'STRING' } },
          match_left: { type: 'ARRAY', items: { type: 'STRING' } },
          match_right: { type: 'ARRAY', items: { type: 'STRING' } },
          match_links: { type: 'ARRAY', items: { type: 'INTEGER' } },
          match_boxes: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'INTEGER' } } },
          model_answer: { type: 'STRING' },
          rubric: { type: 'STRING' },
          explanation: { type: 'STRING' },
          hints: { type: 'ARRAY', items: { type: 'STRING' } },
          topic: { type: 'STRING' },
          needs_check: { type: 'BOOLEAN' },
          note: { type: 'STRING' },
          file: { type: 'INTEGER' },
          page: { type: 'INTEGER' },
          box: { type: 'ARRAY', items: { type: 'INTEGER' } },
        },
        required: ['no', 'label', 'format', 'work', 'type', 'needs_check'],
        propertyOrdering: QUESTION_PROPS,
      },
    },
  },
  required: ['has_answer_key', 'questions'],
  propertyOrdering: ['has_answer_key', 'title', 'questions'],
}

// "파일이 망가졌다"는 오류가 바로(15초 안에) 오면 한 번만 다시 시도해요. 구글 쪽이 잠깐 불안정할 때가 있어요
async function analyze(apiKey: string, model: string, files: InFile[], promptText: string, timeoutMs: number, temperature: number | null) {
  const started = Date.now()
  try {
    return await analyzeOnce(apiKey, model, files, promptText, timeoutMs, temperature)
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    const spent = Date.now() - started
    if (!/empty, corrupted, or malformed/i.test(msg) || spent > 15_000) throw e
    console.error(`retry once (${model}): ${msg.slice(0, 120)}`)
    await new Promise((r) => setTimeout(r, 2000))
    return await analyzeOnce(apiKey, model, files, promptText, timeoutMs - spent - 2000, temperature)
  }
}

// temperature: null이면 모델 기본값 (Gemini 3 계열은 기본값 1.0을 권장해요. 낮추면 같은 말을 되풀이할 수 있대요)
async function analyzeOnce(apiKey: string, model: string, files: InFile[], promptText: string, timeoutMs: number, temperature: number | null) {
  const prompt = promptText
  const parts: unknown[] = [{ text: prompt }]
  for (const f of files) parts.push({ inline_data: { mime_type: f.mime, data: f.data } })

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: ctrl.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          ...(temperature == null ? {} : { temperature }),
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw new Error(`${model}: ${Math.round(timeoutMs / 1000)}초 안에 답이 없었어요`)
    throw e
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) throw new Error(`Gemini 오류 ${res.status} (${model}): ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const text: string = (data?.candidates?.[0]?.content?.parts ?? [])
    .filter((p: { thought?: boolean }) => !p.thought)
    .map((p: { text?: string }) => p.text ?? '')
    .join('')
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${model}: 결과를 읽지 못했어요 (${data?.candidates?.[0]?.finishReason ?? '이유 모름'})`)
  }

  // 모양 정리 (빠진 값 채우기, 이상한 값 거르기)
  const raw = Array.isArray(parsed.questions) ? parsed.questions : []
  if (raw.length === 0) throw new Error(`${model}: 문제를 하나도 찾지 못했어요`)
  const questions = raw.slice(0, 80).map((q: Record<string, unknown>) => {
    const type = ['choice', 'short', 'essay'].includes(q.type as string) ? (q.type as string) : 'short'
    const choice = Number(q.choice)
    const choices = Array.isArray(q.choices)
      ? [...new Set(q.choices.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 9))]
      : []
    return {
      no: Number(q.no) || null,
      label: String(q.label ?? '').trim().slice(0, 20),
      format: FORMATS.includes(q.format as string) ? (q.format as string) : 'normal',
      work: String(q.work ?? '').trim().slice(0, 200),
      type,
      choice: type === 'choice' && choice >= 1 && choice <= 5 ? choice : null,
      choices,
      answers: Array.isArray(q.answers) ? q.answers.map((a) => String(a).trim()).filter(Boolean).slice(0, 10) : [],
      // 빈칸 이름 (이름 없는 칸은 ""). 띄어쓰기는 빼요
      blanks: Array.isArray(q.blanks) ? q.blanks.map((b) => String(b ?? '').replace(/\s+/g, '').slice(0, 10)).slice(0, 10) : [],
      // 선 잇기 카드 (12/24). 짝이 맞는지는 앱이 확인해요
      match_left: cardList(q.match_left),
      match_right: cardList(q.match_right),
      match_links: Array.isArray(q.match_links) ? q.match_links.map(Number).filter((n) => Number.isInteger(n)).slice(0, 10) : [],
      model_answer: String(q.model_answer ?? ''),
      rubric: String(q.rubric ?? ''),
      prompt: String(q.prompt ?? ''),
      explanation: String(q.explanation ?? ''),
      // 힌트 1~3단계 (예전 앱은 hint 하나만 읽어서 첫 단계도 hint로 같이 보내요)
      hints: (Array.isArray(q.hints) ? q.hints : q.hint ? [q.hint] : []).map((h) => String(h ?? '').trim()).filter(Boolean).slice(0, 3),
      hint: String((Array.isArray(q.hints) ? q.hints[0] : q.hint) ?? ''),
      topic: String(q.topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 30),
      needs_check: q.needs_check !== false,
      note: String(q.note ?? ''),
      // 문제 위치 (12/8): 몇 번째 파일·쪽의 어느 네모인지. 이상하면 null (앱이 그 문제는 자르지 않아요)
      ...cleanBox(q, files.length),
      // 선 잇기 그림 카드의 위치 (12/30): match_left와 같은 차례, 같은 쪽. 이상한 것은 null
      match_boxes: Array.isArray(q.match_boxes) ? q.match_boxes.slice(0, 10).map(cleanRect) : [],
    }
  })
  return { title: String(parsed.title ?? ''), has_answer_key: !!parsed.has_answer_key, questions, model }
}

const cardList = (v: unknown) => (Array.isArray(v) ? v.map((s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 30)).slice(0, 10) : [])

// [ymin, xmin, ymax, xmax] (0~1000) 네모가 말이 되는지 보고, 아니면 위치를 비워요
function cleanBox(q: Record<string, unknown>, fileCount: number) {
  const none = { file: null, page: null, box: null }
  const file = Number(q.file ?? 0)
  const page = Number(q.page ?? 0)
  if (!Number.isInteger(file) || file < 0 || file >= fileCount || !Number.isInteger(page) || page < 0 || page > 50) return none
  const box = cleanRect(q.box)
  return box ? { file, page, box } : none
}

function cleanRect(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length !== 4) return null
  const b = v.map((n) => Math.round(Number(n)))
  if (b.some((n) => !Number.isFinite(n))) return null
  const [y0, x0, y1, x1] = b.map((n) => Math.min(1000, Math.max(0, n)))
  return y1 - y0 < 10 || x1 - x0 < 10 ? null : [y0, x0, y1, x1]
}

// ---------- 위치만 찾기 (mode = 'locate', 12/9) ----------
// 한 줄 입력·지난 과제·직접 넣은 문제도 ② 문제지 사진에서 그림을 잘라 넣을 수 있게, 문제마다 위치만 찾아요.
// 학생 정보는 보내지 않아요 (문제 번호·학습지 번호·문제 글만)
type Target = { i: number; no: number; label: string; prompt: string; type: string }

function cleanTargets(raw: unknown): Target[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 80).map((t: Record<string, unknown>, k) => ({
    i: Number.isInteger(Number(t?.i)) ? Number(t.i) : k,
    no: Number(t?.no) || k + 1,
    label: String(t?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 20),
    prompt: String(t?.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 150),
    type: ['choice', 'short', 'essay'].includes(String(t?.type)) ? String(t.type) : 'short',
  }))
}

const TYPE_KO: Record<string, string> = { choice: '객관식', short: '단답형', essay: '서술형' }

function buildLocatePrompt(targets: Target[]) {
  const list = targets
    .map((t) => `- i=${t.i}: 앱 ${t.no}번${t.label ? `, 학습지 번호 "${t.label}"` : ''}, ${TYPE_KO[t.type]}${t.prompt ? `, 문제: ${t.prompt}` : ''}`)
    .join('\n')
  return `첨부한 사진들은 초등학교 학습지(문제지)의 쪽들입니다. 첫 사진이 file 0, 다음이 file 1 …입니다.
아래 문제들이 문제지의 어디에 있는지 찾아 주세요. 앱이 그 부분을 잘라서 학생 태블릿의 답 칸 위에 보여 줘요.

찾을 문제:
${list}

규칙:
1. 학습지 번호가 있으면 그 번호로, 없으면 앱 번호를 학습지에 인쇄된 번호로 보고 찾으세요. 문제 글이 있으면 같이 맞춰 보세요.
2. 문제마다 i(위 목록 그대로), file, box를 쓰세요. box는 그 사진에서 이 문제가 차지하는 네모 [ymin, xmin, ymax, xmax]이고, 사진 전체를 가로·세로 0~1000으로 본 정수입니다.
3. 문제 번호부터 발문·식·그림·표·보기·답 쓰는 칸까지 이 문제에 딸린 것을 모두 넣고, 다른 번호의 문제는 넣지 마세요.
4. "4-(1)", "5-위"처럼 한 번호를 나눈 문제는 그 번호 전체의 네모를 쓰세요.
5. 문제지에서 찾지 못한 문제는 빼세요. 짐작으로 아무 곳이나 쓰지 마세요.
6. 학생 이름이나 개인정보는 옮기지 마세요.`
}

const LOCATE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          i: { type: 'INTEGER' },
          file: { type: 'INTEGER' },
          box: { type: 'ARRAY', items: { type: 'INTEGER' } },
        },
        required: ['i', 'file', 'box'],
        propertyOrdering: ['i', 'file', 'box'],
      },
    },
  },
  required: ['items'],
}

async function locateOnce(apiKey: string, model: string, files: InFile[], promptText: string, timeoutMs: number, targets: Target[]) {
  const parts: unknown[] = [{ text: promptText }]
  for (const f of files) parts.push({ inline_data: { mime_type: f.mime, data: f.data } })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: ctrl.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: LOCATE_SCHEMA },
      }),
    })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw new Error(`${model}: ${Math.round(timeoutMs / 1000)}초 안에 답이 없었어요`)
    throw e
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) throw new Error(`Gemini 오류 ${res.status} (${model}): ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const text: string = (data?.candidates?.[0]?.content?.parts ?? [])
    .filter((p: { thought?: boolean }) => !p.thought)
    .map((p: { text?: string }) => p.text ?? '')
    .join('')
  let parsed: { items?: unknown }
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${model}: 결과를 읽지 못했어요 (${data?.candidates?.[0]?.finishReason ?? '이유 모름'})`)
  }
  const wanted = new Set(targets.map((t) => t.i))
  const seen = new Set<number>()
  const items = (Array.isArray(parsed.items) ? parsed.items : [])
    .map((it: Record<string, unknown>) => ({ i: Number(it?.i), ...cleanBox({ ...it, page: 0 }, files.length) }))
    .filter((it) => wanted.has(it.i) && it.box && !seen.has(it.i) && seen.add(it.i))
    .map(({ i, file, box }) => ({ i, file, box }))
  return { items, model }
}
