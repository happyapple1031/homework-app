-- =====================================================================
-- 과제 진행 현황 앱 · 서술형 사진 제출 횟수 제한
-- 002_essay.sql 을 실행한 뒤에 SQL Editor 에 붙여 넣고 [Run] 하면 돼요.
-- 한 문제에 사진을 너무 많이 내면(10장) 막아요. 사진마다 Gemini 채점 비용이 들어서예요.
-- =====================================================================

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
  if (select count(*) from public.events
      where seat_id = s.id and question_id = q.id and kind = 'photo') >= 10 then
    raise exception 'TOO_MANY_PHOTOS';
  end if;

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, photo_path)
  values (s.assignment_id, q.id, s.id, s.student_no, 'photo', p_path)
  returning id into eid;
  return json_build_object('event_id', eid);
end $$;
