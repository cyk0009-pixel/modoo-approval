import { supabase, must } from './supabase';

/**
 * 첨부파일·증빙 저장소.
 * 운영(Cloudflare Pages)에서는 R2(/api/files, 무료 10GB)에, R2 가 없으면(개발 등) Supabase 저장소에 둔다.
 * 파일마다 어디에 있는지(store: 'r2' | 'sb')를 DB 에 기록하고, 못 찾으면 다른 쪽에서 한 번 더 찾는다.
 */
export type Store = 'r2' | 'sb';
export type FileBucket = 'attachments' | 'receipts' | 'docs';

let r2Ready: Promise<boolean> | null = null;
/** R2 를 쓸 수 있는지 (한 번만 확인) */
export function r2Available() {
  r2Ready ??= fetch('/api/files/_health', { cache: 'no-store' })
    .then(r => r.ok && (r.headers.get('content-type') ?? '').includes('json'))
    .catch(() => false);
  return r2Ready;
}

async function token() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('로그인이 필요합니다');
  return data.session.access_token;
}
const url = (bucket: FileBucket, path: string) => `/api/files/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;

async function r2(method: string, bucket: FileBucket, path: string, body?: Blob, type?: string) {
  const r = await fetch(url(bucket, path), {
    method, body,
    headers: { authorization: `Bearer ${await token()}`, ...(type ? { 'content-type': type } : {}) },
  });
  if (!r.ok) {
    const j = await r.json().catch(() => null) as { message?: string } | null;
    throw new Error(j?.message ?? `파일 저장소 오류 (${r.status})`);
  }
  return r;
}

/** 파일을 올리고 어디에 올렸는지 돌려준다 */
export async function putFile(bucket: FileBucket, path: string, file: Blob, type: string): Promise<Store> {
  if (await r2Available()) {
    await r2('PUT', bucket, path, file, type || 'application/octet-stream');
    return 'r2';
  }
  must(await supabase.storage.from(bucket).upload(path, file, { contentType: type || 'application/octet-stream' }));
  return 'sb';
}

export async function getFile(bucket: FileBucket, path: string, store: Store | undefined): Promise<Blob> {
  const fromR2 = async () => (await r2('GET', bucket, path)).blob();
  const fromSb = async () => must(await supabase.storage.from(bucket).download(path)) as Blob;
  if (store === 'r2') return fromR2();
  try { return await fromSb(); }
  catch (e) { if (await r2Available()) return fromR2().catch(() => { throw e; }); throw e; }
}

/** 공문 한글 파일·서명 그림: R2 에 덮어써 저장 (R2 가 없으면 Supabase) */
export async function putDocFile(path: string, bytes: Blob, type: string, upsert: boolean) {
  if (await r2Available()) { await r2('PUT', 'docs', path, bytes, type); return; }
  must(await supabase.storage.from('docs').upload(path, bytes, { upsert, contentType: type }));
}
/** R2 에서 먼저 찾고, 없으면 Supabase(옮기기 전 파일)에서 */
export async function getDocFile(path: string): Promise<Blob> {
  if (await r2Available()) {
    const r = await fetch(url('docs', path), { headers: { authorization: `Bearer ${await token()}` } });
    if (r.ok) return r.blob();
    if (r.status !== 404) {
      const j = await r.json().catch(() => null) as { message?: string } | null;
      throw new Error(j?.message ?? `파일 저장소 오류 (${r.status})`);
    }
  }
  return must(await supabase.storage.from('docs').download(path)) as Blob;
}

/** 문서를 지울 때: 그 문서의 첨부파일·한글 파일을 두 저장소에서 모두 지운다 */
export async function removeDocFiles(docId: string) {
  for (const bucket of ['attachments', 'docs'] as const) {
    const { data } = await supabase.storage.from(bucket).list(docId, { limit: 1000 });
    if (data?.length) await supabase.storage.from(bucket).remove(data.map(f => `${docId}/${f.name}`));
  }
  if (await r2Available()) {
    await Promise.all((['attachments', 'docs'] as const).map(b => r2('DELETE', b, `${docId}/_all`)));
  }
}

/** R2 버킷별 사용량 (R2 가 없으면 null) */
export async function r2Usage() {
  if (!(await r2Available())) return null;
  const r = await fetch('/api/files/_usage', { headers: { authorization: `Bearer ${await token()}` } });
  if (!r.ok) return null;
  return (await r.json() as { buckets: { bucket: string; count: number; bytes: number }[] }).buckets;
}

export async function removeFiles(bucket: FileBucket, files: { path: string; store?: Store }[]) {
  const sb = files.filter(f => f.store !== 'r2').map(f => f.path);
  if (sb.length) await supabase.storage.from(bucket).remove(sb);
  await Promise.all(files.filter(f => f.store === 'r2').map(f => r2('DELETE', bucket, f.path).catch(() => {})));
}
