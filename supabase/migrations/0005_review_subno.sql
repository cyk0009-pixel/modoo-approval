-- 0005: 첫 결재칸 직위, 결재 중·완료 후 수정, 검토의견, 가지번호(다시 번호 따기), 파일 저장 위치(R2)

-- ── 첨부·증빙 파일이 있는 곳: 'sb' Supabase 저장소(예전 파일), 'r2' Cloudflare R2 ──
alter table public.attachments   add column if not exists store text not null default 'sb' check (store in ('sb', 'r2'));
alter table public.acct_receipts add column if not exists store text not null default 'sb' check (store in ('sb', 'r2'));

-- ── 가지번호: 한노진-2026-001 의 날짜로 한노진-2026-001-1 을 따서 새로 기안한다 ──
alter table public.documents add column if not exists reserved_no   text;
alter table public.documents add column if not exists reserved_date date;
alter table public.documents add column if not exists parent_id     uuid references public.documents (id) on delete set null;

create or replace function public.guard_document_update() returns trigger
language plpgsql as $$
begin
  if current_setting('app.via_rpc', true) is distinct from 'on' then
    if new.status is distinct from old.status or new.current_step is distinct from old.current_step
       or new.doc_no is distinct from old.doc_no or new.drafter_id is distinct from old.drafter_id
       or new.drafter_team is distinct from old.drafter_team
       or new.submitted_at is distinct from old.submitted_at or new.completed_at is distinct from old.completed_at
       or new.reserved_no is distinct from old.reserved_no or new.reserved_date is distinct from old.reserved_date
       or new.parent_id is distinct from old.parent_id then
      raise exception '결재 상태는 직접 바꿀 수 없습니다';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- 결재 완료 문서 번호에서 가지번호를 하나 따고, 그 번호·날짜로 쓸 새 기안(임시저장)을 만든다
create or replace function public.reserve_sub_no(p_parent uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p    public.documents;
  base text;
  n    int;
  v_no text;
  nid  uuid;
begin
  select * into p from public.documents where id = p_parent;
  if p.id is null or not public.can_view_document(p.id) then raise exception '문서를 찾을 수 없습니다'; end if;
  if p.doc_no is null or p.status <> 'approved' then raise exception '문서번호가 붙은(결재 완료) 문서에서만 가지번호를 딸 수 있습니다'; end if;
  -- 가지번호 문서에서 다시 따면 원래 번호 아래로 이어 붙인다 (001-1 → 001-2)
  base := case when p.parent_id is not null and p.doc_no ~ '-[0-9]+$' then regexp_replace(p.doc_no, '-[0-9]+$', '') else p.doc_no end;
  perform pg_advisory_xact_lock(hashtext(p.unit_id::text || '|' || base));
  select coalesce(max(substr(x, length(base) + 2)::int), 0) + 1 into n
    from (select doc_no as x from public.documents where unit_id = p.unit_id and doc_no like base || '-%'
          union all
          select reserved_no from public.documents where unit_id = p.unit_id and reserved_no like base || '-%') t
   where substr(x, length(base) + 2) ~ '^[0-9]{1,4}$';
  v_no := base || '-' || n;
  insert into public.documents (template_id, kind, unit_id, title, recipient, drafter_id, reserved_no, reserved_date, parent_id)
  values (p.template_id, p.kind, p.unit_id, '', p.recipient, auth.uid(), v_no,
          (coalesce(p.completed_at, now()) at time zone 'Asia/Seoul')::date, p.id)
  returning id into nid;
  return jsonb_build_object('id', nid, 'doc_no', v_no,
                            'date', (coalesce(p.completed_at, now()) at time zone 'Asia/Seoul')::date);
end $$;

-- ── 상신: 첫 결재칸(기안자) 직위를 고를 수 있다 (기본 '담당', 과장이 올리면 '과장') ──
drop function if exists public.submit_document(uuid, uuid[], text);
drop function if exists public.submit_document(uuid, uuid[], text, text);
create function public.submit_document(p_doc uuid, p_approvers uuid[], p_file_path text, p_first_title text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d   public.documents;
  me  public.profiles;
  uid uuid;
  n   int := 1;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.drafter_id <> auth.uid() then raise exception '상신할 수 없는 문서입니다'; end if;
  if d.status not in ('draft', 'rejected') then raise exception '이미 상신된 문서입니다'; end if;
  if p_approvers is null or array_length(p_approvers, 1) is null then raise exception '결재자를 1명 이상 지정하세요'; end if;
  if array_length(p_approvers, 1) > 7 then raise exception '결재자는 최대 7명입니다'; end if;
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
    n := n + 1;
    insert into public.approval_steps (document_id, step_no, approver_id, name, position, status)
    select p_doc, n, p.id, p.name, p.position, case when n = 2 then 'pending' else 'waiting' end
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

-- ── 승인: 가지번호 문서면 예약한 번호·날짜로 완료한다 ──
create or replace function public.approve_document(p_doc uuid, p_file_path text, p_comment text default null, p_delegate boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d      public.documents;
  v_last int;
  yr     int := extract(year from (now() at time zone 'Asia/Seoul'))::int;
  seq    int;
  fmt    text;
  v_no   text;
  v_day  date := (now() at time zone 'Asia/Seoul')::date;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.status <> 'in_progress' then raise exception '결재 중인 문서가 아닙니다'; end if;
  if not exists (select 1 from public.approval_steps
                 where document_id = p_doc and step_no = d.current_step and approver_id = auth.uid()) then
    raise exception '지금은 결재 차례가 아닙니다';
  end if;

  select max(step_no) into v_last from public.approval_steps where document_id = p_doc;
  if p_delegate then
    if not coalesce((select can_delegate from public.profiles where id = auth.uid()), false) then
      raise exception '전결 권한이 없습니다';
    end if;
    if d.current_step >= v_last then raise exception '마지막 결재자는 전결할 필요가 없습니다'; end if;
  end if;

  update public.approval_steps set status = 'approved', acted_at = now(), comment = nullif(p_comment, ''), delegated = p_delegate
   where document_id = p_doc and step_no = d.current_step;
  if p_delegate then
    update public.approval_steps set status = 'skipped' where document_id = p_doc and step_no > d.current_step;
  end if;

  perform set_config('app.via_rpc', 'on', true);
  if d.current_step >= v_last or p_delegate then
    if d.reserved_no is not null then
      v_no := d.reserved_no;
      v_day := coalesce(d.reserved_date, v_day);
    else
      insert into public.doc_seq (unit_id, series, year, last_no) values (d.unit_id, d.series, yr, 1)
        on conflict (unit_id, series, year) do update set last_no = public.doc_seq.last_no + 1
        returning last_no into seq;
      select case d.series when 'external' then no_format_external when 'form' then no_format_form else no_format_internal end
        into fmt from public.org_units where id = d.unit_id;
      v_no := replace(replace(fmt, '{연도}', yr::text), '{번호}', lpad(seq::text, 3, '0'));
    end if;
    update public.documents
       set status = 'approved', current_step = null, doc_no = v_no,
           completed_at = case when d.reserved_no is not null then (v_day + time '12:00') at time zone 'Asia/Seoul' else now() end,
           file_path = p_file_path, file_version = file_version + 1
     where id = p_doc;

    if d.kind = 'leave' and d.leave is not null then
      insert into public.leave_records (user_id, document_id, year, leave_type, start_date, end_date, days, deduct, created_by)
      values (d.drafter_id, d.id, extract(year from (d.leave ->> 'start')::date)::int,
              coalesce(d.leave ->> 'type', '연차'), (d.leave ->> 'start')::date, (d.leave ->> 'end')::date,
              (d.leave ->> 'days')::numeric, public.leave_deducts(coalesce(d.leave ->> 'type', '연차')), auth.uid());
    end if;
    return jsonb_build_object('status', 'approved', 'doc_no', v_no, 'date', v_day);
  end if;

  update public.approval_steps set status = 'pending' where document_id = p_doc and step_no = d.current_step + 1;
  update public.documents set current_step = d.current_step + 1, file_path = p_file_path, file_version = file_version + 1
   where id = p_doc;
  return jsonb_build_object('status', 'in_progress', 'current_step', d.current_step + 1);
end $$;

-- ── 검토의견: 결재하면서(또는 문서를 볼 수 있는 사람이) 남기는 댓글 ──
create table if not exists public.doc_comments (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  author_id   uuid not null default auth.uid() references public.profiles (id),
  name        text not null default '',
  position    text not null default '',
  kind        text not null default 'note' check (kind in ('note', 'edit')),
  body        text not null check (length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists doc_comments_doc_idx on public.doc_comments (document_id, created_at);
alter table public.doc_comments enable row level security;

create or replace function public.fill_comment_author() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select p.name, p.position into new.name, new.position from public.profiles p where p.id = new.author_id;
  return new;
end $$;
drop trigger if exists doc_comments_author on public.doc_comments;
create trigger doc_comments_author before insert on public.doc_comments
  for each row execute function public.fill_comment_author();

drop policy if exists "comments: read" on public.doc_comments;
drop policy if exists "comments: add" on public.doc_comments;
drop policy if exists "comments: remove" on public.doc_comments;
create policy "comments: read"   on public.doc_comments for select to authenticated using (public.can_view_document(document_id));
create policy "comments: add"    on public.doc_comments for insert to authenticated
  with check (author_id = auth.uid() and kind = 'note' and public.can_view_document(document_id));
create policy "comments: remove" on public.doc_comments for delete to authenticated
  using ((author_id = auth.uid() and kind = 'note') or public.is_admin());

-- ── 결재 중(지금 차례인 결재자)·결재 완료 후(관리자) 문서 고치기 ──
create or replace function public.can_write_document_file(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc and (
      (d.drafter_id = auth.uid() and d.status in ('draft', 'rejected'))
      or (public.is_admin() and d.status in ('in_progress', 'approved'))
      or exists (select 1 from public.approval_steps s
                 where s.document_id = d.id and s.approver_id = auth.uid()
                   and ((d.status = 'in_progress' and s.step_no = d.current_step)
                        or (d.status = 'approved' and s.step_no = (select max(step_no) from public.approval_steps where document_id = d.id and status = 'approved'))))
    )
  )
$$;

create or replace function public.replace_doc_file(p_doc uuid, p_file_path text, p_body text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  d public.documents;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null then raise exception '문서를 찾을 수 없습니다'; end if;
  if not ((d.status = 'in_progress' and exists (select 1 from public.approval_steps s
            where s.document_id = d.id and s.step_no = d.current_step and s.approver_id = auth.uid()))
          or (public.is_admin() and d.status in ('in_progress', 'approved'))) then
    raise exception '이 문서를 고칠 권한이 없습니다';
  end if;
  if p_file_path is null or p_file_path not like p_doc::text || '/%' then raise exception '파일 경로가 올바르지 않습니다'; end if;
  perform set_config('app.via_rpc', 'on', true);
  update public.documents set file_path = p_file_path, file_version = file_version + 1,
         body_text = coalesce(p_body, body_text)
   where id = p_doc;
  insert into public.doc_comments (document_id, author_id, kind, body)
  values (p_doc, auth.uid(), 'edit', case
    when d.status = 'approved' then '결재 완료 후 문서 내용을 고쳤습니다.'
    when exists (select 1 from public.approval_steps s where s.document_id = d.id and s.step_no = d.current_step and s.approver_id = auth.uid())
      then '결재하면서 문서 내용을 고쳤습니다.'
    else '관리자가 결재 중인 문서 내용을 고쳤습니다.' end);
end $$;
