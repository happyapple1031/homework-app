// 시연용 가짜 학생: 시연 과제("시연: 곱셈·나눗셈", 시연_예시과제.md의 6문제)에
// 1~10번이 실제 아이들처럼 시간 간격을 두고 풀어서 현황판에 보여 줄 기록을 남겨요.
//
//   node scripts/demo-students.mjs <방코드>          → 1~10번 (4~5분쯤 걸려요)
//   node scripts/demo-students.mjs <방코드> --fast   → 간격 짧게 (1분쯤, 걸린 시간 값은 어색해요)
//
// 학생과 똑같이 익명 로그인 + 공개 키만 써요. 값은 .env에서 읽어요.
// 학생 번호는 AI(Gemini)에 보내지 않아요 (서술형 AI 채점은 기록 id만 보내요).

import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const [code, ...flags] = process.argv.slice(2)
if (!code) {
  console.log('쓰는 법: node scripts/demo-students.mjs <방코드> [--fast]')
  process.exit(1)
}
const FAST = flags.includes('--fast')

const env = {}
for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
}
const URL_ = env.VITE_SUPABASE_URL
const KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const rand = (a, b) => a + Math.random() * (b - a)
// 한 동작 사이 간격: 보통 15~45초 (--fast면 2~6초)
const think = (scale = 1) => sleep((FAST ? rand(2, 6) : rand(15, 45)) * 1000 * scale)
const log = (no, msg) => console.log(`${String(no).padStart(2)}번 · ${msg}`)

// 시연 과제 정답 (시연_예시과제.md)
// 1 단답 92 · 2 객관식 ② · 3 빈칸 2개 546 728 · 4 단답 8 · 5 단답 7 · 6 서술형
const ESSAY_GOOD = '7을 3번 더하면 7+7+7=21이라서 7×3=21이에요.'
const ESSAY_SHORT = '7×3은 21이니까요.'
const ESSAY_WRONG = '7+3=10이라서요.'

async function join(no) {
  const sb = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error: e1 } = await sb.auth.signInAnonymously()
  if (e1) throw new Error(`${no}번 익명 로그인 실패: ${e1.message}`)
  const { data, error } = await sb.rpc('join_seat', { p_code: code, p_no: no })
  if (error) throw new Error(`${no}번 자리 잡기 실패: ${error.message}`)
  const seat = data.seat_id
  const say = async (label, p) => {
    const { data: d, error: e } = await p
    log(no, e ? `${label} ⚠️ ${e.message}` : `${label}${d && typeof d === 'object' && 'is_correct' in d ? (d.is_correct ? ' → ○' : ' → ✗') : ''}`)
    return d
  }
  return {
    no, sb, seat, assignmentId: data.assignment_id,
    answer: (q, a) => say(`${q.position}번 "${a}"`, sb.rpc('submit_answer', { p_seat: seat, p_question: q.id, p_answer: a })),
    help: (q) => say(`${q.position}번 🙋 도움 요청`, sb.rpc('toggle_help', { p_seat: seat, p_question: q.id })),
    hint: (q, step) => say(`${q.position}번 💡 힌트 ${step}`, sb.rpc('get_hint', { p_seat: seat, p_question: q.id, p_step: step })),
    essay: async (q, t) => {
      const d = await say(`${q.position}번 서술형 타자 제출`, sb.rpc('submit_essay_text', { p_seat: seat, p_question: q.id, p_text: t }))
      // 학생 앱처럼 AI 1차 채점을 불러요 (기다리지 않음)
      if (d?.event_id) sb.functions.invoke('grade-essay', { body: { event_id: d.event_id } }).catch(() => {})
    },
    finish: () => say('🏆 다 풀었어요', sb.rpc('finish_assignment', { p_seat: seat })),
  }
}

// 학생마다 하는 일 (Q(1)~Q(6))
const PLAYS = {
  // 다 맞히고 다 풀었어요
  1: async (s, Q) => {
    for (const [i, a] of [[1, '92'], [2, '2'], [3, '546 728'], [4, '8'], [5, '7']]) { await s.answer(Q(i), a); await think(0.8) }
    await s.essay(Q(6), ESSAY_GOOD); await think(0.5); await s.finish()
  },
  // 다 맞힘 (빈칸 순서를 바꿔 써도 맞음), 다 풀었어요
  2: async (s, Q) => {
    for (const [i, a] of [[1, '92'], [2, '2'], [3, '728 546'], [4, '8'], [5, '7']]) { await s.answer(Q(i), a); await think() }
    await s.essay(Q(6), ESSAY_GOOD); await think(0.5); await s.finish()
  },
  // 1번을 한 번 틀리고 다시 맞힘, 나머지 맞힘, 다 풀었어요
  3: async (s, Q) => {
    await s.answer(Q(1), '82'); await think(0.7); await s.answer(Q(1), '92'); await think()
    for (const [i, a] of [[2, '2'], [3, '546 728'], [4, '8'], [5, '7']]) { await s.answer(Q(i), a); await think() }
    await s.essay(Q(6), ESSAY_SHORT); await think(0.5); await s.finish()
  },
  // 1번에서 힌트 보고 맞힘 (💡), 3번 한 번 틀림, 서술형은 짧게, 아직 다 풀지 않음
  4: async (s, Q) => {
    await think(0.6); await s.hint(Q(1), 1); await think(); await s.answer(Q(1), '92'); await think()
    await s.answer(Q(2), '2'); await think()
    await s.answer(Q(3), '546 628'); await think(0.7); await s.answer(Q(3), '546 728'); await think()
    await s.answer(Q(4), '8'); await think(); await s.essay(Q(6), ESSAY_SHORT)
  },
  // 곱셈 3문제를 연속으로 처음에 틀림 → "막힌 것 같아요", 그다음 3번에서 도움 요청
  5: async (s, Q) => {
    await s.answer(Q(1), '912'); await think(); await s.answer(Q(2), '3'); await think(); await s.answer(Q(3), '536 718'); await think(0.6)
    await s.help(Q(3))
  },
  // 1·2번 맞히고 3번에서 막혀 도움 요청 (기다리는 중)
  6: async (s, Q) => {
    await s.answer(Q(1), '92'); await think(); await s.answer(Q(2), '2'); await think(1.3); await s.help(Q(3))
  },
  // 4번(나눗셈)을 여러 번 틀림 → "한 문제를 3번 넘게 틀림"
  7: async (s, Q) => {
    for (const [i, a] of [[1, '92'], [2, '2'], [3, '546 728']]) { await s.answer(Q(i), a); await think() }
    for (const a of ['6', '7', '9', '12']) { await s.answer(Q(4), a); await think(0.5) }
  },
  // 1번만 풀고 멈춤 → 시간이 지나면 "⏳ 오래 멈춤"
  8: async (s, Q) => {
    await think(0.5); await s.answer(Q(1), '92')
  },
  // 들어오기만 함 (아직 시작 안 함)
  9: async () => {},
  // 3번은 건너뛰고 나머지, 서술형은 틀린 생각
  10: async (s, Q) => {
    for (const [i, a] of [[1, '92'], [2, '2'], [4, '8'], [5, '7']]) { await s.answer(Q(i), a); await think() }
    await s.essay(Q(6), ESSAY_WRONG)
  },
}

async function main() {
  console.log(`\n🐥 시연용 가짜 학생 · 방 ${code}${FAST ? ' · 빠르게' : ''}\n`)
  const students = []
  for (let no = 1; no <= 10; no++) {
    students.push(await join(no))
    log(no, '들어왔어요')
  }
  const { data: qs, error: qe } = await students[0].sb.from('questions').select('*').eq('assignment_id', students[0].assignmentId).order('position')
  if (qe) throw new Error(`문제를 못 읽었어요: ${qe.message}`)
  const shapeOk = qs.length === 6 && qs[1].type === 'choice' && qs[2].blanks?.length === 2 && qs[5].type === 'essay'
  if (!shapeOk) throw new Error('시연 과제 모양(6문제: 단답·객관식·빈칸 2개·단답·단답·서술형)이 아니에요.')
  const Q = (i) => qs[i - 1]

  // 모두 한꺼번에, 시작 시각만 조금씩 다르게
  await Promise.all(students.map(async (s) => {
    await sleep((FAST ? rand(0, 3) : rand(0, 25)) * 1000)
    try { await PLAYS[s.no](s, Q) } catch (e) { log(s.no, `⚠️ ${e.message}`) }
    log(s.no, '끝')
  }))
  console.log('\n끝났어요. 현황판을 확인해 주세요. (8번은 3분쯤 지나면 "오래 멈춤"으로 떠요)\n')
  process.exit(0)
}

main().catch((e) => {
  console.log(`\n⚠️ ${e.message}\n`)
  process.exit(1)
})
