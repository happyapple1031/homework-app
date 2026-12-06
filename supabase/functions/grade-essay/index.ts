// 서술형 답안 사진을 Gemini로 1차 채점하는 Edge Function
// - Gemini API 키는 Supabase 비밀값(GEMINI_API_KEY)에만 있어요. 브라우저에는 없어요.
// - Gemini에는 문제·모범답안·채점 기준·크롭된 사진만 보내요. 학생 번호·이름은 보내지 않아요.
// - 결과는 events 표에 ai_grade 로 남고, 학생에게는 교사가 확정한 뒤에만 보여요.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { encodeBase64 } from 'jsr:@std/encoding@1/base64'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Key = { prompt: string | null; model_answer: string | null; rubric: string | null }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    // 새 방식 비밀 키(SUPABASE_SECRET_KEYS)를 먼저 쓰고, 없으면 예전 방식 키를 써요
    let serviceKey = ''
    try {
      const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
      serviceKey = keys.default ?? Object.values(keys)[0] ?? ''
    } catch { /* 예전 방식으로 */ }
    if (!serviceKey) serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    if (!serviceKey) return json({ error: 'server key missing' }, 500)
    const geminiKey = Deno.env.get('GEMINI_API_KEY')
    const model = Deno.env.get('GEMINI_MODEL') ?? 'gemini-flash-latest'
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } })

    // 누가 불렀는지 확인 (학생 익명 계정)
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: u, error: ue } = await admin.auth.getUser(token)
    if (ue || !u.user) return json({ error: 'unauthorized' }, 401)

    const { event_id } = await req.json()
    const { data: ev, error: ee } = await admin
      .from('events')
      .select('id,assignment_id,question_id,seat_id,student_no,kind,photo_path,answer')
      .eq('id', event_id)
      .maybeSingle()
    if (ee) return json({ error: `db: ${ee.message}` }, 500)
    if (!ev || ev.kind !== 'photo') return json({ error: 'no photo event' }, 400)

    // 자기 자리의 사진이거나, 그 과제를 만든 교사만 채점 요청 가능 (교사는 [AI 다시 시도])
    const { data: seat } = await admin.from('seats').select('user_id').eq('id', ev.seat_id).maybeSingle()
    let allowed = !!seat && seat.user_id === u.user.id
    if (!allowed) {
      const { data: a } = await admin.from('assignments').select('teacher_id').eq('id', ev.assignment_id).maybeSingle()
      allowed = !!a && a.teacher_id === u.user.id
    }
    if (!allowed) return json({ error: 'forbidden' }, 403)

    // 같은 사진을 두 번 채점하지 않음 (실패했던 것은 다시 해요)
    const { count } = await admin
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('kind', 'ai_grade')
      .eq('photo_path', ev.photo_path)
      .is('ai_result->error', null)
    if (count) return json({ ok: true, skipped: true })

    let result: Record<string, unknown>
    try {
      if (!geminiKey) throw new Error('GEMINI_API_KEY 비밀값이 등록되지 않았어요')
      const { data: key } = await admin.from('answer_keys').select('prompt,model_answer,rubric').eq('question_id', ev.question_id).single()
      if (ev.answer) {
        // 타자로 낸 답
        result = await grade(geminiKey, model, (key ?? {}) as Key, { text: ev.answer })
      } else {
        // 사진 또는 화면 손글씨
        const { data: file, error: fe } = await admin.storage.from('answer-photos').download(ev.photo_path)
        if (fe || !file) throw new Error('사진을 불러오지 못했어요')
        const b64 = encodeBase64(new Uint8Array(await file.arrayBuffer()))
        result = await grade(geminiKey, model, (key ?? {}) as Key, { imageB64: b64 })
      }
    } catch (e) {
      result = { error: String((e as Error)?.message ?? e) }
    }

    const { error: ie } = await admin.from('events').insert({
      assignment_id: ev.assignment_id,
      question_id: ev.question_id,
      seat_id: ev.seat_id,
      student_no: ev.student_no,
      kind: 'ai_grade',
      photo_path: ev.photo_path,
      ai_result: result,
    })
    if (ie) return json({ error: `db insert: ${ie.message}` }, 500)
    return json({ ok: true, result })
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500)
  }
})

async function grade(apiKey: string, model: string, key: Key, input: { imageB64?: string; text?: string }) {
  const how = input.text != null
    ? `학생이 태블릿에 타자로 쓴 답은 아래 [학생 답]에 있습니다.`
    : `사진은 학생이 종이나 태블릿 화면에 손으로 쓴 답입니다.`
  const readStep = input.text != null
    ? `1. read_text: [학생 답]을 그대로 옮겨 적으세요. 맞춤법을 고치지 마세요.`
    : `1. read_text: 사진 속 학생 글을 보이는 그대로 옮겨 적으세요. 맞춤법을 고치지 마세요. 읽을 수 없는 글자는 □로 적으세요.`
  const prompt = `당신은 초등학교 3학년 서술형 답안을 1차로 채점하는 보조 교사입니다.
${how} 최종 판단은 담임 교사가 하므로, 교사가 빠르게 확인할 수 있게 도와주세요.

[문제]
${key.prompt?.trim() || '(문제 내용이 따로 주어지지 않았어요. 모범답안을 보고 판단하세요.)'}

[모범답안]
${key.model_answer?.trim() || '(없음)'}

[꼭 들어가야 할 내용]
${key.rubric?.trim() || '(따로 없음. 모범답안의 핵심 내용을 기준으로 하세요.)'}
${input.text != null ? `\n[학생 답]\n${input.text}\n` : ''}
채점 방법:
${readStep}
2. verdict: 꼭 들어가야 할 내용이 모두 있으면 "o", 일부만 있으면 "partial", 없거나 틀렸으면 "x".
   맞춤법, 띄어쓰기, 글씨 모양은 감점하지 마세요. 3학년 수준에서 뜻이 통하면 인정하세요.
3. reason: 교사가 볼 짧은 이유를 한국어 1~2문장으로 쓰세요. (무엇이 있고 무엇이 빠졌는지)
4. confidence: 판단을 얼마나 확신하는지 0~1 사이 숫자. 글씨를 읽기 어렵거나 애매하면 낮게 주세요.`

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: input.imageB64
          ? [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: input.imageB64 } }]
          : [{ text: prompt }],
      }],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            read_text: { type: 'STRING' },
            verdict: { type: 'STRING', enum: ['o', 'partial', 'x'] },
            reason: { type: 'STRING' },
            confidence: { type: 'NUMBER' },
          },
          required: ['read_text', 'verdict', 'reason', 'confidence'],
        },
      },
    }),
  })
  if (!res.ok) throw new Error(`Gemini 오류 ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const text: string = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('')
  const parsed = JSON.parse(text)
  return {
    read_text: String(parsed.read_text ?? ''),
    verdict: ['o', 'partial', 'x'].includes(parsed.verdict) ? parsed.verdict : 'x',
    reason: String(parsed.reason ?? ''),
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0)),
    model,
  }
}
