// 개발용 가짜 Supabase 의 JWT 키 (운영과 무관)
import { createHmac, timingSafeEqual } from 'node:crypto';

const JWT_SECRET = 'dev-only-secret-not-for-production-0000000000';
const b64u = b => Buffer.from(b).toString('base64url');
export function signJwt(payload) {
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
export function verifyJwt(token) {
  const [h, b, s] = String(token ?? '').split('.');
  if (!s) return null;
  const expect = createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
  if (expect.length !== s.length || !timingSafeEqual(Buffer.from(expect), Buffer.from(s))) return null;
  const p = JSON.parse(Buffer.from(b, 'base64url').toString());
  if (p.exp && p.exp < Date.now() / 1000) return null;
  return p;
}
export const ANON_KEY = signJwt({ role: 'anon', iss: 'dev-supabase', iat: 1765000000, exp: 2081000000 });
export const SERVICE_KEY = signJwt({ role: 'service_role', iss: 'dev-supabase', iat: 1765000000, exp: 2081000000 });
