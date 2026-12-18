// Cloudflare Pages Function: 관리자의 직원 계정 생성·비밀번호 초기화
//   POST  /api/admin/users  { login_id, name, position, department, password, is_admin }
//   PATCH /api/admin/users  { id, password }
//   DELETE /api/admin/users { id }   결재·회계 기록이 없는 계정만 지움 (있으면 '사용' 끄기로 안내)
// 환경변수(Cloudflare Pages → Settings → Variables and Secrets):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY(비밀), LOGIN_EMAIL_DOMAIN(선택, 기본 eapproval.local)
import { createClient } from '@supabase/supabase-js';

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

async function requireAdmin(request, env) {
  // 서비스 키가 없으면 createClient 가 예외를 던져 500(1101)이 나므로 먼저 알기 쉽게 알린다
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return { error: json(503, { message: "서버에 SUPABASE_SERVICE_ROLE_KEY 가 없습니다. Cloudflare → 이 사이트 → 설정 → 변수 및 비밀에 넣고 다시 배포하세요 (설치 안내 참고)." }) };
  const admin = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return { error: json(401, { message: '로그인이 필요합니다' }) };
  const { data: me } = await admin.from('profiles').select('is_admin,is_active').eq('id', data.user.id).single();
  if (!me?.is_admin || !me.is_active) return { error: json(403, { message: '관리자만 할 수 있습니다' }) };
  return { admin, me: data.user.id };
}

const validPassword = pw => typeof pw === 'string' && pw.length >= 8;

export async function onRequestPost({ request, env }) {
  const { admin, error } = await requireAdmin(request, env);
  if (error) return error;
  const b = await request.json();
  const loginId = String(b.login_id ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,30}$/.test(loginId)) return json(400, { message: '아이디는 영문 소문자·숫자 2~30자로 정하세요' });
  if (!String(b.name ?? '').trim()) return json(400, { message: '이름을 입력하세요' });
  if (!validPassword(b.password)) return json(400, { message: '비밀번호는 8자 이상이어야 합니다' });
  const { data, error: e } = await admin.auth.admin.createUser({
    email: `${loginId}@${env.LOGIN_EMAIL_DOMAIN ?? 'eapproval.local'}`,
    password: b.password,
    email_confirm: true,
    user_metadata: {
      login_id: loginId, name: String(b.name).trim(), position: String(b.position ?? '').trim(),
      department: String(b.department ?? '').trim(), is_admin: !!b.is_admin,
    },
  });
  if (e) return json(400, { message: e.code === 'email_exists' || /already/.test(e.message) ? '이미 있는 아이디입니다' : e.message });
  return json(200, { id: data.user.id });
}

export async function onRequestPatch({ request, env }) {
  const { admin, error } = await requireAdmin(request, env);
  if (error) return error;
  const b = await request.json();
  if (!validPassword(b.password)) return json(400, { message: '비밀번호는 8자 이상이어야 합니다' });
  const { error: e } = await admin.auth.admin.updateUserById(b.id, { password: b.password });
  if (e) return json(400, { message: e.message });
  return json(200, { ok: true });
}

export async function onRequestDelete({ request, env }) {
  const { admin, error, me } = await requireAdmin(request, env);
  if (error) return error;
  const b = await request.json();
  if (!b.id) return json(400, { message: '지울 직원을 고르세요' });
  if (b.id === me) return json(400, { message: '자기 자신은 지울 수 없습니다' });
  const { error: e } = await admin.auth.admin.deleteUser(b.id);
  // 기안·결재·첨부·회계 기록이 남아 있으면 DB가 지우기를 막는다 (기록 보존)
  if (e) return json(409, { message: '이 직원의 결재·첨부·회계 기록이 있어 지울 수 없습니다. 대신 \'사용\'을 꺼 주세요(로그인 막힘, 기록은 남음).' });
  return json(200, { ok: true });
}
