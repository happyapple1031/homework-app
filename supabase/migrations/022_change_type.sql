-- 022: 정답 고치기에서 문제 형식 바꾸기 (단답형 ↔ 서술형)
-- 예: AI가 "풀이 과정을 쓰고 답을 구하세요"를 단답형으로 읽었을 때 서술형으로 바꿔요.
-- 학생이 이미 답을 낸 문제는 바꾸지 않아요 (예전 답과 새 형식이 섞이면 현황판이 틀려져요).
-- 015 까지 실행한 뒤에 SQL Editor 에 붙여 넣고 [Run] 하면 돼요.

create or replace function public.change_question_type(p_question uuid, p_type text, p_key jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare q public.questions;
begin
  select * into q from public.questions where id = p_question;
  if not found then raise exception 'NO_QUESTION'; end if;
  if not public.owns_assignment(q.assignment_id) then raise exception 'NOT_TEACHER'; end if;
  if p_type not in ('short', 'essay') or q.type not in ('short', 'essay') then raise exception 'BAD_TYPE'; end if;
  if q.type = p_type then
    return public.update_question_key(p_question, p_key);
  end if;
  -- 도움 요청(help_on/off)은 괜찮고, 답·사진·채점 기록이 있으면 막아요
  if exists (
    select 1 from public.events e
    where e.question_id = q.id and e.kind in ('answer', 'photo', 'ai_grade', 'teacher_verdict')
  ) then
    raise exception 'HAS_ANSWERS:%', q.position;
  end if;
  if p_type = 'essay' and nullif(trim(p_key ->> 'model_answer'), '') is null then raise exception 'BAD_QUESTION:%', q.position; end if;
  if p_type = 'short' and coalesce(jsonb_array_length(p_key -> 'accepted'), 0) = 0 then raise exception 'BAD_QUESTION:%', q.position; end if;

  update public.questions set
    type = p_type,
    blanks = null,
    numeric_input = case when p_type = 'essay' then false else numeric_input end
  where id = q.id;

  -- 나머지(정답·모범답안·힌트·해설·유형)는 새 형식으로 정답 고치기와 똑같이 저장해요
  return public.update_question_key(p_question, p_key);
end $$;

revoke execute on function public.change_question_type(uuid, text, jsonb) from public, anon;
grant execute on function public.change_question_type(uuid, text, jsonb) to authenticated;
