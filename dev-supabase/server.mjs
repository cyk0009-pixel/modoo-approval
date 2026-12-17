// ════════════════════════════════════════════════════════════════════
// 개발용 가짜 Supabase 서버 (Docker 없이 PC 에서 전체 흐름을 시험하기 위한 것)
//
//  - DB: PGlite(웹어셈블리 Postgres)에 실제 마이그레이션 SQL 을 그대로 실행
//  - REST: PostgREST 의 일부(테이블 조회·추가·수정·삭제, rpc)를 흉내
//  - Auth: GoTrue 의 일부(비밀번호 로그인, 토큰 갱신, 관리자 사용자 생성)
//  - Storage: 파일 업로드/다운로드 (storage.objects 행 보안 정책 그대로 적용)
//  - /api/*: Cloudflare Pages Functions(functions/ 폴더)를 그대로 실행
//
// 운영에서는 쓰지 않는다. 실제 Supabase 와 똑같지 않으므로, 최종 확인은 실제 프로젝트에서 한다.
// ════════════════════════════════════════════════════════════════════
import http from 'node:http';
import { randomUUID, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const DATA = process.env.DEV_SUPABASE_DATA ?? join(HERE, '.data');
const PORT = Number(process.env.DEV_SUPABASE_PORT ?? 54321);
const URL_BASE = `http://localhost:${PORT}`;

import { signJwt, verifyJwt, ANON_KEY, SERVICE_KEY } from './keys.mjs';

// ── 비밀번호 ─────────────────────────────────────────────────────────
const hashPw = pw => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`; };
const checkPw = (pw, stored) => {
  const [salt, hash] = String(stored).split(':');
  return hash && timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(pw, salt, 32));
};

// 요청 하나를 트랜잭션 하나로, 요청자의 역할·JWT 로 실행 (PGlite 는 연결이 하나라 순서대로)
let chain = Promise.resolve();
function asRole(claims, fn) {
  const run = chain.then(() => db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.exec(`set local role ${claims.role === 'service_role' ? 'service_role' : claims.role === 'authenticated' ? 'authenticated' : 'anon'}`);
    return fn(tx);
  }));
  chain = run.catch(() => {});
  return run;
}
const serial = fn => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };

// ── DB ──────────────────────────────────────────────────────────────
const fresh = !existsSync(join(DATA, 'pg'));
mkdirSync(join(DATA, 'storage'), { recursive: true });
// date 칸은 실제 PostgREST 처럼 'YYYY-MM-DD' 글자로 돌려준다 (기본값은 JS Date → 시각이 붙음)
const db = new PGlite(join(DATA, 'pg'), { parsers: { 1082: v => v } });
await db.waitReady;
if (fresh) {
  await db.exec(readFileSync(join(HERE, 'bootstrap.sql'), 'utf8'));
  const dir = join(APP, 'supabase', 'migrations');
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    console.log('migration', f);
    await db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  const { seedUsers, seedSql } = await import(pathToFileURL(join(HERE, process.env.DEV_SUPABASE_SEED === 'test' ? 'seed.mjs' : 'seed-staff.mjs')).href);
  for (const u of seedUsers) await createUser(u);
  if (seedSql) await db.exec(seedSql);
  console.log(`seeded ${seedUsers.length} users`);
}

// ── Auth ────────────────────────────────────────────────────────────
function userJson(u) {
  return {
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
    email_confirmed_at: u.created_at, phone: '', app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: u.raw_user_meta_data ?? {}, identities: [], created_at: u.created_at, updated_at: u.updated_at,
  };
}
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const access = signJwt({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 });
  const refresh = signJwt({ sub: u.id, typ: 'refresh', iat: now, exp: now + 60 * 60 * 24 * 30, n: randomUUID() });
  return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user: userJson(u) };
}
async function createUser({ email, password, user_metadata = {} }) {
  return serial(async () => {
    const r = await db.query(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning *`,
      [String(email).toLowerCase(), hashPw(password), user_metadata]);
    return r.rows[0];
  });
}
const findUser = (col, v) => serial(async () => (await db.query(`select * from auth.users where ${col} = $1`, [v])).rows[0]);

async function handleAuth(req, url, body, claims) {
  const p = url.pathname.replace('/auth/v1', '');
  if (p === '/token' && req.method === 'POST') {
    const grant = url.searchParams.get('grant_type');
    let u;
    if (grant === 'password') {
      u = await findUser('email', String(body.email ?? '').toLowerCase());
      if (!u || !checkPw(body.password ?? '', u.encrypted_password)) return [400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' }];
    } else if (grant === 'refresh_token') {
      const r = verifyJwt(body.refresh_token);
      u = r?.typ === 'refresh' && await findUser('id', r.sub);
      if (!u) return [400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token', code: 'refresh_token_not_found' }];
    } else return [400, { error: 'unsupported_grant_type' }];
    return [200, session(u)];
  }
  if (p === '/logout') return [204, null];
  if (p === '/user') {
    if (claims.role !== 'authenticated') return [401, { code: 401, msg: 'not authenticated' }];
    if (req.method === 'PUT') {
      if (body.password) await serial(() => db.query(`update auth.users set encrypted_password = $1, updated_at = now() where id = $2`, [hashPw(body.password), claims.sub]));
    }
    return [200, userJson(await findUser('id', claims.sub))];
  }
  if (p.startsWith('/admin/users')) {
    if (claims.role !== 'service_role') return [403, { code: 403, msg: 'service_role required' }];
    const id = p.split('/')[3];
    if (req.method === 'POST' && !id) {
      if (await findUser('email', String(body.email).toLowerCase())) return [422, { code: 422, error_code: 'email_exists', msg: 'A user with this email address has already been registered' }];
      return [200, userJson(await createUser(body))];
    }
    if (req.method === 'PUT' && id) {
      await serial(async () => {
        if (body.password) await db.query(`update auth.users set encrypted_password = $1 where id = $2`, [hashPw(body.password), id]);
        if (body.user_metadata) await db.query(`update auth.users set raw_user_meta_data = raw_user_meta_data || $1 where id = $2`, [body.user_metadata, id]);
      });
      return [200, userJson(await findUser('id', id))];
    }
    if (req.method === 'GET' && id) return [200, userJson(await findUser('id', id))];
    if (req.method === 'DELETE' && id) {
      try { await serial(() => db.query(`delete from auth.users where id = $1`, [id])); }
      catch { return [500, { code: 500, error_code: 'unexpected_failure', msg: 'Database error deleting user' }]; }
      return [200, {}];
    }
  }
  return [404, { msg: `not implemented: ${req.method} ${p}` }];
}

// ── REST (PostgREST 일부) ────────────────────────────────────────────
const ident = s => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw httpError(400, `bad identifier ${s}`); return `"${s}"`; };
function httpError(status, message, code = 'PGRST100') { const e = new Error(message); e.status = status; e.code = code; return e; }

function whereClause(params, args) {
  const conds = [];
  for (const [k, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    let v = raw, neg = false;
    if (v.startsWith('not.')) { neg = true; v = v.slice(4); }
    const dot = v.indexOf('.');
    const op = v.slice(0, dot), val = v.slice(dot + 1);
    const col = ident(k);
    let c;
    const ops = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
    if (ops[op]) { args.push(val); c = `${col}::text ${ops[op]} $${args.length}::text`; if (op !== 'eq' && op !== 'neq') c = `${col} ${ops[op]} $${args.length}`; }
    else if (op === 'like' || op === 'ilike') { args.push(val.replaceAll('*', '%')); c = `${col}::text ${op} $${args.length}`; }
    else if (op === 'is') c = `${col} is ${{ null: 'null', true: 'true', false: 'false' }[val] ?? 'null'}`;
    else if (op === 'in') {
      const items = val.replace(/^\(|\)$/g, '').split(',').map(x => x.replace(/^"|"$/g, ''));
      args.push(items); c = `${col}::text = any($${args.length}::text[])`;
    } else throw httpError(400, `unsupported operator ${op}`);
    conds.push(neg ? `not (${c})` : c);
  }
  return conds.length ? ` where ${conds.join(' and ')}` : '';
}
function selectList(params) {
  const s = params.get('select') ?? '*';
  if (s === '*') return '*';
  if (/[()]/.test(s)) throw httpError(400, 'embedded resources are not supported by dev-supabase');
  return s.split(',').map(x => ident(x.trim())).join(', ');
}
function orderLimit(params) {
  let sql = '';
  const o = params.get('order');
  if (o) sql += ' order by ' + o.split(',').map(part => {
    const [c, ...mods] = part.split('.');
    return `${ident(c)} ${mods.includes('desc') ? 'desc' : 'asc'}${mods.includes('nullslast') ? ' nulls last' : mods.includes('nullsfirst') ? ' nulls first' : ''}`;
  }).join(', ');
  if (params.get('limit')) sql += ` limit ${Number(params.get('limit'))}`;
  if (params.get('offset')) sql += ` offset ${Number(params.get('offset'))}`;
  return sql;
}

async function argTypes(tx, fn) {
  const r = await tx.query(
    `select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes) t) as types,
            p.proretset as retset, format_type(p.prorettype, null) as rettype
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`, [fn]);
  if (!r.rows.length) throw httpError(404, `function ${fn} not found`, 'PGRST202');
  return r.rows[0];
}
const pgLiteral = v => Array.isArray(v) ? `{${v.map(x => `"${String(x).replaceAll('"', '\\"')}"`).join(',')}}`
  : v !== null && typeof v === 'object' ? JSON.stringify(v) : v === null || v === undefined ? null : String(v);

async function handleRest(req, url, body, claims) {
  const path = url.pathname.replace('/rest/v1/', '');
  const params = url.searchParams;
  const prefer = req.headers.prefer ?? '';
  const single = (req.headers.accept ?? '').includes('application/vnd.pgrst.object+json');

  const rows = await asRole(claims, async tx => {
    if (path.startsWith('rpc/')) {
      const fn = path.slice(4);
      const meta = await argTypes(tx, fn);
      const args = [], named = [];
      (meta.names ?? []).forEach((n, i) => {
        if (body && n in body) { args.push(/^jsonb?$/.test(meta.types[i]) && body[n] !== null ? JSON.stringify(body[n]) : pgLiteral(body[n])); named.push(`${ident(n)} => $${args.length}::${meta.types[i]}`); }
      });
      const call = `public.${ident(fn)}(${named.join(', ')})`;
      // 여러 줄을 돌려주는 함수(returns table / setof)는 PostgREST 처럼 줄마다 객체로
      if (meta.retset) return { set: (await tx.query(`select to_jsonb(t) as r from ${call} as t`, args)).rows.map(x => x.r) };
      const r = await tx.query(`select ${call} as r`, args);
      return { scalar: meta.rettype === 'void' ? null : r.rows[0]?.r };
    }
    const table = `public.${ident(path)}`;
    const args = [];
    if (req.method === 'GET' || req.method === 'HEAD') {
      return (await tx.query(`select ${selectList(params)} from ${table}${whereClause(params, args)}${orderLimit(params)}`, args)).rows;
    }
    const returning = prefer.includes('return=representation') ? ` returning ${selectList(params)}` : '';
    if (req.method === 'POST') {
      const list = Array.isArray(body) ? body : [body];
      const cols = [...new Set(list.flatMap(Object.keys))].map(ident).join(', ');
      args.push(JSON.stringify(list));
      let sql = `insert into ${table} (${cols}) select ${cols} from json_populate_recordset(null::${table}, $1::json)`;
      if (prefer.includes('resolution=merge-duplicates')) {
        const key = (params.get('on_conflict') ?? 'id').split(',').map(ident).join(', ');
        sql += ` on conflict (${key}) do update set ${Object.keys(list[0]).map(c => `${ident(c)} = excluded.${ident(c)}`).join(', ')}`;
      }
      return (await tx.query(sql + returning, args)).rows;
    }
    if (req.method === 'PATCH') {
      const cols = Object.keys(body).map(ident);
      args.push(JSON.stringify(body));
      const sql = `update ${table} set (${cols.join(', ')}) = (select ${cols.join(', ')} from json_populate_record(null::${table}, $1::json))`;
      return (await tx.query(sql + whereClause(params, args) + returning, args)).rows;
    }
    if (req.method === 'DELETE') return (await tx.query(`delete from ${table}${whereClause(params, args)}${returning}`, args)).rows;
    throw httpError(405, 'method not allowed');
  });

  if (rows?.set) return [200, rows.set];
  if (rows && 'scalar' in rows) return rows.scalar === null ? [204, null] : [200, rows.scalar];
  if (single) {
    if (rows.length !== 1) return [406, { code: 'PGRST116', message: `JSON object requested, multiple (or no) rows returned`, details: `The result contains ${rows.length} rows`, hint: null }];
    return [req.method === 'POST' ? 201 : 200, rows[0]];
  }
  if (req.method !== 'GET' && !prefer.includes('return=representation')) return [req.method === 'POST' ? 201 : 204, null];
  return [req.method === 'POST' ? 201 : 200, rows];
}

// ── Storage ─────────────────────────────────────────────────────────
async function handleStorage(req, url, rawBody, claims) {
  let p = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
  p = p.replace(/^(authenticated|public)\//, '');
  if (req.method === 'DELETE') {                         // storage.from(bucket).remove([...]) → {prefixes: [...]}
    const bucket = p.replace(/\/$/, '');
    const names = JSON.parse(rawBody.toString() || '{}').prefixes ?? [];
    const gone = await asRole(claims, async tx =>
      (await tx.query(`delete from storage.objects where bucket_id = $1 and name = any($2) returning name`, [bucket, names])).rows);
    for (const g of gone) rmSync(join(DATA, 'storage', bucket, ...g.name.split('/')), { force: true });
    return [200, gone.map(g => ({ bucket_id: bucket, name: g.name }))];
  }
  const slash = p.indexOf('/');
  const bucket = p.slice(0, slash), name = p.slice(slash + 1);
  const file = join(DATA, 'storage', bucket, ...name.split('/'));
  if (req.method === 'GET') {
    const ok = await asRole(claims, async tx =>
      (await tx.query(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [bucket, name])).rows.length > 0);
    if (!ok || !existsSync(file)) return [400, { statusCode: '404', error: 'not_found', message: 'Object not found' }];
    return [200, readFileSync(file), 'application/octet-stream'];
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    let bytes = rawBody, type = req.headers['content-type'] ?? 'application/octet-stream';
    if (type.startsWith('multipart/form-data')) {
      const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': type }, body: rawBody }).formData();
      const f = [...form.values()].find(v => typeof v === 'object');
      bytes = Buffer.from(await f.arrayBuffer()); type = f.type;
    }
    const upsert = req.method === 'PUT' || req.headers['x-upsert'] === 'true';
    const id = await asRole(claims, async tx => {
      const sql = `insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, auth.uid(), $3)` +
        (upsert ? ` on conflict (bucket_id, name) do update set updated_at = now(), metadata = excluded.metadata` : '') + ` returning id`;
      return (await tx.query(sql, [bucket, name, { mimetype: type, size: bytes.length }])).rows[0].id;
    });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return [200, { Key: `${bucket}/${name}`, Id: id }];
  }
  return [404, { message: 'not implemented' }];
}

// ── Pages Functions (/api/*) ────────────────────────────────────────
async function handleApi(req, url, rawBody) {
  const rel = url.pathname.replace(/^\//, '');            // api/admin/users
  const file = join(APP, 'functions', `${rel}.js`);
  if (!existsSync(file)) return new Response('not found', { status: 404 });
  const mod = await import(pathToFileURL(file).href + `?t=${Date.now()}`);
  const method = req.method[0] + req.method.slice(1).toLowerCase();
  const handler = mod[`onRequest${method}`] ?? mod.onRequest;
  if (!handler) return new Response('method not allowed', { status: 405 });
  const request = new Request(URL_BASE + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : rawBody });
  const env = {
    SUPABASE_URL: URL_BASE, SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    // AI 공문: 이 PC 에 ANTHROPIC_API_KEY 가 있으면 실제 호출, 없으면 예시 글
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, DEV_AI_MOCK: process.env.ANTHROPIC_API_KEY ? '' : '1',
  };
  return handler({ request, env, params: {} });
}

// ── HTTP ────────────────────────────────────────────────────────────
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, prefer, accept, x-client-info, x-upsert, accept-profile, content-profile, range, cache-control, x-supabase-api-version',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
  'access-control-expose-headers': 'content-range, content-type',
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const rawBody = Buffer.concat(chunks);
  const url = new URL(req.url, URL_BASE);
  const send = (status, data, type = 'application/json') => {
    res.writeHead(status, { ...CORS, 'content-type': type });
    res.end(data === null || data === undefined ? '' : Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };
  if (req.method === 'OPTIONS') return send(204, null);
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = await handleApi(req, url, rawBody);
      res.writeHead(r.status, { ...CORS, 'content-type': r.headers.get('content-type') ?? 'application/json' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const token = (req.headers.authorization ?? '').replace(/^Bearer /i, '') || req.headers.apikey;
    const claims = verifyJwt(token);
    if (!claims) return send(401, { code: 'PGRST301', message: 'JWT invalid or expired', msg: 'invalid JWT' });
    const isJson = (req.headers['content-type'] ?? '').includes('json');
    const body = isJson && rawBody.length ? JSON.parse(rawBody.toString()) : {};
    let out;
    if (url.pathname.startsWith('/auth/v1/')) out = await handleAuth(req, url, body, claims);
    else if (url.pathname.startsWith('/rest/v1/')) out = await handleRest(req, url, body, claims);
    else if (url.pathname.startsWith('/storage/v1/object/')) out = await handleStorage(req, url, rawBody, claims);
    else out = [404, { message: 'not found' }];
    send(...out);
  } catch (e) {
    const code = e.code ?? 'XX000';
    const status = e.status ?? (code === '42501' ? 403 : code === '23505' ? 409 : code === 'P0001' ? 400 : 400);
    if (!e.status) console.error(`${req.method} ${url.pathname}:`, e.message);
    send(status, { code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null, statusCode: String(status), error: e.message });
  }
}).listen(PORT, () => {
  console.log(`dev-supabase ready on ${URL_BASE}`);
  // 자동 점검(test-db)처럼 임시 DB 로 띄운 서버는 화면 설정 파일을 건드리지 않는다
  if (!process.env.DEV_SUPABASE_DATA) writeFileSync(join(APP, '.env.development.local'),
    `# dev-supabase 가 자동으로 만든 파일 (개발용)\nVITE_SUPABASE_URL=${URL_BASE}\nVITE_SUPABASE_ANON_KEY=${ANON_KEY}\n`);
});
