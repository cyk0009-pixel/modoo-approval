-- 회계시설마다 회계담당자·지출원·결의서 결재자를 정해 둔다.
-- approval_people: 결재란 2번째 칸부터 차례대로 결재할 사람 (비면 직위가 같은 직원을 찾아 넣는다)
alter table public.acct_books add column if not exists clerk_id uuid references public.profiles (id) on delete set null;
alter table public.acct_books add column if not exists payer_id uuid references public.profiles (id) on delete set null;
alter table public.acct_books add column if not exists approval_people uuid[] not null default '{}';
alter table public.acct_books drop constraint if exists acct_books_approval_people_check;
alter table public.acct_books add constraint acct_books_approval_people_check check (cardinality(approval_people) <= 5);
