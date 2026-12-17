import { useEffect, useMemo, useState } from 'react';
import { useYearState } from '../../lib/workYear';
import { errMsg } from '../../lib/supabase';
import {
  LEVEL_NAME, SIDE_NAME, VERSION_NAME, budgetMap, budgetVersions, getBudgets, postings, won,
  type Account, type Budget, type Posting, type Side,
} from '../../lib/acct';
import type { ExportRow, ExportTable } from '../../lib/export';
import { PageHead } from '../../components/common';
import { ExportButton, useContextMenu } from '../../components/ContextMenu';
import { SettlementPrint, type SettleRow } from './reports';
import { useOrgName, BookTabs, MenuHint, SetupNotice, useBookData, useBooks, yearOptions } from './common';

interface SRow { acc: Account | null; label: string; a: number; b: number; c: number; kind: 'node' | 'total' | 'diff' | 'sec' }

/** 인쇄: 세입결산서 · 세출결산서를 따로 (통합 보기면 두 장) */
function printGroups(rows: SRow[]) {
  const out: { title: string; rows: SettleRow[]; total: SettleRow }[] = [];
  let cur: SettleRow[] = [];
  for (const r of rows) {
    if (r.kind === 'node') cur.push(r);
    else if (r.kind === 'total') { out.push({ title: r.label.includes(SIDE_NAME.in) ? '세입결산서' : '세출결산서', rows: cur, total: r }); cur = []; }
  }
  return out;
}

/** 세입세출결산서: 예산액(A) · 결산액(B, 기간) · 연누계액(C) · 잔액(A−C) · 비율(C/A) */
const LV_KEYS = ['gwan', 'hang', 'mok', 'semok'];

export default function Settlement() {
  const { books, book, setBook, loaded, err: bookErr } = useBooks();
  const orgName = useOrgName(book);
  const { chart, banks, err: dataErr } = useBookData(book?.id);
  const now = new Date();
  const [year, setYear] = useYearState();
  const [m1, setM1] = useState(1);
  const [m2, setM2] = useState(now.getMonth() + 1);
  const [view, setView] = useState<'all' | Side>('all');
  const [depth, setDepth] = useState(4);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [version, setVersion] = useState<number | null>(null);
  const [all, setAll] = useState<Posting[] | null>(null);
  const [err, setErr] = useState('');
  const a1 = Math.min(m1, m2), a2 = Math.max(m1, m2);
  const from = `${year}-${String(a1).padStart(2, '0')}-01`;
  const to = `${year}-${String(a2).padStart(2, '0')}-${new Date(year, a2, 0).getDate()}`;
  const label = `${year}년 ${a1 === a2 ? `${a1}월` : `${a1}월 ~ ${a2}월`}`;

  useEffect(() => {
    if (!book || !chart) return;
    setAll(null);
    Promise.all([postings(book.id, `${year}-01-01`, to), getBudgets(chart, year)])
      .then(([p, b]) => { setAll(p); setBudgets(b); setVersion(v => (v === null || !budgetVersions(b).includes(v) ? Math.max(...budgetVersions(b)) : v)); })
      .catch(e => setErr(errMsg(e)));
  }, [book?.id, chart, year, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const versions = budgetVersions(budgets);
  const rows = useMemo(() => {
    if (!chart || !all || version === null) return null;
    const bud = budgetMap(budgets, version);
    const sumB = new Map<string, number>(), sumC = new Map<string, number>();
    for (const p of all) {
      if (p.kind !== 'line') continue;
      sumC.set(p.account_id!, (sumC.get(p.account_id!) ?? 0) + p.amount);
      if (p.entry_date >= from) sumB.set(p.account_id!, (sumB.get(p.account_id!) ?? 0) + p.amount);
    }
    const out: SRow[] = [];
    const totals: Record<Side, SRow> = { in: null!, out: null! };
    for (const side of ['in', 'out'] as const) {
      if (view !== 'all' && view !== side) continue;
      if (view === 'all') out.push({ acc: null, label: SIDE_NAME[side], a: 0, b: 0, c: 0, kind: 'sec' });
      const visit = (acc: Account): [number, number, number] => {
        const at = out.length;
        if (acc.level <= depth) out.push({ acc, label: acc.name, a: 0, b: 0, c: 0, kind: 'node' });
        let a = 0, b = 0, c = 0;
        if (acc.level === 4) { a = bud.get(acc.id)?.amount ?? 0; b = sumB.get(acc.id) ?? 0; c = sumC.get(acc.id) ?? 0; }
        else for (const k of chart.kids(side, acc.id)) { const r = visit(k); a += r[0]; b += r[1]; c += r[2]; }
        if (acc.level <= depth) {
          if (!a && !b && !c && !acc.is_active) out.length = at;
          else if (!a && !b && !c) out.length = at;
          else out[at] = { acc, label: acc.name, a, b, c, kind: 'node' };
        }
        return [a, b, c];
      };
      let a = 0, b = 0, c = 0;
      for (const g of chart.kids(side, null)) { const r = visit(g); a += r[0]; b += r[1]; c += r[2]; }
      totals[side] = { acc: null, label: `[${SIDE_NAME[side]}합계]`, a, b, c, kind: 'total' };
      out.push(totals[side]);
    }
    if (view === 'all') out.push({ acc: null, label: '[차 액] 세입 − 세출', a: totals.in.a - totals.out.a, b: totals.in.b - totals.out.b, c: totals.in.c - totals.out.c, kind: 'diff' });
    return out;
  }, [chart, all, budgets, version, from, view, depth]);

  const pct = (r: SRow) => (r.a && r.kind !== 'diff' ? `${((r.c / r.a) * 100).toFixed(1)}%` : '');
  const table = (): ExportTable | null => rows && book ? {
    title: `${book.name} 세입세출결산서`, subtitle: `${label} · 예산 ${VERSION_NAME(version ?? 0)} · 예산대비 연누계`,
    columns: [...[{ key: 'gwan', label: '관', width: 12 }, { key: 'hang', label: '항', width: 14 }, { key: 'mok', label: '목', width: 18 }, { key: 'semok', label: '세목', width: 20 }], { key: 'a', label: '예산액(A)', num: true }, { key: 'b', label: '결산액(B)', num: true },
      { key: 'c', label: '연누계액(C)', num: true }, { key: 'd', label: '잔액(A-C)', num: true }, { key: 'p', label: '비율(C/A)', width: 10 }],
    rows: rows.map(r => ({
      _style: r.kind === 'node' ? (r.acc!.level < 3 ? 'group' : undefined) : r.kind === 'sec' ? 'group' : 'total',
      ...(r.acc ? { [LV_KEYS[r.acc.level - 1]]: r.label } : { gwan: r.label }),
      ...(r.kind === 'sec' ? {} : { a: r.a, b: r.b, c: r.c, d: r.a - r.c, p: pct(r) }),
    }) as ExportRow),
  } : null;
  const menu = useContextMenu(table);

  return (
    <div className="page wide acct has-rpt">
      <PageHead title="세입세출결산서" sub="예산과 실제 수입·지출을 계정과목별로 견줍니다. 예산은 회계 설정 → 계정과목·예산에서 넣습니다.">
        <ExportButton table={table} disabled={!rows} />
      </PageHead>
      <BookTabs books={books} value={book?.id} onChange={setBook} />
      {(bookErr || dataErr || err) && <div className="error">{bookErr || dataErr || err}</div>}
      <SetupNotice book={book} chart={chart} banks={banks} loaded={loaded} />

      <div className="filters no-print">
        <div className="seg">
          {(['all', 'in', 'out'] as const).map(v => <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v === 'all' ? '통합' : SIDE_NAME[v]}</button>)}
        </div>
        <div className="period">
          <select value={year} onChange={e => setYear(Number(e.target.value))}>{yearOptions().map(y => <option key={y} value={y}>{y}년</option>)}</select>
          <select value={m1} onChange={e => setM1(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}월</option>)}</select>
          <span className="muted">~</span>
          <select value={m2} onChange={e => setM2(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}월</option>)}</select>
        </div>
        <label className="inline">예산
          <select value={version ?? 0} onChange={e => setVersion(Number(e.target.value))}>{versions.map(v => <option key={v} value={v}>{VERSION_NAME(v)}</option>)}</select>
        </label>
        <label className="inline">단위
          <select value={depth} onChange={e => setDepth(Number(e.target.value))}>{[2, 3, 4].map(d => <option key={d} value={d}>{LEVEL_NAME[d]}까지</option>)}</select>
        </label>
      </div>
      {rows && book && printGroups(rows).map(g => <SettlementPrint key={g.title} facility={orgName} title={g.title} from={from} to={to} rows={g.rows} total={g.total} />)}

      <section className="panel flush" onContextMenu={e => menu.open(e)}>
        {rows === null ? <p className="empty">{book ? '불러오는 중…' : ''}</p> : (
          <table className="grid ledger-grid tree-grid settle-grid">
            <thead><tr><th>계정</th><th className="num">예산액(A)</th><th className="num">결산액(B)<br /><small>{a1 === a2 ? `${a1}월` : `${a1}~${a2}월`}</small></th>
              <th className="num">연누계액(C)</th><th className="num">잔액(A−C)</th><th className="num">비율(C/A)</th></tr></thead>
            <tbody>
              {rows.map((r, i) => r.kind === 'sec' ? (
                <tr key={i} className="sec-row"><td colSpan={6}>{r.label}</td></tr>
              ) : (
                <tr key={i} className={r.kind === 'node' ? `node lv${r.acc!.level}` : `sum-row ${r.kind}`}>
                  <td>{r.acc && <span className="lv-tag">{LEVEL_NAME[r.acc.level]}</span>}{r.label}</td>
                  <td className="num">{won(r.a)}</td><td className="num">{won(r.b)}</td><td className="num">{won(r.c)}</td>
                  <td className={'num' + (r.kind === 'node' && r.a && r.c > r.a ? ' over' : '')}>{won(r.a - r.c)}</td><td className="num">{pct(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {rows && <MenuHint />}
      {menu.element}
    </div>
  );
}
