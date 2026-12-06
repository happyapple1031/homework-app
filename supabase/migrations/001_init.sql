-- =====================================================================
-- 과제 진행 현황 앱 · 1단계: 표, 보안 규칙(RLS), 채점 함수
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- =====================================================================

-- ---------- 표 ----------

-- 교사 허용 목록 (여기 등록된 구글 이메일만 교사)
create table public.teachers (
  email text primary key,
  created_at timestamptz not null default now()
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 50),
  student_count int not null check (student_count between 1 and 40),
  created_at timestamptz not null default now()
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 100),
  room_code text not null unique,
  is_open boolean not null default true,
  created_at timestamptz not null default now()
);

-- 문제 (학생도 읽음: 정답은 여기 없음)
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  position int not null,
  type text not null check (type in ('choice', 'short', 'essay')),
  numeric_input boolean not null default false,
  unique (assignment_id, position)
);

-- 정답·해설 (교사만 읽음)
create table public.answer_keys (
  question_id uuid primary key references public.questions(id) on delete cascade,
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  choice int check (choice between 1 and 5),
  accepted text[] not null default '{}',
  model_answer text,
  rubric text,
  explanation text
);

-- 학생 자리: "이 과제의 N번" ↔ 익명 계정
create table public.seats (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_no int not null,
  user_id uuid references auth.users(id) on delete set null,
  joined_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (assignment_id, student_no)
);
create index seats_user_idx on public.seats (user_id);

-- 기록 로그: 입력할 때마다 한 줄
create table public.events (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  question_id uuid references public.questions(id) on delete cascade,
  seat_id uuid not null references public.seats(id) on delete cascade,
  student_no int not null,
  kind text not null check (kind in ('answer', 'help_on', 'help_off', 'photo', 'ai_grade', 'teacher_verdict', 'finished')),
  answer text,
  is_correct boolean,
  photo_path text,
  ai_result jsonb,
  verdict text check (verdict in ('o', 'partial', 'x')),
  created_at timestamptz not null default now()
);
create index events_assignment_idx on public.events (assignment_id, id);
create index events_seat_idx on public.events (seat_id, question_id);

-- ---------- 보안 규칙에 쓰는 도우미 함수 ----------

create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and exists (select 1 from public.teachers t
                 where lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

create or replace function public.owns_assignment(a uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_teacher()
     and exists (select 1 from public.assignments where id = a and teacher_id = auth.uid());
$$;

create or replace function public.in_my_seat(a uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.seats where assignment_id = a and user_id = auth.uid());
$$;

-- ---------- 보안 규칙 (RLS) ----------

alter table public.teachers    enable row level security;
alter table public.classes     enable row level security;
alter table public.assignments enable row level security;
alter table public.questions   enable row level security;
alter table public.answer_keys enable row level security;
alter table public.seats       enable row level security;
alter table public.events      enable row level security;

-- teachers: 정책 없음 = 앱에서는 아무도 직접 못 읽음 (is_teacher 함수만 확인)

create policy "교사: 내 반" on public.classes for all to authenticated
  using (teacher_id = auth.uid() and public.is_teacher())
  with check (teacher_id = auth.uid() and public.is_teacher());

create policy "교사: 내 과제" on public.assignments for all to authenticated
  using (teacher_id = auth.uid() and public.is_teacher())
  with check (teacher_id = auth.uid() and public.is_teacher());
create policy "학생: 내 자리의 과제" on public.assignments for select to authenticated
  using (public.in_my_seat(id));

create policy "교사: 내 과제의 문제" on public.questions for all to authenticated
  using (public.owns_assignment(assignment_id))
  with check (public.owns_assignment(assignment_id));
create policy "학생: 내 자리의 문제" on public.questions for select to authenticated
  using (public.in_my_seat(assignment_id));

create policy "교사: 정답" on public.answer_keys for all to authenticated
  using (public.owns_assignment(assignment_id))
  with check (public.owns_assignment(assignment_id));

create policy "교사: 자리 보기" on public.seats for select to authenticated
  using (public.owns_assignment(assignment_id));
create policy "교사: 자리 풀기" on public.seats for update to authenticated
  using (public.owns_assignment(assignment_id))
  with check (public.owns_assignment(assignment_id));
create policy "학생: 내 자리" on public.seats for select to authenticated
  using (user_id = auth.uid());

create policy "교사: 기록 보기" on public.events for select to authenticated
  using (public.owns_assignment(assignment_id));
create policy "학생: 내 기록" on public.events for select to authenticated
  using (exists (select 1 from public.seats s where s.id = seat_id and s.user_id = auth.uid()));
-- events 쓰기는 아래 함수들로만 (직접 insert 정책 없음)

-- ---------- 표 접근 권한 ----------

revoke all on all tables in schema public from anon;
revoke all on public.teachers from authenticated;
grant select, insert, update, delete on public.classes, public.assignments, public.questions, public.answer_keys to authenticated;
grant select, update on public.seats to authenticated;
grant select on public.events to authenticated;

-- ---------- 내부 함수 ----------

create or replace function public.norm(t text) returns text
language sql immutable as $$
  select lower(regexp_replace(coalesce(t, ''), '\s+', '', 'g'));
$$;

create or replace function public.gen_room_code() returns text
language plpgsql volatile set search_path = public as $$
declare c text; tries int := 0;
begin
  loop
    c := lpad(floor(random() * 10000)::int::text, 4, '0');
    exit when not exists (select 1 from public.assignments where room_code = c);
    tries := tries + 1;
    if tries > 300 then raise exception 'NO_CODE'; end if;
  end loop;
  return c;
end $$;

create or replace function public._my_seat(p_seat uuid) returns public.seats
language plpgsql stable security definer set search_path = public as $$
declare s public.seats;
begin
  select * into s from public.seats where id = p_seat and user_id = auth.uid();
  if not found then raise exception 'NO_SEAT'; end if;
  return s;
end $$;

create or replace function public._help_on(p_seat uuid, p_q uuid) returns boolean
language sql stable set search_path = public as $$
  select coalesce((select kind = 'help_on' from public.events
                   where seat_id = p_seat and question_id = p_q and kind in ('help_on', 'help_off')
                   order by id desc limit 1), false);
$$;

create or replace function public._solved(p_seat uuid, p_q uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from public.events
                 where seat_id = p_seat and question_id = p_q and kind = 'answer' and is_correct);
$$;

-- ---------- 교사: 과제 만들기 ----------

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

    insert into public.questions (assignment_id, position, type, numeric_input)
    values (a_id, pos, t, coalesce((q ->> 'numeric_input')::boolean, false))
    returning id into q_id;

    insert into public.answer_keys (question_id, assignment_id, choice, accepted, model_answer, rubric, explanation)
    values (q_id, a_id, (q ->> 'choice')::int,
            coalesce(array(select jsonb_array_elements_text(coalesce(q -> 'accepted', '[]'::jsonb))), '{}'),
            nullif(trim(q ->> 'model_answer'), ''), nullif(trim(q ->> 'rubric'), ''), nullif(trim(q ->> 'explanation'), ''));
  end loop;
  return a_id;
end $$;

-- ---------- 학생: 방 확인 ----------

create or replace function public.get_room(p_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare a record; taken int[];
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select x.id, x.title, x.is_open, c.student_count into a
  from public.assignments x join public.classes c on c.id = x.class_id
  where x.room_code = p_code;
  if not found then raise exception 'NO_ROOM'; end if;
  select coalesce(array_agg(student_no), '{}') into taken
  from public.seats where assignment_id = a.id and user_id is not null and user_id <> auth.uid();
  return json_build_object('title', a.title, 'is_open', a.is_open, 'student_count', a.student_count, 'taken', taken);
end $$;

-- ---------- 학생: 자리 잡기 ----------

create or replace function public.join_seat(p_code text, p_no int) returns json
language plpgsql security definer set search_path = public as $$
declare a record; s public.seats; s_found boolean; other public.seats; sid uuid;
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select x.id, x.is_open, c.student_count into a
  from public.assignments x join public.classes c on c.id = x.class_id
  where x.room_code = p_code;
  if not found then raise exception 'NO_ROOM'; end if;
  if p_no < 1 or p_no > a.student_count then raise exception 'BAD_NO'; end if;

  select * into s from public.seats where assignment_id = a.id and student_no = p_no for update;
  s_found := found;

  -- 이미 내 자리면 그대로 (마감 후에도 결과 보기 가능)
  if s_found and s.user_id = auth.uid() then
    return json_build_object('seat_id', s.id, 'assignment_id', a.id);
  end if;
  if not a.is_open then raise exception 'CLOSED'; end if;
  if s_found and s.user_id is not null then raise exception 'TAKEN'; end if;

  -- 이 태블릿이 다른 번호를 잡고 있으면: 기록이 없을 때만 옮겨 줌
  select * into other from public.seats where assignment_id = a.id and user_id = auth.uid();
  if found then
    if exists (select 1 from public.events where seat_id = other.id) then
      raise exception 'ALREADY_SEATED:%', other.student_no;
    end if;
    delete from public.seats where id = other.id;
  end if;

  if s_found then
    -- 교사가 풀어 준 자리: 기록은 그대로, 새 태블릿이 이어받음
    update public.seats set user_id = auth.uid(), joined_at = now() where id = s.id returning id into sid;
  else
    begin
      insert into public.seats (assignment_id, student_no, user_id) values (a.id, p_no, auth.uid()) returning id into sid;
    exception when unique_violation then
      raise exception 'TAKEN';
    end;
  end if;
  return json_build_object('seat_id', sid, 'assignment_id', a.id);
end $$;

-- ---------- 학생: 답 내기 (서버에서 채점) ----------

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
    ok := exists (select 1 from unnest(k.accepted) acc where public.norm(acc) = public.norm(p_answer));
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

-- ---------- 학생: 도움 버튼 (누르면 요청, 다시 누르면 취소) ----------

create or replace function public.toggle_help(p_seat uuid, p_question uuid) returns json
language plpgsql security definer set search_path = public as $$
declare s public.seats; v_open boolean; now_on boolean;
begin
  s := public._my_seat(p_seat);
  select is_open into v_open from public.assignments where id = s.assignment_id;
  if not v_open then raise exception 'CLOSED'; end if;
  if s.finished_at is not null then raise exception 'FINISHED'; end if;
  if not exists (select 1 from public.questions where id = p_question and assignment_id = s.assignment_id) then
    raise exception 'NO_QUESTION';
  end if;
  if public._solved(s.id, p_question) then raise exception 'LOCKED'; end if;

  now_on := not public._help_on(s.id, p_question);
  insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
  values (s.assignment_id, p_question, s.id, s.student_no, case when now_on then 'help_on' else 'help_off' end);
  return json_build_object('help', now_on);
end $$;

-- ---------- 학생: 다 풀었어요 ----------

create or replace function public.finish_assignment(p_seat uuid) returns json
language plpgsql security definer set search_path = public as $$
declare s public.seats; v_open boolean;
begin
  s := public._my_seat(p_seat);
  if s.finished_at is not null then return json_build_object('ok', true); end if;
  select is_open into v_open from public.assignments where id = s.assignment_id;
  if not v_open then raise exception 'CLOSED'; end if;

  -- 모든 문제에 한 번 이상 답을 냈는지 (서술형은 사진 제출)
  if exists (
    select 1 from public.questions q
    where q.assignment_id = s.assignment_id
      and not exists (select 1 from public.events e
                      where e.seat_id = s.id and e.question_id = q.id and e.kind in ('answer', 'photo'))
  ) then
    raise exception 'NOT_DONE';
  end if;

  -- 켜져 있던 도움 요청은 정리
  insert into public.events (assignment_id, question_id, seat_id, student_no, kind)
  select s.assignment_id, q.id, s.id, s.student_no, 'help_off'
  from public.questions q
  where q.assignment_id = s.assignment_id and public._help_on(s.id, q.id);

  update public.seats set finished_at = now() where id = s.id;
  insert into public.events (assignment_id, seat_id, student_no, kind)
  values (s.assignment_id, s.id, s.student_no, 'finished');
  return json_build_object('ok', true);
end $$;

-- ---------- 학생: 정답·해설 보기 (다 풀었거나 마감된 뒤에만) ----------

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
             'model_answer', k.model_answer, 'explanation', k.explanation) order by q.position), '[]'::json)
    from public.questions q join public.answer_keys k on k.question_id = q.id
    where q.assignment_id = s.assignment_id
  );
end $$;

-- ---------- 함수 실행 권한 ----------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.is_teacher(),
  public.owns_assignment(uuid),
  public.in_my_seat(uuid),
  public.create_assignment(uuid, text, jsonb),
  public.get_room(text),
  public.join_seat(text, int),
  public.submit_answer(uuid, uuid, text),
  public.toggle_help(uuid, uuid),
  public.finish_assignment(uuid),
  public.get_review(uuid)
to authenticated;

-- ---------- 실시간 갱신 ----------

alter publication supabase_realtime add table public.events, public.seats, public.assignments;
