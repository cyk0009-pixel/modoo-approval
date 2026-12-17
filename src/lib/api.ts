// 데이터 읽기·쓰기와 결재 처리
import { FORM_PRESETS, UNIT_PRESETS } from './presets';
import { supabase, must } from './supabase';
import { getDocFile, getFile, putDocFile, putFile, removeDocFiles, removeFiles } from './files';
import { openHwp, signStep, stripSigns, stampSeal, fieldNames, setFields, fmtDate, fmtDocDate, renderPages, printPages } from './hwp';
import type { Attachment, AttachmentRow, CalEvent, Doc, DocComment, DocKind, DocRow, LeaveBalance, LeaveInfo, LeaveRecord, OrgSettings, OrgUnit, Preset, Profile, Series, Step, Template } from './types';
import { signSlot } from './types';

// ── 조회 ────────────────────────────────────────────────────────────
export const getSettings = async () => must(await supabase.from('org_settings').select('*').eq('id', 1).single()) as OrgSettings;
export const getUnits = async () =>
  (must(await supabase.from('org_units').select('*').order('sort_order').order('created_at')) as OrgUnit[]);
export const getProfiles = async () =>
  (must(await supabase.from('profiles').select('*').order('sort_order').order('name')) as Profile[]);
export const getTemplates = async () =>
  (must(await supabase.from('doc_templates').select('*').order('sort_order').order('created_at')) as Template[]);
export const getPresets = async () =>
  (must(await supabase.from('approval_presets').select('id,name,approvers').order('created_at')) as Preset[]);
export const myCounts = async () =>
  must(await supabase.rpc('my_counts')) as { todo: number; progress: number; rejected: number; drafts: number; done_month: number };

export interface ListOpts { status?: string; search?: string; unit?: string; series?: string; team?: string; year?: number; limit?: number }
export async function listDocs(box: 'todo' | 'mine' | 'involved' | 'all', o: ListOpts = {}) {
  return (must(await supabase.rpc('list_documents', {
    p_box: box, p_status: o.status || null, p_search: o.search || null, p_limit: o.limit ?? 300,
    p_unit: o.unit || null, p_series: o.series || null, p_team: o.team || null, p_year: o.year || null,
  })) ?? []) as DocRow[];
}

export async function getDoc(id: string) {
  const doc = must(await supabase.from('documents').select('*').eq('id', id).single()) as Doc;
  const steps = must(await supabase.from('approval_steps').select('*').eq('document_id', id).order('step_no')) as Step[];
  return { doc, steps };
}

export async function download(bucket: string, path: string) {
  const blob = bucket === 'docs' ? await getDocFile(path) : must(await supabase.storage.from(bucket).download(path)) as Blob;
  return new Uint8Array(await blob.arrayBuffer());
}
async function upload(bucket: string, path: string, bytes: Uint8Array, upsert = false) {
  if (bucket === 'docs') return putDocFile(path, new Blob([bytes as BlobPart]), path.endsWith('.png') ? 'image/png' : 'application/octet-stream', upsert);
  must(await supabase.storage.from(bucket).upload(path, new Blob([bytes as BlobPart]), { upsert, contentType: 'application/octet-stream' }));
}
/** 저장 공간 사용량: Supabase(DB·저장소)와 Cloudflare R2 */
export async function storageUsage() {
  const sb = must(await supabase.rpc('storage_usage')) as {
    db_bytes: number; buckets: { bucket: string; count: number; bytes: number }[]; heartbeat_at: string | null; heartbeat_count: number;
  };
  const { r2Usage } = await import('./files');
  return { sb, r2: await r2Usage() };
}

/** 결재할 때 쓸 내 도장 그림: 올린 도장이 없거나 기관 설정이 '이름' 방식이면 null (결재란에 이름 글자) */
export async function myStamp(me: Profile, settings: OrgSettings): Promise<Uint8Array | null> {
  if (settings.sign_style === 'text' || !me.stamp_path) return null;
  try { return await download('stamps', me.stamp_path); } catch { return null; }
}

// ── 기안 ────────────────────────────────────────────────────────────
export type DraftFields = { title: string; recipient: string; unit_id: string; body_text?: string; leave?: LeaveInfo | null };
export async function createDraft(t: { template_id: string | null; kind: DocKind } & DraftFields) {
  return must(await supabase.from('documents').insert(t).select().single()) as Doc;
}

export async function saveDraft(doc: Doc, bytes: Uint8Array, fields: DraftFields) {
  const path = `${doc.id}/draft.hwpx`;
  await upload('docs', path, bytes, true);
  return must(await supabase.from('documents').update({ ...fields, file_path: path }).eq('id', doc.id).select().single()) as Doc;
}

/** 한글 파일 없는 문서(회계 결의서)의 제목 등만 저장 */
export async function updateDraft(doc: Doc, fields: DraftFields) {
  return must(await supabase.from('documents').update(fields).eq('id', doc.id).select().single()) as Doc;
}

export async function deleteDraft(doc: Doc) {
  await deleteDocs([doc.id]);
}
/** 문서 삭제 (기안자: 임시저장·결재 중·반려 / 관리자: 결재 완료까지). 파일을 먼저 지우고 문서를 지운다 */
export async function deleteDocs(ids: string[]) {
  let done = 0;
  for (const id of ids) {
    const ok = must(await supabase.rpc('can_delete_document', { p_doc: id })) as boolean;
    if (!ok) throw new Error(`${done ? `${done}건을 지운 뒤 ` : ''}삭제할 수 없는 문서가 있습니다 (결재가 끝난 문서는 관리자만 지울 수 있습니다)`);
    await removeDocFiles(id);
    must(await supabase.rpc('delete_document', { p_doc: id }));
    done++;
  }
  return done;
}

// ── 첨부파일 (붙임) ─────────────────────────────────────────────────
export const listAttachments = async (docId: string) =>
  must(await supabase.from('attachments').select('*').eq('document_id', docId).order('created_at')) as Attachment[];

/** 작성 중인 문서에 파일을 붙인다. 크기 제한은 기관 설정(attach_max_kb) */
export async function addAttachment(doc: Doc, file: File, maxKb: number) {
  if (file.size > maxKb * 1024) throw new Error(`'${file.name}' 은(는) ${Math.round(file.size / 1024).toLocaleString()}KB 입니다. 파일 1개당 ${maxKb.toLocaleString()}KB 이하만 올릴 수 있습니다.`);
  if (!file.size) throw new Error(`'${file.name}' 은(는) 빈 파일입니다`);
  const safe = file.name.replace(/[\\/:*?"<>|#%]/g, '_').slice(-120);
  const path = `${doc.id}/${crypto.randomUUID().slice(0, 8)}-${safe}`;
  const store = await putFile('attachments', path, file, file.type);
  const row = await supabase.from('attachments')
    .insert({ document_id: doc.id, name: file.name, size: file.size, mime: file.type, path, store }).select().single();
  if (row.error) { await removeFiles('attachments', [{ path, store }]); throw row.error; }
  return row.data as Attachment;
}
export async function removeAttachment(a: Attachment) {
  const rows = must(await supabase.from('attachments').delete().eq('id', a.id).select()) as unknown[];
  if (!rows.length) throw new Error('지울 수 없습니다 (상신한 문서의 첨부는 바꿀 수 없습니다)');
  await removeFiles('attachments', [a]);
}
async function attachmentBlob(a: Attachment) {
  const blob = await getFile('attachments', a.path, a.store);
  return new Blob([blob], { type: a.mime || blob.type || 'application/octet-stream' });
}
/** 브라우저가 바로 열 수 있는 파일(PDF·그림·글자)은 새 창에서 보기 */
export const canPreview = (a: Pick<Attachment, 'name' | 'mime'>) =>
  /^(image\/|application\/pdf|text\/plain)/.test(a.mime) || /\.(pdf|png|jpe?g|gif|webp|txt)$/i.test(a.name);
export const isHwp = (a: Pick<Attachment, 'name'>) => /\.hwpx?$/i.test(a.name);
export async function openAttachment(a: Attachment) {
  const w = window.open('', '_blank');
  const url = URL.createObjectURL(await attachmentBlob(a));
  if (w) w.location.href = url; else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}
export async function attachmentBytes(a: Attachment) {
  return new Uint8Array(await (await attachmentBlob(a)).arrayBuffer());
}
export async function saveAttachment(a: Attachment) {
  const url = URL.createObjectURL(await attachmentBlob(a));
  Object.assign(document.createElement('a'), { href: url, download: a.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export interface AttachOpts { unit?: string; series?: Series | ''; year?: number; search?: string; scope?: 'done' | 'all' }
export async function listSharedAttachments(o: AttachOpts = {}) {
  return (must(await supabase.rpc('list_attachments', {
    p_unit: o.unit || null, p_series: o.series || null, p_year: o.year || null,
    p_search: o.search || null, p_scope: o.scope ?? 'done',
  })) ?? []) as AttachmentRow[];
}

/** 상신: 기안자 서명을 기록한 파일을 올리고 결재선을 확정한다 */
export async function submitDoc(doc: Doc, bytes: Uint8Array, approvers: string[], me: Profile, settings: OrgSettings, firstTitle?: string, coop: string[] = []) {
  const hwp = await openHwp(bytes);
  await signStep(hwp, 1, me, await myStamp(me, settings));
  const path = `${doc.id}/v${doc.file_version + 1}.hwpx`;
  await upload('docs', path, hwp.exportHwpx(), true);
  hwp.free();
  must(await supabase.rpc('submit_document', { p_doc: doc.id, p_approvers: approvers, p_file_path: path, p_first_title: firstTitle || null,
    p_kinds: coop.length ? approvers.map(id => (coop.includes(id) ? 'coop' : 'approve')) : null }));
}

/** 한글 파일 없는 문서(회계 결의서): 결재란 도장 그림만 {문서id}/sign-{차례}.png 로 남긴다 */
async function putSign(doc: Doc, step: number, me: Profile, settings: OrgSettings) {
  const png = await myStamp(me, settings);
  if (png) await upload('docs', `${doc.id}/sign-${step}.png`, png, true);
}
export async function submitSheetDoc(doc: Doc, approvers: string[], me: Profile, settings: OrgSettings) {
  await putSign(doc, 1, me, settings);
  must(await supabase.rpc('submit_document', { p_doc: doc.id, p_approvers: approvers, p_file_path: null }));
}
/** 결재한 차례마다 도장 그림 주소 (도장이 없거나 '이름' 방식이면 없음) */
export async function signImages(doc: Doc, steps: Step[]) {
  const out = new Map<number, string>();
  await Promise.all(steps.filter(s => s.status === 'approved').map(async s => {
    const blob = await getDocFile(`${doc.id}/sign-${s.step_no}.png`).catch(() => null);
    if (blob) out.set(s.step_no, URL.createObjectURL(new Blob([blob], { type: 'image/png' })));
  }));
  return out;
}

// ── 결재 ────────────────────────────────────────────────────────────
/**
 * 승인. delegate(전결)면 남은 차례를 생략하고 여기서 최종 결재한다.
 * 결재란 표기(관례): 전결한 사람 칸에 '전결', 마지막 결재권자(lastStep) 칸에 전결한 사람의 서명.
 */
export async function approveDoc(doc: Doc, me: Profile, settings: OrgSettings, comment: string, unit?: OrgUnit | null,
  opt: { delegate?: boolean; lastStep?: number } = {}) {
  const delegate = !!opt.delegate && !!opt.lastStep && opt.lastStep > doc.current_step!;
  const rpc = (file: string | null) => supabase.rpc('approve_document', { p_doc: doc.id, p_file_path: file, p_comment: comment || null, p_delegate: delegate });
  if (!doc.file_path) {
    // 회계 결의서처럼 한글 파일이 없는 문서: 도장만 남기고 결재
    await putSign(doc, doc.current_step!, me, settings);
    return must(await rpc(null)) as { status: string; doc_no?: string };
  }
  // 결재선의 다른 사람이 방금 문서를 고쳤을 수 있으니 지금 파일로 도장을 찍는다
  const fresh = must(await supabase.from('documents').select('file_path,file_version').eq('id', doc.id).single()) as Pick<Doc, 'file_path' | 'file_version'>;
  doc = { ...doc, ...fresh };
  const hwp = await openHwp(await download('docs', doc.file_path!));
  const stamp = await myStamp(me, settings);
  // 협조 차례가 끼어 있으면 차례 번호와 결재칸 번호가 다르다
  const steps = must(await supabase.from('approval_steps').select('step_no,kind').eq('document_id', doc.id)) as Pick<Step, 'step_no' | 'kind'>[];
  const cur = signSlot(steps, doc.current_step!);
  if (delegate) {
    const lastApprove = Math.max(...steps.filter(s => s.kind !== 'coop').map(s => s.step_no));
    await signStep(hwp, signSlot(steps, lastApprove).n, me, stamp);
    if (!cur.coop) await signStep(hwp, cur.n, { name: '전결' }, null);
  } else await signStep(hwp, cur.n, me, stamp, cur.coop);
  const path = `${doc.id}/v${doc.file_version + 1}.hwpx`;
  await upload('docs', path, hwp.exportHwpx(), true);
  const r = must(await rpc(path)) as
    { status: string; doc_no?: string; date?: string };
  if (r.status === 'approved' && r.doc_no) {
    const day = r.date ? new Date(`${r.date}T12:00:00`) : new Date();
    // 최종 결재: 문서번호·시행일자를 파일에 기록. 외부공문은 기관 직인을 찍는다.
    const footerStyle = fieldNames(hwp).has('시행기관');           // 기관 공문 양식: (2026.12.16.)
    setFields(hwp, { 문서번호: r.doc_no, 시행일자: footerStyle ? `(${fmtDocDate(day)})` : fmtDate(day), 연락일자: `(${fmtDocDate(day)})` });
    if (doc.kind === 'external' && unit?.seal_path) {
      try { await stampSeal(hwp, await download('branding', unit.seal_path)); }
      catch (e) { console.warn('직인 찍기 실패', e); }
    }
    const final = `${doc.id}/final.hwpx`;
    try {
      await upload('docs', final, hwp.exportHwpx(), true);
      must(await supabase.rpc('set_final_file', { p_doc: doc.id, p_file_path: final }));
    } catch (e) {
      console.warn('문서번호 파일 반영 실패 (화면·인쇄에는 번호가 표시됨)', e);
    }
  }
  hwp.free();
  return r;
}

/** 결재 중(기안자·결재선)·결재 완료 후(관리자) 고친 한글 파일로 바꾼다 */
export async function replaceDocFile(doc: Doc, bytes: Uint8Array, bodyText?: string) {
  const path = `${doc.id}/edit-v${doc.file_version + 1}-${crypto.randomUUID().slice(0, 6)}.hwpx`;
  await upload('docs', path, bytes, true);
  must(await supabase.rpc('replace_doc_file', { p_doc: doc.id, p_file_path: path, p_body: bodyText ?? null }));
}

/** 가지번호(다시 번호 따기): 결재 완료 문서 번호 아래 -1, -2 … 를 따고 그 번호로 쓸 새 기안을 만든다 */
export async function reserveSubNo(parentId: string) {
  return must(await supabase.rpc('reserve_sub_no', { p_parent: parentId })) as { id: string; doc_no: string; date: string };
}

// ── 검토의견 ──
export const listComments = async (docId: string) =>
  must(await supabase.from('doc_comments').select('*').eq('document_id', docId).order('created_at')) as DocComment[];
export const addComment = async (docId: string, body: string) =>
  must(await supabase.from('doc_comments').insert({ document_id: docId, body }).select().single()) as DocComment;
export const removeComment = async (id: string) => must(await supabase.from('doc_comments').delete().eq('id', id));

/**
 * 관리자 회수: restart = 기안자 결재만 남기고 처음부터 다시 결재, reject = 반려로 돌려 기안자가 고쳐 다시 올림.
 * 다시 결재할 때는 2번째 칸부터 서명·도장·문서번호·직인을 지운 파일을 새로 올린다. 받은 문서번호는 예약해 그대로 쓴다.
 */
export async function adminRecall(doc: Doc, mode: 'restart' | 'reject', comment: string) {
  let path: string | null = null;
  if (mode === 'restart' && doc.file_path) {
    const h = await openHwp(await download('docs', doc.file_path));
    stripSigns(h, 2);
    path = `${doc.id}/v${doc.file_version + 1}.hwpx`;
    await upload('docs', path, h.exportHwpx(), true);
    h.free();
  }
  must(await supabase.rpc('admin_recall_document', { p_doc: doc.id, p_mode: mode, p_comment: comment || null, p_file_path: path }));
}

export async function rejectDoc(doc: Doc, comment: string) {
  must(await supabase.rpc('reject_document', { p_doc: doc.id, p_comment: comment }));
}
export async function withdrawDoc(doc: Doc) {
  must(await supabase.rpc('withdraw_document', { p_doc: doc.id }));
}

/** 체크한 문서들을 한 번에 인쇄 */
export async function printDocs(docs: { file_path: string | null; doc_no: string | null }[], onProgress?: (done: number, total: number) => void) {
  const pages: string[] = [];
  const list = docs.filter(d => d.file_path);
  for (const [i, d] of list.entries()) {
    onProgress?.(i, list.length);
    pages.push(...await renderPages(await download('docs', d.file_path!), d.doc_no));
  }
  if (!pages.length) throw new Error('인쇄할 문서가 없습니다');
  printPages(pages);
  return pages.length;
}

// ── 결재선 프리셋 ───────────────────────────────────────────────────
export async function savePreset(name: string, approvers: string[]) {
  return must(await supabase.from('approval_presets').insert({ name, approvers }).select('id,name,approvers').single()) as Preset;
}
export async function updatePreset(id: string, patch: { name?: string; approvers?: string[] }) {
  return must(await supabase.from('approval_presets').update(patch).eq('id', id).select('id,name,approvers').single()) as Preset;
}
/** 이름이 같은 결재선이 있으면 덮어쓰고, 없으면 새로 저장 */
export async function savePresetLine(list: Preset[], name: string, approvers: string[]) {
  const old = list.find(p => p.name === name);
  return old ? { preset: await updatePreset(old.id, { approvers }), replaced: true } : { preset: await savePreset(name, approvers), replaced: false };
}
export async function deletePreset(id: string) {
  must(await supabase.from('approval_presets').delete().eq('id', id));
}

// ── 내 정보 ─────────────────────────────────────────────────────────
export async function changePassword(pw: string) {
  const { error } = await supabase.auth.updateUser({ password: pw });
  if (error) throw error;
}
export async function uploadMyStamp(me: Profile, png: Uint8Array) {
  const path = `${me.id}/stamp-${Date.now()}.png`;
  await upload('stamps', path, png);
  must(await supabase.rpc('set_my_stamp', { p_path: path }));
}
export async function clearMyStamp() {
  must(await supabase.rpc('set_my_stamp', { p_path: null }));
}
export async function setMyTeam(team: string, unitId: string | null) {
  must(await supabase.rpc('set_my_team', { p_team: team, p_unit: unitId }));
}

// ── 휴가 ────────────────────────────────────────────────────────────
export const leaveBalance = async (year: number) =>
  (must(await supabase.rpc('leave_balance', { p_year: year })) ?? []) as LeaveBalance[];
export async function leaveRecords(year: number, userId?: string) {
  let q = supabase.from('leave_records').select('*').eq('year', year).order('start_date', { ascending: false });
  if (userId) q = q.eq('user_id', userId);
  return must(await q) as LeaveRecord[];
}
/** 달력용: 기간이 겹치는 휴가 */
export async function leaveInRange(from: string, to: string) {
  return must(await supabase.from('leave_records').select('*').lte('start_date', to).gte('end_date', from)) as LeaveRecord[];
}
export async function addLeaveRecord(r: Omit<LeaveRecord, 'id' | 'created_at' | 'document_id'>) {
  must(await supabase.from('leave_records').insert(r).select().single());
}
export async function deleteLeaveRecord(id: string) {
  const rows = must(await supabase.from('leave_records').delete().eq('id', id).select()) as unknown[];
  if (!rows.length) throw new Error('지울 수 없습니다 (권한 확인)');
}
export async function setLeaveQuota(userId: string, year: number, days: number | null) {
  if (days === null) must(await supabase.from('leave_quota').delete().eq('user_id', userId).eq('year', year));
  else must(await supabase.from('leave_quota').upsert({ user_id: userId, year, days }, { onConflict: 'user_id,year' }).select());
}

// ── 공유 캘린더 ─────────────────────────────────────────────────────
export async function eventsInRange(from: string, to: string) {
  return must(await supabase.from('events').select('*').lte('start_date', to).gte('end_date', from).order('start_date')) as CalEvent[];
}
export async function saveEvent(e: Partial<CalEvent>) {
  const { id, created_by: _c, ...body } = e;
  void _c;
  if (id) return must(await supabase.from('events').update(body).eq('id', id).select().single()) as CalEvent;
  return must(await supabase.from('events').insert(body).select().single()) as CalEvent;
}
export async function deleteEvent(id: string) {
  const rows = must(await supabase.from('events').delete().eq('id', id).select()) as unknown[];
  if (!rows.length) throw new Error('지울 수 없습니다 (내가 등록한 일정만 지울 수 있습니다)');
}

// ── 관리자 ──────────────────────────────────────────────────────────
/** AI 공문 본문 초안 (Cloudflare Function → Claude) */
export async function aiDraft(req: { title: string; kind: DocKind; recipient: string; org: string; notes: string; attachments?: string[] }) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  // 2분이 지나도 답이 없으면 멈추고 알린다 ('쓰는 중'에서 멈춰 있지 않게)
  const r = await fetch('/api/ai/draft', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(req),
    signal: AbortSignal.timeout(120_000),
  }).catch(e => { throw new Error(e?.name === 'TimeoutError' ? 'AI가 2분 안에 답하지 않았습니다. 잠시 뒤 다시 시도하세요.' : 'AI 서버에 연결하지 못했습니다'); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.message ?? `AI 요청 실패 (${r.status})`);
  return data as { body: string; mock?: boolean };
}

async function adminApi(method: 'POST' | 'PATCH' | 'DELETE', body: unknown) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const r = await fetch('/api/admin/users', {
    method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.message ?? `요청 실패 (${r.status})`);
  return data;
}
export const createUser = (u: { login_id: string; name: string; position: string; department: string; password: string; is_admin: boolean }) =>
  adminApi('POST', u);
export const resetPassword = (id: string, password: string) => adminApi('PATCH', { id, password });
export const deleteUser = (id: string) => adminApi('DELETE', { id });

export async function updateProfile(id: string, patch: Partial<Profile>) {
  must(await supabase.from('profiles').update(patch).eq('id', id).select().single());
}
export async function saveUnit(u: Partial<OrgUnit>) {
  const { id, ...body } = u;
  if (id) return must(await supabase.from('org_units').update(body).eq('id', id).select().single()) as OrgUnit;
  return must(await supabase.from('org_units').insert(body).select().single()) as OrgUnit;
}
/** 대표 로고: branding 버킷에 올리고 경로를 기관 설정에 기록 */
export async function uploadLogo(png: Uint8Array) {
  const path = `logo-${Date.now()}.png`;
  must(await supabase.storage.from('branding').upload(path, new Blob([png as BlobPart]), { contentType: 'image/png' }));
  return updateSettings({ logo_path: path });
}
// ── AI 키 (개인 · 기관 공용) ──
/** 내 AI 키: 있으면 끝 네 글자만 돌려준다 */
export async function myAiKey() {
  const r = must(await supabase.from('user_ai_keys').select('api_key, updated_at').maybeSingle()) as { api_key: string; updated_at: string } | null;
  return r ? { tail: r.api_key.slice(-4), kind: aiKeyKind(r.api_key), updated_at: r.updated_at } : null;
}
/** 키 모양으로 종류 구분: Claude(sk-ant-…) 또는 Gemini(AIza… · AQ.…) */
export const aiKeyKind = (k: string) => (/^sk-ant-/.test(k) ? 'Claude' : /^(AIza|AQ\.)/.test(k) ? 'Gemini' : '');
function checkAiKey(k: string) {
  if (!/^sk-ant-[\w-]{10,}$/.test(k) && !/^(AIza[\w-]{20,}|AQ\.[\w.-]{20,})$/.test(k)) {
    throw new Error('키 모양이 맞지 않습니다. Gemini 키는 AIza 또는 AQ. 로, Claude 키는 sk-ant- 로 시작합니다. 앞뒤 빈칸 없이 통째로 붙여 넣으세요.');
  }
}
export async function saveMyAiKey(key: string) {
  const k = key.trim();
  checkAiKey(k);
  must(await supabase.from('user_ai_keys').upsert({ api_key: k, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }));
}
export const deleteMyAiKey = async (meId: string) => must(await supabase.from('user_ai_keys').delete().eq('user_id', meId));
export const orgAiKeyStatus = async () => must(await supabase.rpc('org_ai_key_status')) as { set: boolean; tail?: string; updated_at?: string } | null;
export async function setOrgAiKey(key: string) {
  const k = key.trim();
  if (k) checkAiKey(k);
  must(await supabase.rpc('set_org_ai_key', { p_key: k }));
}

export async function updateSettings(patch: Partial<OrgSettings>) {
  return must(await supabase.from('org_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1).select().single()) as OrgSettings;
}

export async function uploadTemplate(t: { name: string; kind: DocKind; unit_id?: string | null; bytes: Uint8Array; default_line?: string[] }) {
  const path = `${crypto.randomUUID()}.hwpx`;
  await upload('templates', path, t.bytes);
  return must(await supabase.from('doc_templates')
    .insert({ name: t.name, kind: t.kind, unit_id: t.unit_id ?? null, file_path: path, default_line: t.default_line ?? [] }).select().single()) as Template;
}
/** 기관 직인: 흰 바탕을 투명하게 만든 PNG 를 올리고 기관에 기록 (null 이면 내림) */
export async function setUnitSeal(unit: OrgUnit, png: Uint8Array | null) {
  let path: string | null = null;
  if (png) {
    path = `seal-${unit.id}-${Date.now()}.png`;
    must(await supabase.storage.from('branding').upload(path, new Blob([png as BlobPart]), { contentType: 'image/png' }));
  }
  return saveUnit({ id: unit.id, seal_path: path });
}
export async function updateTemplate(id: string, patch: Partial<Template>) {
  must(await supabase.from('doc_templates').update(patch).eq('id', id).select().single());
}
/** 양식 삭제: 이 양식으로 쓴 문서는 그대로 남는다(문서에는 양식 연결만 끊긴다) */
export async function deleteTemplate(t: Template) {
  must(await supabase.from('doc_templates').delete().eq('id', t.id));
  await supabase.storage.from('templates').remove([t.file_path]).catch(() => {});
}
export async function replaceTemplateFile(t: Template, bytes: Uint8Array) {
  const path = `${crypto.randomUUID()}.hwpx`;
  await upload('templates', path, bytes);
  await updateTemplate(t.id, { file_path: path });
}

/** 양식 목록. 하나도 없고 관리자면 기본 양식을 자동으로 설치한 뒤 돌려준다 (처음 설치한 기관) */
export async function ensureTemplates(me: Profile, units: OrgUnit[]) {
  const list = await getTemplates();
  if (list.length || !me.is_admin) return list;
  await installDefaultTemplates(units);
  return getTemplates();
}

/** 프로그램에 들어 있는 기본 양식을 등록: 기관별 외부·내부공문과 용도별 공문, 공통 별도서식 */
export async function installDefaultTemplates(units: OrgUnit[]) {
  const main = units.find(u => u.is_main);
  const sub = units.find(u => !u.is_main);
  const short = (u: OrgUnit) => u.name.replace(/^(사단법인|사회복지법인|부설)\s*/g, '');
  type Def = { name: string; kind: DocKind; file: string; unit: OrgUnit | null | undefined; fill?: Record<string, string> };
  const perUnit = (u: OrgUnit | undefined, prefix: string): Def[] => !u ? [] : [
    { name: `${short(u)} 외부공문`, kind: 'external', file: `${prefix}-external.hwpx`, unit: u },
    { name: `${short(u)} 내부기안`, kind: 'internal', file: `${prefix}-internal.hwpx`, unit: u },
    ...UNIT_PRESETS.map(p => ({ name: `${short(u)} ${p.name}`, kind: p.kind, file: `${prefix}-${p.kind}.hwpx`, unit: u, fill: { 본문: p.body } })),
  ];
  const defaults: Def[] = [
    ...perUnit(main, 'main'),
    ...perUnit(sub, 'sub'),
    { name: '휴가신청서', kind: 'leave', file: 'leave.hwpx', unit: null },
    { name: '업무협조', kind: 'form', file: 'notice.hwpx', unit: null },
    { name: '별도서식 (일반)', kind: 'form', file: 'form.hwpx', unit: null },
    ...FORM_PRESETS.map(p => ({ name: p.name, kind: p.kind, file: 'form.hwpx', unit: null, fill: { 서식명: p.name, 본문: p.body } })),
  ];
  // 이미 있는 양식(같은 이름·기관)은 파일만 최신 기본 양식으로 바꾸고, 결재선 등 설정은 그대로 둔다
  const have = new Map((await getTemplates()).map(t => [`${t.name}|${t.unit_id ?? ''}`, t]));
  const files = new Map<string, Uint8Array>();
  let added = 0, updated = 0;
  for (const [i, d] of defaults.entries()) {
    if (!files.has(d.file)) files.set(d.file, new Uint8Array(await (await fetch(`/templates/${d.file}`)).arrayBuffer()));
    let bytes = files.get(d.file)!;
    if (d.fill) { const h = await openHwp(bytes); setFields(h, d.fill); bytes = h.exportHwpx(); h.free(); }
    const old = have.get(`${d.name}|${d.unit?.id ?? ''}`);
    if (old) { await replaceTemplateFile(old, bytes); await updateTemplate(old.id, { sort_order: i }); updated++; continue; }
    added++;
    const t = await uploadTemplate({ name: d.name, kind: d.kind, unit_id: d.unit?.id ?? null, bytes });
    await updateTemplate(t.id, { sort_order: i });
  }
  return { added, updated };
}

/** 결재 중 결의서 고치기 (기안자·결재선 사람, 완료 후 관리자). 고친 뒤 결재 문서의 결의서를 다시 얼린다 */
export async function acctEditInApproval(docId: string, voucher: Record<string, unknown> | null, lines: { summary: string; amount: number }[] | null) {
  must(await supabase.rpc('acct_edit_in_approval', { p_doc: docId, p_voucher: voucher, p_lines: lines }));
}
/** 결재 중 문서를 고칠 수 있나 (DB 규칙과 같다) */
export function canEditInApproval(doc: Pick<Doc, 'status' | 'drafter_id'>, steps: Pick<Step, 'approver_id'>[], me: Profile) {
  return (doc.status === 'in_progress' && (doc.drafter_id === me.id || steps.some(s => s.approver_id === me.id)))
    || (!!me.is_admin && ['in_progress', 'approved'].includes(doc.status));
}
