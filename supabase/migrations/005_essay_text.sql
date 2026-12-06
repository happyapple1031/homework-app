-- =====================================================================
-- 과제 진행 현황 앱 · 서술형을 타자로 내기
-- 004_service_role.sql 을 실행한 뒤에 SQL Editor 에 붙여 넣고 [Run] 하면 돼요.
--
-- 서술형 제출은 모두 events.kind = 'photo' 로 남겨요 (사진·화면 손글씨·타자 공통).
--   - 사진/손글씨: photo_path = 저장소의 jpg 경로, answer = null
--   - 타자:        photo_path = '…/text-시각' (저장소에 파일 없음, 제출을 구별하는 열쇠), answer = 쓴 글
-- AI 채점(ai_grade)과 교사 확정(teacher_verdict)은 photo_path 로 어느 제출인지 찾아요.
-- =====================================================================

create or replace function public.submit_essay_text(p_seat uuid, p_question uuid, p_text text) returns json
language plpgsql security definer set search_path = public as $$
declare s public.seats; q public.questions; v_open boolean; eid bigint; v_path text;
begin
  s := public._my_seat(p_seat);
  select is_open into v_open from public.assignments where id = s.assignment_id;
  if not v_open then raise exception 'CLOSED'; end if;
  if s.finished_at is not null then raise exception 'FINISHED'; end if;
  select * into q from public.questions where id = p_question and assignment_id = s.assignment_id;
  if not found then raise exception 'NO_QUESTION'; end if;
  if q.type <> 'essay' then raise exception 'BAD_TYPE'; end if;
  if public._solved(s.id, q.id) then raise exception 'LOCKED'; end if;
  if public.norm(p_text) = '' then raise exception 'EMPTY'; end if;
  if char_length(p_text) > 1000 then raise exception 'TOO_LONG'; end if;
  if (select count(*) from public.events
      where seat_id = s.id and question_id = q.id and kind = 'photo') >= 10 then
    raise exception 'TOO_MANY_PHOTOS';
  end if;

  v_path := s.assignment_id::text || '/' || s.id::text || '/' || q.id::text
            || '/text-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text;

  insert into public.events (assignment_id, question_id, seat_id, student_no, kind, photo_path, answer)
  values (s.assignment_id, q.id, s.id, s.student_no, 'photo', v_path, trim(p_text))
  returning id into eid;
  return json_build_object('event_id', eid);
end $$;

revoke execute on function public.submit_essay_text(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.submit_essay_text(uuid, uuid, text) to authenticated;
