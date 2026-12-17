-- 0008: 상신한 문서 삭제
--   기안자: 임시저장·결재 중·반려 문서를 지울 수 있다
--   관리자: 결재가 끝난 문서까지 모두 지울 수 있다
create or replace function public.can_delete_document(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.documents d where d.id = p_doc and (
    public.is_admin() or (d.drafter_id = auth.uid() and d.status in ('draft', 'in_progress', 'rejected'))))
$$;
grant execute on function public.can_delete_document(uuid) to authenticated;

-- 문서 삭제: 결재선·첨부 기록·검토의견 등은 함께 지워진다(on delete cascade). 파일은 앱이 먼저 지운다.
create or replace function public.delete_document(p_doc uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_delete_document(p_doc) then
    raise exception '이 문서를 삭제할 권한이 없습니다 (결재가 끝난 문서는 관리자만 지울 수 있습니다)';
  end if;
  delete from public.documents where id = p_doc;
end $$;
revoke all on function public.delete_document(uuid) from public, anon;
grant execute on function public.delete_document(uuid) to authenticated;

-- 문서를 지울 때 그 문서의 파일(첨부·한글 파일)도 지울 수 있게
drop policy if exists "attachments: delete file" on storage.objects;
create policy "attachments: delete file" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (public.can_attach(((storage.foldername(name))[1])::uuid)
                                        or public.can_delete_document(((storage.foldername(name))[1])::uuid)));
drop policy if exists "docs: delete" on storage.objects;
create policy "docs: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'docs' and public.can_delete_document(((storage.foldername(name))[1])::uuid));
