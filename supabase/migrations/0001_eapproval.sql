-- ════════════════════════════════════════════════════════════════════
-- 전자결재 + 공유 캘린더 + 휴가 기본 스키마 (Supabase)
--   Supabase 대시보드 → SQL Editor 에 통째로 붙여넣고 Run 하면 됩니다.
--   새 프로젝트에 한 번만 실행하세요.
-- ════════════════════════════════════════════════════════════════════

-- ── 기관 공통 설정 (한 행) ─────────────────────────────────────────
create table public.org_settings (
  id                 int primary key default 1 check (id = 1),
  sign_style         text not null default 'stamp' check (sign_style in ('stamp', 'text')),  -- 결재란: 도장 / 이름
  logo_path          text,                                  -- branding 버킷의 대표 로고 (화면 왼쪽 위)
  teams              text[] not null default array['운영지원팀', '사례관리팀', '지역조직팀', '재가복지팀'],
  annual_leave_days  numeric(4,1) not null default 15,      -- 1년 기본 연차 일수
  attach_max_kb      int not null default 10240 check (attach_max_kb between 100 and 51200),  -- 첨부파일 1개 최대 크기(KB)
  updated_at         timestamptz not null default now()
);
insert into public.org_settings (id) values (1);

-- ── 본회·부설 기관 ─────────────────────────────────────────────────
-- 기관마다 외부공문·내부공문·별도서식 문서번호를 따로 매긴다. 본회는 하나(is_main).
-- 번호 형식: {연도} 는 2026, {번호} 는 001 (해마다 1부터)
create table public.org_units (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,                     -- OO복지관 / 부설 OO노인주간보호센터
  is_main             boolean not null default false,
  sender_title        text not null default '',          -- 발신명의: OO복지관장
  no_format_external  text not null default '제{연도}-{번호}',    -- 외부공문: 제2026-001
  no_format_internal  text not null default '내부{연도}-{번호}',  -- 내부공문: 내부2026-001
  no_format_form      text not null default '서식{연도}-{번호}',  -- 별도서식(휴가신청서 등): 서식2026-001
  zipcode             text not null default '',          -- 공문 하단: 우 04195 주소 / 홈페이지
  address             text not null default '',
  homepage            text not null default '',
  phone               text not null default '',          -- 전화 / 전송 / 이메일
  fax                 text not null default '',
  email               text not null default '',
  seal_path           text,                              -- branding 버킷의 직인 그림 (외부공문 결재 완료 때 찍음)
  is_active           boolean not null default true,
  sort_order          int not null default 0,
  created_at          timestamptz not null default now(),
  check (no_format_external like '%{번호}%' and no_format_internal like '%{번호}%' and no_format_form like '%{번호}%')
);
create unique index org_units_one_main on public.org_units (is_main) where is_main;
insert into public.org_units (name, is_main, sender_title, no_format_external, no_format_internal,
                              no_format_form, zipcode, address, homepage, phone, fax, email, sort_order)
values ('OO복지관', true, 'OO복지관장', '제{연도}-{번호}', '내부{연도}-{번호}', '서식{연도}-{번호}',
        '00000', 'OO시 OO구 OO로 123 (OO동)', 'https://www.example.org',
        '02-000-0000', '02-000-0001', 'office@example.org', 0),
       ('OO노인주간보호센터', false, '사회복지법인 OO복지재단 OO복지관 부설 OO노인주간보호센터', '{연도}-{번호}호', '내부{연도}-{번호}호', '서식{연도}-{번호}호',
        '00000', 'OO시 OO구 OO로 125 (OO동)', 'https://www.example.org',
        '02-000-0002', '02-000-0003', 'care@example.org', 1);

create function public.main_unit_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.org_units where is_main
$$;

-- ── 직원 ─────────────────────────────────────────────────────────
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  login_id    text not null unique,
  name        text not null,
  position    text not null default '',      -- 결재란에 들어가는 직위 (주임, 팀장, 사무총장 …)
  department  text not null default '',      -- 팀 (본인이 내 정보에서 고를 수 있음)
  unit_id     uuid references public.org_units (id) on delete set null,   -- 소속 기관 (비우면 본회)
  is_admin    boolean not null default false,
  is_active   boolean not null default true,
  can_delegate boolean not null default false,  -- 전결권 (예: 사무총장): 남은 결재를 생략하고 최종 결재
  stamp_path  text,                          -- stamps 버킷의 도장 이미지 (없으면 결재란에 이름 글자)
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);

-- auth.users 에 계정이 생기면 profiles 를 만든다. 첫 계정은 자동으로 관리자.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  lid  text  := coalesce(nullif(meta ->> 'login_id', ''), split_part(new.email, '@', 1));
begin
  insert into public.profiles (id, login_id, name, position, department, is_admin)
  values (
    new.id, lid,
    coalesce(nullif(meta ->> 'name', ''), lid),
    coalesce(meta ->> 'position', ''),
    coalesce(meta ->> 'department', ''),
    coalesce((meta ->> 'is_admin')::boolean, false) or not exists (select 1 from public.profiles)
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin and is_active from public.profiles where id = auth.uid()), false)
$$;

-- ── 공문 양식 ────────────────────────────────────────────────────
create table public.doc_templates (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,                         -- 외부공문, 내부기안, 휴가신청서 …
  -- external 외부공문 / internal 내부공문 / leave 휴가신청서 / form 그 밖의 별도서식
  kind          text not null default 'internal' check (kind in ('internal', 'external', 'leave', 'form')),
  unit_id       uuid references public.org_units (id) on delete cascade,   -- 이 기관 전용 양식 (비우면 모든 기관)
  file_path     text not null,                         -- templates 버킷의 HWPX
  default_line  uuid[] not null default '{}',          -- 기본 결재선 (기안자 다음 결재자들, 순서대로)
  is_active     boolean not null default true,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

-- ── 개인 결재선 프리셋 (결재라인1, 2, 3 …) ─────────────────────────
create table public.approval_presets (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name       text not null,
  approvers  uuid[] not null,                          -- 기안자 다음 결재자들, 순서대로
  created_at timestamptz not null default now()
);

-- ── 문서 ─────────────────────────────────────────────────────────
create table public.documents (
  id            uuid primary key default gen_random_uuid(),
  template_id   uuid references public.doc_templates (id) on delete set null,
  kind          text not null default 'internal' check (kind in ('internal', 'external', 'leave', 'form')),
  -- 문서 대장: 외부공문함 / 내부공문함 / 별도서식함. 번호도 따로 매긴다.
  series        text generated always as (case when kind = 'external' then 'external'
                                                when kind in ('leave', 'form') then 'form' else 'internal' end) stored,
  unit_id       uuid not null default public.main_unit_id() references public.org_units (id),
  title         text not null,
  recipient     text not null default '',
  drafter_id    uuid not null default auth.uid() references public.profiles (id),
  drafter_team  text not null default '',              -- 상신할 때의 팀 (팀별 정렬용)
  body_text     text not null default '',              -- 공문 대장에 보여 줄 본문 글자
  leave         jsonb,                                 -- 휴가신청서: {"type":"연차","start":"2026-12-24","end":"2026-12-24","days":1}
  status        text not null default 'draft'
                check (status in ('draft', 'in_progress', 'approved', 'rejected')),
  current_step  int,                                   -- 결재를 기다리는 step_no
  doc_no        text,                                  -- 기관 안에서 겹치지 않는다 (아래 인덱스)
  file_path     text,                                  -- docs 버킷의 최신 HWPX
  file_version  int not null default 0,
  submitted_at  timestamptz,
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index documents_drafter_idx on public.documents (drafter_id, status);
create index documents_status_idx on public.documents (status, completed_at desc);
create index documents_register_idx on public.documents (unit_id, series, completed_at desc);
create unique index documents_doc_no_idx on public.documents (unit_id, doc_no) where doc_no is not null;

create table public.approval_steps (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references public.documents (id) on delete cascade,
  step_no      int not null,                           -- 1 = 기안자
  approver_id  uuid not null references public.profiles (id),
  name         text not null,                          -- 결재 당시 이름·직위 (나중에 바뀌어도 문서는 그대로)
  position     text not null,
  status       text not null default 'waiting'
               check (status in ('waiting', 'pending', 'approved', 'rejected', 'skipped')),   -- skipped: 앞 사람이 전결해 생략
  delegated    boolean not null default false,          -- 이 차례에서 전결(최종 결재를 대신)
  comment      text,
  acted_at     timestamptz,
  unique (document_id, step_no)
);
create index approval_steps_approver_idx on public.approval_steps (approver_id, status);

-- 기관·대장(내부/외부)·연도별 문서번호
create table public.doc_seq (
  unit_id  uuid not null references public.org_units (id) on delete cascade,
  series   text not null,
  year     int not null,
  last_no  int not null default 0,
  primary key (unit_id, series, year)
);

-- ── 첨부파일 (공문 표지에 딸린 붙임 문서) ─────────────────────────────
-- attachments 버킷: {문서id}/{임의값}-{파일이름}. 문서를 볼 수 있는 사람은 모두 보고 받는다.
create table public.attachments (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references public.documents (id) on delete cascade,
  name         text not null check (length(name) between 1 and 200),
  size         int not null check (size > 0),
  mime         text not null default '',
  path         text not null unique,
  uploaded_by  uuid not null default auth.uid() references public.profiles (id),
  created_at   timestamptz not null default now()
);
create index attachments_doc_idx on public.attachments (document_id, created_at);

-- ── 휴가 ─────────────────────────────────────────────────────────
-- 사람별·연도별 연차 일수. 행이 없으면 org_settings.annual_leave_days (기본 15일)
create table public.leave_quota (
  user_id  uuid not null references public.profiles (id) on delete cascade,
  year     int not null,
  days     numeric(4,1) not null check (days >= 0),
  primary key (user_id, year)
);

-- 쓴 휴가. 휴가신청서가 최종 결재되면 자동으로 들어가고, 관리자가 지우거나 직접 넣을 수 있다.
create table public.leave_records (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  document_id  uuid references public.documents (id) on delete set null,
  year         int not null,
  leave_type   text not null,                          -- 연차, 오전반차, 오후반차, 병가, 경조사, 공가 …
  start_date   date not null,
  end_date     date not null check (end_date >= start_date),
  days         numeric(4,1) not null check (days > 0),
  deduct       boolean not null default true,          -- 연차에서 빼는지 (연차·반차만)
  memo         text not null default '',
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now()
);
create index leave_records_user_idx on public.leave_records (user_id, year);

create function public.leave_deducts(p_type text) returns boolean
language sql immutable as $$ select p_type in ('연차', '오전반차', '오후반차') $$;

-- ── 공유 캘린더 ──────────────────────────────────────────────────
create table public.events (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  start_date  date not null,
  end_date    date not null,
  start_time  time,                                    -- 비우면 하루 종일
  end_time    time,
  category    text not null default '일반',            -- 일반, 회의, 행사, 출장, 교육
  memo        text not null default '',
  created_by  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  check (end_date >= start_date)
);
create index events_date_idx on public.events (start_date, end_date);

-- ── 조회 권한 ────────────────────────────────────────────────────
-- 진행 중 문서는 기안자·결재자·관리자만, 결재 완료 문서는 직원 모두 볼 수 있다.
create function public.can_view_document(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc and (
      d.drafter_id = auth.uid()
      or d.status = 'approved'
      or public.is_admin()
      or exists (select 1 from public.approval_steps s where s.document_id = d.id and s.approver_id = auth.uid())
    )
  )
$$;

-- 파일을 올릴 수 있는 사람: 작성 중/반려 문서의 기안자, 지금 결재 차례인 사람, 마지막 결재자(문서번호 기록)
create function public.can_write_document_file(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_doc and (
      (d.drafter_id = auth.uid() and d.status in ('draft', 'rejected'))
      or exists (select 1 from public.approval_steps s
                 where s.document_id = d.id and s.approver_id = auth.uid()
                   and ((d.status = 'in_progress' and s.step_no = d.current_step)
                        or (d.status = 'approved' and s.step_no = (select max(step_no) from public.approval_steps where document_id = d.id and status = 'approved'))))
    )
  )
$$;

alter table public.org_settings     enable row level security;
alter table public.org_units        enable row level security;
alter table public.profiles         enable row level security;
alter table public.doc_templates    enable row level security;
alter table public.approval_presets enable row level security;
alter table public.documents        enable row level security;
alter table public.approval_steps   enable row level security;
alter table public.doc_seq          enable row level security;
alter table public.leave_quota      enable row level security;
alter table public.leave_records    enable row level security;
alter table public.events           enable row level security;
alter table public.attachments      enable row level security;

-- 첨부를 붙이거나 뗄 수 있는 사람: 작성 중·반려 문서의 기안자 (상신한 뒤에는 바꿀 수 없다)
create function public.can_attach(p_doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.documents d
                 where d.id = p_doc and d.drafter_id = auth.uid() and d.status in ('draft', 'rejected'))
$$;

create policy "settings: read"  on public.org_settings for select to authenticated using (true);
create policy "settings: admin" on public.org_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "units: read"  on public.org_units for select to authenticated using (true);
create policy "units: admin" on public.org_units for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "profiles: read"  on public.profiles for select to authenticated using (true);
create policy "profiles: admin" on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "templates: read"  on public.doc_templates for select to authenticated using (true);
create policy "templates: admin" on public.doc_templates for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "presets: own" on public.approval_presets for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- 행 자신의 값으로 판단해야 insert ... returning 때도 방금 만든 행이 보인다
create policy "documents: read" on public.documents for select to authenticated using (
  drafter_id = auth.uid() or status = 'approved' or public.is_admin()
  or exists (select 1 from public.approval_steps s where s.document_id = documents.id and s.approver_id = auth.uid())
);
create policy "documents: create draft" on public.documents for insert to authenticated
  with check (drafter_id = auth.uid() and status = 'draft');
create policy "documents: edit own draft" on public.documents for update to authenticated
  using (drafter_id = auth.uid() and status in ('draft', 'rejected'))
  with check (drafter_id = auth.uid() and status in ('draft', 'rejected'));
create policy "documents: delete own draft" on public.documents for delete to authenticated
  using (drafter_id = auth.uid() and status = 'draft');

create policy "steps: read" on public.approval_steps for select to authenticated using (public.can_view_document(document_id));
-- approval_steps, doc_seq 쓰기는 아래 함수로만 한다.

-- 연차 일수: 본인과 관리자만 보고, 관리자만 바꾼다
create policy "quota: read"  on public.leave_quota for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "quota: admin" on public.leave_quota for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- 휴가 기록: 캘린더에 누가 언제 쉬는지 보이도록 직원 모두 읽고, 고치기·지우기는 관리자만
create policy "leave: read"  on public.leave_records for select to authenticated using (true);
create policy "leave: admin" on public.leave_records for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "attachments: read"   on public.attachments for select to authenticated using (public.can_view_document(document_id));
create policy "attachments: add"    on public.attachments for insert to authenticated with check (
  uploaded_by = auth.uid() and public.can_attach(document_id)
  and size <= (select attach_max_kb from public.org_settings where id = 1) * 1024
  and path like document_id::text || '/%');
create policy "attachments: remove" on public.attachments for delete to authenticated using (public.can_attach(document_id));

create policy "events: read"   on public.events for select to authenticated using (true);
create policy "events: create" on public.events for insert to authenticated with check (created_by = auth.uid());
create policy "events: edit"   on public.events for update to authenticated
  using (created_by = auth.uid() or public.is_admin()) with check (created_by = auth.uid() or public.is_admin());
create policy "events: delete" on public.events for delete to authenticated using (created_by = auth.uid() or public.is_admin());

-- 상태·결재 칸은 함수로만 바꾸게 한다 (기안자가 직접 status 를 approved 로 바꾸는 것 방지)
create function public.guard_document_update() returns trigger
language plpgsql as $$
begin
  if current_setting('app.via_rpc', true) is distinct from 'on' then
    if new.status is distinct from old.status or new.current_step is distinct from old.current_step
       or new.doc_no is distinct from old.doc_no or new.drafter_id is distinct from old.drafter_id
       or new.drafter_team is distinct from old.drafter_team
       or new.submitted_at is distinct from old.submitted_at or new.completed_at is distinct from old.completed_at then
      raise exception '결재 상태는 직접 바꿀 수 없습니다';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger documents_guard before update on public.documents
  for each row execute function public.guard_document_update();

-- ── 결재 처리 함수 ───────────────────────────────────────────────
-- 상신: 기안자(1번)는 상신과 동시에 결재 처리, 2번에게 차례가 간다.
-- p_file_path: 기안자 서명까지 기록해 올린 파일
create function public.submit_document(p_doc uuid, p_approvers uuid[], p_file_path text)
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
  values (p_doc, 1, me.id, me.name, me.position, 'approved', now());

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

-- 승인: 지금 차례인 결재자만. 마지막이면 기관·대장별 문서번호를 붙이고 완료.
-- 휴가신청서면 휴가 기록을 남겨 연차에서 뺀다.
-- p_file_path: 이 결재자의 서명까지 기록해 올린 파일
-- p_delegate: 전결. 전결권이 있는 결재자가 남은 차례를 생략하고 여기서 최종 결재한다.
create function public.approve_document(p_doc uuid, p_file_path text, p_comment text default null, p_delegate boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d      public.documents;
  v_last int;
  yr     int := extract(year from (now() at time zone 'Asia/Seoul'))::int;
  seq    int;
  fmt    text;
  v_no   text;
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
    insert into public.doc_seq (unit_id, series, year, last_no) values (d.unit_id, d.series, yr, 1)
      on conflict (unit_id, series, year) do update set last_no = public.doc_seq.last_no + 1
      returning last_no into seq;
    select case d.series when 'external' then no_format_external when 'form' then no_format_form else no_format_internal end
      into fmt from public.org_units where id = d.unit_id;
    v_no := replace(replace(fmt, '{연도}', yr::text), '{번호}', lpad(seq::text, 3, '0'));
    update public.documents
       set status = 'approved', current_step = null, doc_no = v_no, completed_at = now(),
           file_path = p_file_path, file_version = file_version + 1
     where id = p_doc;

    if d.kind = 'leave' and d.leave is not null then
      insert into public.leave_records (user_id, document_id, year, leave_type, start_date, end_date, days, deduct, created_by)
      values (d.drafter_id, d.id, extract(year from (d.leave ->> 'start')::date)::int,
              coalesce(d.leave ->> 'type', '연차'), (d.leave ->> 'start')::date, (d.leave ->> 'end')::date,
              (d.leave ->> 'days')::numeric, public.leave_deducts(coalesce(d.leave ->> 'type', '연차')), auth.uid());
    end if;
    return jsonb_build_object('status', 'approved', 'doc_no', v_no);
  end if;

  update public.approval_steps set status = 'pending' where document_id = p_doc and step_no = d.current_step + 1;
  update public.documents set current_step = d.current_step + 1, file_path = p_file_path, file_version = file_version + 1
   where id = p_doc;
  return jsonb_build_object('status', 'in_progress', 'current_step', d.current_step + 1);
end $$;

-- 최종 결재 후 문서번호까지 기록한 파일로 교체 (마지막 결재자)
create function public.set_final_file(p_doc uuid, p_file_path text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.documents where id = p_doc and status = 'approved')
     or not public.can_write_document_file(p_doc) then
    raise exception '파일을 바꿀 수 없습니다';
  end if;
  perform set_config('app.via_rpc', 'on', true);
  update public.documents set file_path = p_file_path, file_version = file_version + 1 where id = p_doc;
end $$;

-- 반려: 지금 차례인 결재자. 기안자가 고쳐서 다시 상신할 수 있다.
create function public.reject_document(p_doc uuid, p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.documents;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.status <> 'in_progress' then raise exception '결재 중인 문서가 아닙니다'; end if;
  if not exists (select 1 from public.approval_steps
                 where document_id = p_doc and step_no = d.current_step and approver_id = auth.uid()) then
    raise exception '지금은 결재 차례가 아닙니다';
  end if;
  if coalesce(trim(p_comment), '') = '' then raise exception '반려 사유를 적어 주세요'; end if;
  update public.approval_steps set status = 'rejected', acted_at = now(), comment = p_comment
   where document_id = p_doc and step_no = d.current_step;
  update public.approval_steps set status = 'waiting' where document_id = p_doc and step_no > d.current_step;
  perform set_config('app.via_rpc', 'on', true);
  update public.documents set status = 'rejected', current_step = null where id = p_doc;
  return jsonb_build_object('status', 'rejected');
end $$;

-- 회수: 아직 아무도 결재하지 않았을 때 기안자가 되돌린다 (다시 작성 중으로)
create function public.withdraw_document(p_doc uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d public.documents;
begin
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.drafter_id <> auth.uid() or d.status <> 'in_progress' or d.current_step <> 2 then
    raise exception '회수할 수 없습니다 (이미 결재가 진행되었습니다)';
  end if;
  delete from public.approval_steps where document_id = p_doc;
  perform set_config('app.via_rpc', 'on', true);
  update public.documents set status = 'draft', current_step = null, submitted_at = null where id = p_doc;
end $$;

-- 내 결재 현황 숫자 (메인 화면)
create function public.my_counts() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'todo',     (select count(*) from public.approval_steps s join public.documents d on d.id = s.document_id
                  where s.approver_id = auth.uid() and s.status = 'pending' and d.status = 'in_progress'),
    'progress', (select count(*) from public.documents where drafter_id = auth.uid() and status = 'in_progress'),
    'rejected', (select count(*) from public.documents where drafter_id = auth.uid() and status = 'rejected'),
    'drafts',   (select count(*) from public.documents where drafter_id = auth.uid() and status = 'draft'),
    'done_month', (select count(*) from public.documents where drafter_id = auth.uid() and status = 'approved'
                  and completed_at >= date_trunc('month', now()))
  )
$$;

-- 문서 목록 (결재선 요약 포함). box: todo | mine | involved | all(결재 완료 문서함)
--   p_unit: 기관(본회·부설), p_series: internal | external, p_team: 기안 팀, p_year: 완료 연도
create function public.list_documents(
  p_box text, p_status text default null, p_search text default null, p_limit int default 300,
  p_unit uuid default null, p_series text default null, p_team text default null, p_year int default null)
returns setof jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(d) || jsonb_build_object(
           'drafter_name', p.name,
           'drafter_position', p.position,
           'unit_name', u.name,
           'attach_count', (select count(*) from public.attachments a where a.document_id = d.id),
           'steps', (select jsonb_agg(jsonb_build_object('step_no', s.step_no, 'name', s.name, 'position', s.position,
                                                         'status', s.status, 'acted_at', s.acted_at, 'approver_id', s.approver_id, 'delegated', s.delegated)
                                      order by s.step_no)
                     from public.approval_steps s where s.document_id = d.id))
  from public.documents d
  join public.profiles p on p.id = d.drafter_id
  join public.org_units u on u.id = d.unit_id
  where public.can_view_document(d.id)
    and (p_status is null or d.status = p_status)
    and (p_unit is null or d.unit_id = p_unit)
    and (p_series is null or d.series = p_series)
    and (p_team is null or d.drafter_team = p_team)
    and (p_year is null or extract(year from (d.completed_at at time zone 'Asia/Seoul')) = p_year)
    and (p_search is null or d.title ilike '%' || p_search || '%' or d.doc_no ilike '%' || p_search || '%'
         or d.body_text ilike '%' || p_search || '%')
    and case p_box
          when 'todo' then exists (select 1 from public.approval_steps s where s.document_id = d.id
                                    and s.approver_id = auth.uid() and s.status = 'pending' and d.status = 'in_progress')
          when 'mine' then d.drafter_id = auth.uid()
          when 'involved' then exists (select 1 from public.approval_steps s where s.document_id = d.id
                                        and s.approver_id = auth.uid() and s.step_no > 1 and s.status in ('approved', 'rejected'))
          when 'all' then d.status = 'approved'
          else false
        end
  order by coalesce(d.completed_at, d.submitted_at, d.created_at) desc
  limit p_limit
$$;

-- 첨부파일함: 볼 수 있는 문서의 첨부를 모두 (결재 완료 문서는 직원 모두)
--   p_series: internal | external | form, p_scope: done(결재 완료만, 기본) | all
create function public.list_attachments(
  p_unit uuid default null, p_series text default null, p_year int default null,
  p_search text default null, p_scope text default 'done', p_limit int default 500)
returns setof jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(a) || jsonb_build_object(
           'doc_title', d.title, 'doc_no', d.doc_no, 'doc_status', d.status, 'series', d.series,
           'unit_id', d.unit_id, 'unit_name', u.name, 'completed_at', d.completed_at,
           'uploader_name', p.name)
  from public.attachments a
  join public.documents d on d.id = a.document_id
  join public.org_units u on u.id = d.unit_id
  join public.profiles p on p.id = a.uploaded_by
  where public.can_view_document(d.id)
    and (p_scope = 'all' or d.status = 'approved')
    and (p_unit is null or d.unit_id = p_unit)
    and (p_series is null or d.series = p_series)
    and (p_year is null or extract(year from (coalesce(d.completed_at, a.created_at) at time zone 'Asia/Seoul')) = p_year)
    and (p_search is null or a.name ilike '%' || p_search || '%' or d.title ilike '%' || p_search || '%'
         or d.doc_no ilike '%' || p_search || '%')
  order by coalesce(d.completed_at, a.created_at) desc, a.created_at
  limit p_limit
$$;

-- 내 도장 이미지 경로 저장
create function public.set_my_stamp(p_path text) returns void
language sql security definer set search_path = public as $$
  update public.profiles set stamp_path = p_path where id = auth.uid()
$$;

-- 내 정보에서 팀·소속 기관 바꾸기 (팀은 관리자가 정한 목록 안에서)
create function public.set_my_team(p_team text, p_unit uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_team, '') <> '' and not exists (select 1 from public.org_settings where id = 1 and p_team = any (teams)) then
    raise exception '팀 목록에 없는 팀입니다';
  end if;
  if p_unit is not null and not exists (select 1 from public.org_units where id = p_unit and is_active) then
    raise exception '기관을 찾을 수 없습니다';
  end if;
  update public.profiles set department = coalesce(p_team, ''), unit_id = p_unit where id = auth.uid();
end $$;

-- 연차 현황: 기본 일수, 쓴 일수(결재 완료), 결재 중인 일수, 남은 일수. 본인 것만, 관리자는 전체.
create function public.leave_balance(p_year int) returns setof jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'user_id', p.id, 'name', p.name, 'position', p.position, 'team', p.department,
    'quota', coalesce(q.days, s.annual_leave_days),
    'quota_custom', q.days is not null,
    'used', coalesce(u.used, 0),
    'pending', coalesce(w.pending, 0),
    'remaining', coalesce(q.days, s.annual_leave_days) - coalesce(u.used, 0))
  from public.profiles p
  cross join public.org_settings s
  left join public.leave_quota q on q.user_id = p.id and q.year = p_year
  left join (select user_id, sum(days) as used from public.leave_records
              where year = p_year and deduct group by user_id) u on u.user_id = p.id
  left join (select drafter_id, sum((leave ->> 'days')::numeric) as pending from public.documents
              where kind = 'leave' and status = 'in_progress' and leave is not null
                and public.leave_deducts(coalesce(leave ->> 'type', '연차'))
                and extract(year from (leave ->> 'start')::date) = p_year
              group by drafter_id) w on w.drafter_id = p.id
  where p.is_active and (p.id = auth.uid() or public.is_admin())
  order by p.sort_order, p.name
$$;

-- ── 파일 저장소 ──────────────────────────────────────────────────
insert into storage.buckets (id, name, public) values
  ('docs', 'docs', false), ('templates', 'templates', false), ('stamps', 'stamps', false), ('branding', 'branding', false),
  ('attachments', 'attachments', false)
on conflict (id) do nothing;

-- docs/{문서id}/v{n}.hwpx
create policy "docs: read" on storage.objects for select to authenticated
  using (bucket_id = 'docs' and public.can_view_document(((storage.foldername(name))[1])::uuid));
create policy "docs: write" on storage.objects for insert to authenticated
  with check (bucket_id = 'docs' and public.can_write_document_file(((storage.foldername(name))[1])::uuid));
create policy "docs: overwrite" on storage.objects for update to authenticated
  using (bucket_id = 'docs' and public.can_write_document_file(((storage.foldername(name))[1])::uuid));

create policy "templates: read" on storage.objects for select to authenticated using (bucket_id = 'templates');
create policy "templates: admin write" on storage.objects for insert to authenticated
  with check (bucket_id = 'templates' and public.is_admin());
create policy "templates: admin update" on storage.objects for update to authenticated
  using (bucket_id = 'templates' and public.is_admin());

-- branding/logo-*.png (대표 로고)
create policy "branding: read" on storage.objects for select to authenticated using (bucket_id = 'branding');
create policy "branding: admin write" on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.is_admin());
create policy "branding: admin update" on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.is_admin());

-- stamps/{사용자id}/stamp.png
create policy "stamps: read" on storage.objects for select to authenticated using (bucket_id = 'stamps');
create policy "stamps: own write" on storage.objects for insert to authenticated
  with check (bucket_id = 'stamps' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
create policy "stamps: own update" on storage.objects for update to authenticated
  using (bucket_id = 'stamps' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

create policy "attachments: read file" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.can_view_document(((storage.foldername(name))[1])::uuid));
create policy "attachments: write file" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and public.can_attach(((storage.foldername(name))[1])::uuid));
create policy "attachments: delete file" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and public.can_attach(((storage.foldername(name))[1])::uuid));
