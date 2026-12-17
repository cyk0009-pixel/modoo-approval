import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { errMsg } from '../../lib/supabase';
import { bankLabel, postings, won, type BankAccount, type Chart, type Posting } from '../../lib/acct';
import type { ExportRow, ExportTable } from '../../lib/export';
import { PageHead } from '../../components/common';
import { ExportButton, useContextMenu } from '../../components/ContextMenu';
import { CashbookPrint } from './reports';
import { useOrgName, BookTabs, MenuHint, PeriodPicker, SetupNotice, usePeriod, periodRange, useBookData, useBooks } from './common';

interface Row { kind: 'carry' | 'line' | 'month' | 'ytd'; date?: string; no?: string; account?: string; summary?: string; inc: number; exp: number; bal: number; voucher?: string; transfer?: boolean }
interface BankBlock { bank: BankAccount; carry: { inc: number; exp: number }; rows: Row[]; inc: number; exp: number; end: number }

/** 통장 b 에 대한 한 건의 (수입, 지출). minusIncome: 이체로 나간 돈을 마이너스 수입으로 */
function flow(p: Posting, b: string, minusIncome: boolean): [number, number] {
  if (p.kind === 'transfer') {
    if (p.to_bank_account_id === b) return [p.amount, 0];
    if (p.bank_account_id === b) return minusIncome ? [-p.amount, 0] : [0, p.amount];
    return [0, 0];
  }
  if (p.bank_account_id !== b) return [0, 0];
  return p.side === 'in' ? [p.amount, 0] : [0, p.amount];
}

export function buildCashbook(chart: Chart, banks: BankAccount[], all: Posting[], from: string, to: string, unit: 'voucher' | 'line', minusIncome: boolean): BankBlock[] {
  return banks.map(bank => {
    const mine = all.filter(p => p.bank_account_id === bank.id || p.to_bank_account_id === bank.id);
    const carry = { inc: 0, exp: 0 };
    for (const p of mine) if (p.entry_date < from) { const [i, e] = flow(p, bank.id, minusIncome); carry.inc += i; carry.exp += e; }
    // 기간 안: 전표 단위 또는 결의서(목) 단위로 묶기
    const items: Row[] = [];
    const byVoucher = new Map<string, Row>();
    for (const p of mine) {
      if (p.entry_date < from || p.entry_date > to) continue;
      const [i, e] = flow(p, bank.id, minusIncome);
      if (p.kind === 'transfer') {
        const other = banks.find(x => x.id === (p.to_bank_account_id === bank.id ? p.bank_account_id : p.to_bank_account_id));
        items.push({ kind: 'line', date: p.entry_date, no: '', account: '계좌간 이체', summary: `${p.summary} (${p.to_bank_account_id === bank.id ? '← ' : '→ '}${other?.name ?? ''})`, inc: i, exp: e, bal: 0, transfer: true });
      } else if (unit === 'line') {
        items.push({ kind: 'line', date: p.entry_date, no: p.voucher_no, account: chart.name(p.account_id), summary: p.line_summary || p.summary, inc: i, exp: e, bal: 0, voucher: p.voucher_id });
      } else {
        const r = byVoucher.get(p.voucher_id);
        if (r) { r.inc += i; r.exp += e; }
        else { const n: Row = { kind: 'line', date: p.entry_date, no: p.voucher_no, account: chart.name(p.mok_id), summary: p.summary, inc: i, exp: e, bal: 0, voucher: p.voucher_id }; byVoucher.set(p.voucher_id, n); items.push(n); }
      }
    }
    const rows: Row[] = [{ kind: 'carry', inc: carry.inc, exp: carry.exp, bal: carry.inc - carry.exp }];
    let bal = carry.inc - carry.exp, ytdI = carry.inc, ytdE = carry.exp, mI = 0, mE = 0;
    items.forEach((r, k) => {
      bal += r.inc - r.exp; r.bal = bal; rows.push(r);
      mI += r.inc; mE += r.exp; ytdI += r.inc; ytdE += r.exp;
      const next = items[k + 1];
      if (!next || next.date!.slice(0, 7) !== r.date!.slice(0, 7)) {
        rows.push({ kind: 'month', date: r.date!.slice(0, 7), inc: mI, exp: mE, bal });
        rows.push({ kind: 'ytd', date: r.date!.slice(0, 7), inc: ytdI, exp: ytdE, bal });
        mI = 0; mE = 0;
      }
    });
    return { bank, carry, rows, inc: ytdI - carry.inc, exp: ytdE - carry.exp, end: bal };
  });
}

export default function Cashbook() {
  const nav = useNavigate();
  const { books, book, setBook, loaded, err: bookErr } = useBooks();
  const orgName = useOrgName(book);
  const { chart, banks, err: dataErr } = useBookData(book?.id);
  const [period, setPeriod] = usePeriod();
  const [bankId, setBankId] = useState('');
  const [unit, setUnit] = useState<'voucher' | 'line'>('voucher');
  const [minusIncome, setMinusIncome] = useState(false);
  const [all, setAll] = useState<Posting[] | null>(null);
  const [err, setErr] = useState('');
  const { year, from, to, label } = periodRange(period);

  useEffect(() => {
    if (!book) return;
    setAll(null);
    postings(book.id, `${year}-01-01`, to).then(setAll).catch(e => setErr(errMsg(e)));
  }, [book?.id, year, to]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setBankId(''); }, [book?.id]);

  const blocks = useMemo(() => {
    if (!chart || !all) return null;
    const list = banks.filter(b => (bankId ? b.id === bankId : b.is_active || all.some(p => p.bank_account_id === b.id || p.to_bank_account_id === b.id)));
    return buildCashbook(chart, list, all, from, to, unit, minusIncome);
  }, [chart, banks, all, bankId, from, to, unit, minusIncome]);
  const total = blocks?.reduce((a, b) => ({ carry: a.carry + b.carry.inc - b.carry.exp, inc: a.inc + b.inc, exp: a.exp + b.exp, end: a.end + b.end }), { carry: 0, inc: 0, exp: 0, end: 0 });

  const label2 = (r: Row) => r.kind === 'carry' ? '[이 월]' : r.kind === 'month' ? `[월 계] ${Number(r.date!.slice(5))}월` : r.kind === 'ytd' ? '[연누계]' : '';
  const table = (): ExportTable | null => blocks && book ? {
    title: `${book.name} 현금출납부`, subtitle: `${label} · ${unit === 'voucher' ? '결의서(목)' : '전표(세목)'} 단위${bankId ? ' · ' + banks.find(b => b.id === bankId)?.name : ''}`,
    columns: [{ key: 'date', label: '날짜', width: 12 }, { key: 'no', label: '증빙서번호', width: 18 }, { key: 'account', label: '계정과목', width: 20 },
      { key: 'summary', label: '적요', width: 40 }, { key: 'inc', label: '수입', num: true }, { key: 'exp', label: '지출', num: true }, { key: 'bal', label: '잔액', num: true }],
    rows: blocks.flatMap(b => [
      { _style: 'group', date: bankLabel(b.bank) } as ExportRow,
      ...b.rows.map(r => ({ _style: r.kind === 'line' ? undefined : 'sub', date: r.kind === 'line' ? r.date : '', no: r.no ?? '', account: r.account ?? '',
        summary: r.kind === 'line' ? r.summary : label2(r), inc: r.inc, exp: r.exp, bal: r.bal }) as ExportRow),
    ]),
  } : null;
  const menu = useContextMenu(table);
  const openV = (id: string) => nav(`/acct?${new URLSearchParams({ book: book!.id, v: id })}`);

  return (
    <div className="page wide acct has-rpt">
      <PageHead title="현금출납부" sub="통장계좌별로 들어오고 나간 돈과 잔액을 봅니다. 이월 · 월계 · 연누계가 함께 나옵니다.">
        <ExportButton table={table} disabled={!blocks} />
      </PageHead>
      <BookTabs books={books} value={book?.id} onChange={setBook} />
      {(bookErr || dataErr || err) && <div className="error">{bookErr || dataErr || err}</div>}
      <SetupNotice book={book} chart={chart} banks={banks} loaded={loaded} />

      <div className="filters no-print">
        <PeriodPicker value={period} onChange={setPeriod} />
        <label className="inline">계좌
          <select value={bankId} onChange={e => setBankId(e.target.value)}>
            <option value="">전체 계좌</option>
            {banks.map(b => <option key={b.id} value={b.id}>{b.name}{b.is_active ? '' : ' (사용 안 함)'}</option>)}
          </select>
        </label>
        <div className="seg">
          <button className={unit === 'voucher' ? 'on' : ''} onClick={() => setUnit('voucher')}>결의서(목)</button>
          <button className={unit === 'line' ? 'on' : ''} onClick={() => setUnit('line')}>전표(세목)</button>
        </div>
        <label className="inline check"><input type="checkbox" checked={minusIncome} onChange={e => setMinusIncome(e.target.checked)} />계좌간 이체를 마이너스 수입으로</label>
      </div>
      {blocks && book && <CashbookPrint facility={orgName} from={from} to={to} blocks={blocks} />}

      {blocks && total && (
        <section className="panel flush">
          <div className="panel-head pad"><h2>통장계좌별 잔고 <small className="muted">{label}</small></h2></div>
          <table className="grid ledger-grid">
            <thead><tr><th>계좌</th><th>은행 · 계좌번호</th><th className="num">이월</th><th className="num">수입</th><th className="num">지출</th><th className="num">잔액</th></tr></thead>
            <tbody>
              {blocks.map(b => (
                <tr key={b.bank.id} className="clickable" onClick={() => setBankId(b.bank.id)}>
                  <td className="strong">{b.bank.name}</td><td className="muted">{[b.bank.bank, b.bank.account_no].filter(Boolean).join(' ')}</td>
                  <td className="num">{won(b.carry.inc - b.carry.exp)}</td><td className="num">{won(b.inc)}</td><td className="num">{won(b.exp)}</td><td className="num bal">{won(b.end)}</td>
                </tr>
              ))}
            </tbody>
            {blocks.length > 1 && <tfoot><tr><td colSpan={2}>합계</td><td className="num">{won(total.carry)}</td><td className="num">{won(total.inc)}</td><td className="num">{won(total.exp)}</td><td className="num">{won(total.end)}</td></tr></tfoot>}
          </table>
        </section>
      )}

      {all === null && book && <p className="empty">불러오는 중…</p>}
      {blocks?.map(b => (
        <section key={b.bank.id} className="panel flush" onContextMenu={e => menu.open(e)}>
          <div className="panel-head pad"><h2>{b.bank.name} <small className="muted">{[b.bank.bank, b.bank.account_no].filter(Boolean).join(' ')}</small></h2></div>
          <table className="grid ledger-grid cash-grid">
            <thead><tr><th className="w-date">날짜</th><th>증빙서번호</th><th className="w-cat">계정과목</th><th>적요</th><th className="num">수입</th><th className="num">지출</th><th className="num">잔액</th></tr></thead>
            <tbody>
              {b.rows.map((r, i) => r.kind === 'line' ? (
                <tr key={i} className={r.voucher ? 'clickable' : ''} onClick={() => r.voucher && openV(r.voucher)}
                  onContextMenu={e => { e.stopPropagation(); menu.open(e, r.voucher ? [
                    { label: '결의서 보기', icon: 'eye', onClick: () => openV(r.voucher!) },
                    { label: '결의서 인쇄', icon: 'print', onClick: () => nav(`/acct/print?${new URLSearchParams({ book: book!.id, ids: r.voucher! })}`) },
                  ] : []); }}>
                  <td className="w-date">{r.date!.slice(5).replace('-', '.')}</td><td className="vno">{r.no}</td>
                  <td className="w-cat">{r.transfer ? <span className="muted">{r.account}</span> : r.account}</td><td>{r.summary}</td>
                  <td className="num">{r.inc ? won(r.inc) : ''}</td><td className="num">{r.exp ? won(r.exp) : ''}</td><td className="num bal">{won(r.bal)}</td>
                </tr>
              ) : (
                <tr key={i} className={`sum-row ${r.kind}`}>
                  <td colSpan={4}>{label2(r)}</td><td className="num">{won(r.inc)}</td><td className="num">{won(r.exp)}</td><td className="num">{won(r.bal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {blocks && blocks.length === 0 && <p className="empty">통장계좌가 없습니다.</p>}
      {blocks && blocks.length > 0 && <MenuHint />}
      {menu.element}
    </div>
  );
}
