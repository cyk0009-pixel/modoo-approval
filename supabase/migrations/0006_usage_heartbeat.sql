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
