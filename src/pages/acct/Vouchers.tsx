import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { errMsg } from '../../lib/supabase';
import { APPROVAL_NAME, approvalBusy, approvalHref, approvals, postings, vouchersBetween, won, type Approval, type Side, type Voucher } from '../../lib/acct';
import { ApprovalTag } from './Daily';
import type { ExportTable } from '../../lib/export';
import { PageHead } from '../../components/common';
import Icon from '../../components/Icon';
import { ExportButton, useContextMenu } from '../../components/ContextMenu';
import { BookTabs, MenuHint, PeriodPicker, SetupNotice, usePeriod, periodRange, useBookData, useBooks } from './common';

type SortKey = 'date' | 'no' | 'gwan' | 'hang' | 'mok' | 'semok' | 'summary' | 'in' | 'out';

/** 결의서현황: 기간 안의 결의서를 찾고, 여러 장을 골라 한꺼번에 인쇄 */
export default function Vouchers() {
  const nav = useNavigate();
  const { books, book, setBook, loaded, err: bookErr } = useBooks();
  const { chart, banks, err: dataErr } = useBookData(book?.id);
  const [period, setPeriod] = usePeriod();
  const [side, setSide] = useState<'' | Side>('');
  const [q, setQ] = useState('');
  const [list, setList] = useState<Voucher[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const [appr, setAppr] = useState<Map<string, Approval>>(new Map());
  const [semok, setSemok] = useState<Map<string, string[]>>(new Map());   // 결의서 → 세목 이름들
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean } | null>(null);
  const { from, to, label } = periodRange(period);

  useEffect(() => {
    if (!book) return;
    setList(null); setPicked(new Set());
    vouchersBetween(book.id, from, to).then(setList).catch(e => setErr(errMsg(e)));
    approvals(book.id, from, to).then(setAppr).catch(() => {});
    postings(book.id, from, to).then(ps => {
      const m = new Map<string, string[]>();
      for (const p of ps) if (p.kind === 'line' && p.account_id) { const a = m.get(p.voucher_id) ?? []; if (!a.includes(p.account_id)) a.push(p.account_id); m.set(p.voucher_id, a); }
      setSemok(m);
    }).catch(() => {});
  }, [book?.id, from, to]);

  /** 관·항·목·세목을 따로 (정렬·엑셀용) */
  const cols = (v: Voucher) => {
    const p = chart!.path(v.mok_id).map(a => a.name);
    return { gwan: p[0] ?? '', hang: p[1] ?? '', mok: p[2] ?? '', semok: (semok.get(v.id) ?? []).map(id => chart!.name(id)).join(', ') };
  };
  const shown = useMemo(() => {
    if (!list || !chart) return null;
    const t = q.trim();
    const out = list.filter(v => (!side || v.side === side) && (!t || `${v.voucher_no} ${v.summary} ${v.detail} ${v.remark} ${Object.values(cols(v)).join(' ')}`.includes(t)));
    if (!sort) return out;
    const val = (v: Voucher): string | number => sort.k === 'date' ? v.entry_date + v.voucher_no : sort.k === 'no' ? v.voucher_no
      : sort.k === 'summary' ? v.summary : sort.k === 'in' ? (v.side === 'in' ? v.amount : -1) : sort.k === 'out' ? (v.side === 'out' ? v.amount : -1) : cols(v)[sort.k];
    return [...out].sort((a, b) => { const x = val(a), y = val(b); const c = typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y), 'ko'); return sort.desc ? -c : c; });
  }, [list, chart, side, q, sort, semok]);
  const th = (k: SortKey, label: string, cls = '') => (
    <th className={cls + ' sortable'} onClick={() => setSort(s => (s?.k === k ? (s.desc ? null : { k, desc: true }) : { k, desc: false }))}>
      {label}{sort?.k === k && <span className="sort-mark">{sort.desc ? ' ▼' : ' ▲'}</span>}
    </th>
  );
  const sum = (s: Side) => (shown ?? []).filter(v => v.side === s).reduce((a, v) => a + v.amount, 0);

  const openV = (v: Voucher) => nav(`/acct?${new URLSearchParams({ book: book!.id, v: v.id })}`);
  const print = (ids: string[]) => nav(`/acct/print?${new URLSearchParams({ book: book!.id, ids: ids.join(',') })}`);
  const table = (): ExportTable | null => shown && book && chart ? {
    title: `${book.name} 결의서현황`, subtitle: label,
    columns: [{ key: 'date', label: '등기일', width: 12 }, { key: 'no', label: '증빙서번호', width: 18 }, { key: 'side', label: '구분', width: 8 },
      { key: 'gwan', label: '관', width: 12 }, { key: 'hang', label: '항', width: 14 }, { key: 'mok', label: '목', width: 18 }, { key: 'semok', label: '세목', width: 20 }, { key: 'summary', label: '적요', width: 40 }, { key: 'amount', label: '금액', num: true }, { key: 'pumui', label: '품의', width: 6 }, { key: 'appr', label: '결재', width: 12 }],
    rows: shown.map(v => ({ date: v.entry_date, no: v.voucher_no, side: v.side === 'in' ? '수입' : '지출', ...cols(v),
      summary: v.summary, amount: v.amount, pumui: v.pumui ? 'O' : '', appr: appr.get(v.id) ? APPROVAL_NAME[appr.get(v.id)!.status] : '' })),
  } : null;
  const menu = useContextMenu(table);
  const toApproval = (v: Voucher) => {
    const a = appr.get(v.id);
    nav(a && (approvalBusy(a) || a.status === 'draft') ? approvalHref(a) : `/acct/approve?voucher=${v.id}`);
  };
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="page wide acct">
      <PageHead title="결의서현황" sub="기간 안의 수입·지출 결의서를 찾아보고, 여러 장을 골라 한꺼번에 인쇄합니다.">
        <button className="btn" disabled={!picked.size} onClick={() => print([...picked])}><Icon name="print" size={16} />고른 {picked.size || ''}장 인쇄</button>
        <ExportButton table={table} disabled={!shown} />
      </PageHead>
      <BookTabs books={books} value={book?.id} onChange={setBook} />
      {(bookErr || dataErr || err) && <div className="error">{bookErr || dataErr || err}</div>}
      <SetupNotice book={book} chart={chart} banks={banks} loaded={loaded} />

      <div className="filters no-print">
        <PeriodPicker value={period} onChange={setPeriod} />
        <div className="seg">
          {([['', '전체'], ['in', '수입'], ['out', '지출']] as const).map(([v, l]) => <button key={v} className={side === v ? 'on' : ''} onClick={() => setSide(v)}>{l}</button>)}
        </div>
        <input className="search-in" placeholder="번호·적요·계정" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <p className="print-only print-cap">{book?.name} 결의서현황 · {label}</p>

      <section className="panel flush" onContextMenu={e => menu.open(e)}>
        {shown === null ? <p className="empty">{book ? '불러오는 중…' : ''}</p> : (
          <table className="grid ledger-grid">
            <thead><tr>
              <th className="w-chk no-print"><input type="checkbox" aria-label="모두 고르기" checked={!!shown.length && shown.every(v => picked.has(v.id))}
                onChange={e => setPicked(e.target.checked ? new Set(shown.map(v => v.id)) : new Set())} /></th>
              {th('date', '등기일', 'w-date')}{th('no', '증빙서번호')}{th('gwan', '관')}{th('hang', '항')}{th('mok', '목')}{th('semok', '세목')}{th('summary', '적요')}{th('in', '수입', 'num')}{th('out', '지출', 'num')}
            </tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={10} className="empty">이 기간에 결의서가 없습니다.</td></tr>}
              {shown.map(v => (
                <tr key={v.id} className={'clickable' + (picked.has(v.id) ? ' selected' : '')} onClick={() => openV(v)}
                  onContextMenu={e => { e.stopPropagation(); menu.open(e, [
                    { label: '결의서 보기', icon: 'eye', onClick: () => openV(v) },
                    { label: !appr.get(v.id) || appr.get(v.id)!.status === 'rejected' ? '결재 올리기' : appr.get(v.id)!.status === 'draft' ? '결재 이어쓰기' : '결재 문서 보기', icon: 'send', onClick: () => toApproval(v) },
                    { label: '복사 후 편집', icon: 'pen', onClick: () => nav(`/acct?${new URLSearchParams({ book: book!.id, copy: v.id })}`) },
                    { label: v.pumui ? '결의서·품의서 인쇄' : '결의서 인쇄', icon: 'print', onClick: () => print([v.id]) },
                    ...(picked.size > 1 ? [{ label: `고른 ${picked.size}장 인쇄`, icon: 'print' as const, onClick: () => print([...picked]) }] : []),
                  ]); }}>
                  <td className="w-chk no-print" onClick={e => { e.stopPropagation(); toggle(v.id); }}><input type="checkbox" readOnly checked={picked.has(v.id)} aria-label="고르기" /></td>
                  <td className="w-date">{v.entry_date.slice(5).replace('-', '.')}</td>
                  <td className="vno"><span className={`side s-${v.side}`}>{v.side === 'in' ? '수입' : '지출'}</span>{v.voucher_no}</td>
                  {(() => { const c = cols(v); return <><td className="small">{c.gwan}</td><td className="small">{c.hang}</td><td className="small">{c.mok}</td><td className="small">{c.semok}</td></>; })()}
                  <td>{v.summary}{v.pumui && <span className="tag-mini">품의</span>}{v.document_id && <span className="tag-mini">문서</span>}<ApprovalTag a={appr.get(v.id)} /></td>
                  <td className="num">{v.side === 'in' ? won(v.amount) : ''}</td><td className="num">{v.side === 'out' ? won(v.amount) : ''}</td>
                </tr>
              ))}
            </tbody>
            {shown.length > 0 && <tfoot><tr><td className="no-print" /><td colSpan={7}>합계 {shown.length}건</td><td className="num">{won(sum('in'))}</td><td className="num">{won(sum('out'))}</td></tr></tfoot>}
          </table>
        )}
      </section>
      {shown && shown.length > 0 && <MenuHint />}
      {menu.element}
    </div>
  );
}
