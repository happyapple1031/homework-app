-- 026: 📒 내 기록을 비밀 숫자 없이, 과제 화면에서 바로 열기 (2026-12-09)
--   선생님 의견: 학생이 카드·QR·비밀 숫자로 여는 건 3학년에게 어려워요 → 과제에 들어와 잡은 "내 자리"로 열어요.
--   규칙: 이 태블릿이 잡은 자리(_my_seat)여야 하고, 그 과제가 열려 있을 때만(수업 중, 선생님이 보고 있을 때).
--   보여 주는 것은 024 와 같아요: 이 반에서 같은 번호로 푼 과제들. 열린 시험은 결과를 숨겨요.
--   024 까지 실행돼 있어야 해요 (025 는 실행하지 않아도 돼요). 여러 번 실행해도 괜찮아요.

create or replace function public.my_record_seat(p_seat uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.seats; a public.assignments;
begin
  s := public._my_seat(p_seat);
  select * into a from public.assignments where id = s.assignment_id;
  if not a.is_open then raise exception 'CLOSED'; end if;
  return json_build_object('ok', true, 'class_name', (select name from public.classes where id = a.class_id), 'no', s.student_no,
                           'items', public._student_record(a.class_id, s.student_no, false));
end $$;

create or replace function public.my_record_review_seat(p_seat uuid, p_assignment uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.seats; a public.assignments;
begin
  s := public._my_seat(p_seat);
  select * into a from public.assignments where id = s.assignment_id;
  if not a.is_open then raise exception 'CLOSED'; end if;
  return public._student_review(a.class_id, s.student_no, p_assignment, false);
end $$;

revoke execute on function public.my_record_seat(uuid), public.my_record_review_seat(uuid, uuid) from public, anon;
grant execute on function public.my_record_seat(uuid), public.my_record_review_seat(uuid, uuid) to authenticated;
