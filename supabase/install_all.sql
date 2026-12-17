-- 모두의 결재: 새 Supabase 프로젝트 설치용 SQL (0001_eapproval.sql ~ 0015_grants.sql 을 이어 붙임)
-- SQL Editor 에 이 파일 전체를 붙여 넣고 Run 을 누르세요. 새 프로젝트에 한 번만 실행합니다.

-- ===== 0001_eapproval.sql =====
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


-- ===== 0002_accounting.sql =====
-- ════════════════════════════════════════════════════════════════
-- 5단계: 회계 (단식부기, 세입·세출 결의서 방식)
--   회계시설(장부)마다: 계정과목(관·항·목·세목) · 통장계좌 · 결의서(목) + 전표(세목) · 계좌간 이체
--                      · 예산(본예산·추경, 재원별) · 증빙 파일 · 월 마감
--   보고·고치는 사람: 관리자와 '회계 담당'으로 지정된 직원만
-- ════════════════════════════════════════════════════════════════

alter table public.profiles add column can_account boolean not null default false;

create function public.can_account() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (is_admin or can_account) and is_active from public.profiles where id = auth.uid()), false)
$$;

-- ── 회계시설 (장부): 복지관 / 후원금 / 주간보호센터 … ─────────
create table public.acct_books (
  id               uuid primary key default gen_random_uuid(),
  code             text not null default '',                                  -- 001, 002 …
  name             text not null unique check (length(btrim(name)) between 1 and 60),
  unit_id          uuid references public.org_units (id) on delete set null,  -- 관련 기관 (결재 문서 연결)
  org_name         text not null default '' check (length(org_name) <= 60),   -- 회계 문서에 찍는 기관명 (비우면 본회 이름)
  approval_titles  text[] not null default '{담당,팀장,사무국장,관장}'
                   check (cardinality(approval_titles) between 2 and 6),       -- 결의서·품의서 결재란
  sort_order       int not null default 0,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now()
);

-- ── 계정과목: 세입(in)/세출(out) × 관(1) > 항(2) > 목(3) > 세목(4) ─
create table public.acct_accounts (
  id          uuid primary key default gen_random_uuid(),
  book_id     uuid not null references public.acct_books (id) on delete cascade,
  side        text not null check (side in ('in', 'out')),
  level       smallint not null check (level between 1 and 4),
  parent_id   uuid references public.acct_accounts (id) on delete restrict,
  name        text not null check (length(btrim(name)) between 1 and 60),
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  check ((level = 1) = (parent_id is null))
);
create unique index acct_accounts_name on public.acct_accounts
  (book_id, side, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), name);
create index acct_accounts_parent on public.acct_accounts (parent_id);

-- ── 통장계좌 ────────────────────────────────────────────────────
create table public.acct_bank_accounts (
  id            uuid primary key default gen_random_uuid(),
  book_id       uuid not null references public.acct_books (id) on delete cascade,
  name          text not null check (length(btrim(name)) between 1 and 60),   -- 계좌명: 복지관_운영비
  bank          text not null default '' check (length(bank) <= 30),          -- 은행명
  deposit_kind  text not null default '' check (length(deposit_kind) <= 40),  -- 예금명: 보통예금
  account_no    text not null default '' check (length(account_no) <= 40),
  holder        text not null default '' check (length(holder) <= 60),        -- 예금주
  branch        text not null default '' check (length(branch) <= 40),        -- 개설지점
  opened_on     date,
  sort_order    int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (book_id, name)
);

-- ── 결의서 (목 단위) ────────────────────────────────────────────
-- 증빙서번호: YYMMDD-0030-001 (수입) / YYMMDD-0031-002 (지출). 끝 번호는 시설·날짜마다 수입·지출 통틀어 1부터.
create table public.acct_vouchers (
  id            uuid primary key default gen_random_uuid(),
  book_id       uuid not null references public.acct_books (id) on delete restrict,
  side          text not null check (side in ('in', 'out')),
  voucher_no    text not null default '',
  seq           int not null default 0,
  entry_date    date not null,                                   -- 등기일
  propose_date  date not null,                                   -- 발의일
  mok_id        uuid not null references public.acct_accounts (id) on delete restrict,
  summary       text not null check (length(btrim(summary)) between 1 and 200),   -- 적요 (건명)
  detail        text not null default '' check (length(detail) <= 4000),        -- 적요 내용
  remark        text not null default '' check (length(remark) <= 200),         -- 비고
  payer         text not null default '' check (length(payer) <= 40),           -- 수입원 / 지출원
  writer        text not null default '' check (length(writer) <= 40),          -- 작성자
  amount        bigint not null default 0,                       -- 전표 합계 (자동)
  document_id   uuid references public.documents (id) on delete set null,      -- 관련 결재 문서
  pumui         jsonb,      -- 지출결의서에 붙는 품의: {"due":"2026-12-18","action":"지급","items":[{"name":"","qty":1,"price":0}]}
  created_by    uuid references public.profiles (id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_by    uuid references public.profiles (id),
  updated_at    timestamptz,
  unique (book_id, voucher_no)
);
create index acct_vouchers_date on public.acct_vouchers (book_id, entry_date);

-- ── 전표 (세목 단위, 결의서 한 장에 여러 줄) ───────────────────
create table public.acct_lines (
  id               uuid primary key default gen_random_uuid(),
  voucher_id       uuid not null references public.acct_vouchers (id) on delete cascade,
  line_no          smallint not null default 1,
  account_id       uuid not null references public.acct_accounts (id) on delete restrict,   -- 세목
  summary          text not null default '' check (length(summary) <= 200),               -- 세목적요
  amount           bigint not null check (amount <> 0 and abs(amount) < 1000000000000),   -- 환불은 마이너스
  bank_account_id  uuid not null references public.acct_bank_accounts (id) on delete restrict,
  counterparty     text not null default '' check (length(counterparty) <= 100),          -- 거래처
  source           text not null default '자부담금'
                   check (source in ('국비', '시도비', '시군구비', '보조금', '자부담금', '후원금', '수익사업', '외부기금'))  -- 재원
);
create index acct_lines_voucher on public.acct_lines (voucher_id);
create index acct_lines_account on public.acct_lines (account_id);

-- ── 통장계좌간 이체 (수입·지출 결산에는 들어가지 않음) ─────────
create table public.acct_transfers (
  id           uuid primary key default gen_random_uuid(),
  book_id      uuid not null references public.acct_books (id) on delete restrict,
  entry_date   date not null,
  from_id      uuid not null references public.acct_bank_accounts (id) on delete restrict,
  to_id        uuid not null references public.acct_bank_accounts (id) on delete restrict,
  amount       bigint not null check (amount > 0 and amount < 1000000000000),
  summary      text not null check (length(btrim(summary)) between 1 and 200),
  created_by   uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now(),
  check (from_id <> to_id)
);

-- ── 예산: 세목 × 연도 × 차수(0 본예산, 1 추경1 …), 재원별 금액 ─
create table public.acct_budgets (
  account_id  uuid not null references public.acct_accounts (id) on delete cascade,
  year        int not null check (year between 2000 and 2100),
  version     smallint not null default 0 check (version between 0 and 9),
  amounts     jsonb not null default '{}',          -- {"자부담금": 1000000, "보조금": 0, …}
  amount      bigint not null default 0,            -- 재원 합계 (자동)
  basis       text not null default '' check (length(basis) <= 2000),   -- 산출근거
  updated_at  timestamptz not null default now(),
  primary key (account_id, year, version)
);

-- ── 증빙 파일 ───────────────────────────────────────────────────
create table public.acct_receipts (
  id           uuid primary key default gen_random_uuid(),
  voucher_id   uuid not null references public.acct_vouchers (id) on delete cascade,
  name         text not null,
  size         bigint not null,
  mime         text not null default '',
  path         text not null unique,
  uploaded_by  uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now()
);

-- ── 월 마감 ─────────────────────────────────────────────────────
create table public.acct_locks (
  book_id    uuid not null references public.acct_books (id) on delete cascade,
  ym         text not null check (ym ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  locked_by  uuid references public.profiles (id) default auth.uid(),
  locked_at  timestamptz not null default now(),
  primary key (book_id, ym)
);

-- ── 규칙 ────────────────────────────────────────────────────────
create function public.acct_assert_open(p_book uuid, p_date date) returns void
language plpgsql stable set search_path = public as $$
begin
  if exists (select 1 from acct_locks where book_id = p_book and ym = to_char(p_date, 'YYYY-MM')) then
    raise exception '%년 %월은 마감된 달입니다. 마감을 풀어야 고칠 수 있습니다.', to_char(p_date, 'YYYY'), to_char(p_date, 'MM');
  end if;
end $$;

create function public.acct_check_account() returns trigger
language plpgsql set search_path = public as $$
declare p acct_accounts;
begin
  if tg_op = 'UPDATE' and (new.book_id <> old.book_id or new.side <> old.side or new.level <> old.level
                           or new.parent_id is distinct from old.parent_id) then
    raise exception '계정의 위치(관·항·목)는 바꿀 수 없습니다. 새로 만들고 옛 계정은 사용 안 함으로 두세요.';
  end if;
  if new.parent_id is not null then
    select * into p from acct_accounts where id = new.parent_id;
    if p.book_id <> new.book_id or p.side <> new.side or p.level <> new.level - 1 then
      raise exception '상위 계정이 맞지 않습니다';
    end if;
  end if;
  return new;
end $$;
create trigger acct_check_account before insert or update on public.acct_accounts
  for each row execute function public.acct_check_account();

create function public.acct_check_voucher() returns trigger
language plpgsql set search_path = public as $$
declare m acct_accounts;
begin
  if tg_op in ('UPDATE', 'DELETE') then perform acct_assert_open(old.book_id, old.entry_date); end if;
  if tg_op = 'DELETE' then return old; end if;
  perform acct_assert_open(new.book_id, new.entry_date);
  select * into m from acct_accounts where id = new.mok_id;
  if m.level <> 3 or m.book_id <> new.book_id or m.side <> new.side then
    raise exception '결의서의 목 계정이 맞지 않습니다 (같은 시설의 % 목이어야 합니다)', case new.side when 'in' then '세입' else '세출' end;
  end if;
  if new.pumui is not null and new.side = 'in' then new.pumui := null; end if;
  if tg_op = 'UPDATE' then
    new.book_id := old.book_id; new.created_by := old.created_by; new.created_at := old.created_at;
    -- 전표 합계(amount)만 바뀐 것은 '수정'으로 치지 않는다
    if (new.side, new.entry_date, new.propose_date, new.mok_id, new.summary, new.detail, new.remark, new.payer, new.writer, new.document_id, new.pumui)
       is distinct from (old.side, old.entry_date, old.propose_date, old.mok_id, old.summary, old.detail, old.remark, old.payer, old.writer, old.document_id, old.pumui) then
      new.updated_by := auth.uid(); new.updated_at := now();
    else
      new.updated_by := old.updated_by; new.updated_at := old.updated_at;
    end if;
  end if;
  -- 증빙서번호: 새로 만들거나 날짜·수입/지출이 바뀌면 다시 매긴다
  if tg_op = 'INSERT' or new.entry_date <> old.entry_date then
    perform pg_advisory_xact_lock(hashtext('acct_no:' || new.book_id || new.entry_date));
    select coalesce(max(seq), 0) + 1 into new.seq from acct_vouchers where book_id = new.book_id and entry_date = new.entry_date;
  else
    new.seq := old.seq;
  end if;
  new.voucher_no := to_char(new.entry_date, 'YYMMDD') || '-' || case new.side when 'in' then '0030' else '0031' end
                    || '-' || lpad(new.seq::text, 3, '0');
  return new;
end $$;
create trigger acct_check_voucher before insert or update or delete on public.acct_vouchers
  for each row execute function public.acct_check_voucher();

create function public.acct_check_line() returns trigger
language plpgsql set search_path = public as $$
declare v acct_vouchers; a acct_accounts;
begin
  select * into v from acct_vouchers where id = coalesce(new.voucher_id, old.voucher_id);
  if v.id is not null then perform acct_assert_open(v.book_id, v.entry_date); end if;
  if tg_op = 'DELETE' then return old; end if;
  select * into a from acct_accounts where id = new.account_id;
  if a.level <> 4 or a.parent_id <> v.mok_id then
    raise exception '전표의 세목은 결의서 목(%) 아래 세목이어야 합니다', (select name from acct_accounts where id = v.mok_id);
  end if;
  if not exists (select 1 from acct_bank_accounts where id = new.bank_account_id and book_id = v.book_id) then
    raise exception '다른 시설의 통장계좌는 쓸 수 없습니다';
  end if;
  return new;
end $$;
create trigger acct_check_line before insert or update or delete on public.acct_lines
  for each row execute function public.acct_check_line();

-- 결의서 금액 = 전표 합계
create function public.acct_sum_lines() returns trigger
language plpgsql security definer set search_path = public as $$
declare vid uuid := coalesce(new.voucher_id, old.voucher_id);
begin
  update acct_vouchers set amount = coalesce((select sum(amount) from acct_lines where voucher_id = vid), 0)
   where id = vid and amount is distinct from coalesce((select sum(amount) from acct_lines where voucher_id = vid), 0);
  return null;
end $$;
create trigger acct_sum_lines after insert or update or delete on public.acct_lines
  for each row execute function public.acct_sum_lines();

create function public.acct_check_transfer() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform acct_assert_open(old.book_id, old.entry_date); end if;
  if tg_op = 'DELETE' then return old; end if;
  perform acct_assert_open(new.book_id, new.entry_date);
  if (select count(*) from acct_bank_accounts where id in (new.from_id, new.to_id) and book_id = new.book_id) <> 2 then
    raise exception '같은 시설의 통장계좌끼리만 이체할 수 있습니다';
  end if;
  return new;
end $$;
create trigger acct_check_transfer before insert or update or delete on public.acct_transfers
  for each row execute function public.acct_check_transfer();

create function public.acct_check_budget() returns trigger
language plpgsql set search_path = public as $$
begin
  if (select level from acct_accounts where id = new.account_id) <> 4 then raise exception '예산은 세목에만 넣습니다'; end if;
  new.amount := coalesce((select sum((value)::bigint) from jsonb_each_text(new.amounts)), 0);
  new.updated_at := now();
  return new;
end $$;
create trigger acct_check_budget before insert or update on public.acct_budgets
  for each row execute function public.acct_check_budget();

-- ── 권한 ────────────────────────────────────────────────────────
alter table public.acct_books         enable row level security;
alter table public.acct_accounts      enable row level security;
alter table public.acct_bank_accounts enable row level security;
alter table public.acct_vouchers      enable row level security;
alter table public.acct_lines         enable row level security;
alter table public.acct_transfers     enable row level security;
alter table public.acct_budgets       enable row level security;
alter table public.acct_receipts      enable row level security;
alter table public.acct_locks         enable row level security;

-- 회계시설은 관리자만 만들고 바꾼다 (결재란 이름 포함)
create policy "acct: books read"  on public.acct_books for select to authenticated using (public.can_account());
create policy "acct: books admin" on public.acct_books for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "acct: accounts"  on public.acct_accounts      for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: banks"     on public.acct_bank_accounts for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: vouchers"  on public.acct_vouchers      for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: lines"     on public.acct_lines         for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: transfers" on public.acct_transfers     for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: budgets"   on public.acct_budgets       for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: locks"     on public.acct_locks         for all to authenticated using (public.can_account()) with check (public.can_account());
create policy "acct: receipts read"   on public.acct_receipts for select to authenticated using (public.can_account());
create policy "acct: receipts add"    on public.acct_receipts for insert to authenticated
  with check (public.can_account() and uploaded_by = auth.uid()
              and size <= (select attach_max_kb from public.org_settings where id = 1)::bigint * 1024
              and path like voucher_id::text || '/%');
create policy "acct: receipts delete" on public.acct_receipts for delete to authenticated using (public.can_account());

-- ── 조회 함수 ───────────────────────────────────────────────────
-- 기간 안의 모든 돈 움직임 (전표 + 이체). 장부·원장·결산은 화면에서 이것으로 계산한다.
create function public.acct_postings(p_book uuid, p_from date, p_to date)
returns table (
  kind text, entry_date date, voucher_id uuid, voucher_no text, side text, mok_id uuid, account_id uuid,
  summary text, line_summary text, amount bigint, bank_account_id uuid, to_bank_account_id uuid,
  source text, counterparty text, line_no smallint, document_id uuid, receipt_count int
)
language sql stable security invoker set search_path = public as $$
  select kind, entry_date, voucher_id, voucher_no, side, mok_id, account_id, summary, line_summary, amount, bank_account_id,
         to_bank_account_id, source, counterparty, line_no, document_id, receipt_count
  from (
  select 'line' as kind, v.entry_date, v.id as voucher_id, v.voucher_no, v.side, v.mok_id, l.account_id,
         v.summary, l.summary as line_summary, l.amount, l.bank_account_id, null::uuid as to_bank_account_id,
         l.source, l.counterparty, l.line_no, v.document_id,
         (select count(*)::int from acct_receipts r where r.voucher_id = v.id) as receipt_count, v.seq
    from acct_vouchers v join acct_lines l on l.voucher_id = v.id
   where v.book_id = p_book and v.entry_date between p_from and p_to
  union all
  select 'transfer', t.entry_date, t.id, '', 'transfer', null, null,
         t.summary, '', t.amount, t.from_id, t.to_id, '', '', 1::smallint, null, 0, 100000
    from acct_transfers t
   where t.book_id = p_book and t.entry_date between p_from and p_to
  ) u
  order by entry_date, seq, line_no     -- 같은 날은 증빙서번호 끝 번호 순 (이체는 그날 맨 뒤)
$$;

-- 결의서 저장: 결의서와 전표 줄을 한 번에 (전표는 통째로 바꿔 넣는다). p_id 가 없으면 새로 만든다.
create function public.acct_save_voucher(p_id uuid, p_voucher jsonb, p_lines jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  vid uuid := p_id; l jsonb; i int := 0;
  d date := (p_voucher ->> 'entry_date')::date;
  pu jsonb := case when jsonb_typeof(p_voucher -> 'pumui') = 'object' then p_voucher -> 'pumui' end;
begin
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception '전표(세목) 줄을 하나 이상 넣으세요'; end if;
  if vid is null then
    insert into acct_vouchers (book_id, side, entry_date, propose_date, mok_id, summary, detail, remark, payer, writer, document_id, pumui)
    values ((p_voucher ->> 'book_id')::uuid, p_voucher ->> 'side', d, coalesce((p_voucher ->> 'propose_date')::date, d),
            (p_voucher ->> 'mok_id')::uuid, p_voucher ->> 'summary', coalesce(p_voucher ->> 'detail', ''),
            coalesce(p_voucher ->> 'remark', ''), coalesce(p_voucher ->> 'payer', ''), coalesce(p_voucher ->> 'writer', ''),
            nullif(p_voucher ->> 'document_id', '')::uuid, pu)
    returning id into vid;
  else
    delete from acct_lines where voucher_id = vid;
    update acct_vouchers set side = p_voucher ->> 'side', entry_date = d, propose_date = coalesce((p_voucher ->> 'propose_date')::date, d),
           mok_id = (p_voucher ->> 'mok_id')::uuid, summary = p_voucher ->> 'summary', detail = coalesce(p_voucher ->> 'detail', ''),
           remark = coalesce(p_voucher ->> 'remark', ''), payer = coalesce(p_voucher ->> 'payer', ''),
           writer = coalesce(p_voucher ->> 'writer', ''), document_id = nullif(p_voucher ->> 'document_id', '')::uuid, pumui = pu
     where id = vid;
    if not found then raise exception '결의서를 찾을 수 없습니다'; end if;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    insert into acct_lines (voucher_id, line_no, account_id, summary, amount, bank_account_id, counterparty, source)
    values (vid, i, (l ->> 'account_id')::uuid, coalesce(l ->> 'summary', ''), (l ->> 'amount')::bigint,
            (l ->> 'bank_account_id')::uuid, coalesce(l ->> 'counterparty', ''), coalesce(nullif(l ->> 'source', ''), '자부담금'));
  end loop;
  return vid;
end $$;

-- 기간 합계: 수입·지출 결의서 건수와 금액
create function public.acct_sums(p_book uuid, p_from date, p_to date)
returns table (in_count int, in_sum bigint, out_count int, out_sum bigint)
language sql stable security invoker set search_path = public as $$
  select count(*) filter (where side = 'in')::int, coalesce(sum(amount) filter (where side = 'in'), 0)::bigint,
         count(*) filter (where side = 'out')::int, coalesce(sum(amount) filter (where side = 'out'), 0)::bigint
    from acct_vouchers where book_id = p_book and entry_date between p_from and p_to
$$;

-- 기본 계정과목: 관 > 항 > 목 > 세목. 이미 있는 이름은 건너뛴다.
create function public.acct_seed_defaults(p_book uuid) returns int
language plpgsql security invoker set search_path = public as $$
declare
  tree jsonb := $json$[
    ["in", "사업수입", [["사업수입", [["교육사업수입", ["교육사업수입"]], ["기타사업수입", ["대관수입", "기타사업수입"]]]]]],
    ["in", "회비수입", [["회비수입", [["회비", ["정회원 회비", "특별회비"]]]]]],
    ["in", "후원금수입", [["후원금", [["지정후원금", ["지정후원금"]], ["비지정후원금", ["비지정후원금"]]]]]],
    ["in", "보조금수입", [["보조금", [["국고보조금", ["국고보조금"]], ["지방자치단체보조금", ["지방자치단체보조금"]]]]]],
    ["in", "이월금", [["이월금", [["이월금", ["전년도 이월금"]]]]]],
    ["in", "잡수입", [["잡수입", [["잡수입", ["불용품 매각대", "기타예금 이자수입", "기타 잡수입"]]]]]],
    ["out", "사무비", [
      ["인건비", [["급여", ["급여"]], ["직책수당", ["직책수당"]], ["제수당", ["제수당"]], ["퇴직금", ["퇴직적립금"]],
                 ["사회보험부담금", ["국민연금", "건강보험", "장기요양보험", "고용보험", "산재보험"]]]],
      ["업무추진비", [["기관운영비", ["기관운영비"]], ["회의비", ["회의비"]]]],
      ["운영비", [["수용비 및 수수료", ["사무용품비", "임대료", "일반수용비"]],
                 ["기타운영비", ["야근식대, 정수기 등", "직원 식대", "여비"]],
                 ["공공요금 및 제세공과금", ["통신요금", "우편요금", "보험료 및 기타요금", "관리비(전기, 수도 포함)", "기타세금 등"]]]]]],
    ["out", "재산조성비", [["시설비", [["시설비", ["시설비"]], ["자산취득비", ["비품 및 기타자산 구입비", "장비구입비"]],
                                      ["시설장비유지비", ["시설장비유지비"]]]]]],
    ["out", "사업비", [["사업비", [["교육사업비", ["강사비", "인쇄비 및 홍보비", "다과비", "대관료", "교육진행비"]],
                                  ["연구사업비", ["연구용역비", "회의비"]], ["기타사업비", ["기타사업비"]]]]]],
    ["out", "잡지출", [["잡지출", [["잡지출", ["잡지출"]]]]]],
    ["out", "예비비 및 기타", [["예비비 및 기타", [["예비비 및 기타", ["예비비 및 기타"]]]]]]
  ]$json$;
  g jsonb; h jsonb; m jsonb; s jsonb;
  id1 uuid; id2 uuid; id3 uuid; n int := 0; o1 int := 0; o2 int; o3 int; o4 int; c int;
  function_side text;
begin
  if not public.can_account() then raise exception '회계 담당만 할 수 있습니다'; end if;
  for g in select * from jsonb_array_elements(tree) loop
    o1 := o1 + 10; function_side := g->>0;
    insert into acct_accounts (book_id, side, level, name, sort_order) values (p_book, function_side, 1, g->>1, o1)
      on conflict do nothing returning id into id1;
    if id1 is null then select id into id1 from acct_accounts where book_id = p_book and side = function_side and level = 1 and name = g->>1;
    else n := n + 1; end if;
    o2 := 0;
    for h in select * from jsonb_array_elements(g->2) loop
      o2 := o2 + 10; id2 := null;
      insert into acct_accounts (book_id, side, level, parent_id, name, sort_order) values (p_book, function_side, 2, id1, h->>0, o2)
        on conflict do nothing returning id into id2;
      if id2 is null then select id into id2 from acct_accounts where parent_id = id1 and name = h->>0; else n := n + 1; end if;
      o3 := 0;
      for m in select * from jsonb_array_elements(h->1) loop
        o3 := o3 + 10; id3 := null;
        insert into acct_accounts (book_id, side, level, parent_id, name, sort_order) values (p_book, function_side, 3, id2, m->>0, o3)
          on conflict do nothing returning id into id3;
        if id3 is null then select id into id3 from acct_accounts where parent_id = id2 and name = m->>0; else n := n + 1; end if;
        o4 := 0;
        for s in select * from jsonb_array_elements(m->1) loop
          o4 := o4 + 10;
          insert into acct_accounts (book_id, side, level, parent_id, name, sort_order) values (p_book, function_side, 4, id3, s#>>'{}', o4)
            on conflict do nothing;
          get diagnostics c = row_count; n := n + c;
        end loop;
      end loop;
    end loop;
    id1 := null;
  end loop;
  return n;
end $$;

-- 전년도 이월금: 작년 말 통장계좌별 잔액을 올해 1월 1일 '이월금' 수입결의서로 넣는다. 이미 넣은 계좌는 건너뛴다.
create function public.acct_carry_over(p_book uuid, p_year int) returns int
language plpgsql security invoker set search_path = public as $$
declare
  sub acct_accounts; b record; v uuid; n int := 0; d date := make_date(p_year, 1, 1);
begin
  if not public.can_account() then raise exception '회계 담당만 할 수 있습니다'; end if;
  select * into sub from acct_accounts where book_id = p_book and side = 'in' and level = 4 and name like '%이월금%' and is_active
   order by sort_order limit 1;
  if sub.id is null then raise exception '세입 계정에 이름에 ''이월금''이 들어간 세목이 없습니다. 계정과목에서 먼저 만드세요.'; end if;
  for b in
    select a.id, a.name,
           coalesce((select sum(case when vv.side = 'in' then l.amount else -l.amount end) from acct_lines l join acct_vouchers vv on vv.id = l.voucher_id
                      where l.bank_account_id = a.id and vv.entry_date between make_date(p_year - 1, 1, 1) and make_date(p_year - 1, 12, 31)), 0)
         + coalesce((select sum(case when t.to_id = a.id then t.amount else -t.amount end) from acct_transfers t
                      where (t.to_id = a.id or t.from_id = a.id) and t.entry_date between make_date(p_year - 1, 1, 1) and make_date(p_year - 1, 12, 31)), 0) as bal
      from acct_bank_accounts a where a.book_id = p_book
  loop
    continue when b.bal = 0;
    continue when exists (select 1 from acct_lines l join acct_vouchers vv on vv.id = l.voucher_id
                           where l.bank_account_id = b.id and l.account_id = sub.id and vv.entry_date = d);
    insert into acct_vouchers (book_id, side, entry_date, propose_date, mok_id, summary, writer)
      values (p_book, 'in', d, d, sub.parent_id, format('전년도 이월금(%s년)', p_year - 1),
              coalesce((select name from profiles where id = auth.uid()), ''))
      returning id into v;
    insert into acct_lines (voucher_id, line_no, account_id, summary, amount, bank_account_id)
      values (v, 1, sub.id, format('전년도 이월금(%s년) %s', p_year - 1, b.name), b.bal, b.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ── 증빙 파일 저장소: receipts/{결의서id}/{파일} ────────────────
insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false) on conflict (id) do nothing;
create policy "receipts: read" on storage.objects for select to authenticated using (bucket_id = 'receipts' and public.can_account());
create policy "receipts: write" on storage.objects for insert to authenticated with check (bucket_id = 'receipts' and public.can_account());
create policy "receipts: delete" on storage.objects for delete to authenticated using (bucket_id = 'receipts' and public.can_account());

-- ── 결의서 전자결재: 결의서 한 장을 결재 문서 하나로 올린다 ─────────
-- 결재 문서는 한글 파일 없이 기관 결의서·품의서 양식 화면으로 보인다.
-- 상신할 때의 결의서 내용(sheet)을 얼려 두어, 나중에 결의서를 고치거나 지워도 결재한 내용은 그대로 남는다.
create table public.acct_voucher_docs (
  document_id  uuid primary key references public.documents (id) on delete cascade,
  voucher_id   uuid unique references public.acct_vouchers (id) on delete set null,
  book_id      uuid not null references public.acct_books (id) on delete cascade,
  sheet        jsonb not null,
  created_by   uuid references public.profiles (id) default auth.uid(),
  created_at   timestamptz not null default now()
);
alter table public.acct_voucher_docs enable row level security;
create policy "acct: voucher docs read" on public.acct_voucher_docs for select to authenticated using (public.can_account());
-- 쓰기는 acct_link_doc 로만

-- 결의서 양식에 그릴 값 (관·항·목 이름, 전표 줄, 계좌)
create function public.acct_sheet(p_voucher uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'book', jsonb_build_object('name', b.name, 'org_name', coalesce(nullif(b.org_name, ''), (select u.name from org_units u where u.is_main order by u.name limit 1), b.name), 'approval_titles', to_jsonb(b.approval_titles)),
    'voucher', jsonb_build_object('id', v.id, 'side', v.side, 'voucher_no', v.voucher_no, 'entry_date', v.entry_date,
      'propose_date', v.propose_date, 'summary', v.summary, 'detail', v.detail, 'remark', v.remark, 'payer', v.payer,
      'writer', v.writer, 'amount', v.amount, 'pumui', v.pumui),
    'path', jsonb_build_array(coalesce(g.name, ''), coalesce(h.name, ''), m.name),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('account', a.name, 'summary', l.summary, 'amount', l.amount,
               'bank', coalesce(nullif(k.bank, ''), k.name), 'account_no', k.account_no, 'counterparty', l.counterparty,
               'source', l.source) order by l.line_no)
        from acct_lines l join acct_accounts a on a.id = l.account_id join acct_bank_accounts k on k.id = l.bank_account_id
       where l.voucher_id = v.id), '[]'::jsonb))
  from acct_vouchers v
  join acct_books b on b.id = v.book_id
  join acct_accounts m on m.id = v.mok_id
  left join acct_accounts h on h.id = m.parent_id
  left join acct_accounts g on g.id = h.parent_id
  where v.id = p_voucher and public.can_account()
$$;

-- 결의서에 결재 문서를 잇고 지금 내용을 얼린다. 결재 중이거나 끝난 문서는 바꿀 수 없다.
-- 결의서에 예전(임시저장·반려) 문서가 이어져 있었으면 그 연결을 끊고 새 문서로 잇는다.
create function public.acct_link_doc(p_voucher uuid, p_doc uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st text; sh jsonb; bk uuid;
begin
  if not public.can_account() then raise exception '회계 권한이 없습니다'; end if;
  select status into st from documents where id = p_doc and drafter_id = auth.uid();
  if st is null then raise exception '내가 기안한 문서만 이을 수 있습니다'; end if;
  if st in ('in_progress', 'approved') then raise exception '결재 중이거나 끝난 문서는 바꿀 수 없습니다'; end if;
  if exists (select 1 from acct_voucher_docs l join documents d on d.id = l.document_id
              where l.voucher_id = p_voucher and l.document_id <> p_doc and d.status in ('in_progress', 'approved')) then
    raise exception '이 결의서는 이미 결재 중이거나 결재가 끝났습니다';
  end if;
  select book_id into bk from acct_vouchers where id = p_voucher;
  sh := public.acct_sheet(p_voucher);
  if sh is null then raise exception '결의서를 찾을 수 없습니다'; end if;
  update acct_voucher_docs set voucher_id = null where voucher_id = p_voucher and document_id <> p_doc;
  insert into acct_voucher_docs (document_id, voucher_id, book_id, sheet) values (p_doc, p_voucher, bk, sh)
    on conflict (document_id) do update set voucher_id = excluded.voucher_id, book_id = excluded.book_id, sheet = excluded.sheet,
                                            created_by = auth.uid(), created_at = now();
end $$;

-- 결재 문서 화면: 문서를 볼 수 있는 사람이면 얼려 둔 결의서를 본다 (결재자는 회계 권한이 없어도 됨)
create function public.acct_doc_sheet(p_doc uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('voucher_id', l.voucher_id, 'book_id', l.book_id, 'sheet', l.sheet)
    from acct_voucher_docs l where l.document_id = p_doc and public.can_view_document(p_doc)
$$;

-- 기간 안 결의서들의 결재 상태
create function public.acct_approvals(p_book uuid, p_from date, p_to date)
returns table (voucher_id uuid, document_id uuid, status text, doc_no text, current_step int)
language sql stable security definer set search_path = public as $$
  select l.voucher_id, d.id, d.status, d.doc_no, d.current_step
    from acct_voucher_docs l
    join acct_vouchers v on v.id = l.voucher_id
    join documents d on d.id = l.document_id
   where public.can_account() and v.book_id = p_book and v.entry_date between p_from and p_to
$$;


-- ===== 0003_modoo.sql =====
-- ═══════════════════════════════════════════════════════════════
-- 모두의 결재 (MODOO): AI 키 연동 · 로고 표시 설정
--   0001·0002 다음에 Supabase SQL Editor 에서 한 번 실행합니다.
-- ═══════════════════════════════════════════════════════════════

-- 로고에 기관명이 이미 들어 있으면 왼쪽 위 기관명 글자를 숨긴다
alter table public.org_settings add column logo_hide_name boolean not null default false;

-- ── 직원 개인 AI 키 (Anthropic) ─────────────────────────────────
-- 본인만 읽고 쓴다. 관리자도 남의 키는 못 본다.
create table public.user_ai_keys (
  user_id     uuid primary key references public.profiles (id) on delete cascade default auth.uid(),
  api_key     text not null check (length(api_key) between 20 and 300),
  updated_at  timestamptz not null default now()
);
alter table public.user_ai_keys enable row level security;
create policy "ai key: own" on public.user_ai_keys for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── 기관 공용 AI 키 ─────────────────────────────────────────────
-- 화면(브라우저)에서는 아무도 읽을 수 없다. 관리자가 함수로 넣고 지우며,
-- 서버(Cloudflare 함수)만 service_role 로 읽어서 쓴다.
create table public.org_ai_key (
  id          int primary key default 1 check (id = 1),
  api_key     text not null check (length(api_key) between 20 and 300),
  updated_at  timestamptz not null default now()
);
alter table public.org_ai_key enable row level security;   -- 정책 없음 = API 로는 접근 불가

create function public.set_org_ai_key(p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다'; end if;
  if nullif(btrim(coalesce(p_key, '')), '') is null then
    delete from public.org_ai_key;
  else
    insert into public.org_ai_key (id, api_key) values (1, btrim(p_key))
      on conflict (id) do update set api_key = excluded.api_key, updated_at = now();
  end if;
end $$;

-- 키가 있는지와 끝 네 글자만 알려 준다 (관리자 화면 표시용)
create function public.org_ai_key_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.is_admin() then null
              else coalesce((select jsonb_build_object('set', true, 'tail', right(api_key, 4), 'updated_at', updated_at) from public.org_ai_key),
                            jsonb_build_object('set', false)) end
$$;


-- ===== 0004_import_no.sql =====
-- ═══════════════════════════════════════════════════════════════
-- 기존 회계 프로그램 자료 옮기기: 결의서를 원래 증빙서번호 그대로 넣을 수 있게 한다.
--   acct_save_voucher 의 p_voucher 에 seq(같은 날짜 안의 차례, 1부터)를 주면 그 번호를 쓰고,
--   이미 있는 번호면 거절한다. seq 가 없으면 지금처럼 그날의 다음 번호를 매긴다.
--   0001·0002·0003 다음에 Supabase SQL Editor 에서 한 번 실행합니다.
-- ═══════════════════════════════════════════════════════════════

create or replace function public.acct_check_voucher() returns trigger
language plpgsql set search_path = public as $$
declare m acct_accounts;
begin
  if tg_op in ('UPDATE', 'DELETE') then perform acct_assert_open(old.book_id, old.entry_date); end if;
  if tg_op = 'DELETE' then return old; end if;
  perform acct_assert_open(new.book_id, new.entry_date);
  select * into m from acct_accounts where id = new.mok_id;
  if m.level <> 3 or m.book_id <> new.book_id or m.side <> new.side then
    raise exception '결의서의 목 계정이 맞지 않습니다 (같은 시설의 % 목이어야 합니다)', case new.side when 'in' then '세입' else '세출' end;
  end if;
  if new.pumui is not null and new.side = 'in' then new.pumui := null; end if;
  if tg_op = 'UPDATE' then
    new.book_id := old.book_id; new.created_by := old.created_by; new.created_at := old.created_at;
    -- 전표 합계(amount)만 바뀐 것은 '수정'으로 치지 않는다
    if (new.side, new.entry_date, new.propose_date, new.mok_id, new.summary, new.detail, new.remark, new.payer, new.writer, new.document_id, new.pumui)
       is distinct from (old.side, old.entry_date, old.propose_date, old.mok_id, old.summary, old.detail, old.remark, old.payer, old.writer, old.document_id, old.pumui) then
      new.updated_by := auth.uid(); new.updated_at := now();
    else
      new.updated_by := old.updated_by; new.updated_at := old.updated_at;
    end if;
  end if;
  -- 증빙서번호: 새로 만들거나 날짜·수입/지출이 바뀌면 다시 매긴다
  if tg_op = 'INSERT' and new.seq > 0 then
    -- 기존 프로그램에서 옮겨 온 결의서: 원래 번호(같은 날짜 안의 차례)를 그대로 쓴다
    perform pg_advisory_xact_lock(hashtext('acct_no:' || new.book_id || new.entry_date));
    if exists (select 1 from acct_vouchers where book_id = new.book_id and entry_date = new.entry_date and seq = new.seq) then
      raise exception '증빙서번호 %-%-% 은(는) 이미 있습니다', to_char(new.entry_date, 'YYMMDD'),
        case new.side when 'in' then '0030' else '0031' end, lpad(new.seq::text, 3, '0');
    end if;
  elsif tg_op = 'INSERT' or new.entry_date <> old.entry_date then
    perform pg_advisory_xact_lock(hashtext('acct_no:' || new.book_id || new.entry_date));
    select coalesce(max(seq), 0) + 1 into new.seq from acct_vouchers where book_id = new.book_id and entry_date = new.entry_date;
  else
    new.seq := old.seq;
  end if;
  new.voucher_no := to_char(new.entry_date, 'YYMMDD') || '-' || case new.side when 'in' then '0030' else '0031' end
                    || '-' || lpad(new.seq::text, 3, '0');
  return new;
end $$;

create or replace function public.acct_save_voucher(p_id uuid, p_voucher jsonb, p_lines jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  vid uuid := p_id; l jsonb; i int := 0;
  d date := (p_voucher ->> 'entry_date')::date;
  pu jsonb := case when jsonb_typeof(p_voucher -> 'pumui') = 'object' then p_voucher -> 'pumui' end;
begin
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception '전표(세목) 줄을 하나 이상 넣으세요'; end if;
  if vid is null then
    insert into acct_vouchers (book_id, side, entry_date, propose_date, mok_id, summary, detail, remark, payer, writer, document_id, pumui, seq)
    values ((p_voucher ->> 'book_id')::uuid, p_voucher ->> 'side', d, coalesce((p_voucher ->> 'propose_date')::date, d),
            (p_voucher ->> 'mok_id')::uuid, p_voucher ->> 'summary', coalesce(p_voucher ->> 'detail', ''),
            coalesce(p_voucher ->> 'remark', ''), coalesce(p_voucher ->> 'payer', ''), coalesce(p_voucher ->> 'writer', ''),
            nullif(p_voucher ->> 'document_id', '')::uuid, pu, coalesce(nullif(p_voucher ->> 'seq', '')::int, 0))
    returning id into vid;
  else
    delete from acct_lines where voucher_id = vid;
    update acct_vouchers set side = p_voucher ->> 'side', entry_date = d, propose_date = coalesce((p_voucher ->> 'propose_date')::date, d),
           mok_id = (p_voucher ->> 'mok_id')::uuid, summary = p_voucher ->> 'summary', detail = coalesce(p_voucher ->> 'detail', ''),
           remark = coalesce(p_voucher ->> 'remark', ''), payer = coalesce(p_voucher ->> 'payer', ''),
           writer = coalesce(p_voucher ->> 'writer', ''), document_id = nullif(p_voucher ->> 'document_id', '')::uuid, pumui = pu
     where id = vid;
    if not found then raise exception '결의서를 찾을 수 없습니다'; end if;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    insert into acct_lines (voucher_id, line_no, account_id, summary, amount, bank_account_id, counterparty, source)
    values (vid, i, (l ->> 'account_id')::uuid, coalesce(l ->> 'summary', ''), (l ->> 'amount')::bigint,
            (l ->> 'bank_account_id')::uuid, coalesce(l ->> 'counterparty', ''), coalesce(nullif(l ->> 'source', ''), '자부담금'));
  end loop;
  return vid;
end $$;


-- ===== 0005_review_subno.sql =====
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


-- ===== 0006_usage_heartbeat.sql =====
-- 0006: 남은 용량 보기, DB 휴면 막기(매일 아주 작은 신호)

-- Supabase 무료 프로젝트는 7일 동안 요청이 없으면 일시 중지된다.
-- Cloudflare 예약 작업(keepalive 워커)이 매일 새벽 4시에 heartbeat() 를 한 번 불러 한 줄을 고친다.
create table if not exists public.app_heartbeat (
  id    int primary key default 1 check (id = 1),
  at    timestamptz not null default now(),
  count bigint not null default 0
);
insert into public.app_heartbeat (id) values (1) on conflict (id) do nothing;
alter table public.app_heartbeat enable row level security;
drop policy if exists "heartbeat: read" on public.app_heartbeat;
create policy "heartbeat: read" on public.app_heartbeat for select to authenticated using (true);

create or replace function public.heartbeat() returns timestamptz
language sql security definer set search_path = public as $$
  update public.app_heartbeat set at = now(), count = count + 1 where id = 1 returning at
$$;
grant execute on function public.heartbeat() to anon, authenticated;

-- 저장 공간 사용량 (직원 누구나 볼 수 있다): DB 크기, 저장소 버킷별 파일 수·크기, 마지막 깨우기 신호
create or replace function public.storage_usage() returns jsonb
language sql stable security definer set search_path = public, storage as $$
  select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'buckets', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket_id, 'count', n, 'bytes', b) order by bucket_id)
                         from (select bucket_id, count(*) n, coalesce(sum((metadata ->> 'size')::bigint), 0) b
                               from storage.objects group by bucket_id) t), '[]'::jsonb),
    'heartbeat_at', (select at from public.app_heartbeat where id = 1),
    'heartbeat_count', (select count from public.app_heartbeat where id = 1))
  where auth.uid() is not null
$$;


-- ===== 0007_template_delete.sql =====
-- 0007: 관리자가 공문 양식 파일을 지울 수 있게 (양식 삭제)
drop policy if exists "templates: admin delete" on storage.objects;
create policy "templates: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'templates' and public.is_admin());


-- ===== 0008_doc_delete.sql =====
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


-- ===== 0009_admin_recall.sql =====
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


-- ===== 0010_zero_line.sql =====
-- 결의서를 금액이 비어 있어도 저장할 수 있게: 전표 금액 0 을 허용한다 (나중에 채워 넣는다)
alter table public.acct_lines drop constraint if exists acct_lines_amount_check;
alter table public.acct_lines add constraint acct_lines_amount_check check (abs(amount) < 1000000000000);


-- ===== 0011_coop.sql =====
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


-- ===== 0012_book_people.sql =====
-- 회계시설마다 회계담당자·지출원·결의서 결재자를 정해 둔다.
-- approval_people: 결재란 2번째 칸부터 차례대로 결재할 사람 (비면 직위가 같은 직원을 찾아 넣는다)
alter table public.acct_books add column if not exists clerk_id uuid references public.profiles (id) on delete set null;
alter table public.acct_books add column if not exists payer_id uuid references public.profiles (id) on delete set null;
alter table public.acct_books add column if not exists approval_people uuid[] not null default '{}';
alter table public.acct_books drop constraint if exists acct_books_approval_people_check;
alter table public.acct_books add constraint acct_books_approval_people_check check (cardinality(approval_people) <= 5);


-- ===== 0013_reject_no_reason.sql =====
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


-- ===== 0014_edit_in_approval.sql =====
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


-- ===== 0015_grants.sql =====
-- 최근 만든 Supabase 프로젝트는 새 테이블에 API 권한을 자동으로 주지 않는다 (Data API 기본값 변경).
-- 화면(anon·authenticated)과 서버 함수(service_role)가 쓰도록 권한을 준다. 누가 무엇을 볼지는 그대로 RLS 규칙이 정한다.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;   -- anon 은 함수마다 따로 (revoke 한 것은 그대로)
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;


-- 확인: 아래 결과에 '설치 완료'가 보이면 성공입니다.
select '설치 완료: 표 ' || (select count(*) from pg_tables where schemaname='public')::text || '개, 기관 ' || (select count(*) from public.org_units)::text || '곳' as 결과;
