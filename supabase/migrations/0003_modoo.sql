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
