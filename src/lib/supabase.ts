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

/** 오류 메시지를 사람이 읽을 수 있게 */
export function errMsg(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  if (/Invalid login credentials/i.test(m)) return '아이디 또는 비밀번호가 맞지 않습니다';
  if (/row-level security|permission denied/i.test(m)) return '권한이 없습니다';
  if (/Failed to fetch|NetworkError/i.test(m)) return '서버에 연결할 수 없습니다';
  return m;
}

/** supabase 응답에서 오류면 throw */
export function must<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data;
}
