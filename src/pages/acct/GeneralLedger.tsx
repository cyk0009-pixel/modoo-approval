import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { errMsg } from '../../lib/supabase';
import { LEVEL_NAME, SIDE_NAME, SOURCES, postings, won, type Account, type Posting, type Side } from '../../lib/acct';
import type { ExportRow, ExportTable } from '../../lib/export';
import { PageHead } from '../../components/common';
import { ExportButton, useContextMenu } from '../../components/ContextMenu';
import { LedgerPrint } from './reports';
import { useOrgName, BookTabs, MenuHint, PeriodPicker, SetupNotice, usePeriod, periodRange, useBookData, useBooks } from './common';

type TreeRow = { type: 'node'; acc: Account; total: number; count: number } | { type: 'line'; p: Posting };

/** 총계정원장 (계좌를 고르면 계좌별원장): 관 › 항 › 목 › 세목 순서로 합계와 전표 */
const LV_KEYS = ['gwan', 'hang', 'mok', 'semok'];

export default function GeneralLedger() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const byBank = sp.get('by') === 'bank';
  const { books, book, setBook, loaded, err: bookErr } = useBooks();
  const orgName = useOrgName(book);
  const { chart, banks, err: dataErr } = useBookData(book?.id);
  const [period, setPeriod] = usePeriod(true);
  const [side, setSide] = useState<Side>('out');
  const [accountId, setAccountId] = useState('');
  const [source, setSource] = useState('');
  const bankId = sp.get('bank') ?? '';
  const [q, setQ] = useState('');
  const [all, setAll] = useState<Posting[] | null>(null);
  const [err, setErr] = useState('');
  const { from, to, label } = periodRange(period);

  useEffect(() => {
    if (!book) return;
    setAll(null);
    postings(book.id, from, to).then(setAll).catch(e => setErr(errMsg(e)));
  }, [book?.id, from, to]);
  useEffect(() => { setAccountId(''); }, [book?.id, side]);
  useEffect(() => {
    if (byBank && !bankId && banks.length) { const n = new URLSearchParams(sp); n.set('bank', banks[0].id); setSp(n, { replace: true }); }
  }, [byBank, bankId, banks]); // eslint-disable-line react-hooks/exhaustive-deps
  const setBank = (v: string) => { const n = new URLSearchParams(sp); v ? n.set('bank', v) : n.delete('bank'); setSp(n, { replace: true }); };

  const rows = useMemo(() => {
    if (!chart || !all) return null;
    const scope = accountId ? chart.under(accountId) : null;
    const text = q.trim();
    const list = all.filter(p => p.kind === 'line' && p.side === side && (!scope || scope.has(p.account_id!))
      && (!source || p.source === source) && (!bankId || p.bank_account_id === bankId)
      && (!text || `${p.summary} ${p.line_summary} ${p.counterparty} ${p.voucher_no}`.includes(text)));
    const bySub = new Map<string, Posting[]>();
    for (const p of list) (bySub.get(p.account_id!) ?? bySub.set(p.account_id!, []).get(p.account_id!)!).push(p);
    const out: TreeRow[] = [];
    let grand = 0;
    const visit = (a: Account): [number, number] => {
      const at = out.length;
      out.push({ type: 'node', acc: a, total: 0, count: 0 });
      let total = 0, count = 0;
      if (a.level === 4) for (const p of bySub.get(a.id) ?? []) { out.push({ type: 'line', p }); total += p.amount; count++; }
      else for (const k of chart.kids(side, a.id)) { const [t, c] = visit(k); total += t; count += c; }
      if (!count) out.length = at;
      else out[at] = { type: 'node', acc: a, total, count };
      return [total, count];
    };
    for (const g of chart.kids(side, null)) grand += visit(g)[0];
    return { out, grand, count: list.length };
  }, [chart, all, side, accountId, source, bankId, q]);

  const bank = banks.find(b => b.id === bankId);
  const title = byBank || bankId ? '계좌별원장' : '총계정원장';
  const pathCols = (id: string | null) => Object.fromEntries(chart ? chart.path(id).map((x, i) => [LV_KEYS[i], x.name]) : []);
  const table = (): ExportTable | null => rows && book ? {
    title: `${book.name} ${title}`,
    subtitle: `${label} · ${SIDE_NAME[side]}${bank ? ' · ' + bank.name : ''}${accountId ? ' · ' + chart!.name(accountId) : ''}${source ? ' · ' + source : ''}`,
    columns: [...[{ key: 'gwan', label: '관', width: 12 }, { key: 'hang', label: '항', width: 14 }, { key: 'mok', label: '목', width: 18 }, { key: 'semok', label: '세목', width: 20 }], { key: 'date', label: '날짜', width: 12 }, { key: 'no', label: '증빙서번호', width: 18 },
      { key: 'summary', label: '적요', width: 40 }, { key: 'cp', label: '거래처', width: 16 }, { key: 'src', label: '재원', width: 10 }, { key: 'amount', label: '금액', num: true }],
    rows: [
      ...rows.out.map(r => r.type === 'node'
        ? { _style: r.acc.level < 4 ? 'group' : 'sub', [LV_KEYS[r.acc.level - 1]]: r.acc.name, amount: r.total } as ExportRow
        : { ...pathCols(r.p.account_id), date: r.p.entry_date, no: r.p.voucher_no, summary: r.p.line_summary || r.p.summary, cp: r.p.counterparty, src: r.p.source, amount: r.p.amount }),
      { _style: 'total', gwan: '[총 계]', amount: rows.grand },
    ],
  } : null;
  const menu = useContextMenu(table);
  const openV = (id: string) => nav(`/acct?${new URLSearchParams({ book: book!.id, v: id })}`);
  const pickable = chart ? chart.walk(side).filter(a => a.level <= 4) : [];

  return (
    <div className="page wide acct has-rpt">
      <PageHead title={title} sub={byBank || bankId ? '통장계좌 하나로 들어오고 나간 돈을 계정과목 순서로 봅니다.' : '계정과목(관·항·목·세목)별 합계와 전표를 봅니다. 계좌를 고르면 계좌별원장이 됩니다.'}>
        <ExportButton table={table} disabled={!rows} />
      </PageHead>
      <BookTabs books={books} value={book?.id} onChange={setBook} />
      {(bookErr || dataErr || err) && <div className="error">{bookErr || dataErr || err}</div>}
      <SetupNotice book={book} chart={chart} banks={banks} loaded={loaded} />

      <div className="filters no-print">
        <div className="seg">
          {(['in', 'out'] as const).map(s => <button key={s} className={side === s ? 'on' : ''} onClick={() => setSide(s)}>{SIDE_NAME[s]}</button>)}
        </div>
        <PeriodPicker value={period} onChange={setPeriod} />
        <label className="inline">계정
          <select value={accountId} onChange={e => setAccountId(e.target.value)}>
            <option value="">전체</option>
            {pickable.map(a => <option key={a.id} value={a.id}>{'　'.repeat(a.level - 1)}{a.name}</option>)}
          </select>
        </label>
        <label className="inline">재원
          <select value={source} onChange={e => setSource(e.target.value)}><option value="">전체</option>{SOURCES.map(s => <option key={s}>{s}</option>)}</select>
        </label>
        <label className="inline">계좌
          <select value={bankId} onChange={e => setBank(e.target.value)}>
            <option value="">전체 계좌</option>{banks.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <input className="search-in" placeholder="적요·거래처·번호" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {rows && book && <LedgerPrint facility={orgName} title={`${title}(${SIDE_NAME[side]})${bank ? ` ${bank.name}` : ''}`} from={from} to={to} rows={rows.out} grand={rows.grand} />}

      <section className="panel flush" onContextMenu={e => menu.open(e)}>
        {rows === null ? <p className="empty">{book ? '불러오는 중…' : ''}</p> : (
          <table className="grid ledger-grid tree-grid">
            <thead><tr><th>계정 / 적요</th><th className="w-date">날짜</th><th>증빙서번호</th><th>거래처</th><th>재원</th><th className="num">금액</th></tr></thead>
            <tbody>
              {rows.out.length === 0 && <tr><td colSpan={6} className="empty">이 조건에 맞는 전표가 없습니다.</td></tr>}
              {rows.out.map((r, i) => r.type === 'node' ? (
                <tr key={i} className={`node lv${r.acc.level}`}>
                  <td colSpan={5}><span className="lv-tag">{LEVEL_NAME[r.acc.level]}</span>{r.acc.name} <small className="muted">{r.count}건</small></td>
                  <td className="num">{won(r.total)}</td>
                </tr>
              ) : (
                <tr key={i} className="clickable" onClick={() => openV(r.p.voucher_id)}
                  onContextMenu={e => { e.stopPropagation(); menu.open(e, [
                    { label: '결의서 보기', icon: 'eye', onClick: () => openV(r.p.voucher_id) },
                    { label: '결의서 인쇄', icon: 'print', onClick: () => nav(`/acct/print?${new URLSearchParams({ book: book!.id, ids: r.p.voucher_id })}`) },
                  ]); }}>
                  <td className="detail">{r.p.line_summary || r.p.summary}</td><td className="w-date">{r.p.entry_date.slice(5).replace('-', '.')}</td>
                  <td className="vno">{r.p.voucher_no}</td><td>{r.p.counterparty}</td><td className="muted">{r.p.source}</td><td className="num">{won(r.p.amount)}</td>
                </tr>
              ))}
            </tbody>
            {rows.out.length > 0 && <tfoot><tr><td colSpan={5}>[총 계] {rows.count}건</td><td className="num">{won(rows.grand)}</td></tr></tfoot>}
          </table>
        )}
      </section>
      {rows && rows.out.length > 0 && <MenuHint />}
      {menu.element}
    </div>
  );
}
