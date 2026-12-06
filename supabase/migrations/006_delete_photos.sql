-- =====================================================================
-- 과제 진행 현황 앱 · 3단계: 과제를 지울 때 학생 사진·해설 사진도 함께 지우기
-- SQL Editor 에 통째로 붙여 넣고 [Run] 하면 돼요. (여러 번 실행해도 괜찮아요)
-- =====================================================================

-- 교사: 내 과제의 학생 답안 사진 지우기
drop policy if exists "교사: 학생 사진 지우기" on storage.objects;
create policy "교사: 학생 사진 지우기" on storage.objects for delete to authenticated
  using (bucket_id = 'answer-photos' and public.teacher_can_see_photo(name));

-- 교사: 내가 올린 해설 사진 보기·지우기 (지울 때 보기 권한도 필요해요)
drop policy if exists "교사: 해설 사진 보기" on storage.objects;
create policy "교사: 해설 사진 보기" on storage.objects for select to authenticated
  using (bucket_id = 'explanations' and public.is_teacher()
         and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists "교사: 해설 사진 지우기" on storage.objects;
create policy "교사: 해설 사진 지우기" on storage.objects for delete to authenticated
  using (bucket_id = 'explanations' and public.is_teacher()
         and split_part(name, '/', 1) = auth.uid()::text);
