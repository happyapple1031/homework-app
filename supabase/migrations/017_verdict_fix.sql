-- 017: 서술형 확정 바꾸기 (016 다음에 실행)
--
-- 선생님이 서술형을 ○로 잘못 확정했다가 ×·△로 바꾸면, 학생이 다시 낼 수 있어야 해요.
-- 예전 _solved 는 "맞음 기록이 한 번이라도 있으면 맞힌 문제"라서, 나중에 바꿔도 계속 잠겨 있었어요.
-- → 객관식·단답형: 예전 그대로 (맞힌 답이 하나라도 있으면 잠금)
-- → 서술형: 선생님의 "마지막" 확정이 ○일 때만 잠금
-- 시험 과제는 예전처럼 잠그지 않아요 (014).
-- teacher_verdict 함수는 그대로예요. 다시 누르면 기록이 한 줄 더 쌓이고, 앱은 마지막 확정을 봐요.

create or replace function public._solved(p_seat uuid, p_q uuid) returns boolean
language sql stable set search_path = public as $$
  select (
      exists (select 1 from public.events
              where seat_id = p_seat and question_id = p_q and kind = 'answer' and is_correct)
      or coalesce((select e.is_correct from public.events e
                   where e.seat_id = p_seat and e.question_id = p_q and e.kind = 'teacher_verdict'
                   order by e.id desc limit 1), false)
    )
    and not exists (select 1 from public.seats s join public.assignments a on a.id = s.assignment_id
                    where s.id = p_seat and a.mode = 'exam');
$$;
