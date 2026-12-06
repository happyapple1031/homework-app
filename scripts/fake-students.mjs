// 가짜 학생 도구: 시험용 과제(실제확인_순서표.md의 "시험용 과제")에 가짜 학생 3명을 넣고,
// 서버가 제대로 동작하는지 자동으로 점검해요.
//
//   node scripts/fake-students.mjs <방코드> 연습        → 연습 과제 점검 + 현황판용 가짜 친구 3명
//   node scripts/fake-students.mjs <방코드> 연습 --wait → 위 + 3분 기다려 친구 도우미(help_buddies)까지 점검
//   node scripts/fake-students.mjs <방코드> 시험        → 시험 과제: 학생 쪽에 정답 여부가 안 새는지 점검
//
// 가짜 학생 번호는 반의 맨 끝 번호 3개(예: 25명 반이면 25·24·23번)예요. 태블릿에서는 1번을 쓰세요.
// 학생과 똑같이 익명 로그인 + 공개 키만 써요 (비밀 키 없음). 값은 .env에서 읽어요.

import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const [code, modeArg, ...flags] = process.argv.slice(2)
const mode = modeArg === '시험' || modeArg === 'exam' ? 'exam' : modeArg === '연습' || modeArg === 'practice' ? 'practice' : null
if (!code || !mode) {
  console.log('쓰는 법: node scripts/fake-students.mjs <방코드> 연습|시험 [--wait]')
  process.exit(1)
}
const waitBuddies = flags.includes('--wait')

// ---------- .env 읽기 ----------
const env = {}
for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
}
const URL_ = env.VITE_SUPABASE_URL
const KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY
if (!URL_ || !KEY) {
  console.log('.env에 VITE_SUPABASE_URL과 VITE_SUPABASE_PUBLISHABLE_KEY가 있어야 해요.')
  process.exit(1)
}

// ---------- 결과 적기 ----------
let pass = 0
let fail = 0
const ok = (msg) => { pass++; console.log(`  ✅ ${msg}`) }
const bad = (msg) => { fail++; console.log(`  ❌ ${msg}`) }
const check = (cond, msg, detail = '') => (cond ? ok(msg) : bad(detail ? `${msg} (${detail})` : msg))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- 시험용 과제 모양 (순서표와 같아야 해요) ----------
// 1 객관식 ③ · 2 단답 92 · 3 빈칸 2개(순서 상관없음) 546 728 · 4 이름 있는 빈칸 (1)3 (2)5 · 5 단답 1,000 · 6 서술형
const RIGHT = { 1: '3', 2: '92', 3: '546 728', 4: '3 5', 5: '1000' }
const ESSAY_TEXT = '7 곱하기 3은 7을 3번 더한 것이라서 7+7+7=21이에요.'

// ---------- 가짜 학생 한 명 ----------
async function makeStudent(no) {
  const sb = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error: e1 } = await sb.auth.signInAnonymously()
  if (e1) throw new Error(`익명 로그인 실패: ${e1.message}`)
  const { data, error } = await sb.rpc('join_seat', { p_code: code, p_no: no })
  if (error) throw new Error(`${no}번 자리 잡기 실패: ${error.message}`)
  const seat = data.seat_id
  const st = {
    no, sb, seat,
    answer: (q, a) => sb.rpc('submit_answer', { p_seat: seat, p_question: q.id, p_answer: a }),
    help: (q) => sb.rpc('toggle_help', { p_seat: seat, p_question: q.id }),
    hint: (q, step) => sb.rpc('get_hint', { p_seat: seat, p_question: q.id, p_step: step }),
    essay: (q, t) => sb.rpc('submit_essay_text', { p_seat: seat, p_question: q.id, p_text: t }),
    finish: () => sb.rpc('finish_assignment', { p_seat: seat }),
    buddies: (q) => sb.rpc('help_buddies', { p_seat: seat, p_question: q.id }),
    review: () => sb.rpc('get_review', { p_seat: seat }),
  }
  st.assignmentId = data.assignment_id
  return st
}

async function main() {
  console.log(`\n🐥 가짜 학생 도구 · 방 ${code} · ${mode === 'exam' ? '시험' : '연습'} 점검\n`)

  // 방 정보 (첫 학생 계정으로)
  const probe = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  await probe.auth.signInAnonymously()
  const { data: room, error: re } = await probe.rpc('get_room', { p_code: code })
  if (re) throw new Error(`방을 못 찾았어요: ${re.message}`)
  if (!room.is_open) throw new Error('마감된 과제예요. [다시 열기]를 누른 뒤 해 주세요.')
  const n = room.student_count
  // 반 번호 목록의 마지막 3명 (020 SQL 전이면 1 ~ student_count)
  const all = room.student_nos?.length ? room.student_nos : Array.from({ length: n }, (_, i) => i + 1)
  const nos = all.slice(-3).reverse()
  console.log(`과제 "${room.title}" · ${n}명 반 · 가짜 학생 ${nos.join('·')}번`)

  const students = []
  for (const no of nos) students.push(await makeStudent(no))
  const [a, b, c] = students

  const { data: qs, error: qe } = await a.sb.from('questions').select('*').eq('assignment_id', a.assignmentId).order('position')
  if (qe) throw new Error(`문제를 못 읽었어요: ${qe.message}`)
  const shapeOk =
    qs.length === 6 && qs[0].type === 'choice' && qs[1].type === 'short' && qs[2].type === 'short' &&
    qs[3].type === 'short' && qs[4].type === 'short' && qs[5].type === 'essay'
  if (!shapeOk) {
    throw new Error('이 과제는 "시험용 과제" 모양이 아니에요 (6문제: 객관식·단답 4개·서술형). 순서표의 한 줄 입력을 그대로 넣어 만들어 주세요.')
  }
  const Q = (i) => qs[i - 1]

  console.log('\n[학생이 읽는 문제 정보]')
  check(qs.every((q) => !('accepted' in q) && !('choice' in q)), '문제 표에 정답이 없어요')
  check(Array.isArray(Q(3).blanks) && Q(3).blanks.length === 2, '3번은 빈칸 2개', JSON.stringify(Q(3).blanks))
  check(Array.isArray(Q(4).blanks) && Q(4).blanks[0] === '(1)', '4번은 이름 있는 빈칸 (1)(2)', JSON.stringify(Q(4).blanks))
  if (mode === 'practice') check((Q(2).hint_count ?? 0) === 3, '2번 힌트 3단계', `hint_count=${Q(2).hint_count}`)

  if (mode === 'practice') await practice(a, b, c, Q)
  else await exam(a, b, c, Q)

  console.log(`\n결과: ✅ ${pass}개 · ❌ ${fail}개`)
  console.log('현황판에서 가짜 학생들이 보이는지 확인해 주세요. 끝나면 이 과제는 지워도 돼요.\n')
  process.exit(fail ? 1 : 0)
}

// ---------- 연습 ----------
async function practice(a, b, c, Q) {
  console.log(`\n[${a.no}번: 다 맞히고 다 풀었어요]`)
  for (const i of [1, 2, 3, 4, 5]) {
    const { data, error } = await a.answer(Q(i), RIGHT[i])
    check(!error && data?.is_correct === true, `${i}번 정답 → 맞음`, error?.message ?? JSON.stringify(data))
    await sleep(400)
  }
  const { data: ed, error: ee } = await a.essay(Q(6), ESSAY_TEXT)
  check(!ee && ed?.event_id, '6번 서술형 타자 제출', ee?.message)
  // 학생 앱처럼 AI 1차 채점도 불러 봐요 (기다리지 않음)
  if (ed?.event_id) a.sb.functions.invoke('grade-essay', { body: { event_id: ed.event_id } }).catch(() => {})
  const { error: fe } = await a.finish()
  check(!fe, '다 풀었어요', fe?.message)

  console.log(`\n[${b.no}번: 빈칸 채점 점검 + 3번에서 도움 요청]`)
  let r = await b.answer(Q(1), '3')
  check(r.data?.is_correct === true, '1번 맞음', r.error?.message)
  r = await b.answer(Q(2), '92')
  check(r.data?.is_correct === true, '2번 맞음', r.error?.message)
  r = await b.answer(Q(5), '1,000')
  check(r.data?.is_correct === true, '5번 "1,000"(쉼표)도 맞음', r.error?.message ?? JSON.stringify(r.data))
  r = await b.answer(Q(4), '5 3')
  check(r.data?.is_correct === false, '4번 이름 있는 빈칸을 순서 바꿔 내면 틀림', r.error?.message ?? JSON.stringify(r.data))
  r = await b.answer(Q(4), '3 5')
  check(r.data?.is_correct === true, '4번 바른 순서는 맞음', r.error?.message ?? JSON.stringify(r.data))
  r = await b.answer(Q(3), '700')
  check(r.data?.is_correct === false, '3번 틀린 답 → 틀림', r.error?.message)
  r = await b.help(Q(3))
  check(!r.error, '3번 도움 요청 (🙋)', r.error?.message)

  console.log(`\n[${c.no}번: 2번에서 힌트 보고 여러 번 틀림 → "막힌 것 같은 학생"]`)
  r = await c.answer(Q(1), '3')
  check(r.data?.is_correct === true, '1번 맞음', r.error?.message)
  r = await c.hint(Q(2), 1)
  check(!r.error && typeof r.data === 'string' && r.data.length > 0, '2번 힌트 1 받음', r.error?.message)
  r = await c.hint(Q(2), 2)
  check(r.error?.message?.includes('HINT_WAIT'), '힌트 2는 1분 전에 못 엶 (HINT_WAIT)', r.error?.message ?? '열려 버렸어요')
  r = await c.hint(Q(2), 3)
  check(!!r.error, '힌트 3은 2를 안 보면 못 엶', r.error?.message ?? '열려 버렸어요')
  for (const wrong of ['90', '82', '29', '93']) {
    r = await c.answer(Q(2), wrong)
    await sleep(300)
  }
  check(r.data?.is_correct === false, '2번 4번 틀림', r.error?.message)
  r = await c.answer(Q(3), '728 546')
  check(r.data?.is_correct === true, '3번 이름 없는 빈칸은 순서 바꿔도 맞음', r.error?.message ?? JSON.stringify(r.data))
  r = await c.answer(Q(3), '1')
  check(r.error?.message?.includes('LOCKED'), '맞힌 문제는 다시 못 냄 (LOCKED)', r.error?.message ?? '다시 내졌어요')

  console.log(`\n[${b.no}번: 친구 도우미]`)
  r = await b.buddies(Q(3))
  check(!r.error && Array.isArray(r.data) && r.data.length === 0, '3분 전에는 친구 번호가 안 와요', r.error?.message ?? JSON.stringify(r.data))
  if (!waitBuddies) {
    console.log('  (3분 뒤 친구 번호가 오는지는 --wait를 붙여 다시 하거나, 태블릿으로 확인해요)')
    return
  }
  console.log('  3분 기다리는 중… (현황판에서 3분 뒤 "🤝 친구 안내 중"이 뜨는지 봐 주세요)')
  await sleep(3 * 60 * 1000 + 5000)
  r = await b.buddies(Q(3))
  const got = Array.isArray(r.data) ? r.data : []
  check(!r.error && got.includes(a.no) && got.includes(c.no), `3분 뒤 3번을 맞힌 친구 번호가 와요 (${a.no}번 먼저, ${c.no}번)`, r.error?.message ?? JSON.stringify(r.data))
  check(got[0] === a.no, `다 푼 ${a.no}번이 먼저`, JSON.stringify(got))
}

// ---------- 시험 ----------
async function exam(a, b, c, Q) {
  console.log(`\n[${a.no}번: 답을 고쳐 가며 다 풀었어요]`)
  const plan = [[1, '1'], [1, '3'], [2, '92'], [3, '728 546'], [4, '5 3'], [4, '3 5'], [5, '999']]
  let leaked = false
  for (const [i, ans] of plan) {
    const { data, error } = await a.answer(Q(i), ans)
    if (error) bad(`${i}번 "${ans}" 내기 실패 (${error.message})`)
    else if (data?.is_correct !== null) leaked = true
    await sleep(300)
  }
  check(!leaked, '답을 낼 때 돌아오는 값에 정답 여부가 없어요 (is_correct: null)')
  const r1 = await a.answer(Q(1), '2')
  check(!r1.error, '시험에서는 맞힌 문제도 다시 고칠 수 있어요 (잠금 없음)', r1.error?.message)
  await a.answer(Q(1), '3')

  const { data: evs, error: ee } = await a.sb.from('events').select('*').eq('seat_id', a.seat)
  check(!ee && evs.length > 0 && evs.every((e) => e.is_correct === null), '내 기록을 읽어도 정답 여부가 비어 있어요', ee?.message ?? `${evs?.filter((e) => e.is_correct !== null).length}줄에 값이 있어요`)
  const { data: marks } = await a.sb.from('answer_marks').select('*')
  check(!marks || marks.length === 0, '채점 결과 표(answer_marks)는 학생이 못 읽어요', `${marks?.length}줄 보임`)
  const h = await a.hint(Q(2), 1)
  check(h.error?.message?.includes('EXAM'), '시험에서는 힌트가 안 열려요 (EXAM)', h.error?.message ?? '열려 버렸어요')
  const { data: ed, error: es } = await a.essay(Q(6), ESSAY_TEXT)
  check(!es, '6번 서술형 타자 제출', es?.message)
  if (ed?.event_id) a.sb.functions.invoke('grade-essay', { body: { event_id: ed.event_id } }).catch(() => {})
  const f = await a.finish()
  check(!f.error, '다 풀었어요', f.error?.message)
  const rv = await a.review()
  check(rv.error?.message?.includes('NOT_CLOSED'), '마감 전에는 결과·해설이 안 와요 (NOT_CLOSED)', rv.error?.message ?? '와 버렸어요')
  console.log(`  → 현황판: ${a.no}번은 1번 ⭕(마지막 답 ③), 4번 ⭕, 5번 ✗ 이어야 해요`)

  console.log(`\n[${b.no}번: 2문제만 풀고 "선생님 불러요"]`)
  await b.answer(Q(1), '3')
  await b.answer(Q(2), '29')
  const hp = await b.help(Q(3))
  check(!hp.error, '3번 선생님 불러요 (🙋)', hp.error?.message)

  console.log(`\n[${c.no}번: 들어오기만 함 → 현황판 "아직 시작 안 함"]`)
}

main().catch((e) => {
  console.log(`\n⚠️ ${e.message}\n`)
  process.exit(1)
})
