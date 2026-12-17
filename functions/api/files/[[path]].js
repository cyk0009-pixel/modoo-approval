// Cloudflare Pages Function: 첨부파일(붙임)·회계 증빙을 Cloudflare R2 에 저장한다.
//   GET    /api/files/_health                           R2 가 연결되어 있는지 (200/503)
//   GET    /api/files/{attachments|receipts}/{id}/{파일}  받기
//   PUT    /api/files/{attachments|receipts}/{id}/{파일}  올리기 (본문 = 파일)
//   DELETE /api/files/{attachments|receipts}/{id}/{파일}  지우기
// 누가 무엇을 할 수 있는지는 Supabase 저장소와 같은 규칙을 로그인한 사람 이름으로 물어서 정한다.
//   attachments: 보기 = can_view_document(문서id), 올리기·지우기 = can_attach(문서id)
//   docs:        보기 = can_view_document(문서id), 올리기(덮어쓰기)·지우기 = can_write_document_file(문서id)
//   receipts:    모두 can_account()
//   DELETE /api/files/{attachments|docs}/{문서id}/_all  문서를 지울 때 그 문서의 파일 전부 (can_delete_document)
//   GET /api/files/_usage  (로그인한 직원) R2 버킷별 파일 수·크기
// 바인딩: FILES (R2 버킷, wrangler.toml), 비밀 환경변수: SUPABASE_URL, SUPABASE_ANON_KEY
import { createClient } from '@supabase/supabase-js';

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 95 * 1024 * 1024; // Pages Function 요청 본문 한도(100MB) 안쪽

async function allowed(sb, bucket, id, write) {
  const fn = bucket === 'receipts' ? 'can_account' : !write ? 'can_view_document' : bucket === 'docs' ? 'can_write_document_file' : 'can_attach';
  const { data, error } = await sb.rpc(fn, bucket === 'receipts' ? {} : { p_doc: id });
  if (error) return { error: json(/JWT|token/i.test(error.message) ? 401 : 403, { message: '로그인이 필요합니다' }) };
  return data === true ? {} : { error: json(403, { message: '이 파일을 다룰 권한이 없습니다' }) };
}

async function usage(request, env) {
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
  const sb = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return json(401, { message: '로그인이 필요합니다' });
  const out = {};
  let cursor;
  do {
    const page = await env.FILES.list({ cursor, limit: 1000 });
    for (const o of page.objects) {
      const b = o.key.split('/')[0];
      out[b] ??= { bucket: b, count: 0, bytes: 0 };
      out[b].count++; out[b].bytes += o.size;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return json(200, { buckets: Object.values(out) });
}

export async function onRequest({ request, env }) {
  const parts = new URL(request.url).pathname.replace(/^\/api\/files\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === '_health') return json(env.FILES ? 200 : 503, { ok: !!env.FILES });
  if (!env.FILES) return json(503, { message: 'R2 저장소가 연결되지 않았습니다' });

  const [bucket, id, ...rest] = parts;
  if (bucket === '_usage') return usage(request, env);
  if (!['attachments', 'receipts', 'docs'].includes(bucket) || !UUID.test(id ?? '') || !rest.length || rest.some(p => p === '..' || p === '.')) {
    return json(400, { message: '파일 경로가 올바르지 않습니다' });
  }
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /i, '');
  if (!token) return json(401, { message: '로그인이 필요합니다' });
  const sb = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const key = [bucket, id, ...rest].join('/');
  const m = request.method;

  if (m === 'GET' || m === 'HEAD') {
    const { error } = await allowed(sb, bucket, id, false);
    if (error) return error;
    const obj = await env.FILES.get(key);
    if (!obj) return json(404, { message: '파일을 찾을 수 없습니다' });
    return new Response(m === 'HEAD' ? null : obj.body, {
      headers: {
        'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
        'content-length': String(obj.size),
        'cache-control': 'private, no-store',
        etag: obj.httpEtag,
      },
    });
  }

  if (m === 'PUT') {
    const { error } = await allowed(sb, bucket, id, true);
    if (error) return error;
    const len = Number(request.headers.get('content-length') ?? 0);
    if (!len) return json(400, { message: '빈 파일입니다' });
    let max = MAX_BYTES;
    if (bucket === 'attachments') {
      const { data } = await sb.from('org_settings').select('attach_max_kb').eq('id', 1).single();
      if (data?.attach_max_kb) max = Math.min(max, data.attach_max_kb * 1024);
    }
    if (len > max) return json(413, { message: `파일이 너무 큽니다 (최대 ${Math.floor(max / 1024).toLocaleString()}KB)` });
    // 첨부·증빙은 덮어쓰지 않는다 (공문 한글 파일·서명 그림은 같은 이름으로 다시 저장한다)
    if (bucket !== 'docs' && await env.FILES.head(key)) return json(409, { message: '같은 이름의 파일이 이미 있습니다' });
    await env.FILES.put(key, request.body, {
      httpMetadata: { contentType: request.headers.get('content-type') || 'application/octet-stream' },
    });
    return json(200, { ok: true, path: rest.join('/') });
  }

  if (m === 'DELETE' && rest.length === 1 && rest[0] === '_all' && bucket !== 'receipts') {
    const { data, error: e } = await sb.rpc('can_delete_document', { p_doc: id });
    if (e) return json(/JWT|token/i.test(e.message) ? 401 : 403, { message: '로그인이 필요합니다' });
    if (data !== true) return json(403, { message: '이 문서의 파일을 지울 권한이 없습니다' });
    let n = 0, cursor;
    do {
      const page = await env.FILES.list({ prefix: `${bucket}/${id}/`, cursor, limit: 1000 });
      if (page.objects.length) { await env.FILES.delete(page.objects.map(o => o.key)); n += page.objects.length; }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json(200, { ok: true, deleted: n });
  }

  if (m === 'DELETE') {
    const { error } = await allowed(sb, bucket, id, true);
    if (error) return error;
    await env.FILES.delete(key);
    return json(200, { ok: true });
  }

  return json(405, { message: '지원하지 않는 요청입니다' });
}
