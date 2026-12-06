-- 011: 채점할 때 쉼표도 무시해요 (2026-11-30)
-- 답이 여러 개인 문제("546 728")에 학생이 "546, 728"처럼 쉼표를 넣으면 틀렸다고 나왔어요.
-- 띄어쓰기처럼 쉼표(, ， 、)도 빼고 비교해요. "1,000"과 "1000"도 같은 답이 돼요.
-- submit_answer와 정답 고치기(update_question_key)의 다시 채점 모두 norm()을 써서 함께 바뀌어요.

create or replace function public.norm(t text) returns text
language sql immutable as $$
  select lower(regexp_replace(coalesce(t, ''), '[\s,，、]+', '', 'g'));
$$;

-- 이미 쉼표 때문에 틀렸다고 나온 단답형 답을 다시 채점해요 (틀림 → 맞음만, 맞은 답은 그대로)
update public.events e
set is_correct = true
from public.questions q, public.answer_keys k
where e.kind = 'answer'
  and e.is_correct = false
  and e.answer ~ '[,，、]'
  and q.id = e.question_id and q.type = 'short'
  and k.question_id = q.id
  and exists (select 1 from unnest(k.accepted) acc where public.norm(acc) = public.norm(e.answer));
