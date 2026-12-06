-- =====================================================================
-- 과제 진행 현황 앱 · 2단계: 서술형(사진 제출, AI 1차 채점, 교사 확정), 해설 사진
-- 001_init.sql 을 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- =====================================================================

-- ---------- 표 바꾸기 ----------

alter table public.answer_keys
  add column if not exists prompt text,             -- 서술형 문제 내용 (AI 채점용, 선택)
  add column if not exists explanation_image text;  -- 해설 사진 경로 (explanations 버킷)

-- 학생은 AI 판정(ai_grade)을 볼 수 없어요. 교사가 확정한 뒤에만 결과가 보여요.
drop policy if exists "학생: 내 기록" on public.events;
create policy "학생: 내 기록" on public.events for select to authenticated
  using (kind <> 'ai_grade'
         and exists (select 1 from public.seats s where s.id = seat_id and s.user_id = auth.uid()));

-- 맞힘 = 객관식·단답형 정답 또는 교사가 ○로 확정
create or replace function public._solved(p_seat uuid, p_q uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from public.events
                 where seat_id = p_seat and question_id = p_q
                   and kind in ('answer', 'teacher_verdict') and is_correct);
$$;

-- ---------- 사진 저장소 ----------

-- 학생 답안 사진: 비공개
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('answer-photos', 'answer-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- 해설 사진: 다 푼 학생에게 보여 주려고 공개 (이름은 추측할 수 없는 무작위 글자)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('explanations', 'explanations', true, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

create or replace function public.photo_path_is_mine(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.seats s
                 where s.user_id = auth.uid()
                   and p like s.assignment_id::text || '/' || s.id::text || '/%');
$$;

create or replace function public.teacher_can_see_photo(p text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return public.owns_assignment(split_part(p, '/', 1)::uuid);
exception when others then
  return false;
end $$;

drop policy if exists "학생: 내 자리에 사진 올리기" on storage.objects;
create policy "학생: 내 자리에 사진 올리기" on storage.objects for insert to authenticated
  with check (bucket_id = 'answer-photos' and public.photo_path_is_mine(name));

drop policy if exists "교사: 학생 사진 보기" on storage.objects;
create policy "교사: 학생 사진 보기" on storage.objects for select to authenticated
  using (bucket_id = 'answer-photos' and public.teacher_can_see_photo(name));

drop policy if exists "교사: 해설 사진 올리기" on storage.objects;
create policy "교사: 해설 사진 올리기" on storage.objects for insert to authenticated
  with check (bucket_id = 'explanations' and public.is_teacher()
              and split_part(name, '/', 1) = auth.uid()::text);

-- ---------- 학생: 사진 제출 ----------

create or replace function public.submit_photo(p_seat uuid, p_question uuid, p_path text) returns json
language plpgsql security definer set search_path = public as $$
declare s public.seats; q public.questions; v_open boolean; eid bigint;
begin
  s := public._my_seat(p_seat);
  select is_open into v_open from public.assignments where id = s.assignment_id;
  if not v_open then raise exception 'CLOSED'; end if;
  if s.finished_at is not null then raise exception 'FINISHED'; end if;
  select * into q from public.questions where id = p_question and assignment_id = s.assignment_id;
  if not found then raise exception 'NO_QUESTION'; end if;
  if q.type <> 'essay' then raise exception 'BAD_TYPE'; end if;
  if public._solved(s.id, q.id) then raise exception 'LOCKED'; end if;
  if p_path not like s.assignment_id::text || '/' || s.id::text || '/' || q.id::text || '/%' then
    raise exception 'BAD_PATH';
  end if;

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, photo_path)
  values (s.assignment_id, q.id, s.id, s.student_no, 'photo', p_path)
  returning id into eid;
  return json_build_object('event_id', eid);
end $$;

-- ---------- 교사: 서술형 확정 (○ △ ×) ----------

create or replace function public.teacher_verdict(p_photo_event bigint, p_verdict text) returns json
language plpgsql security definer set search_path = public as $$
declare e public.events;
begin
  select * into e from public.events where id = p_photo_event and kind = 'photo';
  if not found then raise exception 'NO_EVENT'; end if;
  if not public.owns_assignment(e.assignment_id) then raise exception 'NOT_TEACHER'; end if;
  if p_verdict not in ('o', 'partial', 'x') then raise exception 'BAD_VERDICT'; end if;

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, verdict, is_correct, photo_path)
  values (e.assignment_id, e.question_id, e.seat_id, e.student_no, 'teacher_verdict', p_verdict, p_verdict = 'o', e.photo_path);

  if p_verdict = 'o' and public._help_on(e.seat_id, e.question_id) then
    insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
    values (e.assignment_id, e.question_id, e.seat_id, e.student_no, 'help_off');
  end if;
  return json_build_object('ok', true);
end $$;

-- ---------- 과제 만들기: 문제 내용·해설 사진 추가 ----------

create or replace function public.create_assignment(p_class uuid, p_title text, p_questions jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare a_id uuid; q jsonb; q_id uuid; pos int := 0; t text;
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
    if t = 'choice' and (q ->> 'choice') is null then raise exception 'BAD_QUESTION:%', pos; end if;
    if t = 'short' and coalesce(jsonb_array_length(q -> 'accepted'), 0) = 0 then raise exception 'BAD_QUESTION:%', pos; end if;
    if t = 'essay' and nullif(trim(q ->> 'model_answer'), '') is null then raise exception 'BAD_QUESTION:%', pos; end if;

    insert into public.questions (assignment_id, position, type, numeric_input)
    values (a_id, pos, t, coalesce((q ->> 'numeric_input')::boolean, false))
    returning id into q_id;

    insert into public.answer_keys (question_id, assignment_id, choice, accepted, model_answer, rubric, explanation, prompt, explanation_image)
    values (q_id, a_id, (q ->> 'choice')::int,
            coalesce(array(select jsonb_array_elements_text(coalesce(q -> 'accepted', '[]'::jsonb))), '{}'),
            nullif(trim(q ->> 'model_answer'), ''), nullif(trim(q ->> 'rubric'), ''), nullif(trim(q ->> 'explanation'), ''),
            nullif(trim(q ->> 'prompt'), ''), nullif(trim(q ->> 'explanation_image'), ''));
  end loop;
  return a_id;
end $$;

-- ---------- 해설 보기: 해설 사진 추가 ----------

create or replace function public.get_review(p_seat uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.seats; v_open boolean;
begin
  s := public._my_seat(p_seat);
  select is_open into v_open from public.assignments where id = s.assignment_id;
  if s.finished_at is null and v_open then raise exception 'NOT_FINISHED'; end if;
  return (
    select coalesce(json_agg(json_build_object(
             'question_id', q.id, 'choice', k.choice, 'accepted', k.accepted,
             'model_answer', k.model_answer, 'explanation', k.explanation,
             'explanation_image', k.explanation_image) order by q.position), '[]'::json)
    from public.questions q join public.answer_keys k on k.question_id = q.id
    where q.assignment_id = s.assignment_id
  );
end $$;

-- ---------- 함수 실행 권한 ----------

revoke execute on function
  public.photo_path_is_mine(text), public.teacher_can_see_photo(text),
  public.submit_photo(uuid, uuid, text), public.teacher_verdict(bigint, text),
  public._solved(uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.photo_path_is_mine(text),
  public.teacher_can_see_photo(text),
  public.submit_photo(uuid, uuid, text),
  public.teacher_verdict(bigint, text)
to authenticated;
