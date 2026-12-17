-- 0007: 관리자가 공문 양식 파일을 지울 수 있게 (양식 삭제)
drop policy if exists "templates: admin delete" on storage.objects;
create policy "templates: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'templates' and public.is_admin());
