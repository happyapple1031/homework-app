-- =====================================================================
-- 과제 진행 현황 앱 · 도움 흐름 개선
--   ② 힌트 먼저: 문제마다 힌트(선택). 학생이 도움을 누르면 힌트부터 보여 줘요
--   ① 같은 문제 묶어서 "다 같이 설명할게요"
--   ④ 기다리는 학생 안내: 대기 순서, "선생님이 오고 있어요"(가는 중), [해결]
-- SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. (여러 번 실행해도 괜찮아요)
-- =====================================================================

-- ---------- 표 바꾸기 ----------

alter table public.answer_keys add column if not exists hint text;               -- 힌트 (교사만 읽음)
alter table public.questions   add column if not exists has_hint boolean not null default false; -- 힌트가 있는지만 (학생도 읽음)

-- 기록 종류 추가: hint(학생이 힌트 봄), help_going(선생님 출발), help_group(다 같이 설명)
alter table public.events drop constraint if exists events_kind_check;
alter table public.events add constraint events_kind_check check (kind in (
  'answer', 'help_on', 'help_off', 'photo', 'ai_grade', 'teacher_verdict', 'finished',
  'hint', 'help_going', 'help_group'
));

-- ---------- 학생: 힌트 보기 ----------

create or replace function public.get_hint(p_seat uuid, p_question uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s public.seats; h text;
begin
  s := public._my_seat(p_seat);
  select k.hint into h
  from public.answer_keys k join public.questions q on q.id = k.question_id
  where k.question_id = p_question and q.assignment_id = s.assignment_id;
  if h is null or btrim(h) = '' then raise exception 'NO_HINT'; end if;
  insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
  values (s.assignment_id, p_question, s.id, s.student_no, 'hint');
  return h;
end $$;

-- ---------- 학생: 내 도움 요청이 몇 번째인지 ----------

create or replace function public.help_queue(p_seat uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.seats;
begin
  s := public._my_seat(p_seat);
  return (
    with last_help as (
      select distinct on (seat_id, question_id) seat_id, question_id, kind, id
      from public.events
      where assignment_id = s.assignment_id and kind in ('help_on', 'help_off')
      order by seat_id, question_id, id desc
    ), open_req as (
      select seat_id, question_id,
             row_number() over (order by id) as pos,
             count(*) over () as total
      from last_help where kind = 'help_on'
    )
    select coalesce(json_agg(json_build_object('question_id', question_id, 'position', pos, 'total', total)), '[]'::json)
    from open_req where seat_id = s.id
  );
end $$;

-- ---------- 교사: 가는 중 / 해결 ----------

create or replace function public.teacher_help(p_assignment uuid, p_student_no int, p_question uuid, p_action text) returns json
language plpgsql security definer set search_path = public as $$
declare st public.seats;
begin
  if not public.owns_assignment(p_assignment) then raise exception 'NOT_TEACHER'; end if;
  if p_action not in ('going', 'resolve') then raise exception 'BAD_ACTION'; end if;
  select * into st from public.seats where assignment_id = p_assignment and student_no = p_student_no;
  if not found then raise exception 'NO_SEAT'; end if;
  if not public._help_on(st.id, p_question) then return json_build_object('ok', false); end if;

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, answer)
  values (p_assignment, p_question, st.id, st.student_no,
          case when p_action = 'going' then 'help_going' else 'help_off' end,
          case when p_action = 'resolve' then 'teacher' end);
  return json_build_object('ok', true);
end $$;

-- ---------- 교사: 같은 문제 도움 요청을 "다 같이 설명" ----------

create or replace function public.teacher_group_explain(p_assignment uuid, p_question uuid) returns json
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.owns_assignment(p_assignment) then raise exception 'NOT_TEACHER'; end if;
  if not exists (select 1 from public.questions where id = p_question and assignment_id = p_assignment) then
    raise exception 'NO_QUESTION';
  end if;

  -- 학생 화면에 "선생님이 앞에서 설명해요"를 띄우는 기록
  insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
  select st.assignment_id, p_question, st.id, st.student_no, 'help_group'
  from public.seats st
  where st.assignment_id = p_assignment and public._help_on(st.id, p_question);
  get diagnostics n = row_count;

  -- 그 학생들의 도움 요청은 정리
  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, answer)
  select st.assignment_id, p_question, st.id, st.student_no, 'help_off', 'group'
  from public.seats st
  where st.assignment_id = p_assignment and public._help_on(st.id, p_question);

  return json_build_object('count', n);
end $$;

-- ---------- 과제 만들기: 힌트 추가 ----------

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

    insert into public.questions (assignment_id, position, type, numeric_input, has_hint)
    values (a_id, pos, t, coalesce((q ->> 'numeric_input')::boolean, false), h is not null)
    returning id into q_id;

    insert into public.answer_keys (question_id, assignment_id, choice, accepted, model_answer, rubric, explanation, prompt, explanation_image, hint)
    values (q_id, a_id, (q ->> 'choice')::int,
            coalesce(array(select jsonb_array_elements_text(coalesce(q -> 'accepted', '[]'::jsonb))), '{}'),
            nullif(trim(q ->> 'model_answer'), ''), nullif(trim(q ->> 'rubric'), ''), nullif(trim(q ->> 'explanation'), ''),
            nullif(trim(q ->> 'prompt'), ''), nullif(trim(q ->> 'explanation_image'), ''), h);
  end loop;
  return a_id;
end $$;

-- ---------- 함수 실행 권한 ----------

revoke execute on function
  public.get_hint(uuid, uuid), public.help_queue(uuid),
  public.teacher_help(uuid, int, uuid, text), public.teacher_group_explain(uuid, uuid)
from public, anon;

grant execute on function
  public.get_hint(uuid, uuid),
  public.help_queue(uuid),
  public.teacher_help(uuid, int, uuid, text),
  public.teacher_group_explain(uuid, uuid)
to authenticated;
