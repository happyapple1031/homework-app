-- 024: 학생별 기록 모아 보기 (2026-12-09)
--   ① 선생님: 반에서 번호를 누르면 그 학생이 푼 과제의 기록을 모두 봐요 (teacher_student_record)
--   ② 학생: 반 + 번호 + 비밀 숫자 4자리로 "내 기록"을 봐요 (my_record)
--      비밀 숫자는 선생님만 보고 만들어요(student_pins). 5번 틀리면 그 번호는 10분 동안 잠겨요.
--   학생에게는 지금 규칙 그대로: 열려 있는 시험 과제는 맞고 틀림을 숨기고,
--   정답·해설은 마감했거나(시험) 다 풀었거나 마감한(연습) 과제만 보여 줘요.
--   이름은 여전히 저장하지 않아요. AI에는 아무것도 보내지 않아요.
-- 023 까지 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. 여러 번 실행해도 괜찮아요.

-- ---------- 표: 비밀 숫자 (선생님만 읽음) ----------

create table if not exists public.student_pins (
  class_id uuid not null references public.classes(id) on delete cascade,
  student_no int not null check (student_no between 1 and 99),
  pin text not null check (pin ~ '^[0-9]{4}$'),
  fails int not null default 0,          -- 연달아 틀린 횟수
  locked_until timestamptz,              -- 이 시각까지 잠김
  updated_at timestamptz not null default now(),
  primary key (class_id, student_no)
);
alter table public.student_pins enable row level security;
drop policy if exists "교사: 내 반 비밀 숫자" on public.student_pins;
create policy "교사: 내 반 비밀 숫자" on public.student_pins for select to authenticated
  using (public.is_teacher() and exists (select 1 from public.classes c where c.id = class_id and c.teacher_id = auth.uid()));
revoke all on public.student_pins from anon, authenticated;
grant select on public.student_pins to authenticated; -- 쓰기는 아래 함수로만

-- 내 반인지 (교사)
create or replace function public._owns_class(p_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_teacher() and exists (select 1 from public.classes where id = p_class and teacher_id = auth.uid());
$$;
revoke execute on function public._owns_class(uuid) from public, anon, authenticated;

-- ---------- 교사: 비밀 숫자 만들기 ----------
-- p_nos 를 주면 그 번호들만 새로, 비워 두면 아직 없는 번호만 만들어요. 반의 비밀 숫자 목록을 돌려줘요

create or replace function public.teacher_make_pins(p_class uuid, p_nos int[] default null) returns json
language plpgsql security definer set search_path = public as $$
declare n int; v text; tries int;
begin
  if not public._owns_class(p_class) then raise exception 'NOT_TEACHER'; end if;
  for n in select unnest(coalesce(p_nos, public.class_nos(p_class))) loop
    continue when n < 1 or n > 99;
    continue when p_nos is null and exists (select 1 from public.student_pins where class_id = p_class and student_no = n);
    -- 같은 반 안에서는 서로 다른 숫자로 (헷갈리지 않게), 0000·1234 같은 쉬운 숫자는 빼요
    tries := 0;
    loop
      v := lpad(floor(random() * 10000)::int::text, 4, '0');
      tries := tries + 1;
      exit when tries > 30 or (
        v not in ('0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321')
        and not exists (select 1 from public.student_pins where class_id = p_class and pin = v and student_no <> n));
    end loop;
    insert into public.student_pins (class_id, student_no, pin) values (p_class, n, v)
    on conflict (class_id, student_no) do update set pin = excluded.pin, fails = 0, locked_until = null, updated_at = now();
  end loop;
  return (select coalesce(json_agg(json_build_object('no', student_no, 'pin', pin) order by student_no), '[]'::json)
          from public.student_pins where class_id = p_class);
end $$;

-- ---------- 내부: 한 학생의 과제별 기록 ----------
-- p_full = true(교사): 열려 있는 시험의 맞고 틀림까지 다 보여요

create or replace function public._student_record(p_class uuid, p_no int, p_full boolean) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(item order by created_at desc), '[]'::json)
  from (
    select a.created_at, json_build_object(
      'id', a.id, 'title', a.title, 'subject', a.subject, 'mode', a.mode, 'is_open', a.is_open,
      'created_at', a.created_at, 'joined_at', s.joined_at, 'finished_at', s.finished_at,
      'hidden', hid.v,
      'reviewable', p_full or not a.is_open or (a.mode <> 'exam' and s.finished_at is not null),
      'questions', (
        select coalesce(json_agg(json_build_object(
          'id', q.id, 'position', q.position, 'label', q.label, 'type', q.type, 'topic', q.topic,
          'answered', exists (select 1 from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind in ('answer', 'photo')),
          'tries', (select count(*) from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind = 'answer'),
          'first_ok', case when hid.v then null else fa.ok end,
          'solved', case when hid.v then null
                         when q.type = 'essay' then vd.verdict = 'o'
                         when a.mode = 'exam' then la.ok
                         else exists (select 1 from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind = 'answer' and e.is_correct) end,
          'verdict', case when hid.v then null else vd.verdict end,
          'hint', exists (select 1 from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind = 'hint'),
          'help', exists (select 1 from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind = 'help_on')
        ) order by q.position), '[]'::json)
        from public.questions q
        -- 처음 낸 답 · 마지막 답이 맞았는지 (시험은 answer_marks 에 따로 있어요)
        left join lateral (
          select coalesce(e.is_correct, m.is_correct) as ok from public.events e
          left join public.answer_marks m on m.event_id = e.id
          where e.seat_id = s.id and e.question_id = q.id and e.kind = 'answer' order by e.id asc limit 1
        ) fa on true
        left join lateral (
          select coalesce(e.is_correct, m.is_correct) as ok from public.events e
          left join public.answer_marks m on m.event_id = e.id
          where e.seat_id = s.id and e.question_id = q.id and e.kind = 'answer' order by e.id desc limit 1
        ) la on true
        left join lateral (
          select e.verdict from public.events e
          where e.seat_id = s.id and e.question_id = q.id and e.kind = 'teacher_verdict' order by e.id desc limit 1
        ) vd on true
        where q.assignment_id = a.id
      )
    ) as item
    from public.assignments a
    join public.seats s on s.assignment_id = a.id and s.student_no = p_no
    cross join lateral (select (not p_full and a.mode = 'exam' and a.is_open) as v) hid
    where a.class_id = p_class
  ) t;
$$;
revoke execute on function public._student_record(uuid, int, boolean) from public, anon, authenticated;

-- ---------- 내부: 한 과제의 내 답 · 정답 · 해설 ----------

create or replace function public._student_review(p_class uuid, p_no int, p_assignment uuid, p_full boolean) returns json
language plpgsql stable security definer set search_path = public as $$
declare a public.assignments; s public.seats;
begin
  select * into a from public.assignments where id = p_assignment and class_id = p_class;
  if not found then raise exception 'NO_ASSIGNMENT'; end if;
  select * into s from public.seats where assignment_id = a.id and student_no = p_no;
  if not found then raise exception 'NO_SEAT'; end if;
  if not p_full and a.is_open and (a.mode = 'exam' or s.finished_at is null) then raise exception 'NOT_CLOSED'; end if;
  return (
    select coalesce(json_agg(json_build_object(
      'question_id', q.id, 'position', q.position, 'label', q.label, 'type', q.type, 'topic', q.topic,
      'multi_choice', q.multi_choice, 'prompt_text', q.prompt_text,
      'my_answer', (select e.answer from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind in ('answer', 'photo') order by e.id desc limit 1),
      'my_kind', (select e.kind from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind in ('answer', 'photo') order by e.id desc limit 1),
      'my_correct', (select coalesce(e.is_correct, m.is_correct) from public.events e left join public.answer_marks m on m.event_id = e.id
                     where e.seat_id = s.id and e.question_id = q.id and e.kind = 'answer' order by e.id desc limit 1),
      'my_verdict', (select e.verdict from public.events e where e.seat_id = s.id and e.question_id = q.id and e.kind = 'teacher_verdict' order by e.id desc limit 1),
      'choice', k.choice, 'accepted', k.accepted, 'model_answer', k.model_answer,
      'explanation', k.explanation, 'explanation_image', k.explanation_image
    ) order by q.position), '[]'::json)
    from public.questions q join public.answer_keys k on k.question_id = q.id
    where q.assignment_id = a.id
  );
end $$;
revoke execute on function public._student_review(uuid, int, uuid, boolean) from public, anon, authenticated;

-- ---------- 교사: 학생별 기록 ----------

create or replace function public.teacher_student_record(p_class uuid, p_no int) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._owns_class(p_class) then raise exception 'NOT_TEACHER'; end if;
  return public._student_record(p_class, p_no, true);
end $$;

create or replace function public.teacher_student_review(p_class uuid, p_no int, p_assignment uuid) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._owns_class(p_class) then raise exception 'NOT_TEACHER'; end if;
  return public._student_review(p_class, p_no, p_assignment, true);
end $$;

-- ---------- 학생: 비밀 숫자 확인 ----------
-- 틀린 횟수를 남겨야 해서 오류(raise) 대신 결과로 알려요 (raise 하면 기록이 되돌려져요)
-- 돌려주는 값: null = 통과, 아니면 {"ok": false, "reason": "no_room|no_pin|locked|wrong", ...}

create or replace function public._check_pin(p_code text, p_no int, p_pin text, out o_class uuid, out o_fail json)
language plpgsql security definer set search_path = public as $$
declare r public.student_pins; left_tries int;
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select class_id into o_class from public.assignments where room_code = p_code;
  if o_class is null then o_fail := json_build_object('ok', false, 'reason', 'no_room'); return; end if;
  select * into r from public.student_pins where class_id = o_class and student_no = p_no for update;
  if not found then o_fail := json_build_object('ok', false, 'reason', 'no_pin'); return; end if;
  if r.locked_until is not null and r.locked_until > now() then
    o_fail := json_build_object('ok', false, 'reason', 'locked', 'wait_sec', ceil(extract(epoch from r.locked_until - now())));
    return;
  end if;
  if r.pin is distinct from coalesce(p_pin, '') then
    if r.fails + 1 >= 5 then
      update public.student_pins set fails = 0, locked_until = now() + interval '10 minutes' where class_id = o_class and student_no = p_no;
      o_fail := json_build_object('ok', false, 'reason', 'locked', 'wait_sec', 600);
    else
      update public.student_pins set fails = r.fails + 1, locked_until = null where class_id = o_class and student_no = p_no;
      left_tries := 5 - (r.fails + 1);
      o_fail := json_build_object('ok', false, 'reason', 'wrong', 'left', left_tries);
    end if;
    return;
  end if;
  if r.fails > 0 or r.locked_until is not null then
    update public.student_pins set fails = 0, locked_until = null where class_id = o_class and student_no = p_no;
  end if;
end $$;
revoke execute on function public._check_pin(text, int, text) from public, anon, authenticated;

-- ---------- 학생: 내 기록 ----------
-- p_code = 우리 반 과제의 방 코드(아무거나), p_no = 내 번호, p_pin = 비밀 숫자 4자리

create or replace function public.my_record(p_code text, p_no int, p_pin text) returns json
language plpgsql security definer set search_path = public as $$
declare c uuid; f json;
begin
  select o_class, o_fail into c, f from public._check_pin(p_code, p_no, p_pin);
  if f is not null then return f; end if;
  return json_build_object('ok', true, 'class_name', (select name from public.classes where id = c), 'no', p_no,
                           'items', public._student_record(c, p_no, false));
end $$;

create or replace function public.my_record_review(p_code text, p_no int, p_pin text, p_assignment uuid) returns json
language plpgsql security definer set search_path = public as $$
declare c uuid; f json;
begin
  select o_class, o_fail into c, f from public._check_pin(p_code, p_no, p_pin);
  if f is not null then return f; end if;
  return json_build_object('ok', true, 'items', public._student_review(c, p_no, p_assignment, false));
end $$;

-- ---------- 함수 권한 ----------

revoke execute on function public.teacher_make_pins(uuid, int[]), public.teacher_student_record(uuid, int),
  public.teacher_student_review(uuid, int, uuid), public.my_record(text, int, text),
  public.my_record_review(text, int, text, uuid) from public, anon;
grant execute on function public.teacher_make_pins(uuid, int[]), public.teacher_student_record(uuid, int),
  public.teacher_student_review(uuid, int, uuid), public.my_record(text, int, text),
  public.my_record_review(text, int, text, uuid) to authenticated;
