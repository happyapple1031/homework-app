-- 028: "선 잇기" 문제를 학생 화면에서 손가락으로 선을 그어 풀게
-- 예: 874-541 · 593-242 를 351 · 333 과 이어 보세요
-- questions.matching: {"left": ["874-541", "593-242"], "right": ["351", "333"]} (학생에게 보이는 차례 그대로)
--   문제 형식은 단답형 그대로이고, 학생 앱이 왼쪽 카드마다 이은 오른쪽 카드의 순서를 붙여 보내요 ("21").
--   정답("21")은 answer_keys.accepted 에만 있어서 학생 쪽에는 가지 않아요. 채점 함수는 바꿀 것이 없어요.
-- 024 까지 실행한 뒤에 SQL Editor 에 붙여 넣고 [Run] 하면 돼요. 여러 번 실행해도 괜찮아요.

alter table public.questions add column if not exists matching jsonb;

-- 내 기록·학생별 기록에서도 "874-541→333"처럼 보이게 matching 을 함께 돌려줘요 (나머지는 024 와 같아요)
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
      'multi_choice', q.multi_choice, 'matching', q.matching, 'prompt_text', q.prompt_text,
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

notify pgrst, 'reload schema';
