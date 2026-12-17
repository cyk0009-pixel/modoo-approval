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
