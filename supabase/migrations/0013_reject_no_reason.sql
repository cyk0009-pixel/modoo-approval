-- 반려: 사유 없이도 반려할 수 있다 (사유를 적으면 결재 기록에 남는다)
create or replace function public.reject_document(p_doc uuid, p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.documents;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.status <> 'in_progress' then raise exception '결재 중인 문서가 아닙니다'; end if;
  if not exists (select 1 from public.approval_steps
                 where document_id = p_doc and step_no = d.current_step and approver_id = auth.uid()) then
    raise exception '지금은 결재 차례가 아닙니다';
  end if;
  update public.approval_steps set status = 'rejected', acted_at = now(), comment = nullif(trim(coalesce(p_comment, '')), '')
   where document_id = p_doc and step_no = d.current_step;
  update public.approval_steps set status = 'waiting' where document_id = p_doc and step_no > d.current_step;
  perform set_config('app.via_rpc', 'on', true);
  update public.documents set status = 'rejected', current_step = null where id = p_doc;
  return jsonb_build_object('status', 'rejected');
end $$;
