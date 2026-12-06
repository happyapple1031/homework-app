-- =====================================================================
-- 과제 진행 현황 앱 · 연습 / 시험 (2026-11-30)
-- 013_subject.sql 을 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- (여러 번 실행해도 괜찮아요)
--
-- 시험 과제(assignments.mode = 'exam')에서는
--   - 학생이 답을 내도 맞고 틀림을 학생 쪽에 보내지 않아요.
--     events.is_correct 는 비워 두고, 채점 결과는 교사만 읽는 answer_marks 표에 따로 적어요.
--   - 서술형 교사 확정(teacher_verdict) 기록도 학생은 못 읽어요.
--   - 맞혀도 잠기지 않아요(답을 몇 번이든 고칠 수 있어요). 마지막 답으로 채점해요.
--   - 힌트를 받을 수 없어요.
--   - 정답·해설과 내 결과는 선생님이 마감한 뒤에만 볼 수 있어요.
--   - 학생 답이 하나라도 있으면 연습 ↔ 시험을 바꿀 수 없어요.
-- =====================================================================

-- ---------- 표 바꾸기 ----------

alter table public.assignments add column if not exists mode text not null default 'practice';
alter table public.assignments drop constraint if exists assignments_mode_check;
alter table public.assignments add constraint assignments_mode_check check (mode in ('practice', 'exam'));

-- 시험 채점 결과 (교사만 읽음)
create table if not exists public.answer_marks (
  event_id bigint primary key references public.events(id) on delete cascade,
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  is_correct boolean not null
);
create index if not exists answer_marks_assignment on public.answer_marks (assignment_id);
alter table public.answer_marks enable row level security;
drop policy if exists "교사: 시험 채점 보기" on public.answer_marks;
create policy "교사: 시험 채점 보기" on public.answer_marks for select to authenticated
  using (public.owns_assignment(assignment_id));
revoke all on public.answer_marks from anon;
grant select on public.answer_marks to authenticated;
grant select on public.answer_marks to service_role;

-- 시험 과제인지
create or replace function public._is_exam(a uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select mode = 'exam' from public.assignments where id = a), false);
$$;
grant execute on function public._is_exam(uuid) to authenticated;

-- 학생 답이 생긴 뒤에는 연습 ↔ 시험을 못 바꿔요 (이미 학생에게 간 채점 결과가 섞이지 않게)
create or replace function public._lock_mode() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.mode is distinct from old.mode
     and exists (select 1 from public.events where assignment_id = old.id and kind in ('answer', 'photo')) then
    raise exception 'MODE_LOCKED';
  end if;
  return new;
end $$;
drop trigger if exists assignments_lock_mode on public.assignments;
create trigger assignments_lock_mode before update of mode on public.assignments
  for each row execute function public._lock_mode();

-- ---------- 학생이 읽는 기록: 시험이면 교사 확정도 숨겨요 ----------

drop policy if exists "학생: 내 기록" on public.events;
create policy "학생: 내 기록" on public.events for select to authenticated
  using (kind <> 'ai_grade'
         and not (kind = 'teacher_verdict' and public._is_exam(assignment_id))
         and exists (select 1 from public.seats s where s.id = seat_id and s.user_id = auth.uid()));

-- ---------- 맞힘(잠금): 시험에서는 아무것도 잠그지 않아요 ----------

create or replace function public._solved(p_seat uuid, p_q uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from public.events
                 where seat_id = p_seat and question_id = p_q
                   and kind in ('answer', 'teacher_verdict') and is_correct)
     and not exists (select 1 from public.seats s join public.assignments a on a.id = s.assignment_id
                     where s.id = p_seat and a.mode = 'exam');
$$;

-- ---------- 학생: 답 내기 ----------

create or replace function public.submit_answer(p_seat uuid, p_question uuid, p_answer text) returns json
language plpgsql security definer set search_path = public as $$
declare s public.seats; q public.questions; k public.answer_keys; ok boolean; v_open boolean; eid bigint;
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

  -- 시험: 학생이 읽는 기록에는 결과를 남기지 않고, 교사만 읽는 표에 적어요
  if public._is_exam(s.assignment_id) then
    insert into public.events (assignment_id, question_id, seat_id, student_no, kind, answer, is_correct)
    values (s.assignment_id, q.id, s.id, s.student_no, 'answer', trim(p_answer), null)
    returning id into eid;
    insert into public.answer_marks (event_id, assignment_id, is_correct) values (eid, s.assignment_id, ok);
    return json_build_object('is_correct', null);
  end if;

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, answer, is_correct)
  values (s.assignment_id, q.id, s.id, s.student_no, 'answer', trim(p_answer), ok);

  -- 맞히면 도움 요청 자동 해제
  if ok and public._help_on(s.id, q.id) then
    insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
    values (s.assignment_id, q.id, s.id, s.student_no, 'help_off');
  end if;
  return json_build_object('is_correct', ok);
end $$;

-- ---------- 학생: 힌트 (시험에서는 안 돼요) ----------

create or replace function public.get_hint(p_seat uuid, p_question uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s public.seats; h text;
begin
  s := public._my_seat(p_seat);
  if public._is_exam(s.assignment_id) then raise exception 'EXAM'; end if;
  select k.hint into h
  from public.answer_keys k join public.questions q on q.id = k.question_id
  where k.question_id = p_question and q.assignment_id = s.assignment_id;
  if h is null or btrim(h) = '' then raise exception 'NO_HINT'; end if;
  insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
  values (s.assignment_id, p_question, s.id, s.student_no, 'hint');
  return h;
end $$;

-- ---------- 학생: 정답·해설 보기 ----------
-- 연습: 다 풀었거나 마감된 뒤. 시험: 마감된 뒤에만. 시험이면 내 마지막 결과도 같이 줘요.
create or replace function public.get_review(p_seat uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.seats; v_open boolean; v_exam boolean;
begin
  s := public._my_seat(p_seat);
  select is_open, mode = 'exam' into v_open, v_exam from public.assignments where id = s.assignment_id;
  if v_exam and v_open then raise exception 'NOT_CLOSED'; end if;
  if s.finished_at is null and v_open then raise exception 'NOT_FINISHED'; end if;
  return (
    select coalesce(json_agg(json_build_object(
             'question_id', q.id, 'choice', k.choice, 'accepted', k.accepted,
             'model_answer', k.model_answer, 'explanation', k.explanation,
             'explanation_image', k.explanation_image,
             'my_correct', case when v_exam then (
                select m.is_correct from public.events e join public.answer_marks m on m.event_id = e.id
                where e.seat_id = s.id and e.question_id = q.id and e.kind = 'answer'
                order by e.id desc limit 1) end,
             'my_verdict', case when v_exam then (
                select e.verdict from public.events e
                where e.seat_id = s.id and e.question_id = q.id and e.kind = 'teacher_verdict'
                order by e.id desc limit 1) end
           ) order by q.position), '[]'::json)
    from public.questions q join public.answer_keys k on k.question_id = q.id
    where q.assignment_id = s.assignment_id
  );
end $$;

-- ---------- 교사: 정답 고치기 (시험이면 answer_marks 를 다시 채점) ----------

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
