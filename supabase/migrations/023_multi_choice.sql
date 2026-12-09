-- 023: "모두 고르기" 문제를 학생 화면에서 ①~⑤ 버튼 여러 개로 고르게
-- 예: "곱이 1200보다 큰 것을 모두 찾아보세요" (정답 ①⑤)
--   전에는 단답형 칸에 "15"라고 붙여 써야 해서 3학년이 "1"만 쓰고 틀렸어요.
-- questions.multi_choice: 보기 개수(2~9). 비어 있으면 보통 문제.
--   문제 형식은 그대로 단답형이고, 학생 앱이 고른 번호를 작은 수부터 붙여 보내요("15").
--   채점(submit_answer · 정답 고치기 다시 채점)은 지금 그대로라 바꿀 함수가 없어요.
--   교사는 "교사: 내 과제의 문제" 정책으로 이 칸을 바로 고쳐요. 학생은 읽기만 해요.
-- 019 까지 실행한 뒤에 SQL Editor 에 붙여 넣고 [Run] 하면 돼요.

alter table public.questions
  add column if not exists multi_choice smallint
  check (multi_choice is null or multi_choice between 2 and 9);
