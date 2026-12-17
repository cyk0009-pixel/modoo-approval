-- 최근 만든 Supabase 프로젝트는 새 테이블에 API 권한을 자동으로 주지 않는다 (Data API 기본값 변경).
-- 화면(anon·authenticated)과 서버 함수(service_role)가 쓰도록 권한을 준다. 누가 무엇을 볼지는 그대로 RLS 규칙이 정한다.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;   -- anon 은 함수마다 따로 (revoke 한 것은 그대로)
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;
