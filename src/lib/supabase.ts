import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
if (!url || !key) {
  throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 가 설정되지 않았습니다 (.env 파일 확인)');
}

export const supabase = createClient(url, key);
// 개발 서버에서만: 자동 점검용으로 콘솔에서 클라이언트를 쓸 수 있게 한다 (운영 빌드에는 없음)
if (import.meta.env.DEV) (window as unknown as { __sb: typeof supabase }).__sb = supabase;

/** 결재·반려 등으로 숫자가 바뀌었을 때 좌측 메뉴를 새로 고치게 알린다 */
export const notifyChanged = () => window.dispatchEvent(new Event('docs-changed'));

/** 아이디 로그인: Supabase 는 이메일로 로그인하므로 아이디를 내부용 이메일로 바꾼다 */
export const LOGIN_DOMAIN = (import.meta.env.VITE_LOGIN_EMAIL_DOMAIN as string | undefined) ?? 'eapproval.local';
export const loginEmail = (loginId: string) => `${loginId.trim().toLowerCase()}@${LOGIN_DOMAIN}`;

const SESSION_LOST = '로그인이 끊겼습니다. 다시 로그인해 주세요.';

/**
 * 서버 함수(/api/…)를 부른다: 로그인 토큰을 붙이고, 401 이면 토큰을 새로 받아 한 번 더 시도한다.
 * 그래도 401 이면(다른 곳에서 로그아웃해 세션이 지워진 경우 등) 이 브라우저도 로그아웃시켜 로그인 화면으로 보낸다.
 */
export async function authFetch(input: string, init: RequestInit = {}) {
  const send = (token?: string) => fetch(input, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token ?? ''}` } });
  let r = await send((await supabase.auth.getSession()).data.session?.access_token);
  if (r.status !== 401) return r;
  const { data } = await supabase.auth.refreshSession();
  if (data.session) {
    r = await send(data.session.access_token);
    if (r.status !== 401) return r;
  }
  await supabase.auth.signOut({ scope: 'local' });
  throw new Error(SESSION_LOST);
}

/** 오류 메시지를 사람이 읽을 수 있게 */
export function errMsg(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  if (/Invalid login credentials/i.test(m)) return '아이디 또는 비밀번호가 맞지 않습니다';
  if (/session.*(missing|not exist|not found)|refresh token/i.test(m)) return SESSION_LOST;
  if (/should be different from the old password/i.test(m)) return '지금 쓰는 비밀번호와 다른 비밀번호를 넣으세요';
  if (/password.*(weak|at least)/i.test(m)) return '비밀번호가 너무 짧거나 쉽습니다. 8자 이상으로 정하세요';
  if (/row-level security|permission denied/i.test(m)) return '권한이 없습니다';
  if (/Failed to fetch|NetworkError/i.test(m)) return '서버에 연결할 수 없습니다';
  return m;
}

/** supabase 응답에서 오류면 throw */
export function must<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data;
}
