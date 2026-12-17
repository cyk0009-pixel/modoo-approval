-- 결재 중 문서 고치기: 기안자와 결재선에 있는 사람은 최종 결재 전까지 문서·첨부·결의서를 고칠 수 있다.
-- 최종 결재가 끝난 뒤에는 관리자만 고칠 수 있다 (또는 관리자가 회수해 다시 결재).

create or replace function public.can_edit_in_approval(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc and (
      (d.status = 'in_progress' and (d.drafter_id = auth.uid()
         or exists (select 1 from public.approval_steps s where s.document_id = d.id and s.approver_id = auth.uid())))
      or (public.is_admin() and d.status in ('in_progress', 'approved'))
    )
  )
$$;
revoke all on function public.can_edit_in_approval(uuid) from public, anon;
grant execute on function public.can_edit_in_approval(uuid) to authenticated;

-- 한글 파일: 결재 중에는 결재선 누구나 (결재 차례인 사람이 도장 찍을 때도 이 규칙)
create or replace function public.can_write_document_file(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc and (
      (d.drafter_id = auth.uid() and d.status in ('draft', 'rejected'))
      or public.can_edit_in_approval(p_doc)
      or exists (select 1 from public.approval_steps s
                 where s.document_id = d.id and s.approver_id = auth.uid()
                   and d.status = 'approved' and s.step_no = (select max(step_no) from public.approval_steps where document_id = d.id and status = 'approved'))
    )
  )
$$;

-- 첨부: 임시저장·반려는 기안자, 결재 중에는 결재선 누구나, 완료 후에는 관리자
create or replace function public.can_attach(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.documents d
                 where d.id = p_doc and d.drafter_id = auth.uid() and d.status in ('draft', 'rejected'))
         or public.can_edit_in_approval(p_doc)
$$;

create or replace function public.replace_doc_file(p_doc uuid, p_file_path text, p_body text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  d public.documents;
  who text;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null then raise exception '문서를 찾을 수 없습니다'; end if;
  if not public.can_edit_in_approval(p_doc) then
    raise exception '이 문서를 고칠 권한이 없습니다 (결재가 끝난 문서는 관리자만 고칠 수 있습니다)';
  end if;
  if p_file_path is null or p_file_path not like p_doc::text || '/%' then raise exception '파일 경로가 올바르지 않습니다'; end if;
  perform set_config('app.via_rpc', 'on', true);
  update public.documents set file_path = p_file_path, file_version = file_version + 1,
         body_text = coalesce(p_body, body_text)
   where id = p_doc;
  select name into who from public.profiles where id = auth.uid();
  insert into public.doc_comments (document_id, author_id, kind, body)
  values (p_doc, auth.uid(), 'edit', case
    when d.status = 'approved' then '결재 완료 후 문서 내용을 고쳤습니다.'
    else coalesce(who, '') || '님이 결재 중에 문서 내용을 고쳤습니다.' end);
end $$;

-- 회계 권한이 없는 결재자가 결의서를 고칠 때, 이 거래 안에서만 회계 함수를 쓸 수 있게 한다
create or replace function public.can_account() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (is_admin or can_account) and is_active from public.profiles where id = auth.uid()), false)
         or current_setting('app.acct_edit_doc', true) = 'on'
$$;

-- 결재 중 결의서 고치기: 적요·내용·비고·품의서, 세목줄(차례대로)의 세목적요·금액. 고친 뒤 결재 문서의 결의서를 다시 얼린다.
-- p_voucher 가 null 이면 결의서는 그대로 두고 지금 내용으로 다시 얼리기만 한다 (회계 화면에서 고친 뒤).
create or replace function public.acct_edit_in_approval(p_doc uuid, p_voucher jsonb default null, p_lines jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l public.acct_voucher_docs;
  ln jsonb;
  i int := 0;
  who text;
begin
  select * into l from acct_voucher_docs where document_id = p_doc;
  if l.document_id is null or l.voucher_id is null then raise exception '이 문서에 이어진 결의서가 없습니다'; end if;
  if not public.can_edit_in_approval(p_doc) then
    raise exception '이 결의서를 고칠 권한이 없습니다 (결재가 끝난 문서는 관리자만 고칠 수 있습니다)';
  end if;
  perform set_config('app.acct_edit_doc', 'on', true);
  if p_voucher is not null then
    update acct_vouchers set
      summary = coalesce(left(p_voucher ->> 'summary', 200), summary),
      detail  = coalesce(p_voucher ->> 'detail', detail),
      remark  = coalesce(p_voucher ->> 'remark', remark),
      pumui   = case when p_voucher ? 'pumui' then p_voucher -> 'pumui' else pumui end
     where id = l.voucher_id;
  end if;
  if p_lines is not null then
    for ln in select * from jsonb_array_elements(p_lines) loop
      i := i + 1;
      update acct_lines set
        summary = coalesce(left(ln ->> 'summary', 200), summary),
        amount  = coalesce(nullif((ln ->> 'amount'), '')::bigint, amount)
       where id = (select id from acct_lines where voucher_id = l.voucher_id order by line_no, id offset i - 1 limit 1);
    end loop;
  end if;
  update acct_voucher_docs set sheet = public.acct_sheet(l.voucher_id) where document_id = p_doc;
  perform set_config('app.acct_edit_doc', 'off', true);
  if p_voucher is not null or p_lines is not null then
    select name into who from public.profiles where id = auth.uid();
    insert into public.doc_comments (document_id, author_id, kind, body)
    values (p_doc, auth.uid(), 'edit', coalesce(who, '') || '님이 결재 중에 결의서 내용을 고쳤습니다.');
  end if;
  return (select sheet from acct_voucher_docs where document_id = p_doc);
end $$;
revoke all on function public.acct_edit_in_approval(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.acct_edit_in_approval(uuid, jsonb, jsonb) to authenticated;
