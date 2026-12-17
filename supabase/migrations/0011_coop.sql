-- 협조자: 결재선 중간에 '협조' 차례를 넣는다. 협조자도 승인해야 다음으로 넘어간다.
-- 협조 차례는 양식의 결재칸(서명1…)을 쓰지 않는다 (양식에 협조칸이 있으면 거기에, 없으면 전자결재 기록에만 남는다).
alter table public.approval_steps add column if not exists kind text not null default 'approve';
alter table public.approval_steps drop constraint if exists approval_steps_kind_check;
alter table public.approval_steps add constraint approval_steps_kind_check check (kind in ('approve', 'coop'));

drop function if exists public.submit_document(uuid, uuid[], text, text);
drop function if exists public.submit_document(uuid, uuid[], text, text, text[]);
create function public.submit_document(p_doc uuid, p_approvers uuid[], p_file_path text, p_first_title text default null, p_kinds text[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d   public.documents;
  me  public.profiles;
  uid uuid;
  n   int := 1;
  i   int := 0;
  k   text;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.drafter_id <> auth.uid() then raise exception '상신할 수 없는 문서입니다'; end if;
  if d.status not in ('draft', 'rejected') then raise exception '이미 상신된 문서입니다'; end if;
  if p_approvers is null or array_length(p_approvers, 1) is null then raise exception '결재자를 1명 이상 지정하세요'; end if;
  if array_length(p_approvers, 1) > 12 then raise exception '결재자·협조자는 모두 12명까지입니다'; end if;
  if p_kinds is not null and array_length(p_kinds, 1) <> array_length(p_approvers, 1) then raise exception '결재선 정보가 맞지 않습니다'; end if;
  if (select count(*) from unnest(coalesce(p_kinds, array[]::text[])) x where x = 'coop') = array_length(p_approvers, 1) then
    raise exception '협조자만으로는 올릴 수 없습니다. 결재자를 1명 이상 넣으세요';
  end if;
  if p_kinds is not null and p_kinds[array_length(p_kinds, 1)] = 'coop' then
    raise exception '협조자는 최종 결재자 앞에 두세요 (마지막 차례는 결재자여야 합니다)';
  end if;
  if (select count(*) from unnest(p_approvers) x where x is not null) <> (select count(distinct x) from unnest(p_approvers) x) then
    raise exception '같은 사람을 결재선에 두 번 넣을 수 없습니다';
  end if;
  if auth.uid() = any (p_approvers) then raise exception '기안자는 결재선에 다시 넣을 수 없습니다'; end if;
  if d.kind = 'leave' and (d.leave is null or (d.leave ->> 'start') is null or (d.leave ->> 'end') is null
                           or coalesce((d.leave ->> 'days')::numeric, 0) <= 0
                           or (d.leave ->> 'end')::date < (d.leave ->> 'start')::date) then
    raise exception '휴가 종류·기간·일수를 확인하세요';
  end if;

  select * into me from public.profiles where id = auth.uid();
  delete from public.approval_steps where document_id = p_doc;
  insert into public.approval_steps (document_id, step_no, approver_id, name, position, status, acted_at)
  values (p_doc, 1, me.id, me.name, coalesce(nullif(trim(p_first_title), ''), me.position), 'approved', now());

  foreach uid in array p_approvers loop
    n := n + 1; i := i + 1;
    k := coalesce(p_kinds[i], 'approve');
    if k not in ('approve', 'coop') then raise exception '결재 종류가 잘못되었습니다'; end if;
    insert into public.approval_steps (document_id, step_no, approver_id, name, position, status, kind)
    select p_doc, n, p.id, p.name, p.position, case when n = 2 then 'pending' else 'waiting' end, k
    from public.profiles p where p.id = uid and p.is_active;
    if not found then raise exception '결재자를 찾을 수 없습니다'; end if;
  end loop;

  perform set_config('app.via_rpc', 'on', true);
  update public.documents
     set status = 'in_progress', current_step = 2, file_path = p_file_path, drafter_team = me.department,
         file_version = file_version + 1, submitted_at = now(), completed_at = null, doc_no = null
   where id = p_doc;
  return jsonb_build_object('status', 'in_progress', 'current_step', 2);
end $$;

revoke all on function public.submit_document(uuid, uuid[], text, text, text[]) from public;
grant execute on function public.submit_document(uuid, uuid[], text, text, text[]) to authenticated;
