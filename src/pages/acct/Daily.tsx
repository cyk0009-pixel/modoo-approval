import { useEffect, useMemo, useRef, useState } from 'react';
import { toast, working } from '../../components/Toast';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../lib/auth';
import { acctEditInApproval, getDoc, getPresets, listDocs } from '../../lib/api';
import { sendVoucher } from '../../lib/acctSend';
import LineEditor from '../../components/LineEditor';
import { errMsg } from '../../lib/supabase';
import type { DocRow, Preset } from '../../lib/types';
import { fmtSize } from '../../lib/types';
import { shrinkReceipt } from '../../lib/image';
import { readReceipt } from '../../lib/ocr';
import {
  APPROVAL_NAME, approvalBusy, approvalHref, approvals, type Approval,
  PUMUI_ACTIONS, SOURCES, approversFor, VOUCHER_NAME, addDays, addReceipt, amountKo, bankLabel, deleteVoucher, dow, getVoucher, listReceipts,
  openReceipt, parseWon, removeReceipt, saveVoucher, sums, vouchersBetween, won, ymd,
  type Chart, type BankAccount, type Line, type Pumui, type Receipt, type Side, type Voucher,
} from '../../lib/acct';
import { PageHead, fmtDateTime } from '../../components/common';
import { ComboSelect, DateInput, type ComboOption } from '../../components/KeyInputs';
import Icon from '../../components/Icon';
import { FileTag } from '../../components/Attachments';
import { usePhone } from '../../lib/usePhone';
import { useWorkYear } from '../../lib/workYear';
import { useContextMenu } from '../../components/ContextMenu';
import { BookTabs, MenuHint, SetupNotice, useBookData, useBooks } from './common';

const today = () => ymd(new Date());
let keySeq = 0;
const key = () => `k${++keySeq}`;

interface LineForm { key: string; account_id: string; summary: string; amountText: string; bank_account_id: string; counterparty: string; source: string }
interface ItemForm { key: string; name: string; qtyText: string; priceText: string }
interface Form {
  id: string | null; voucher_no: string; side: Side; entry_date: string; propose_date: string; mok_id: string;
  summary: string; detail: string; remark: string; payer: string; writer: string;
  document_id: string | null; docLabel: string;
  lines: LineForm[];
  pumuiOn: boolean; due: string; action: string; items: ItemForm[];
  meta: Pick<Voucher, 'created_by' | 'created_at' | 'updated_by' | 'updated_at'> | null;
  pending?: File[];   // 저장 전에 고른 증빙 파일: 저장할 때 함께 올린다
}

// 마지막으로 쓴 값 (시설마다): 통장·재원·지출원
const memo = {
  get: (book: string, k: string) => localStorage.getItem(`acct.${book}.${k}`) ?? '',
  set: (book: string, k: string, v: string) => { if (v) localStorage.setItem(`acct.${book}.${k}`, v); },
};

export default function Daily() {
  const { me, settings, people, main } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { books, book, setBook, loaded, err: bookErr } = useBooks();
  const { chart, banks, locks, err: dataErr } = useBookData(book?.id);
  const wy = useWorkYear();
  // 지난 연도를 골라 두었으면 그 해 마지막 날부터
  const yearStart = () => (wy === new Date().getFullYear() ? today() : `${wy}-12-31`);
  const date = sp.get('date') || yearStart();
  const weekStart = addDays(date, -new Date(date + 'T00:00:00').getDay());
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const [week, setWeek] = useState<Voucher[] | null>(null);
  const [appr, setAppr] = useState<Map<string, Approval>>(new Map());
  const [cum, setCum] = useState<Awaited<ReturnType<typeof sums>> | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const opened = useRef('');

  const bookId = book?.id;
  const setDate = (d: string) => { const n = new URLSearchParams(sp); n.set('date', d); setSp(n, { replace: true }); };
  const wyFirst = useRef(true);
  useEffect(() => { if (wyFirst.current) { wyFirst.current = false; return; } if (Number(date.slice(0, 4)) !== wy) setDate(yearStart()); }, [wy]); // eslint-disable-line react-hooks/exhaustive-deps
  async function loadWeek() {
    if (!bookId) return;
    const [w, c, a] = await Promise.all([vouchersBetween(bookId, weekStart, addDays(weekStart, 6)), sums(bookId, `${date.slice(0, 4)}-01-01`, date),
      approvals(bookId, weekStart, addDays(weekStart, 6)).catch(() => new Map<string, Approval>())]);
    setWeek(w); setCum(c); setAppr(a);
  }
  useEffect(() => { setWeek(null); loadWeek().catch(e => setMsg({ ok: false, text: errMsg(e) })); }, [bookId, weekStart]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (bookId) sums(bookId, `${date.slice(0, 4)}-01-01`, date).then(setCum).catch(() => {}); }, [bookId, date]);

  // 지출원: 회계시설에 정해 둔 사람 → 마지막에 쓴 이름 → 쓰는 사람
  const defaultPayer = (side: Side) => {
    const set = side === 'out' && book?.payer_id ? people.find(p => p.id === book.payer_id)?.name : '';
    return set || (bookId ? memo.get(bookId, 'payer') : '') || me!.name;
  };
  // 빈 결의서
  const blank = (side: Side, d = date): Form => ({
    id: null, voucher_no: '', side, entry_date: d, propose_date: d, mok_id: '', summary: '', detail: '', remark: '',
    payer: defaultPayer(side), writer: me!.name, document_id: null, docLabel: '',
    lines: [blankLine()], pumuiOn: side === 'out', due: d, action: '지급', items: [], meta: null,
  });
  const blankLine = (): LineForm => ({
    key: key(), account_id: '', summary: '', amountText: '', counterparty: '',
    bank_account_id: (bookId && banks.find(b => b.id === memo.get(bookId, 'bank') && b.is_active)?.id) || banks.find(b => b.is_active)?.id || '',
    source: (bookId && memo.get(bookId, 'source')) || '자부담금',
  });
  useEffect(() => { if (chart && banks && !form) setForm(blank('out')); }, [chart, banks]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setForm(null); opened.current = ''; }, [bookId]);

  // 다른 화면에서 결의서를 열거나(?v=), 결재 문서에서 '회계에 기록'(?doc=)으로 들어온 경우
  useEffect(() => {
    if (!chart || !bookId) return;
    const v = sp.get('v'), doc = sp.get('doc'), nw = sp.get('new'), cp = sp.get('copy');
    if (cp) {
      const n = new URLSearchParams(sp); n.delete('copy'); n.set('date', today()); setSp(n, { replace: true });
      copyFrom(cp, false);
      return;
    }
    // 왼쪽 '결의서 작성' 버튼: 새 지출(또는 수입)결의서
    if (nw === 'in' || nw === 'out') {
      setForm(blank(nw));
      const n = new URLSearchParams(sp); n.delete('new'); setSp(n, { replace: true });
      return;
    }
    if (v && opened.current !== v) { opened.current = v; open(v); }
    else if (doc && opened.current !== doc) {
      opened.current = doc;
      getDoc(doc).then(({ doc: d }) => setForm({ ...blank('out'), summary: d.title, document_id: d.id, docLabel: `${d.doc_no ?? ''} ${d.title}`.trim() }))
        .catch(() => {});
    }
  }, [chart, bookId, sp]); // eslint-disable-line react-hooks/exhaustive-deps

  async function open(id: string) {
    try {
      const { voucher: v, lines } = await getVoucher(id);
      if (v.entry_date !== date) setDate(v.entry_date);
      setForm({
        id: v.id, voucher_no: v.voucher_no, side: v.side, entry_date: v.entry_date, propose_date: v.propose_date, mok_id: v.mok_id,
        summary: v.summary, detail: v.detail, remark: v.remark, payer: v.payer, writer: v.writer, document_id: v.document_id, docLabel: '',
        lines: lines.map(l => ({ key: key(), account_id: l.account_id, summary: l.summary, amountText: won(l.amount), bank_account_id: l.bank_account_id, counterparty: l.counterparty, source: l.source })),
        pumuiOn: !!v.pumui, due: v.pumui?.due || v.entry_date, action: v.pumui?.action || '지급',
        items: (v.pumui?.items ?? []).map(it => ({ key: key(), name: it.name, qtyText: String(it.qty || ''), priceText: won(it.price) })),
        meta: { created_by: v.created_by, created_at: v.created_at, updated_by: v.updated_by, updated_at: v.updated_at },
      });
      if (v.document_id) getDoc(v.document_id).then(({ doc: d }) => setForm(f => f && f.id === id ? { ...f, docLabel: `${d.doc_no ?? ''} ${d.title}`.trim() } : f)).catch(() => {});
      setMsg(null);
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
  }

  /** 복사 후 편집: 예전 결의서 내용(목·적요·전표·품의)을 그대로 가져와 오늘 날짜 새 결의서로 */
  async function copyFrom(id: string, moveDate = true) {
    try {
      const { voucher: v, lines } = await getVoucher(id);
      const d = today();
      if (moveDate && date !== d) setDate(d);
      setForm({
        ...blank(v.side, d), mok_id: v.mok_id, summary: v.summary, detail: v.detail, payer: v.payer,
        lines: lines.map(l => ({ key: key(), account_id: l.account_id, summary: l.summary, amountText: won(l.amount), bank_account_id: l.bank_account_id, counterparty: l.counterparty, source: l.source })),
        pumuiOn: v.side === 'out' && !!v.pumui, action: v.pumui?.action || '지급',
        items: (v.pumui?.items ?? []).map(it => ({ key: key(), name: it.name, qtyText: String(it.qty || ''), priceText: won(it.price) })),
      });
      setMsg({ ok: true, text: `${v.voucher_no} 결의서를 복사했습니다. 날짜와 금액을 확인하고 저장하세요. (원래 결의서는 그대로 있습니다)` });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
  }

  const dayList = useMemo(() => (week ?? []).filter(v => v.entry_date === date), [week, date]);
  const count = (d: string, s: Side) => (week ?? []).filter(v => v.entry_date === d && v.side === s).length;
  const daySum = (s: Side) => dayList.filter(v => v.side === s).reduce((a, v) => a + v.amount, 0);
  const locked = locks.has(date.slice(0, 7));
  const formLocked = !!form && locks.has(form.entry_date.slice(0, 7));

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setMsg(null);
    try { const t = await working(fn(), '저장 중…'); if (t) { setMsg({ ok: true, text: t }); toast(t); } } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
    setBusy(false);
  };

  const total = form ? form.lines.reduce((a, l) => a + parseWon(l.amountText), 0) : 0;
  const itemsTotal = form ? form.items.reduce((a, it) => a + (Number(it.qtyText) || 0) * parseWon(it.priceText), 0) : 0;
  const itemsFromLines = (f: Form): ItemForm[] => f.lines.filter(l => parseWon(l.amountText)).map(l => ({
    key: key(), name: l.summary || f.summary || chart!.name(l.account_id), qtyText: '1', priceText: l.amountText,
  }));

  // 결재선: 결의서도 모두 결재를 받는다. 저장하면 바로 이 결재선으로 올라간다('전송하기')
  const [line, setLine] = useState<string[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [lineOpen, setLineOpen] = useState(false);
  useEffect(() => { getPresets().then(setPresets).catch(() => {}); }, []);
  useEffect(() => { if (book) setLine(approversFor(book, people, me!.id)); }, [book?.id, people.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols = book?.approval_titles.length ?? 0;
  // 이미 결재에 올라간(결재 중·완료) 결의서는 고친 내용 저장만
  const sentAlready = !!form?.id && approvalBusy(appr.get(form.id));

  /** mode: save 임시저장(결재 없이 저장만) · print 저장하고 인쇄 · send 저장하고 결재에 올리기 */
  const save = (mode: 'save' | 'print' | 'send' = 'save') => run(async () => {
    if (mode === 'send') {
      const names = [me!.name, ...line.map(id => people.find(p => p.id === id)?.name)].join(' → ');
      if (!line.length) throw new Error('결재선에 결재자를 1명 이상 넣으세요');
      if (!confirm(`결재선: ${names}\n\n결의서를 저장하고 결재에 올립니다. 내 결재(기안)가 끝나고 다음 결재자에게 넘어갑니다. 전송할까요?`)) return;
    }
    const f = form!;
    // 빈 칸이 있어도 저장한다: 빈 것은 알맞은 값으로 채우고, 나중에 고치면 된다
    const firstSub = (mok: string) => chart!.kids(f.side, mok).find(a => a.is_active)?.id ?? chart!.kids(f.side, mok)[0]?.id ?? '';
    const lineMok = f.lines.map(l => chart!.byId.get(l.account_id)?.parent_id).find(Boolean) ?? '';
    const mok = f.mok_id || lineMok;
    if (!mok) throw new Error('목 계정을 하나 골라 주세요. 다른 칸은 비워도 저장됩니다.');
    const bank = banks.find(b => b.is_active)?.id ?? banks[0]?.id ?? '';
    let lines: Line[] = f.lines.filter(l => l.account_id || parseWon(l.amountText) || l.summary.trim() || l.counterparty.trim())
      .map(l => ({
        account_id: chart!.byId.get(l.account_id)?.parent_id === mok ? l.account_id : firstSub(mok),
        summary: l.summary.trim() || f.summary.trim(), amount: parseWon(l.amountText), bank_account_id: l.bank_account_id || bank,
        counterparty: l.counterparty.trim(), source: l.source,
      }));
    if (!lines.length) lines = [{ account_id: firstSub(mok), summary: f.summary.trim(), amount: 0, bank_account_id: f.lines[0]?.bank_account_id || bank, counterparty: '', source: f.lines[0]?.source ?? '자부담금' }];
    if (lines.some(l => !l.account_id)) throw new Error(`'${chart!.name(mok)}' 목 아래에 세목이 없습니다. 회계 설정 › 계정과목에서 세목을 먼저 만드세요.`);
    if (lines.some(l => !l.bank_account_id)) throw new Error('통장계좌가 없습니다. 회계 설정 › 통장계좌에서 먼저 하나 만드세요.');
    const blanks = [!f.summary.trim() && '적요', lines.some(l => !l.amount) && '금액'].filter(Boolean);
    let pumui: Pumui | null = null;
    if (f.side === 'out' && f.pumuiOn) {
      const items = (f.items.some(it => it.name.trim()) ? f.items : itemsFromLines(f))
        .filter(it => it.name.trim()).map(it => ({ name: it.name.trim(), qty: Number(it.qtyText) || 0, price: parseWon(it.priceText) }));
      pumui = { due: f.due || f.entry_date, action: f.action, items };
    }
    const id = await saveVoucher(f.id, {
      book_id: bookId!, side: f.side, entry_date: f.entry_date, propose_date: f.propose_date || f.entry_date, mok_id: mok,
      summary: f.summary.trim() || chart!.name(mok), detail: f.detail, remark: f.remark.trim(), payer: f.payer.trim(), writer: f.writer.trim(),
      document_id: f.document_id, pumui,
    }, lines);
    memo.set(bookId!, 'payer', f.payer.trim());
    memo.set(bookId!, 'bank', lines[lines.length - 1].bank_account_id);
    memo.set(bookId!, 'source', lines[lines.length - 1].source);
    // 결재 중인 결의서를 회계 화면에서 고쳤으면 결재 문서에 보이는 결의서도 새로 얼린다 (결재선 사람·관리자만 됨)
    const linked = appr.get(id);
    if (linked?.status === 'in_progress') await acctEditInApproval(linked.document_id, null, null).catch(() => {});
    const failed: string[] = [];
    for (const file of f.pending ?? []) await addReceipt(id, file, settings!.attach_max_kb).catch(e => failed.push(`'${file.name}' ${errMsg(e)}`));
    if (sp.get('doc') || sp.get('v')) { const n = new URLSearchParams(sp); n.delete('doc'); n.delete('v'); setSp(n, { replace: true }); }
    if (f.entry_date !== date) setDate(f.entry_date); else await loadWeek();
    if (mode === 'print') { nav(`/acct/print?${new URLSearchParams({ book: bookId!, ids: id })}`); return; }
    if (mode === 'send') {
      if (failed.length) toast(`증빙 파일을 올리지 못했습니다: ${failed.join(', ')}`, false);
      try {
        const r = await sendVoucher({ voucherId: id, line, cols, unitId: book!.unit_id ?? me!.unit_id ?? main?.id ?? '', me: me!, settings: settings! });
        toast('결의서를 결재에 올렸습니다');
        if (r.failed.length) toast(`증빙 '${r.failed.join(', ')}'을(를) 결재 문서에 붙이지 못했습니다`, false);
        nav(`/doc/${r.docId}`);
        return;
      } catch (e) { await open(id); throw e; }
    }
    await open(id);
    if (failed.length) throw new Error(`결의서는 저장했지만 증빙 파일을 올리지 못했습니다: ${failed.join(', ')}`);
    return `${f.id ? '고친 내용을 저장했습니다' : '저장했습니다'}.${f.pending?.length ? ` 증빙 파일 ${f.pending.length}개도 올렸습니다.` : ''}${blanks.length ? ` (${blanks.join('·')}이 비어 있습니다. 나중에 채워 다시 저장하세요)` : ''}`;
  });
  const remove = () => run(async () => {
    if (!form?.id || !confirm(`${form.voucher_no} ${VOUCHER_NAME[form.side]}를 지울까요? 전표와 증빙 파일도 함께 지워지고 되돌릴 수 없습니다.`)) return;
    await deleteVoucher(form.id);
    setForm(blank(form.side));
    await loadWeek();
    return '지웠습니다.';
  });

  const print = (ids: string[]) => nav(`/acct/print?${new URLSearchParams({ book: bookId!, ids: ids.join(',') })}`);
  const menu = useContextMenu(() => book && chart ? {
    title: `${book.name} 일일결의서`, subtitle: `${date} (${dow(date)})`,
    columns: [{ key: 'no', label: '증빙서번호', width: 18 }, { key: 'side', label: '구분', width: 8 }, { key: 'mok', label: '목계정', width: 22 },
      { key: 'summary', label: '적요', width: 40 }, { key: 'amount', label: '금액', num: true }],
    rows: dayList.map(v => ({ no: v.voucher_no, side: v.side === 'in' ? '수입' : '지출', mok: chart.name(v.mok_id), summary: v.summary, amount: v.amount })),
  } : null);
  const toApproval = (v: Pick<Voucher, 'id'>) => {
    const a = appr.get(v.id);
    nav(a && (approvalBusy(a) || a.status === 'draft') ? approvalHref(a) : `/acct/approve?voucher=${v.id}`);
  };
  const approvalLabel = (id: string) => {
    const a = appr.get(id);
    return !a || a.status === 'rejected' ? '결재 올리기' : a.status === 'draft' ? '결재 이어쓰기' : '결재 문서 보기';
  };
  const rowMenu = (v: Voucher | null) => [
    ...(v ? [{ label: '결의서 보기', icon: 'eye' as const, onClick: () => open(v.id) }] : []),
    ...(v ? [{ label: approvalLabel(v.id), icon: 'send' as const, onClick: () => toApproval(v) }] : []),
    ...(v ? [{ label: '복사 후 편집', icon: 'pen' as const, onClick: () => copyFrom(v.id) }] : []),
    { label: '수입결의서 추가', icon: 'plus' as const, onClick: () => setForm(blank('in')) },
    { label: '지출결의서 추가', icon: 'plus' as const, onClick: () => setForm(blank('out')) },
    ...(v ? [{ label: v.side === 'out' && v.pumui ? '결의서·품의서 인쇄' : '결의서 인쇄', icon: 'print' as const, onClick: () => print([v.id]) }] : []),
    ...(dayList.length ? [{ label: '이 날 결의서 모두 인쇄', icon: 'print' as const, onClick: () => print(dayList.map(x => x.id)) }] : []),
  ];

  const err = bookErr || dataErr;
  const ready = !!book && !!chart && chart.list.length > 0 && banks.length > 0;

  return (
    <div className="page wide acct">
      <PageHead title="일일결의서" sub="날짜를 고르고 그날의 수입·지출 결의서를 쓰고 봅니다. 지출결의서에는 품의서가 함께 붙습니다." />
      <BookTabs books={books} value={book?.id} onChange={setBook} />
      {err && <div className="error">{err}</div>}
      <SetupNotice book={book} chart={chart} banks={banks} loaded={loaded} />
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}

      {ready && (
        <>
          <div className="week-bar no-print">
            <button className="btn ghost" onClick={() => setDate(addDays(weekStart, -7))} aria-label="지난주"><Icon name="chevron" size={16} className="left" /></button>
            <div className="week-days">
              {days.map(d => {
                const ci = count(d, 'in'), co = count(d, 'out');
                return (
                  <button key={d} className={'day-card' + (d === date ? ' on' : '') + (d === today() ? ' today' : '')} onClick={() => setDate(d)}>
                    <span className="d">{Number(d.slice(5, 7))}.{Number(d.slice(8))} <small>{dow(d)}</small></span>
                    <span className="c">{week ? <>수입 {ci} · 지출 {co}</> : ' '}</span>
                  </button>
                );
              })}
            </div>
            <button className="btn ghost" onClick={() => setDate(addDays(weekStart, 7))} aria-label="다음 주"><Icon name="chevron" size={16} /></button>
            <input type="date" className="week-pick" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
            <button className="btn" onClick={() => setDate(today())}>오늘</button>
          </div>

          <div className="daily-body">
            <section className="panel flush day-list" onContextMenu={e => menu.open(e, rowMenu(null))}>
              <div className="panel-head pad">
                <h2>{Number(date.slice(5, 7))}월 {Number(date.slice(8))}일 ({dow(date)}) {locked && <span className="lock-tag"><Icon name="lock" size={14} />마감</span>}</h2>
                <div className="row-actions">
                  <button className="btn small" disabled={locked} onClick={() => setForm(blank('in'))}><Icon name="plus" size={14} />수입</button>
                  <button className="btn small" disabled={locked} onClick={() => setForm(blank('out'))}><Icon name="plus" size={14} />지출</button>
                </div>
              </div>
              <table className="grid voucher-grid">
                <thead><tr><th>증빙서번호</th><th>목계정</th><th>적요</th><th className="num">금액</th></tr></thead>
                <tbody>
                  {week === null && <tr><td colSpan={4} className="empty">불러오는 중…</td></tr>}
                  {week && dayList.length === 0 && <tr><td colSpan={4} className="empty">이 날 결의서가 없습니다.</td></tr>}
                  {dayList.map(v => (
                    <tr key={v.id} className={'clickable' + (form?.id === v.id ? ' selected' : '')} onClick={() => open(v.id)}
                      onContextMenu={e => { e.stopPropagation(); menu.open(e, rowMenu(v)); }}>
                      <td className="vno"><span className={`side s-${v.side}`}>{v.side === 'in' ? '수입' : '지출'}</span>{v.voucher_no.slice(7)}</td>
                      <td className="mok">{chart!.name(v.mok_id)}</td>
                      <td className="sum">{v.summary}{v.pumui && <span className="tag-mini">품의</span>}<ApprovalTag a={appr.get(v.id)} /></td>
                      <td className="num">{won(v.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="day-total">
                <tbody>
                  <tr><th>일일 수입</th><td>{dayList.filter(v => v.side === 'in').length}건</td><td className="num">{won(daySum('in'))}</td>
                    <th>일일 지출</th><td>{dayList.filter(v => v.side === 'out').length}건</td><td className="num">{won(daySum('out'))}</td></tr>
                  <tr><th>누계 수입</th><td>{cum?.inCount ?? ''}건</td><td className="num">{won(cum?.inSum)}</td>
                    <th>누계 지출</th><td>{cum?.outCount ?? ''}건</td><td className="num">{won(cum?.outSum)}</td></tr>
                  <tr className="bal"><th colSpan={4}>{date.slice(0, 4)}년 누계 잔액 (수입 − 지출)</th><td colSpan={2} className="num">{cum ? won(cum.inSum - cum.outSum) : ''}</td></tr>
                </tbody>
              </table>
              <MenuHint />
            </section>

            {form && (
              <section className="panel voucher-form no-print">
                <div className="panel-head">
                  <h2>{form.id ? <>{VOUCHER_NAME[form.side]} <span className="docno">{form.voucher_no}</span></> : `새 ${VOUCHER_NAME[form.side]}`}</h2>
                  <div className="row-actions">
                    {form.id && <button className="btn small" onClick={() => toApproval({ id: form.id! })}><Icon name="send" size={14} />{approvalLabel(form.id)}</button>}
                    {form.id && <button className="btn small" onClick={() => print([form.id!])}><Icon name="print" size={14} />인쇄</button>}
                    {form.id && <button className="btn small" onClick={() => copyFrom(form.id!)} title="이 결의서를 복사해 새 결의서로"><Icon name="pen" size={14} />복사 후 편집</button>}
                    {form.id && <button className="btn small ghost" onClick={() => setForm(blank(form.side))}><Icon name="plus" size={14} />새로</button>}
                  </div>
                </div>
                {!form.id && (
                  <div className="tabs kind-tabs">
                    {(['in', 'out'] as const).map(s => (
                      <button key={s} className={'tab' + (form.side === s ? ' on' : '')}
                        onClick={() => setForm({ ...form, side: s, mok_id: '', pumuiOn: s === 'out', lines: form.lines.map(l => ({ ...l, account_id: '' })) })}>{VOUCHER_NAME[s]}</button>
                    ))}
                  </div>
                )}
                {form.id && appr.get(form.id) && (
                  <div className={'notice' + (approvalBusy(appr.get(form.id)) ? ' warn' : '')}>
                    <ApprovalTag a={appr.get(form.id)} /> {appr.get(form.id)!.doc_no && <b>{appr.get(form.id)!.doc_no} </b>}
                    {approvalBusy(appr.get(form.id)) ? '이 결의서는 전자결재에 올라가 있습니다. 고치면 결재 문서의 내용과 달라집니다. ' : ''}
                    <Link to={approvalHref(appr.get(form.id)!)}>결재 문서 보기</Link>
                  </div>
                )}
                {formLocked && <div className="notice warn">{form.entry_date.slice(0, 4)}년 {Number(form.entry_date.slice(5, 7))}월은 마감되어 고칠 수 없습니다.</div>}

                {/* 순서는 기존 프로그램(마이다스)과 같게: 등기일·발의일·수입원 → 목 → 적요 → 내용 → 비고 → 금액·작성자 → 전표 */}
                <div className="vf-grid vf-midas">
                  <label>등기일<DateInput value={form.entry_date} onChange={d => setForm({ ...form, entry_date: d, ...(form.id ? {} : { propose_date: d, due: d }) })} /></label>
                  <label>발의일<DateInput value={form.propose_date} onChange={d => setForm({ ...form, propose_date: d })} /></label>
                  <label>{form.side === 'in' ? '수입원' : '지출원'}<input value={form.payer} list="payer-names" onChange={e => setForm({ ...form, payer: e.target.value })} />
                    <datalist id="payer-names">{people.filter(p => p.is_active).map(p => <option key={p.id} value={p.name}>{p.position}</option>)}</datalist></label>
                  <label className="span3">목 계정
                    <MokSelect chart={chart!} side={form.side} value={form.mok_id} onChange={(mok, sub) => { const lines = fitLines(chart!, mok, form.lines); if (sub && lines[0]) lines[0] = { ...lines[0], account_id: sub }; setForm({ ...form, mok_id: mok, lines }); }} />
                  </label>
                  <label className="span3">적요 (건명)
                    <input value={form.summary} maxLength={200} onChange={e => {
                      // 세목적요가 비었거나 지금까지 적요와 같으면 따라 바뀐다 (따로 고친 줄은 그대로)
                      const v = e.target.value, old = form.summary.trim();
                      setForm({ ...form, summary: v, lines: form.lines.map(l => (!l.summary.trim() || l.summary.trim() === old ? { ...l, summary: v } : l)) });
                    }}
                      placeholder={form.side === 'in' ? '예: 12월 정회원 회비' : '예: 이사회 회의 다과 구입'} />
                  </label>
                  <label className="span3">내용 <small className="muted">(결의서 아래 적요 칸에 들어갑니다)</small>
                    <textarea rows={3} value={form.detail} onChange={e => setForm({ ...form, detail: e.target.value })} />
                  </label>
                  <OcrButton onText={(text, photo) => setForm(f => f && {
                    ...f, detail: ((f.detail.trim() ? f.detail.trimEnd() + '\n' : '') + text).slice(0, 4000),
                    pending: [...(f.pending ?? []), photo],
                  })} />
                  <label className="span3">비고<input value={form.remark} onChange={e => setForm({ ...form, remark: e.target.value })} /></label>
                  <label>금액<input readOnly tabIndex={-1} className="num ro" value={won(total)} /></label>
                  <span />
                  <label>작성자<input value={form.writer} onChange={e => setForm({ ...form, writer: e.target.value })} /></label>
                </div>

                <h3 className="sub-h">전표목록 <small className="muted">세목별 금액 · 환불은 앞에 - (마이너스)</small></h3>
                <LinesEditor chart={chart!} banks={banks} mok={form.mok_id} lines={form.lines}
                  onChange={lines => setForm({ ...form, lines })} onAdd={() => setForm({ ...form, lines: [...form.lines, { ...blankLine(), account_id: fitLines(chart!, form.mok_id, [blankLine()])[0].account_id }] })} />
                <div className="amount-ko">{amountKo(total)}</div>

                <DocPicker value={form.document_id} label={form.docLabel} onChange={(id, label) => setForm({ ...form, document_id: id, docLabel: label })} />

                {form.side === 'out' && (
                  <div className={'pumui-box' + (form.pumuiOn ? '' : ' off')}>
                    <div className="pumui-head">
                      <label className="inline check"><input type="checkbox" checked={form.pumuiOn} onChange={e => setForm({ ...form, pumuiOn: e.target.checked })} />
                        품의서 함께 만들기 <small className="muted">(품의 및 요구서 · 결의서와 같이 인쇄)</small></label>
                    </div>
                    {form.pumuiOn && (
                      <>
                        <div className="vf-grid">
                          <label>기한<DateInput value={form.due} onChange={d => setForm({ ...form, due: d })} /></label>
                          <label>처리<select value={form.action} onChange={e => setForm({ ...form, action: e.target.value })}>{PUMUI_ACTIONS.map(a => <option key={a}>{a}</option>)}</select></label>
                          <p className="span2 muted small pumui-say">"위 내역을 {Number(form.due.slice(5, 7))}월 {Number(form.due.slice(8))}일까지 {form.action} 하고자 합니다."</p>
                        </div>
                        <ItemsEditor items={form.items} onChange={items => setForm({ ...form, items })} />
                        <div className="pumui-foot">
                          <button type="button" className="btn small" onClick={() => setForm({ ...form, items: itemsFromLines(form) })}>전표에서 채우기</button>
                          {form.items.length === 0
                            ? <span className="muted small">비워 두면 전표 줄로 물품명세를 채웁니다.</span>
                            : itemsTotal !== total && <span className="warn-text small">물품명세 합계 {won(itemsTotal)}원이 결의서 금액 {won(total)}원과 다릅니다.</span>}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {form.meta && (
                  <p className="meta muted small">
                    입력 {fmtDateTime(form.meta.created_at)} {people.find(p => p.id === form.meta!.created_by)?.name ?? ''}
                    {form.meta.updated_at && <> · 수정 {fmtDateTime(form.meta.updated_at)} {people.find(p => p.id === form.meta!.updated_by)?.name ?? ''}</>}
                  </p>
                )}
                <Receipts voucher={form.id} maxKb={settings!.attach_max_kb} pending={form.pending ?? []}
                  onPending={pending => setForm(f => f && { ...f, pending })} />
                {!sentAlready && (
                  <div className="voucher-line">
                    <div className="vl-head">
                      <b>결재선</b>
                      <span className="vl-names">{[me!.name, ...line.map(id => people.find(p => p.id === id)?.name ?? '?')].join(' → ')}</span>
                      <button type="button" className="btn small ghost" onClick={() => setLineOpen(o => !o)}>{lineOpen ? '접기' : '바꾸기'}</button>
                      {me!.is_admin && <Link className="btn small ghost" to={`/acct/settings?tab=books&book=${bookId}`} title="결재란 칸 수·직위·결재자를 고칩니다 (관리자)">결재란 고치기</Link>}
                    </div>
                    {lineOpen && <LineEditor me={me!} people={people} value={line} onChange={setLine} max={Math.max(cols - 1, 1)} presets={presets} />}
                    {!line.length && <p className="warn-text small">결재란 직위({book?.approval_titles.slice(1).join('·')})에 맞는 직원을 찾지 못했습니다. '바꾸기'를 눌러 결재자를 넣거나, 관리자가 '결재란 고치기'에서 칸마다 결재자를 정해 두세요.</p>}
                  </div>
                )}
                {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
                <div className="side-actions">
                  {form.id && <button className="btn danger" disabled={busy || formLocked} onClick={remove}>지우기</button>}
                  <span className="grow" />
                  {sentAlready ? (
                    <>
                      <button className="btn" disabled={busy || formLocked} onClick={() => save('print')}>저장하고 인쇄</button>
                      <button className="btn primary" disabled={busy || formLocked} onClick={() => save()}>{busy ? '저장 중…' : '고친 내용 저장'}</button>
                    </>
                  ) : (
                    <>
                      <button className="btn ghost" disabled={busy || formLocked} onClick={() => save('print')} title="결재에 올리지 않고 저장한 뒤 인쇄">저장하고 인쇄</button>
                      <button className="btn" disabled={busy || formLocked} onClick={() => save()} title="결재에 올리지 않고 저장만 해 둡니다">임시저장</button>
                      <button className="btn primary" disabled={busy || formLocked} onClick={() => save('send')}>{busy ? '전송 중…' : '전송하기'}</button>
                    </>
                  )}
                </div>
              </section>
            )}
          </div>
        </>
      )}
      {menu.element}
    </div>
  );
}

/** 목을 바꾸면 그 목 아래가 아닌 세목은 첫 세목으로 */
export function ApprovalTag({ a }: { a?: Approval | null }) {
  if (!a) return null;
  return <span className={`tag-mini ap-${a.status}`}>{APPROVAL_NAME[a.status]}</span>;
}

function fitLines(chart: Chart, mok: string, lines: LineForm[]) {
  const subs = chart.kids(chart.byId.get(mok)?.side ?? 'out', mok).filter(a => a.is_active);
  return lines.map(l => (subs.some(s => s.id === l.account_id) ? l : { ...l, account_id: subs[0]?.id ?? '' }));
}

function MokSelect({ chart, side, value, onChange }: { chart: Chart; side: Side; value: string; onChange: (mok: string, sub?: string) => void }) {
  // 목 이름(또는 초성)을 치면 바로 찾아 간다 — 예: '수용' → 수용비및수수료
  // 세목 이름으로도 찾는다 — 예: '일반수용비' → 수용비및수수료 › 일반수용비 (고르면 목과 첫 전표 세목이 함께 정해진다)
  const options = useMemo(() => {
    const out: ComboOption[] = [];
    const subs: ComboOption[] = [];
    for (const gwan of chart.kids(side, null)) for (const hang of chart.kids(side, gwan.id))
      for (const m of chart.kids(side, hang.id)) {
        if (!(m.is_active || m.id === value)) continue;
        out.push({ id: m.id, label: m.name, group: `${gwan.name} › ${hang.name}` });
        for (const sub of chart.kids(side, m.id))
          if (sub.is_active && sub.name !== m.name) subs.push({ id: `${m.id}|${sub.id}`, label: `${m.name} › ${sub.name}`, group: `세목 · ${gwan.name} › ${hang.name}`, searchOnly: true });
      }
    return [...out, ...subs];
  }, [chart, side, value]);
  return <ComboSelect options={options} value={value} onChange={id => { const [mok, sub] = id.split('|'); onChange(mok, sub); }}
    placeholder="선택 (목·세목 이름을 치면 찾습니다)" />;
}

function LinesEditor({ chart, banks, mok, lines, onChange, onAdd }: {
  chart: Chart; banks: BankAccount[]; mok: string; lines: LineForm[]; onChange: (l: LineForm[]) => void; onAdd: () => void;
}) {
  const side = chart.byId.get(mok)?.side ?? 'out';
  const subs = mok ? chart.kids(side, mok) : [];
  const set = (i: number, p: Partial<LineForm>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const total = lines.reduce((a, l) => a + parseWon(l.amountText), 0);
  // 한 줄 = 세목 / 세목적요(넓게) / 재원·통장계좌·거래처·금액
  return (
    <div className="lines-cards">
      {lines.map((l, i) => (
        <div className="ln" key={l.key}>
          <div className="ln-top">
            <span className="ln-n">{i + 1}</span>
            <label className="ln-acc">세목
              <select value={l.account_id} disabled={!mok} onChange={e => set(i, { account_id: e.target.value })}>
                <option value="">{mok ? '선택' : '목 계정을 먼저 선택'}</option>
                {subs.filter(s => s.is_active || s.id === l.account_id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <button type="button" className="btn small ghost ln-x" tabIndex={-1} disabled={lines.length < 2} aria-label="줄 빼기" onClick={() => onChange(lines.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
          </div>
          <label className="ln-sum">세목적요<input value={l.summary} onChange={e => set(i, { summary: e.target.value })} /></label>
          <div className="ln-bottom">
            <label>재원<select value={l.source} onChange={e => set(i, { source: e.target.value })}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></label>
            <label>통장계좌<select value={l.bank_account_id} onChange={e => set(i, { bank_account_id: e.target.value })} title={bankLabel(banks.find(b => b.id === l.bank_account_id))}>
              <option value="">선택</option>
              {banks.filter(b => b.is_active || b.id === l.bank_account_id).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select></label>
            <label>거래처<input value={l.counterparty} onChange={e => set(i, { counterparty: e.target.value })} /></label>
            <label>금액<input className="amount" inputMode="numeric" value={l.amountText} placeholder="0"
              onChange={e => { const n = parseWon(e.target.value); set(i, { amountText: n ? won(n) : e.target.value.trim() === '-' ? '-' : '' }); }} /></label>
          </div>
        </div>
      ))}
      <div className="ln-foot">
        <button type="button" className="btn small ghost" onClick={onAdd}><Icon name="plus" size={14} />줄 추가</button>
        <span className="grow" />
        <span className="muted small">합계</span><b>{won(total)}</b>
      </div>
    </div>
  );
}

function ItemsEditor({ items, onChange }: { items: ItemForm[]; onChange: (i: ItemForm[]) => void }) {
  const set = (i: number, p: Partial<ItemForm>) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="lines-wrap">
    <table className="lines items">
      <colgroup><col /><col className="c-qty" /><col className="c-amt" /><col className="c-amt" /><col className="c-x" /></colgroup>
      <thead><tr><th>품명</th><th className="num">수량</th><th className="num">단가</th><th className="num">금액</th><th /></tr></thead>
      <tbody>
        {items.map((it, i) => (
          <tr key={it.key}>
            <td><input value={it.name} onChange={e => set(i, { name: e.target.value })} /></td>
            <td className="qty"><input className="amount" inputMode="numeric" value={it.qtyText} onChange={e => set(i, { qtyText: e.target.value.replace(/[^\d.]/g, '') })} /></td>
            <td><input className="amount" inputMode="numeric" value={it.priceText} onChange={e => { const n = parseWon(e.target.value); set(i, { priceText: n ? won(n) : '' }); }} /></td>
            <td className="num">{won((Number(it.qtyText) || 0) * parseWon(it.priceText))}</td>
            <td><button type="button" className="btn small ghost" aria-label="품목 빼기" onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button></td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={5}>
        <button type="button" className="btn small ghost" disabled={items.length >= 10} onClick={() => onChange([...items, { key: key(), name: '', qtyText: '1', priceText: '' }])}>
          <Icon name="plus" size={14} />품목 추가</button> <small className="muted">최대 10줄 (품의서 한 장)</small>
      </td></tr></tfoot>
    </table>
    </div>
  );
}

/** 관련 결재 문서 고르기 (번호·제목으로 찾기) */
function DocPicker({ value, label, onChange }: { value: string | null; label: string; onChange: (id: string | null, label: string) => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<DocRow[] | null>(null);
  const find = () => listDocs('all', { search: q, limit: 10 }).then(setFound);
  if (value) return (
    <label>관련 결재 문서
      <span className="doc-link"><Icon name="file" size={15} /><Link to={`/doc/${value}`} target="_blank">{label || '문서'}</Link>
        <button type="button" className="btn small ghost" onClick={() => onChange(null, '')}>빼기</button></span>
    </label>
  );
  return (
    <label>관련 결재 문서 <small className="muted">(선택)</small>
      <span className="title-row">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="문서번호·제목" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find(); } }} />
        <button type="button" className="btn" onClick={find}>찾기</button>
      </span>
      {found && (
        <ul className="pick-list">
          {found.length === 0 && <li className="muted">찾은 문서가 없습니다.</li>}
          {found.map(d => <li key={d.id} onClick={() => { onChange(d.id, `${d.doc_no ?? ''} ${d.title}`.trim()); setFound(null); setQ(''); }}><b>{d.doc_no}</b> {d.title}</li>)}
        </ul>
      )}
    </label>
  );
}

/** 결의서 한 장의 증빙 파일. 저장 전에 고른 파일은 pending 에 두었다가 저장할 때 올린다 */
function Receipts({ voucher, maxKb, pending, onPending }: { voucher: string | null; maxKb: number; pending: File[]; onPending: (f: File[]) => void }) {
  const phone = usePhone();
  const [list, setList] = useState<Receipt[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setList([]); if (voucher) listReceipts(voucher).then(setList).catch(e => setErr(errMsg(e))); }, [voucher]);
  async function add(files: File[]) {
    setErr(''); setBusy(true);
    try {
      if (voucher) { for (const f of files) { const r = await addReceipt(voucher, f, maxKb); setList(l => [...l, r]); } }
      else {
        const small = await Promise.all(files.map(shrinkReceipt));
        const big = small.filter(f => f.size > maxKb * 1024);
        if (big.length) setErr(`${big.map(f => `'${f.name}'`).join(', ')} — 파일 1개당 ${maxKb.toLocaleString()}KB 이하만 올릴 수 있습니다.`);
        onPending([...pending, ...small.filter(f => !big.includes(f))]);
      }
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  }
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) add(f); };
  const count = list.length + pending.length;
  return (
    <div className="attach-box receipts-box">
      <h3><Icon name="clip" size={16} />증빙 파일 <small className="muted">{count}개 · 결재자도 함께 봅니다</small></h3>
      <ul className="att-list">
        {list.map(r => (
          <li key={r.id}>
            <FileTag name={r.name} /><span className="att-name" title={r.name}>{r.name}</span>
            <small className="muted">{fmtSize(r.size)}</small>
            <span className="att-actions">
              <button className="btn small ghost" aria-label="보기" onClick={() => openReceipt(r)}><Icon name="eye" size={15} /></button>
              <button className="btn small ghost" aria-label="내려받기" onClick={() => openReceipt(r, true)}><Icon name="download" size={15} /></button>
              <button className="btn small ghost" aria-label="지우기" onClick={() => confirm(`'${r.name}'을(를) 지울까요?`) && removeReceipt(r).then(() => setList(l => l.filter(x => x.id !== r.id))).catch(e => setErr(errMsg(e)))}><Icon name="x" size={15} /></button>
            </span>
          </li>
        ))}
        {pending.map((f, i) => (
          <li key={`p${i}`}>
            <FileTag name={f.name} /><span className="att-name" title={f.name}>{f.name}</span>
            <small className="muted">{fmtSize(f.size)} · 저장하면 올라감</small>
            <span className="att-actions">
              <button className="btn small ghost" aria-label="빼기" onClick={() => onPending(pending.filter(x => x !== f))}><Icon name="x" size={15} /></button>
            </span>
          </li>
        ))}
      </ul>
      <div className="receipt-pick">
        {phone && (
          <label className="btn">
            <Icon name="camera" size={16} />사진 찍기
            <input type="file" hidden accept="image/*" capture="environment" onChange={pick} />
          </label>
        )}
        <label className="btn">
          <Icon name="clip" size={16} />{busy ? '올리는 중…' : '파일 고르기'}
          <input type="file" multiple hidden accept="image/*,application/pdf,.hwp,.hwpx,.xlsx,.xls" onChange={pick} />
        </label>
      </div>
      <small className="muted">영수증·세금계산서·견적서 사진이나 PDF. 사진은 150KB 안팎으로 줄여 올립니다.</small>
      {err && <div className="error">{err}</div>}
    </div>
  );
}

/** 영수증 사진의 글자를 읽어 '내용'에 넣는다 (BETA, 폰 안에서 인식). 읽은 사진은 증빙 파일로도 붙인다 */
function OcrButton({ onText }: { onText: (text: string, photo: File) => void }) {
  const [state, setState] = useState('');
  const [err, setErr] = useState('');
  async function go(file: File) {
    setErr('');
    try {
      const { text, photo } = await readReceipt(file, setState);
      if (!text) throw new Error('글자를 찾지 못했습니다. 밝은 곳에서 영수증이 화면에 꽉 차게 다시 찍어 보세요.');
      onText(text, photo);
    } catch (e) { setErr(errMsg(e)); }
    setState('');
  }
  return (
    <div className="span3 ocr-row">
      {/* 요즘 안드로이드는 accept 만 주면 갤러리만 열리기도 해서, 카메라(capture)와 갤러리 버튼을 따로 둔다 */}
      <label className={'btn small' + (state ? ' disabled' : '')}>
        <Icon name="camera" size={15} />{state ? '읽는 중…' : '영수증 찍어서 내용 읽기'}<span className="beta">BETA</span>
        <input type="file" hidden accept="image/*" capture="environment" disabled={!!state} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) go(f); }} />
      </label>
      {!state && (
        <label className="btn small ghost">
          <Icon name="upload" size={15} />갤러리에서 고르기
          <input type="file" hidden accept="image/*" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) go(f); }} />
        </label>
      )}
      <small className="muted">영수증의 품목·수량·금액부터 합계까지만 '내용'에 붙여 넣고 사진은 증빙으로 붙입니다. AI(오른쪽 위 'AI 키'의 Gemini 무료 키 또는 기관 공용 키)가 읽습니다. 틀린 글자는 고쳐 주세요.</small>
      {err && <div className="error">{err}</div>}
      {/* 줄이고 읽는 동안: 화면 가운데 돌아가는 동그라미 */}
      {state && (
        <div className="ocr-wait" role="status" aria-live="polite">
          <div className="ocr-wait-box"><span className="big-spin" aria-hidden />{state}</div>
        </div>
      )}
    </div>
  );
}
