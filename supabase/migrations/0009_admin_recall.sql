-- 0009: 관리자 회수. 결재 중이거나 결재가 끝난 문서도 관리자가 되돌릴 수 있다.
--   restart: 기안자 결재만 남기고 결재선 처음(2번째 칸)부터 다시 결재
--   reject : 반려 상태로 돌려 기안자가 고쳐서 다시 올리게 한다
-- 문서번호를 이미 받은 문서는 그 번호·날짜를 예약해 두어, 다시 완료되면 같은 번호로 끝난다.

create or replace function public.admin_recall_document(p_doc uuid, p_mode text, p_comment text default null, p_file_path text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d  public.documents;
  me public.profiles;
begin
  if not public.is_admin() then raise exception '관리자만 회수할 수 있습니다'; end if;
  if p_mode not in ('restart', 'reject') then raise exception '알 수 없는 회수 방법입니다'; end if;
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.status not in ('in_progress', 'approved') then raise exception '결재 중이거나 결재가 끝난 문서만 회수할 수 있습니다'; end if;
  if not exists (select 1 from public.approval_steps where document_id = p_doc and step_no = 2) then
    raise exception '결재선이 없는 문서입니다';
  end if;
  select * into me from public.profiles where id = auth.uid();

  -- 휴가 문서였으면 휴가 기록을 지운다 (다시 완료되면 새로 남는다)
  delete from public.leave_records where document_id = p_doc;

  if p_mode = 'restart' then
    update public.approval_steps
       set status = case when step_no = 2 then 'pending' else 'waiting' end, acted_at = null, comment = null, delegated = false
     where document_id = p_doc and step_no >= 2;
  else
    update public.approval_steps
       set status = 'waiting', acted_at = null, comment = null, delegated = false
     where document_id = p_doc and step_no >= 2;
  end if;

  perform set_config('app.via_rpc', 'on', true);
  update public.documents
     set status = case when p_mode = 'restart' then 'in_progress' else 'rejected' end,
         current_step = case when p_mode = 'restart' then 2 else null end,
         reserved_no = coalesce(reserved_no, doc_no),
         reserved_date = coalesce(reserved_date, case when doc_no is not null then (completed_at at time zone 'Asia/Seoul')::date end),
         doc_no = null, completed_at = null,
         file_path = coalesce(p_file_path, file_path),
         file_version = file_version + case when p_file_path is null then 0 else 1 end
   where id = p_doc;

  insert into public.doc_comments (document_id, author_id, name, position, kind, body)
  values (p_doc, auth.uid(), me.name, me.position, 'note',
          left(case when p_mode = 'restart' then '[관리자 회수] 처음부터 다시 결재합니다.' else '[관리자 반려] ' end
               || coalesce(nullif(trim(p_comment), ''), case when p_mode = 'reject' then '고쳐서 다시 올려 주세요.' else '' end), 2000));

  return jsonb_build_object('status', case when p_mode = 'restart' then 'in_progress' else 'rejected' end);
end $$;

revoke all on function public.admin_recall_document(uuid, text, text, text) from public;
grant execute on function public.admin_recall_document(uuid, text, text, text) to authenticated;
