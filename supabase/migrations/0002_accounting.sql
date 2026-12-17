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
