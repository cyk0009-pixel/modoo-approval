-- 결의서를 금액이 비어 있어도 저장할 수 있게: 전표 금액 0 을 허용한다 (나중에 채워 넣는다)
alter table public.acct_lines drop constraint if exists acct_lines_amount_check;
alter table public.acct_lines add constraint acct_lines_amount_check check (abs(amount) < 1000000000000);
