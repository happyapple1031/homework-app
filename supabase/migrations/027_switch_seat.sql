-- 027: 학생이 태블릿에서 번호 바꾸기 (2026-12-23)
--   32번이 답을 낸 태블릿에 7번이 앉아야 할 때, 선생님이 [자리 풀기]를 누르지 않아도 학생 화면에서 바꿔요.
--   규칙
--     · 연습 과제이고, 과제가 열려 있을 때만 (시험은 친구 답이 보일 수 있어서 선생님이 풀어 줘요)
--     · 들어갈 번호가 다른 태블릿에서 사용 중이면 못 바꿔요 (TAKEN)
--     · 쓰던 번호의 기록은 그대로 남고, 자리만 비어서 다른 태블릿에서 이어서 풀 수 있어요
--   014·020 까지 실행돼 있어야 해요. 여러 번 실행해도 괜찮아요.

create or replace function public.switch_seat(p_code text, p_no int) returns json
language plpgsql security definer set search_path = public as $$
declare a public.assignments;
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select * into a from public.assignments where room_code = p_code;
  if not found then raise exception 'NO_ROOM'; end if;
  if not a.is_open then raise exception 'CLOSED'; end if;
  if a.mode = 'exam' then raise exception 'EXAM_SEAT'; end if;

  -- 쓰던 자리를 비우고 새 번호로 들어가요. 새 번호로 못 들어가면(TAKEN 등) 비운 것도 저절로 되돌아가요
  update public.seats set user_id = null
  where assignment_id = a.id and user_id = auth.uid() and student_no <> p_no;
  return public.join_seat(p_code, p_no);
end $$;

revoke execute on function public.switch_seat(text, int) from public, anon;
grant execute on function public.switch_seat(text, int) to authenticated;

-- 앱이 새 함수를 바로 알아보게
notify pgrst, 'reload schema';
