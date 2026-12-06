-- =====================================================================
-- 과제 진행 현황 앱 · 답 칸 여러 개 (학습지 한 문제에 빈칸이 여러 개일 때)
-- 011_comma_grading.sql 을 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- (여러 번 실행해도 괜찮아요)
--
-- questions.blanks: 빈칸 이름 목록. null 이면 지금처럼 답 칸 하나.
--   - 이름이 모두 빈 글자 ('{"",""}')  → 학생 화면에 "빈칸 2개" + 칸 2개, **순서 상관없이** 채점
--   - 이름이 있음 ('{"(1)","(2)"}')     → 칸마다 이름을 붙이고, 순서까지 맞아야 정답
-- 학생 앱은 칸에 쓴 답을 띄어 써서 하나로 보내요 ("546 728"). 정답도 그렇게 띄어 써 둬요.
-- =====================================================================

alter table public.questions add column if not exists blanks text[];
alter table public.questions drop constraint if exists questions_blanks_len;
alter table public.questions add constraint questions_blanks_len check (blanks is null or cardinality(blanks) between 2 and 10);

-- ---------- 채점 도우미 ----------

-- 띄어 쓴 답을 조각으로 나눠 정렬해요 ("728 546" → {546,728})
create or replace function public._parts(t text) returns text[]
language sql immutable as $$
  select coalesce(array(
    select public.norm(x) from regexp_split_to_table(trim(coalesce(t, '')), '\s+') x
    where public.norm(x) <> '' order by 1
  ), '{}');
$$;

-- 순서 상관없이 채점하는 문제인지 (빈칸 2개 이상, 이름은 모두 비어 있음)
create or replace function public._unordered(p_blanks text[]) returns boolean
language sql immutable as $$
  select coalesce(cardinality(p_blanks), 0) >= 2
     and not exists (select 1 from unnest(p_blanks) b where trim(b) <> '');
$$;

-- 단답형 채점 (submit_answer 와 정답 고치기의 다시 채점이 같이 써요)
create or replace function public._grade_short(p_accepted text[], p_blanks text[], p_answer text) returns boolean
language sql immutable as $$
  select coalesce(
    exists (select 1 from unnest(p_accepted) acc where public.norm(acc) = public.norm(p_answer))
    or (public._unordered(p_blanks)
        and exists (select 1 from unnest(p_accepted) acc where public._parts(acc) = public._parts(p_answer))),
    false);
$$;

-- jsonb 의 blanks 값 → text[] (단답형이고 2칸 이상일 때만)
create or replace function public._blanks_of(p jsonb) returns text[]
language sql immutable as $$
  select case when jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 2 and 10
              then array(select left(trim(x), 10) from jsonb_array_elements_text(p) x)
         end;
$$;

-- ---------- 학생: 답 내기 ----------

create or replace function public.submit_answer(p_seat uuid, p_question uuid, p_answer text) returns json
language plpgsql security definer set search_path = public as $$
declare s public.seats; q public.questions; k public.answer_keys; ok boolean; v_open boolean;
begin
  s := public._my_seat(p_seat);
  select is_open into v_open from public.assignments where id = s.assignment_id;
  if not v_open then raise exception 'CLOSED'; end if;
  if s.finished_at is not null then raise exception 'FINISHED'; end if;
  select * into q from public.questions where id = p_question and assignment_id = s.assignment_id;
  if not found then raise exception 'NO_QUESTION'; end if;
  if q.type not in ('choice', 'short') then raise exception 'BAD_TYPE'; end if;
  if public._solved(s.id, q.id) then raise exception 'LOCKED'; end if;
  if public.norm(p_answer) = '' then raise exception 'EMPTY'; end if;
  if char_length(p_answer) > 200 then raise exception 'TOO_LONG'; end if;

  select * into k from public.answer_keys where question_id = q.id;
  if q.type = 'choice' then
    ok := public.norm(p_answer) = k.choice::text;
  else
    ok := public._grade_short(k.accepted, q.blanks, p_answer);
  end if;
  ok := coalesce(ok, false);

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, answer, is_correct)
  values (s.assignment_id, q.id, s.id, s.student_no, 'answer', trim(p_answer), ok);

  -- 맞히면 도움 요청 자동 해제
  if ok and public._help_on(s.id, q.id) then
    insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
    values (s.assignment_id, q.id, s.id, s.student_no, 'help_off');
  end if;
  return json_build_object('is_correct', ok);
end $$;

-- ---------- 과제 만들기: 빈칸 추가 ----------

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

    insert into public.questions (assignment_id, position, type, numeric_input, has_hint, topic, label, blanks)
    values (a_id, pos, t, coalesce((q ->> 'numeric_input')::boolean, false), h is not null,
            nullif(left(trim(q ->> 'topic'), 30), ''),
            nullif(left(trim(q ->> 'label'), 20), ''),
            case when t = 'short' then public._blanks_of(q -> 'blanks') end)
    returning id into q_id;

    insert into public.answer_keys (question_id, assignment_id, choice, accepted, model_answer, rubric, explanation, prompt, explanation_image, hint)
    values (q_id, a_id, (q ->> 'choice')::int,
            coalesce(array(select jsonb_array_elements_text(coalesce(q -> 'accepted', '[]'::jsonb))), '{}'),
            nullif(trim(q ->> 'model_answer'), ''), nullif(trim(q ->> 'rubric'), ''), nullif(trim(q ->> 'explanation'), ''),
            nullif(trim(q ->> 'prompt'), ''), nullif(trim(q ->> 'explanation_image'), ''), h);
  end loop;
  return a_id;
end $$;

-- ---------- 교사: 정답 고치기 (빈칸도) ----------
-- p_key 에 'blanks' 가 없으면 빈칸은 그대로 둬요. 빈칸이 바뀌어도 이미 낸 답을 다시 채점해요.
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
    blanks = case when q.type = 'short' and p_key ? 'blanks' then public._blanks_of(p_key -> 'blanks') else blanks end,
    numeric_input = case when q.type = 'short' then coalesce((p_key ->> 'numeric_input')::boolean, numeric_input) else numeric_input end
  where id = q.id
  returning * into q;

  -- 다시 채점 (객관식·단답형)
  if q.type in ('choice', 'short') then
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

  return json_build_object('ok', true, 'changed', changed);
end $$;

revoke execute on function public.update_question_key(uuid, jsonb) from public, anon;
grant execute on function public.update_question_key(uuid, jsonb) to authenticated;
