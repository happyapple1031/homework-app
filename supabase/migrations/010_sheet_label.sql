-- =====================================================================
-- 과제 진행 현황 앱 · 문제마다 "학습지 번호" 표시 (예: "4-(1)", "9-위")
-- 009_topic_regrade.sql 을 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- (여러 번 실행해도 괜찮아요)
--
-- 학습지 한 문제에 빈칸이 여러 개면 앱에서는 여러 문제로 나뉘어서
-- 앱 번호(1, 2, 3 …)와 학습지 번호가 달라져요. 학생 화면·현황판에 학습지 번호를 같이 보여 줘요.
-- =====================================================================

alter table public.questions add column if not exists label text;
alter table public.questions drop constraint if exists questions_label_len;
alter table public.questions add constraint questions_label_len check (label is null or char_length(label) <= 20);

-- ---------- 과제 만들기: 학습지 번호 추가 ----------

create or replace function public.create_assignment(p_class uuid, p_title text, p_questions jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare a_id uuid; q jsonb; q_id uuid; pos int := 0; t text; h text;
begin
  if not public.is_teacher() then raise exception 'NOT_TEACHER'; end if;
  if not exists (select 1 from public.classes where id = p_class and teacher_id = auth.uid()) then
    raise exception 'NO_CLASS';
  end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
    raise exception 'NO_QUESTIONS';
  end if;

  insert into public.assignments (class_id, teacher_id, title, room_code)
  values (p_class, auth.uid(), trim(p_title), public.gen_room_code())
  returning id into a_id;

  for q in select value from jsonb_array_elements(p_questions) loop
    pos := pos + 1;
    t := q ->> 'type';
    h := nullif(trim(q ->> 'hint'), '');
    if t = 'choice' and (q ->> 'choice') is null then raise exception 'BAD_QUESTION:%', pos; end if;
    if t = 'short' and coalesce(jsonb_array_length(q -> 'accepted'), 0) = 0 then raise exception 'BAD_QUESTION:%', pos; end if;
    if t = 'essay' and nullif(trim(q ->> 'model_answer'), '') is null then raise exception 'BAD_QUESTION:%', pos; end if;

    insert into public.questions (assignment_id, position, type, numeric_input, has_hint, topic, label)
    values (a_id, pos, t, coalesce((q ->> 'numeric_input')::boolean, false), h is not null,
            nullif(left(trim(q ->> 'topic'), 30), ''),
            nullif(left(trim(q ->> 'label'), 20), ''))
    returning id into q_id;

    insert into public.answer_keys (question_id, assignment_id, choice, accepted, model_answer, rubric, explanation, prompt, explanation_image, hint)
    values (q_id, a_id, (q ->> 'choice')::int,
            coalesce(array(select jsonb_array_elements_text(coalesce(q -> 'accepted', '[]'::jsonb))), '{}'),
            nullif(trim(q ->> 'model_answer'), ''), nullif(trim(q ->> 'rubric'), ''), nullif(trim(q ->> 'explanation'), ''),
            nullif(trim(q ->> 'prompt'), ''), nullif(trim(q ->> 'explanation_image'), ''), h);
  end loop;
  return a_id;
end $$;

-- ---------- 교사: 정답·힌트·해설·유형·학습지 번호 고치기 ----------
-- 객관식·단답형은 이미 낸 답을 새 정답으로 다시 채점해요. (문제 종류는 바꿀 수 없어요)
-- p_key 에 'label' 이 없으면 학습지 번호는 그대로 둬요.
-- 돌려주는 값: 결과가 바뀐 답의 개수
create or replace function public.update_question_key(p_question uuid, p_key jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare q public.questions; k public.answer_keys; h text; changed int := 0;
begin
  select * into q from public.questions where id = p_question;
  if not found then raise exception 'NO_QUESTION'; end if;
  if not public.owns_assignment(q.assignment_id) then raise exception 'NOT_TEACHER'; end if;

  h := nullif(trim(p_key ->> 'hint'), '');
  if q.type = 'choice' and coalesce((p_key ->> 'choice')::int, 0) not between 1 and 5 then raise exception 'BAD_QUESTION:%', q.position; end if;
  if q.type = 'short' and coalesce(jsonb_array_length(p_key -> 'accepted'), 0) = 0 then raise exception 'BAD_QUESTION:%', q.position; end if;
  if q.type = 'essay' and nullif(trim(p_key ->> 'model_answer'), '') is null then raise exception 'BAD_QUESTION:%', q.position; end if;

  update public.answer_keys set
    choice = case when q.type = 'choice' then (p_key ->> 'choice')::int else choice end,
    accepted = case when q.type = 'short'
                    then array(select jsonb_array_elements_text(p_key -> 'accepted')) else accepted end,
    model_answer = case when q.type = 'essay' then nullif(trim(p_key ->> 'model_answer'), '') else model_answer end,
    rubric = case when q.type = 'essay' then nullif(trim(p_key ->> 'rubric'), '') else rubric end,
    prompt = case when q.type = 'essay' then nullif(trim(p_key ->> 'prompt'), '') else prompt end,
    explanation = nullif(trim(p_key ->> 'explanation'), ''),
    hint = h
  where question_id = q.id
  returning * into k;

  update public.questions set
    has_hint = h is not null,
    topic = nullif(left(trim(p_key ->> 'topic'), 30), ''),
    label = case when p_key ? 'label' then nullif(left(trim(p_key ->> 'label'), 20), '') else label end,
    numeric_input = case when q.type = 'short' then coalesce((p_key ->> 'numeric_input')::boolean, numeric_input) else numeric_input end
  where id = q.id;

  -- 다시 채점 (객관식·단답형)
  if q.type in ('choice', 'short') then
    with graded as (
      select e.id,
             coalesce(case when q.type = 'choice' then public.norm(e.answer) = k.choice::text
                           else exists (select 1 from unnest(k.accepted) acc where public.norm(acc) = public.norm(e.answer)) end,
                      false) as ok
      from public.events e
      where e.question_id = q.id and e.kind = 'answer'
    )
    update public.events e set is_correct = g.ok
    from graded g
    where e.id = g.id and e.is_correct is distinct from g.ok;
    get diagnostics changed = row_count;
  end if;

  return json_build_object('ok', true, 'changed', changed);
end $$;

revoke execute on function public.update_question_key(uuid, jsonb) from public, anon;
grant execute on function public.update_question_key(uuid, jsonb) to authenticated;
