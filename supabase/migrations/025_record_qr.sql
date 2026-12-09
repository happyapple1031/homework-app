-- 025: 📒 내 기록을 QR 카드로 바로 열기 (2026-12-09)
--   선생님이 인쇄한 카드의 QR = 반 + 번호 + 비밀 숫자. 학생이 태블릿 카메라로 찍으면 바로 열려요.
--   방 코드 대신 반(class_id)으로 찾는 함수를 더해요. 비밀 숫자 확인·잠금 규칙(5번 틀리면 10분)은 024와 같아요.
-- 024 까지 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. 여러 번 실행해도 괜찮아요.

-- ---------- 내부: 반으로 비밀 숫자 확인 (024 _check_pin 도 이걸 써요) ----------

create or replace function public._check_pin_class(p_class uuid, p_no int, p_pin text) returns json
language plpgsql security definer set search_path = public as $$
declare r public.student_pins;
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select * into r from public.student_pins where class_id = p_class and student_no = p_no for update;
  if not found then return json_build_object('ok', false, 'reason', 'no_pin'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return json_build_object('ok', false, 'reason', 'locked', 'wait_sec', ceil(extract(epoch from r.locked_until - now())));
  end if;
  if r.pin is distinct from coalesce(p_pin, '') then
    if r.fails + 1 >= 5 then
      update public.student_pins set fails = 0, locked_until = now() + interval '10 minutes' where class_id = p_class and student_no = p_no;
      return json_build_object('ok', false, 'reason', 'locked', 'wait_sec', 600);
    end if;
    update public.student_pins set fails = r.fails + 1, locked_until = null where class_id = p_class and student_no = p_no;
    return json_build_object('ok', false, 'reason', 'wrong', 'left', 5 - (r.fails + 1));
  end if;
  if r.fails > 0 or r.locked_until is not null then
    update public.student_pins set fails = 0, locked_until = null where class_id = p_class and student_no = p_no;
  end if;
  return null; -- 통과
end $$;
revoke execute on function public._check_pin_class(uuid, int, text) from public, anon, authenticated;

-- 024 의 방 코드 확인도 위 함수로 (규칙을 한 곳에만 둬요)
create or replace function public._check_pin(p_code text, p_no int, p_pin text, out o_class uuid, out o_fail json)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NO_AUTH'; end if;
  select class_id into o_class from public.assignments where room_code = p_code;
  if o_class is null then o_fail := json_build_object('ok', false, 'reason', 'no_room'); return; end if;
  o_fail := public._check_pin_class(o_class, p_no, p_pin);
end $$;
revoke execute on function public._check_pin(text, int, text) from public, anon, authenticated;

-- ---------- 학생: QR 카드로 내 기록 ----------

create or replace function public.my_record_class(p_class uuid, p_no int, p_pin text) returns json
language plpgsql security definer set search_path = public as $$
declare f json;
begin
  if not exists (select 1 from public.classes where id = p_class) then return json_build_object('ok', false, 'reason', 'no_room'); end if;
  f := public._check_pin_class(p_class, p_no, p_pin);
  if f is not null then return f; end if;
  return json_build_object('ok', true, 'class_name', (select name from public.classes where id = p_class), 'no', p_no,
                           'items', public._student_record(p_class, p_no, false));
end $$;

create or replace function public.my_record_review_class(p_class uuid, p_no int, p_pin text, p_assignment uuid) returns json
language plpgsql security definer set search_path = public as $$
declare f json;
begin
  if not exists (select 1 from public.classes where id = p_class) then return json_build_object('ok', false, 'reason', 'no_room'); end if;
  f := public._check_pin_class(p_class, p_no, p_pin);
  if f is not null then return f; end if;
  return json_build_object('ok', true, 'items', public._student_review(p_class, p_no, p_assignment, false));
end $$;

revoke execute on function public.my_record_class(uuid, int, text), public.my_record_review_class(uuid, int, text, uuid) from public, anon;
grant execute on function public.my_record_class(uuid, int, text), public.my_record_review_class(uuid, int, text, uuid) to authenticated;
