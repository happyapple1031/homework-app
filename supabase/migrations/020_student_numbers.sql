-- =====================================================================
-- 과제 진행 현황 앱 · 반마다 학생 번호 목록 (2026-12-02)
-- SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. (여러 번 실행해도 괜찮아요)
--
-- 번호가 1번부터 이어지지 않는 반 (예: 남학생 1~8번, 여학생 31~37번, 5번 전학)
--   classes.student_nos : 그 반의 번호 목록 (예: {1,2,3,4,6,7,8,31,...,37})
--   비어 있으면(예전에 만든 반) 예전처럼 1 ~ student_count 번이에요
--   student_count 는 번호 개수로 앱이 같이 맞춰 둬요
-- 학생 번호 고르기(get_room)와 자리 잡기(join_seat)가 이 목록을 따라요.
-- 이미 그 과제에 자리가 있는 번호(예: 전학 가서 목록에서 뺀 5번의 지난 기록)는 그대로 남아요.
-- =====================================================================

alter table public.classes add column if not exists student_nos int[];

alter table public.classes drop constraint if exists classes_student_nos_check;
alter table public.classes add constraint classes_student_nos_check check (
  student_nos is null
  or (cardinality(student_nos) between 1 and 40
      and 1 <= all (student_nos) and 99 >= all (student_nos))
);

-- 이 반의 번호 목록 (작은 번호부터)
create or replace function public.class_nos(p_class uuid) returns int[]
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select array_agg(distinct n order by n) from unnest(c.student_nos) n),
    array(select generate_series(1, c.student_count))
  )
  from public.classes c where c.id = p_class;
$$;
revoke execute on function public.class_nos(uuid) from public, anon, authenticated;

-- ---------- 학생: 방 정보 (번호 버튼 목록) ----------
-- student_nos = 반 번호 + 이 과제에 이미 자리가 있는 번호. student_count 는 예전 화면용으로 남겨요

create or replace function public.get_room(p_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare a record; taken int[]; nos int[];
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select x.id, x.title, x.subject, x.is_open, x.class_id, c.student_count into a
  from public.assignments x join public.classes c on c.id = x.class_id
  where x.room_code = p_code;
  if not found then raise exception 'NO_ROOM'; end if;
  select coalesce(array_agg(student_no), '{}') into taken
  from public.seats where assignment_id = a.id and user_id is not null and user_id <> auth.uid();
  select coalesce(array_agg(distinct n order by n), '{}') into nos
  from (select unnest(public.class_nos(a.class_id)) as n
        union select student_no from public.seats where assignment_id = a.id) t;
  return json_build_object('title', a.title, 'subject', a.subject, 'is_open', a.is_open,
                           'student_count', a.student_count, 'student_nos', nos, 'taken', taken);
end $$;

-- ---------- 학생: 자리 잡기 ----------
-- 바뀐 곳: 번호 확인을 "1 ~ 학생 수" 대신 "반 번호 목록에 있거나, 이 과제에 이미 있는 자리"로

create or replace function public.join_seat(p_code text, p_no int) returns json
language plpgsql security definer set search_path = public as $$
declare a record; s public.seats; s_found boolean; other public.seats; sid uuid;
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select x.id, x.is_open, x.class_id into a
  from public.assignments x
  where x.room_code = p_code;
  if not found then raise exception 'NO_ROOM'; end if;

  select * into s from public.seats where assignment_id = a.id and student_no = p_no for update;
  s_found := found;
  if not s_found and not (p_no = any (public.class_nos(a.class_id))) then raise exception 'BAD_NO'; end if;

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

revoke execute on function public.get_room(text), public.join_seat(text, int) from public, anon;
grant execute on function public.get_room(text), public.join_seat(text, int) to authenticated;

-- 앱이 새 칸을 바로 알아보게
notify pgrst, 'reload schema';
