// 회계 (단식부기, 세입·세출 결의서 방식)
//   회계시설(장부) → 계정과목(관·항·목·세목) · 통장계좌 · 결의서(목) + 전표(세목) · 계좌간 이체 · 예산(재원별) · 월 마감
import { supabase, must } from './supabase';
import { getFile, putFile, removeFiles, type Store } from './files';
import { shrinkReceipt } from './image';
import type { DocStatus, Profile } from './types';
import type { Sheet } from '../pages/acct/sheets';

export type Side = 'in' | 'out';
export const SIDE_NAME: Record<Side, string> = { in: '세입', out: '세출' };
export const VOUCHER_NAME: Record<Side, string> = { in: '수입결의서', out: '지출결의서' };
export const LEVEL_NAME = ['', '관', '항', '목', '세목'] as const;
export const SOURCES = ['국비', '시도비', '시군구비', '보조금', '자부담금', '후원금', '수익사업', '외부기금'] as const;
export const PUMUI_ACTIONS = ['지급', '제조', '수리', '운반'] as const;
export const VERSION_NAME = (v: number) => (v === 0 ? '본예산' : `추경${v}`);

export interface Book {
  id: string; code: string; name: string; unit_id: string | null; org_name: string;
  approval_titles: string[]; sort_order: number; is_active: boolean;
  clerk_id?: string | null;          // 회계담당자 (결의서를 쓰는 사람, 결재란 첫 칸)
  payer_id?: string | null;          // 지출원 (결의서 '지출원' 칸 기본값)
  approval_people?: (string | null)[];   // 결재란 2번째 칸부터 결재할 사람
}
export interface Account { id: string; book_id: string; side: Side; level: number; parent_id: string | null; name: string; sort_order: number; is_active: boolean }
export interface BankAccount {
  id: string; book_id: string; name: string; bank: string; deposit_kind: string; account_no: string; holder: string; branch: string;
  opened_on: string | null; sort_order: number; is_active: boolean;
}
export interface PumuiItem { name: string; qty: number; price: number }
export interface Pumui { due: string; action: string; items: PumuiItem[] }
export interface Voucher {
  id: string; book_id: string; side: Side; voucher_no: string; seq: number; entry_date: string; propose_date: string;
  mok_id: string; summary: string; detail: string; remark: string; payer: string; writer: string; amount: number;
  document_id: string | null; pumui: Pumui | null;
  created_by: string | null; created_at: string; updated_by: string | null; updated_at: string | null;
}
export interface Line { account_id: string; summary: string; amount: number; bank_account_id: string; counterparty: string; source: string }
export interface Posting {
  kind: 'line' | 'transfer'; entry_date: string; voucher_id: string; voucher_no: string; side: Side | 'transfer';
  mok_id: string | null; account_id: string | null; summary: string; line_summary: string; amount: number;
  bank_account_id: string; to_bank_account_id: string | null; source: string; counterparty: string; line_no: number;
  document_id: string | null; receipt_count: number;
}
export interface Transfer { id: string; book_id: string; entry_date: string; from_id: string; to_id: string; amount: number; summary: string }
export interface Budget { account_id: string; year: number; version: number; amounts: Record<string, number>; amount: number; basis: string }
export interface Receipt { id: string; voucher_id: string; name: string; size: number; mime: string; path: string; store?: Store }

// ── 숫자·날짜 ──────────────────────────────────────────────────
export const won = (n: number | null | undefined) => (n == null ? '' : Math.round(Number(n)).toLocaleString('ko-KR'));
export const parseWon = (s: string) => { const neg = /^\s*-/.test(s); const n = Number(String(s).replace(/[^\d]/g, '')) || 0; return neg ? -n : n; };
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s: string, n: number) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
export const monthEnd = (y: number, m: number) => ymd(new Date(y, m, 0));
export const WEEK = '일월화수목금토';
export const dow = (s: string) => WEEK[new Date(s + 'T00:00:00').getDay()];

/** 19000 → '일만구천' (결의서 금액 한글) */
export function numKo(n: number) {
  if (!n) return '영';
  const neg = n < 0; let v = Math.abs(Math.round(n));
  const d = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'], s = ['', '십', '백', '천'], b = ['', '만', '억', '조'];
  let out = '', g = 0;
  while (v > 0) {
    const part = v % 10000;
    if (part) {
      let p = '';
      String(part).padStart(4, '0').split('').forEach((c, i) => { const x = Number(c); if (x) p += d[x] + s[3 - i]; });
      out = p + b[g] + out;
    }
    v = Math.floor(v / 10000); g++;
  }
  return (neg ? '마이너스 ' : '') + out;
}
export const amountKo = (n: number) => `금${won(n)}원(금${numKo(n)}원)`;

// ── 계정과목 나무 ──────────────────────────────────────────────
export class Chart {
  readonly byId = new Map<string, Account>();
  private kidsMap = new Map<string, Account[]>();
  constructor(readonly list: Account[]) {
    for (const a of list) {
      this.byId.set(a.id, a);
      const k = `${a.side}|${a.parent_id ?? ''}`;
      (this.kidsMap.get(k) ?? this.kidsMap.set(k, []).get(k)!).push(a);
    }
    for (const arr of this.kidsMap.values()) arr.sort((x, y) => x.sort_order - y.sort_order || x.name.localeCompare(y.name, 'ko'));
  }
  kids(side: Side, parent: string | null) { return this.kidsMap.get(`${side}|${parent ?? ''}`) ?? []; }
  path(id: string | null | undefined) { const out: Account[] = []; let a = id ? this.byId.get(id) : undefined; while (a) { out.unshift(a); a = a.parent_id ? this.byId.get(a.parent_id) : undefined; } return out; }
  name(id: string | null | undefined) { return id ? this.byId.get(id)?.name ?? '' : ''; }
  /** 미리 순서대로 (관 → 항 → 목 → 세목) */
  walk(side: Side, all = true) {
    const out: Account[] = [];
    const go = (p: string | null) => { for (const a of this.kids(side, p)) { if (all || a.is_active) { out.push(a); go(a.id); } } };
    go(null);
    return out;
  }
  /** 자기와 그 아래 계정 id */
  under(id: string) { const s = new Set<string>([id]); const a = this.byId.get(id); if (a) for (const x of this.walkFrom(a)) s.add(x.id); return s; }
  private walkFrom(a: Account): Account[] { return this.kids(a.side, a.id).flatMap(k => [k, ...this.walkFrom(k)]); }
  moks(side: Side, all = false) { return this.walk(side, all).filter(a => a.level === 3); }
}

// ── 회계시설 ───────────────────────────────────────────────────
export const getBooks = async () =>
  (must(await supabase.from('acct_books').select('*').order('sort_order').order('code')) as Book[]);
export async function saveBook(b: Partial<Book>) {
  const row = { code: b.code?.trim() ?? '', name: b.name?.trim(), unit_id: b.unit_id ?? null, org_name: b.org_name?.trim() ?? '',
    approval_titles: b.approval_titles ?? ['담당', '팀장', '사무국장', '관장'], sort_order: b.sort_order ?? 0, is_active: b.is_active ?? true,
    clerk_id: b.clerk_id ?? null, payer_id: b.payer_id ?? null, approval_people: b.approval_people ?? [] };
  return must(b.id ? await supabase.from('acct_books').update(row).eq('id', b.id).select().single()
    : await supabase.from('acct_books').insert(row).select().single()) as Book;
}

// ── 계정과목 ───────────────────────────────────────────────────
export const getChart = async (book: string) =>
  new Chart(must(await supabase.from('acct_accounts').select('*').eq('book_id', book)) as Account[]);
export async function saveAccount(a: Partial<Account>) {
  if (a.id) return must(await supabase.from('acct_accounts').update({ name: a.name?.trim(), sort_order: a.sort_order, is_active: a.is_active }).eq('id', a.id).select().single()) as Account;
  return must(await supabase.from('acct_accounts').insert({ book_id: a.book_id, side: a.side, level: a.level, parent_id: a.parent_id ?? null,
    name: a.name?.trim(), sort_order: a.sort_order ?? 0, is_active: true }).select().single()) as Account;
}
export async function deleteAccount(id: string) {
  const r = await supabase.from('acct_accounts').delete().eq('id', id);
  if (r.error) throw new Error(/foreign key|restrict|violates/i.test(r.error.message)
    ? '아래 계정이나 이 계정으로 쓴 결의서가 있어 지울 수 없습니다. 대신 "사용"을 끄세요.' : r.error.message);
}
export const seedChart = async (book: string) => must(await supabase.rpc('acct_seed_defaults', { p_book: book })) as number;

// ── 통장계좌 ───────────────────────────────────────────────────
export const getBanks = async (book: string) =>
  (must(await supabase.from('acct_bank_accounts').select('*').eq('book_id', book).order('sort_order').order('created_at')) as BankAccount[]);
export async function saveBank(b: Partial<BankAccount>) {
  const row = { book_id: b.book_id, name: b.name?.trim(), bank: b.bank?.trim() ?? '', deposit_kind: b.deposit_kind?.trim() ?? '',
    account_no: b.account_no?.trim() ?? '', holder: b.holder?.trim() ?? '', branch: b.branch?.trim() ?? '',
    opened_on: b.opened_on || null, sort_order: b.sort_order ?? 0, is_active: b.is_active ?? true };
  return must(b.id ? await supabase.from('acct_bank_accounts').update(row).eq('id', b.id).select().single()
    : await supabase.from('acct_bank_accounts').insert(row).select().single()) as BankAccount;
}
export async function deleteBank(id: string) {
  const r = await supabase.from('acct_bank_accounts').delete().eq('id', id);
  if (r.error) throw new Error(/foreign key|restrict|violates/i.test(r.error.message) ? '이 계좌로 쓴 전표·이체가 있어 지울 수 없습니다. 대신 "사용"을 끄세요.' : r.error.message);
}
export const bankLabel = (b?: BankAccount) => (b ? `${b.name}${b.account_no ? ` (${b.bank ? b.bank + ' ' : ''}${b.account_no})` : ''}` : '');

// ── 결의서 ─────────────────────────────────────────────────────
export const vouchersBetween = async (book: string, from: string, to: string) =>
  (must(await supabase.from('acct_vouchers').select('*').eq('book_id', book).gte('entry_date', from).lte('entry_date', to)
    .order('entry_date').order('seq')) as Voucher[]).map(v => ({ ...v, amount: Number(v.amount) }));
export async function getVoucher(id: string) {
  const v = must(await supabase.from('acct_vouchers').select('*').eq('id', id).single()) as Voucher;
  const lines = must(await supabase.from('acct_lines').select('*').eq('voucher_id', id).order('line_no')) as (Line & { line_no: number })[];
  return { voucher: { ...v, amount: Number(v.amount) }, lines: lines.map(l => ({ ...l, amount: Number(l.amount) })) };
}
export type VoucherInput = Pick<Voucher, 'book_id' | 'side' | 'entry_date' | 'propose_date' | 'mok_id' | 'summary' | 'detail' | 'remark' | 'payer' | 'writer' | 'document_id' | 'pumui'>
  & { seq?: number };   // 기존 자료 옮길 때만: 원래 증빙서번호의 차례
export const saveVoucher = async (id: string | null, v: VoucherInput, lines: Line[]) =>
  must(await supabase.rpc('acct_save_voucher', { p_id: id, p_voucher: v, p_lines: lines })) as string;
export async function deleteVoucher(id: string) {
  const files = must(await supabase.from('acct_receipts').select('path,store').eq('voucher_id', id)) as { path: string; store: Store }[];
  must(await supabase.from('acct_vouchers').delete().eq('id', id));
  if (files.length) await removeFiles('receipts', files);
}
export async function postings(book: string, from: string, to: string) {
  return ((must(await supabase.rpc('acct_postings', { p_book: book, p_from: from, p_to: to })) ?? []) as Posting[])
    .map(p => ({ ...p, amount: Number(p.amount) }));
}
export async function sums(book: string, from: string, to: string) {
  const r = ((must(await supabase.rpc('acct_sums', { p_book: book, p_from: from, p_to: to })) ?? []) as Record<string, number>[])[0];
  return { inCount: Number(r?.in_count ?? 0), inSum: Number(r?.in_sum ?? 0), outCount: Number(r?.out_count ?? 0), outSum: Number(r?.out_sum ?? 0) };
}
/** 통장 bank 의 잔액에 더할 값. minusIncome: 이체로 나간 돈을 '마이너스 수입'으로 볼지 */
export function bankDelta(p: Posting, bank: string | null) {
  if (p.kind === 'transfer') return !bank ? 0 : p.to_bank_account_id === bank ? p.amount : p.bank_account_id === bank ? -p.amount : 0;
  if (bank && p.bank_account_id !== bank) return 0;
  return p.side === 'in' ? p.amount : -p.amount;
}

// ── 계좌간 이체 ────────────────────────────────────────────────
export const transfersBetween = async (book: string, from: string, to: string) =>
  (must(await supabase.from('acct_transfers').select('*').eq('book_id', book).gte('entry_date', from).lte('entry_date', to).order('entry_date')) as Transfer[])
    .map(t => ({ ...t, amount: Number(t.amount) }));
export const addTransfer = async (t: Omit<Transfer, 'id'>) => must(await supabase.from('acct_transfers').insert(t).select().single()) as Transfer;
export const deleteTransfer = async (id: string) => must(await supabase.from('acct_transfers').delete().eq('id', id));
export const carryOver = async (book: string, year: number) => must(await supabase.rpc('acct_carry_over', { p_book: book, p_year: year })) as number;

// ── 예산 ───────────────────────────────────────────────────────
export async function getBudgets(chart: Chart, year: number) {
  const rows = must(await supabase.from('acct_budgets').select('*').eq('year', year)) as Budget[];
  return rows.filter(b => chart.byId.has(b.account_id)).map(b => ({ ...b, amount: Number(b.amount) }));
}
/** 차수별 세목 예산: 그 차수가 없는 세목은 이전 차수 값 */
export function budgetMap(list: Budget[], version: number) {
  const m = new Map<string, Budget>();
  for (const b of [...list].sort((x, y) => x.version - y.version)) if (b.version <= version) m.set(b.account_id, b);
  return m;
}
export const budgetVersions = (list: Budget[]) => [...new Set([0, ...list.map(b => b.version)])].sort((a, b) => a - b);
export async function saveBudget(b: Omit<Budget, 'amount'>) {
  const amounts = Object.fromEntries(Object.entries(b.amounts).filter(([, v]) => Number(v)));
  return must(await supabase.from('acct_budgets').upsert({ ...b, amounts }, { onConflict: 'account_id,year,version' }).select().single()) as Budget;
}

// ── 월 마감 ────────────────────────────────────────────────────
export const getLocks = async (book: string) =>
  new Set((must(await supabase.from('acct_locks').select('ym').eq('book_id', book)) as { ym: string }[]).map(r => r.ym));
export const setLock = async (book: string, ym: string, on: boolean) => must(on
  ? await supabase.from('acct_locks').insert({ book_id: book, ym })
  : await supabase.from('acct_locks').delete().eq('book_id', book).eq('ym', ym));

// ── 증빙 파일 ──────────────────────────────────────────────────
export const listReceipts = async (voucher: string) =>
  (must(await supabase.from('acct_receipts').select('*').eq('voucher_id', voucher).order('created_at')) as Receipt[]);
export async function addReceipt(voucher: string, file: File, maxKb: number) {
  file = await shrinkReceipt(file);   // 폰 사진(수 MB) → 컬러 150KB 이하
  if (file.size > maxKb * 1024) throw new Error(`'${file.name}' 은(는) ${Math.round(file.size / 1024).toLocaleString()}KB 입니다. 파일 1개당 ${maxKb.toLocaleString()}KB 이하만 올릴 수 있습니다.`);
  const path = `${voucher}/${crypto.randomUUID().slice(0, 8)}-${file.name.replace(/[\\/:*?"<>|#%]/g, '_').slice(-120)}`;
  const store = await putFile('receipts', path, file, file.type);
  const row = await supabase.from('acct_receipts').insert({ voucher_id: voucher, name: file.name, size: file.size, mime: file.type, path, store }).select().single();
  if (row.error) { await removeFiles('receipts', [{ path, store }]); throw row.error; }
  return row.data as Receipt;
}
export async function removeReceipt(r: Receipt) {
  must(await supabase.from('acct_receipts').delete().eq('id', r.id));
  await removeFiles('receipts', [r]);
}
export async function openReceipt(r: Receipt, save = false) {
  const w = save ? null : window.open('', '_blank');
  const blob = await getFile('receipts', r.path, r.store);
  const url = URL.createObjectURL(new Blob([blob], { type: r.mime || blob.type }));
  if (save) Object.assign(document.createElement('a'), { href: url, download: r.name }).click();
  else if (w) w.location.href = url; else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ── 결의서 전자결재 ────────────────────────────────────────────
export interface Approval { voucher_id: string; document_id: string; status: DocStatus; doc_no: string | null; current_step: number | null }
export const APPROVAL_NAME: Record<DocStatus, string> = { draft: '결재 작성 중', in_progress: '결재 중', approved: '결재 완료', rejected: '반려' };
/** 결재 문서로 가는 주소: 임시저장·반려는 고치는 화면, 나머지는 문서 화면 */
export const approvalHref = (a: Pick<Approval, 'document_id' | 'status'>) =>
  ['draft', 'rejected'].includes(a.status) ? `/acct/approve?doc=${a.document_id}` : `/doc/${a.document_id}`;
/** 결재 중이거나 끝나서 새로 올릴 수 없는 상태 */
export const approvalBusy = (a?: Approval | null) => !!a && (a.status === 'in_progress' || a.status === 'approved');

export async function approvals(book: string, from: string, to: string) {
  const rows = must(await supabase.rpc('acct_approvals', { p_book: book, p_from: from, p_to: to })) as Approval[];
  return new Map((rows ?? []).map(r => [r.voucher_id, r]));
}
export async function linkDoc(voucherId: string, docId: string) {
  must(await supabase.rpc('acct_link_doc', { p_voucher: voucherId, p_doc: docId }));
}
/** 결재 문서에 얼려 둔 결의서 (결의서 결재 문서가 아니거나 볼 수 없으면 null) */
export async function docSheet(docId: string) {
  return must(await supabase.rpc('acct_doc_sheet', { p_doc: docId })) as { voucher_id: string | null; book_id: string; sheet: Sheet } | null;
}

/** 시설 결재선: 칸마다 정해 둔 결재자, 없으면 칸 제목과 직위가 같은 직원(시설 기관 사람 먼저) */
export function approversFor(book: Book, people: Profile[], meId: string) {
  const ids: string[] = [];
  for (const [i, title] of book.approval_titles.slice(1).entries()) {
    const set = book.approval_people?.[i];
    // 내 칸이면(예: 과장이 직접 쓸 때 과장 칸) 다른 사람을 끼워 넣지 않고 건너뛴다
    if (set === meId) continue;
    if (!set && people.find(p => p.id === meId)?.position.replace(/\s/g, '') === title.replace(/\s/g, '')) continue;
    const fixed = set ? people.find(p => p.id === set && p.is_active && p.id !== meId && !ids.includes(p.id)) : undefined;
    if (fixed) { ids.push(fixed.id); continue; }
    const cand = people.filter(p => p.is_active && p.id !== meId && !ids.includes(p.id) && p.position.replace(/\s/g, '') === title.replace(/\s/g, ''));
    const p = cand.find(x => x.unit_id === book.unit_id) ?? cand[0];
    if (p) ids.push(p.id);
  }
  return ids;
}
