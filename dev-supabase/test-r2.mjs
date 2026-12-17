// R2 파일 함수(functions/api/files) 시험: wrangler pages dev(8788) + dev-supabase(54321) 가 켜져 있어야 한다
//   npm run build && npm run dev:pages  (다른 창)  →  node dev-supabase/test-r2.mjs
import { createClient } from '@supabase/supabase-js';
import { ANON_KEY } from './keys.mjs';
import { DEV_PASSWORD } from './seed.mjs';

const API = 'http://127.0.0.1:8788/api/files';
let failed = 0;
const check = (n, c, x = '') => { console.log(`${c ? '  ok ' : 'FAIL '} ${n} ${c ? '' : x}`); if (!c) failed++; };
const login = async (id, pw = DEV_PASSWORD) => {
  const c = createClient('http://127.0.0.1:54321', ANON_KEY, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email: `${id}@eapproval.local`, password: pw });
  if (error) throw error;
  return c;
};
const tok = async c => (await c.auth.getSession()).data.session.access_token;

check('R2 연결 확인', (await fetch(`${API}/_health`)).status === 200);
// 개발 DB 직원 중 관리자·회계 담당이 아닌 두 사람으로 시험한다
const adm = await login('admin', 'admin').catch(() => null);
const { data: ppl } = await (adm ?? await login('kim')).from('profiles').select('login_id,is_admin,can_account,is_active');
const plain = ppl.filter(p => !p.is_admin && !p.can_account && p.is_active).map(p => p.login_id);
const kim = await login(plain[0]), jung = await login(plain[1]);
const { data: doc } = await kim.from('documents').insert({ title: 'R2 시험', kind: 'internal' }).select().single();
const path = `${doc.id}/abc-계획서 (최종).txt`;
const u = `${API}/attachments/${path.split('/').map(encodeURIComponent).join('/')}`;
const as = async (c, init = {}) => fetch(u, { ...init, headers: { authorization: `Bearer ${await tok(c)}`, ...(init.headers ?? {}) } });

let r = await as(kim, { method: 'PUT', body: '안녕하세요', headers: { 'content-type': 'text/plain' } });
check('기안자가 첨부 올림', r.ok, await r.text());
r = await as(kim, { method: 'PUT', body: 'x' });
check('같은 이름 덮어쓰기 막음', r.status === 409, String(r.status));
r = await as(kim);
check('기안자가 받기 (한글 이름)', r.ok && (await r.text()) === '안녕하세요' && r.headers.get('content-type').startsWith('text/plain'));
r = await as(jung);
check('볼 권한 없는 직원은 못 받음', r.status === 403, String(r.status));
r = await fetch(u);
check('로그인 안 하면 못 받음', r.status === 401, String(r.status));
r = await fetch(u, { headers: { authorization: 'Bearer abc.def.ghi' } });
check('가짜 토큰 거부', r.status === 401 || r.status === 403, String(r.status));
r = await fetch(`${API}/attachments/${doc.id}/%2E%2E/x`, { headers: { authorization: `Bearer ${await tok(kim)}` } });
check('경로 꼼수 막음', r.status === 400, String(r.status));
r = await fetch(`${API}/receipts/${doc.id}/a.txt`, { method: 'PUT', body: 'x', headers: { authorization: `Bearer ${await tok(jung)}` } });
check('회계 권한 없으면 증빙 못 올림', r.status === 403, String(r.status));
r = await as(jung, { method: 'DELETE' });
check('남의 첨부는 못 지움', r.status === 403, String(r.status));
r = await as(kim, { method: 'DELETE' });
check('기안자가 첨부 지움', r.ok);
r = await as(kim);
check('지운 파일은 없음', r.status === 404, String(r.status));
// 공문 한글 파일(docs): 같은 이름으로 다시 저장(덮어쓰기)할 수 있고, 볼 권한 없는 사람은 못 받는다
const du = `${API}/docs/${doc.id}/draft.hwpx`;
const at = async (c, init = {}) => fetch(du, { ...init, headers: { authorization: `Bearer ${await tok(c)}`, ...(init.headers ?? {}) } });
r = await at(kim, { method: 'PUT', body: 'v1' }); check('기안자가 공문 파일 저장', r.ok);
r = await at(kim, { method: 'PUT', body: 'v2' }); check('공문 파일은 덮어써 저장', r.ok);
r = await at(kim); check('공문 파일 받기 (고친 내용)', r.ok && (await r.text()) === 'v2');
r = await at(jung); check('남의 작성 중 공문은 못 받음', r.status === 403, String(r.status));
r = await at(jung, { method: 'PUT', body: 'hack' }); check('남의 공문 파일은 못 고침', r.status === 403, String(r.status));
r = await at(kim, { method: 'DELETE' }); check('공문 파일 지움', r.ok);
r = await fetch(`${API}/_usage`, { headers: { authorization: `Bearer ${await tok(jung)}` } });
check('직원 누구나 R2 사용량 확인', r.ok && Array.isArray((await r.json()).buckets));
r = await fetch(`${API}/_usage`); check('로그인 안 하면 사용량 못 봄', r.status === 401, String(r.status));
await kim.from('documents').delete().eq('id', doc.id);
console.log(failed ? `\n${failed}건 실패` : '\n모두 통과');
process.exitCode = failed ? 1 : 0;
