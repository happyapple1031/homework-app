-- =====================================================================
-- 과제 진행 현황 앱 · 과제마다 과목 (2026-11-30)
-- SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. (여러 번 실행해도 괜찮아요)
--
-- assignments.subject: "수학", "국어", "도덕"처럼 짧은 과목 이름. 없어도 돼요(null).
-- 과제를 만든 뒤 앱이 바로 과목을 적어요(교사는 자기 과제를 고칠 수 있어요).
-- 학생 번호 고르기 화면(get_room)에도 과목을 같이 보내요.
-- =====================================================================

alter table public.assignments add column if not exists subject text;
alter table public.assignments drop constraint if exists assignments_subject_len;
alter table public.assignments add constraint assignments_subject_len check (subject is null or char_length(subject) between 1 and 10);

create or replace function public.get_room(p_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare a record; taken int[];
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select x.id, x.title, x.subject, x.is_open, c.student_count into a
  from public.assignments x join public.classes c on c.id = x.class_id
  where x.room_code = p_code;
  if not found then raise exception 'NO_ROOM'; end if;
  select coalesce(array_agg(student_no), '{}') into taken
  from public.seats where assignment_id = a.id and user_id is not null and user_id <> auth.uid();
  return json_build_object('title', a.title, 'subject', a.subject, 'is_open', a.is_open, 'student_count', a.student_count, 'taken', taken);
end $$;
