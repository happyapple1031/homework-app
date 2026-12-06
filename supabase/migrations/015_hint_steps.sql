-- =====================================================================
-- 과제 진행 현황 앱 · 단계별 힌트 3개 (2026-11-30)
-- 014_exam_mode.sql 을 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- (여러 번 실행해도 괜찮아요)
--
-- 힌트 1 생각하는 방법 (answer_keys.hint, 예전 힌트 그대로)
-- 힌트 2 첫 단계 보여 주기 (answer_keys.hint2)
-- 힌트 3 비슷한 쉬운 문제 (answer_keys.hint3)
-- 학생은 1부터 차례로, 앞 힌트를 보고 1분이 지나야 다음 힌트를 받아요. 시험 과제에서는 안 돼요.
-- questions.hint_count: 힌트가 몇 단계인지 (학생도 읽음, 내용은 안 보임)
-- 학생이 본 힌트는 events(kind='hint')의 answer 에 단계 번호로 남아요 (예전 기록은 비어 있음 = 1단계)
-- =====================================================================

alter table public.answer_keys add column if not exists hint2 text;
alter table public.answer_keys add column if not exists hint3 text;
alter table public.questions add column if not exists hint_count int not null default 0;
alter table public.questions drop constraint if exists questions_hint_count_range;
alter table public.questions add constraint questions_hint_count_range check (hint_count between 0 and 3);

-- 이미 있던 힌트(1단계)를 세어 둬요
update public.questions q
set hint_count = 1
from public.answer_keys k
where k.question_id = q.id and q.hint_count = 0 and nullif(btrim(k.hint), '') is not null;

-- ---------- 학생: 힌트 단계별로 보기 ----------

drop function if exists public.get_hint(uuid, uuid);
create or replace function public.get_hint(p_seat uuid, p_question uuid, p_step int default 1) returns text
language plpgsql security definer set search_path = public as $$
declare s public.seats; k public.answer_keys; h text; seen int;
begin
  s := public._my_seat(p_seat);
  if public._is_exam(s.assignment_id) then raise exception 'EXAM'; end if;
  if p_step is null or p_step not between 1 and 3 then raise exception 'NO_HINT'; end if;
  select k2.* into k
  from public.answer_keys k2 join public.questions q on q.id = k2.question_id
  where k2.question_id = p_question and q.assignment_id = s.assignment_id;
  if not found then raise exception 'NO_QUESTION'; end if;
  h := nullif(btrim(case p_step when 1 then k.hint when 2 then k.hint2 else k.hint3 end), '');
  if h is null then raise exception 'NO_HINT'; end if;

  -- 지금까지 본 가장 높은 단계 (예전 기록은 단계가 비어 있어서 1로 봐요)
  select coalesce(max(case when e.answer ~ '^[1-3]$' then e.answer::int else 1 end), 0) into seen
  from public.events e
  where e.seat_id = s.id and e.question_id = p_question and e.kind = 'hint';

  if p_step > seen + 1 then raise exception 'HINT_LOCKED'; end if;
  -- 다음 단계는 앞 단계를 본 지 1분이 지나야 (먼저 스스로 해 보게)
  if p_step = seen + 1 and p_step > 1 and exists (
    select 1 from public.events e
    where e.seat_id = s.id and e.question_id = p_question and e.kind = 'hint'
      and (case when e.answer ~ '^[1-3]$' then e.answer::int else 1 end) = p_step - 1
      and e.created_at > now() - interval '60 seconds'
  ) then
    raise exception 'HINT_WAIT';
  end if;

  -- 처음 보는 단계만 기록해요 (다시 보기는 기록하지 않아요)
  if p_step > seen then
    insert into public.events (assignment_id, question_id, seat_id, student_no, kind, answer)
    values (s.assignment_id, p_question, s.id, s.student_no, 'hint', p_step::text);
  end if;
  return h;
end $$;

revoke execute on function public.get_hint(uuid, uuid, int) from public, anon;
grant execute on function public.get_hint(uuid, uuid, int) to authenticated;

-- ---------- 과제 만들기: 힌트 2·3 ----------

create or replace function public.create_assignment(p_class uuid, p_title text, p_questions jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare a_id uuid; q jsonb; q_id uuid; pos int := 0; t text; h text; h2 text; h3 text;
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
    h2 := case when h is not null then nullif(trim(q ->> 'hint2'), '') end;
    h3 := case when h2 is not null then nullif(trim(q ->> 'hint3'), '') end;
    if t = 'choice' and (q ->> 'choice') is null then raise exception 'BAD_QUESTION:%', pos; end if;
    if t = 'short' and coalesce(jsonb_array_length(q -> 'accepted'), 0) = 0 then raise exception 'BAD_QUESTION:%', pos; end if;
    if t = 'essay' and nullif(trim(q ->> 'model_answer'), '') is null then raise exception 'BAD_QUESTION:%', pos; end if;

    insert into public.questions (assignment_id, position, type, numeric_input, has_hint, hint_count, topic, label, blanks)
    values (a_id, pos, t, coalesce((q ->> 'numeric_input')::boolean, false), h is not null,
            (h is not null)::int + (h2 is not null)::int + (h3 is not null)::int,
            nullif(left(trim(q ->> 'topic'), 30), ''),
            nullif(left(trim(q ->> 'label'), 20), ''),
            case when t = 'short' then public._blanks_of(q -> 'blanks') end)
    returning id into q_id;

    insert into public.answer_keys (question_id, assignment_id, choice, accepted, model_answer, rubric, explanation, prompt, explanation_image, hint, hint2, hint3)
    values (q_id, a_id, (q ->> 'choice')::int,
            coalesce(array(select jsonb_array_elements_text(coalesce(q -> 'accepted', '[]'::jsonb))), '{}'),
            nullif(trim(q ->> 'model_answer'), ''), nullif(trim(q ->> 'rubric'), ''), nullif(trim(q ->> 'explanation'), ''),
            nullif(trim(q ->> 'prompt'), ''), nullif(trim(q ->> 'explanation_image'), ''), h, h2, h3);
  end loop;
  return a_id;
end $$;

-- ---------- 교사: 정답 고치기 (힌트 2·3도) ----------

create or replace function public.update_question_key(p_question uuid, p_key jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare q public.questions; k public.answer_keys; h text; h2 text; h3 text; changed int := 0;
begin
  select * into q from public.questions where id = p_question;
  if not found then raise exception 'NO_QUESTION'; end if;
  if not public.owns_assignment(q.assignment_id) then raise exception 'NOT_TEACHER'; end if;

  h := nullif(trim(p_key ->> 'hint'), '');
  -- 'hint2' 가 없으면(예전 앱) 2·3단계는 그대로 둬요
  if p_key ? 'hint2' then
    h2 := case when h is not null then nullif(trim(p_key ->> 'hint2'), '') end;
    h3 := case when h2 is not null then nullif(trim(p_key ->> 'hint3'), '') end;
  else
    select case when h is not null then a.hint2 end, case when h is not null then a.hint3 end into h2, h3
    from public.answer_keys a where a.question_id = q.id;
  end if;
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
    hint = h, hint2 = h2, hint3 = h3
  where question_id = q.id
  returning * into k;

  update public.questions set
    has_hint = h is not null,
    hint_count = (h is not null)::int + (h2 is not null)::int + (h3 is not null)::int,
    topic = nullif(left(trim(p_key ->> 'topic'), 30), ''),
    label = case when p_key ? 'label' then nullif(left(trim(p_key ->> 'label'), 20), '') else label end,
    blanks = case when q.type = 'short' and p_key ? 'blanks' then public._blanks_of(p_key -> 'blanks') else blanks end,
    numeric_input = case when q.type = 'short' then coalesce((p_key ->> 'numeric_input')::boolean, numeric_input) else numeric_input end
  where id = q.id
  returning * into q;

  -- 다시 채점 (객관식·단답형). 시험이면 answer_marks 를 고쳐요
  if q.type in ('choice', 'short') then
    if public._is_exam(q.assignment_id) then
      with graded as (
        select e.id,
               coalesce(case when q.type = 'choice' then public.norm(e.answer) = k.choice::text
                             else public._grade_short(k.accepted, q.blanks, e.answer) end,
                        false) as ok
        from public.events e
        where e.question_id = q.id and e.kind = 'answer'
      )
      update public.answer_marks m set is_correct = g.ok
      from graded g
      where m.event_id = g.id and m.is_correct is distinct from g.ok;
      get diagnostics changed = row_count;
    else
      with graded as (
        select e.id,
               coalesce(case when q.type = 'choice' then public.norm(e.answer) = k.choice::text
                             else public._grade_short(k.accepted, q.blanks, e.answer) end,
                        false) as ok
        from public.events e
        where e.question_id = q.id and e.kind = 'answer'
      )
      update public.events e set is_correct = g.ok
      from graded g
      where e.id = g.id and e.is_correct is distinct from g.ok;
      get diagnostics changed = row_count;
    end if;
  end if;

  return json_build_object('ok', true, 'changed', changed);
end $$;

revoke execute on function public.update_question_key(uuid, jsonb) from public, anon;
grant execute on function public.update_question_key(uuid, jsonb) to authenticated;
