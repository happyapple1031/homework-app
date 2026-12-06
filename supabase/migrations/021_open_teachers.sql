-- 021: 정한 시간 동안만 "구글 로그인만 하면 누구나 교사" (시연·체험용)
-- 관리자가 교사 관리에서 [3시간 열기]처럼 누르면, 그 시간 동안은 허용 목록에 없어도 교사 화면을 쓸 수 있어요.
-- 시간이 지나면 저절로 닫혀요. 그 사이에 만든 반·과제는 남고, 닫힌 뒤에는 허용 목록에 있는 선생님만 들어와요.
-- 선생님마다 자기 반 기록만 보이는 규칙(RLS)은 그대로예요.
-- 여러 번 실행해도 괜찮아요. 020 다음에 실행해요.

create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  teacher_open_until timestamptz
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
alter table public.app_settings enable row level security;
-- 표는 직접 읽고 쓰지 못하게 하고, 아래 함수로만 다뤄요
revoke all on public.app_settings from public, anon, authenticated;

-- 교사인지: 허용 목록에 있거나, 지금 "누구나 들어오기"가 열려 있으면 (익명 로그인·메일 없는 계정은 안 돼요)
create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and coalesce(auth.jwt() ->> 'email', '') <> ''
     and (
       exists (select 1 from public.teachers t
               where lower(t.email) = lower(auth.jwt() ->> 'email'))
       or exists (select 1 from public.app_settings s
                  where s.id = 1 and s.teacher_open_until > now())
     );
$$;

-- 지금 열려 있으면 닫히는 시각, 아니면 null
create or replace function public.teacher_open_until() returns timestamptz
language sql stable security definer set search_path = public as $$
  select teacher_open_until from public.app_settings
  where id = 1 and teacher_open_until > now();
$$;

-- 관리자: p_hours시간 동안 열기 (1~12시간)
create or replace function public.open_teachers(p_hours int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare u timestamptz;
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 12 then raise exception 'BAD_HOURS'; end if;
  update public.app_settings
     set teacher_open_until = now() + make_interval(hours => p_hours)
   where id = 1
  returning teacher_open_until into u;
  return u;
end $$;

-- 관리자: 지금 닫기
create or replace function public.close_teachers() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN'; end if;
  update public.app_settings set teacher_open_until = null where id = 1;
end $$;

revoke execute on function public.teacher_open_until(), public.open_teachers(int), public.close_teachers()
  from public, anon, authenticated;
grant execute on function public.teacher_open_until(), public.open_teachers(int), public.close_teachers()
  to authenticated;

notify pgrst, 'reload schema';
