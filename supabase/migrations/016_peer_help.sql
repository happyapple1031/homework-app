-- =====================================================================
-- 과제 진행 현황 앱 · 선생님이 못 갈 때 친구 도우미 (2026-11-30)
-- 015_hint_steps.sql 을 실행한 뒤에 SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요.
-- (여러 번 실행해도 괜찮아요)
--
-- assignments.peer_help: 과제마다 켜기·끄기 (기본 켜짐). 시험 과제에서는 켜져 있어도 동작하지 않아요.
-- help_buddies: 학생이 🙋 도움을 요청한 지 3분이 지났는데 선생님이 아직 "가는 중"이 아니면,
--   그 문제를 맞힌 친구 번호를 3명까지 알려 줘요 (다 푼 친구 먼저, 지금 도움을 요청 중인 친구는 빼요).
--   학생은 다른 친구의 기록을 직접 읽을 수 없어서 이 함수로 번호만 받아요.
-- =====================================================================

alter table public.assignments add column if not exists peer_help boolean not null default true;

create or replace function public.help_buddies(p_seat uuid, p_question uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s public.seats; a public.assignments; last_kind text; last_at timestamptz;
begin
  s := public._my_seat(p_seat);
  select * into a from public.assignments where id = s.assignment_id;
  if a.mode = 'exam' or not a.peer_help or not a.is_open then return '[]'::json; end if;
  if not exists (select 1 from public.questions where id = p_question and assignment_id = a.id) then
    raise exception 'NO_QUESTION';
  end if;

  -- 지금 이 문제에 도움 요청 중이고 3분이 지났는지 (선생님이 가는 중이면 안내하지 않아요)
  select e.kind, e.created_at into last_kind, last_at
  from public.events e
  where e.seat_id = s.id and e.question_id = p_question and e.kind in ('help_on', 'help_off', 'help_going')
  order by e.id desc limit 1;
  if last_kind is distinct from 'help_on' or last_at > now() - interval '3 minutes' then
    return '[]'::json;
  end if;

  return (
    select coalesce(json_agg(b.student_no order by b.done desc, b.solved_at), '[]'::json)
    from (
      select st.student_no, st.finished_at is not null as done,
             (select min(e.created_at) from public.events e
              where e.seat_id = st.id and e.question_id = p_question
                and e.kind in ('answer', 'teacher_verdict') and e.is_correct) as solved_at
      from public.seats st
      where st.assignment_id = a.id and st.id <> s.id and st.user_id is not null
        and exists (select 1 from public.events e
                    where e.seat_id = st.id and e.question_id = p_question
                      and e.kind in ('answer', 'teacher_verdict') and e.is_correct)
        -- 지금 어떤 문제든 도움을 요청 중인 친구는 빼요
        and not exists (select 1 from public.questions q2
                        where q2.assignment_id = a.id and public._help_on(st.id, q2.id))
      order by done desc, solved_at
      limit 3
    ) b
  );
end $$;

revoke execute on function public.help_buddies(uuid, uuid) from public, anon;
grant execute on function public.help_buddies(uuid, uuid) to authenticated;
