-- =====================================================================
-- 과제 진행 현황 앱 · 앱 안에서 교사 넣고 빼기 + 등록 요청 허용 (관리자만)
-- SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. (여러 번 실행해도 괜찮아요)
--
-- 관리자(is_admin)만 교사 홈 화면에서 [👩‍🏫 교사 관리] 칸이 보여요.
-- 등록되지 않은 선생님은 로그인 화면에서 [교사 등록 요청]을 보내고, 관리자가 [허용]해요.
-- 관리자는 앱에서 빠지지 않아요 (실수로 아무도 못 들어오는 일을 막으려고).
-- =====================================================================

alter table public.teachers add column if not exists is_admin boolean not null default false;

-- 처음 관리자: 이 앱을 만든 선생님 계정
-- 새로 설치할 때는 아래 'admin@example.com'을 관리자 선생님의 구글 메일로 바꿔서 실행해요.
update public.teachers set is_admin = true where lower(email) = lower('admin@example.com');

-- 지금 로그인한 사람이 관리자인지
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_teacher()
     and exists (select 1 from public.teachers t
                 where lower(t.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and t.is_admin);
$$;

-- 교사 목록 (관리자만)
create or replace function public.list_teachers() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  return (select coalesce(json_agg(json_build_object('email', email, 'is_admin', is_admin, 'created_at', created_at)
                                   order by is_admin desc, created_at), '[]'::json)
          from public.teachers);
end $$;

-- 교사 넣기 (관리자만)
create or replace function public.add_teacher(p_email text) returns json
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(e) > 200 then raise exception 'BAD_EMAIL'; end if;
  if exists (select 1 from public.teachers where lower(email) = e) then raise exception 'ALREADY_TEACHER'; end if;
  insert into public.teachers (email) values (e);
  return json_build_object('ok', true);
end $$;

-- 교사 빼기 (관리자만, 관리자는 못 뺌). 그 교사가 만든 반·과제·기록은 그대로 남아요
create or replace function public.remove_teacher(p_email text) returns json
language plpgsql security definer set search_path = public as $$
declare t public.teachers;
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  select * into t from public.teachers where lower(email) = lower(trim(coalesce(p_email, '')));
  if not found then raise exception 'NO_TEACHER'; end if;
  if t.is_admin then raise exception 'IS_ADMIN'; end if;
  delete from public.teachers where email = t.email;
  return json_build_object('ok', true);
end $$;

-- ---------- 등록 요청 → 관리자 허용 ----------
-- 등록되지 않은 구글 계정으로 들어온 선생님이 [교사 등록 요청]을 누르면 여기 쌓이고,
-- 관리자가 [교사 관리]에서 [허용]하면 teachers 에 들어가요.

create table if not exists public.teacher_requests (
  email text primary key,
  note text check (char_length(note) <= 100),   -- 예: "3학년 1반 김OO" (선택)
  requested_at timestamptz not null default now()
);
alter table public.teacher_requests enable row level security;   -- 정책 없음 = 함수로만 읽고 씀
revoke all on public.teacher_requests from anon, authenticated;

-- 내 요청 상태: 'teacher' | 'pending' | 'none'
create or replace function public.my_teacher_request() returns text
language sql stable security definer set search_path = public as $$
  select case
    when public.is_teacher() then 'teacher'
    when exists (select 1 from public.teacher_requests r
                 where lower(r.email) = lower(coalesce(auth.jwt() ->> 'email', ''))) then 'pending'
    else 'none' end;
$$;

-- 등록 요청 보내기 (구글로 로그인한 사람만, 익명 학생 계정은 안 됨)
create or replace function public.request_teacher(p_note text) returns json
language plpgsql security definer set search_path = public as $$
declare e text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) or e = '' then raise exception 'NO_AUTH'; end if;
  if public.is_teacher() then return json_build_object('ok', true, 'already', true); end if;
  insert into public.teacher_requests (email, note) values (e, nullif(left(trim(coalesce(p_note, '')), 100), ''))
  on conflict (email) do update set note = excluded.note, requested_at = now();
  return json_build_object('ok', true);
end $$;

-- 요청 목록 (관리자만)
create or replace function public.list_teacher_requests() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  return (select coalesce(json_agg(json_build_object('email', email, 'note', note, 'requested_at', requested_at)
                                   order by requested_at), '[]'::json)
          from public.teacher_requests);
end $$;

-- 허용 / 거절 (관리자만)
create or replace function public.answer_teacher_request(p_email text, p_allow boolean) returns json
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  if not exists (select 1 from public.teacher_requests where lower(email) = e) then raise exception 'NO_REQUEST'; end if;
  if p_allow then
    insert into public.teachers (email) values (e) on conflict (email) do nothing;
  end if;
  delete from public.teacher_requests where lower(email) = e;
  return json_build_object('ok', true);
end $$;

-- 직접 넣은 교사는 요청 목록에서도 정리
create or replace function public._clear_request_on_teacher() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.teacher_requests where lower(email) = lower(new.email);
  return new;
end $$;
drop trigger if exists teachers_clear_request on public.teachers;
create trigger teachers_clear_request after insert on public.teachers
  for each row execute function public._clear_request_on_teacher();

-- ---------- 함수 실행 권한 ----------

revoke execute on function
  public.is_admin(), public.list_teachers(), public.add_teacher(text), public.remove_teacher(text),
  public.my_teacher_request(), public.request_teacher(text), public.list_teacher_requests(),
  public.answer_teacher_request(text, boolean), public._clear_request_on_teacher()
from public, anon, authenticated;
grant execute on function
  public.is_admin(), public.list_teachers(), public.add_teacher(text), public.remove_teacher(text),
  public.my_teacher_request(), public.request_teacher(text), public.list_teacher_requests(),
  public.answer_teacher_request(text, boolean)
to authenticated;
