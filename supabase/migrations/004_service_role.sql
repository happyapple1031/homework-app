-- =====================================================================
-- 과제 진행 현황 앱 · 서버 키(service_role) 권한
-- AI 채점 함수(grade-essay)가 사진 기록을 읽고 AI 결과를 남길 수 있게 해요.
-- (최근 Supabase 프로젝트는 표를 만들 때 이 권한을 자동으로 주지 않아요)
-- SQL Editor 에 붙여 넣고 [Run] 하면 돼요.
-- =====================================================================

grant usage on schema public to service_role;
grant select on public.events, public.seats, public.assignments, public.answer_keys to service_role;
grant insert on public.events to service_role;
grant usage, select on all sequences in schema public to service_role;
