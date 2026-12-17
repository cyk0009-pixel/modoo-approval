// 장부 인쇄: 기관이 써 온 출력 양식 그대로 (계좌별 현금출납부, 총계정원장, 세입·세출결산서)
// 화면은 그룹웨어 표로 보이고, 인쇄할 때만 이 양식이 나온다.
// 쪽마다 위에 '시설명 : …'(왼쪽)과 '페이지 : n / N'(오른쪽), 표 머리줄은 쪽마다 되풀이.
import type { ReactNode } from 'react';
import { won, type Account, type BankAccount, type Posting } from '../../lib/acct';

/** (2026년11월) 또는 (2026년01월~2026년11월) */
export function monthTag(from: string, to: string) {
  const f = `${from.slice(0, 4)}년${from.slice(5, 7)}월`, t = `${to.slice(0, 4)}년${to.slice(5, 7)}월`;
  const whole = from.slice(8) === '01' && Number(to.slice(8)) === new Date(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0).getDate();
  if (!whole) return `(${from}~${to})`;
  return f === t ? `(${f})` : `(${f}~${t})`;
}

const css = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

function Frame({ facility, title, tag, widths, head, children }: { facility: string; title: string; tag: string; widths: string[]; head: ReactNode; children: ReactNode }) {
  return (
    <div className="rpt print-only">
      <style>{`@page rpt { size: A4; margin: 17mm 11mm 13mm;
        @top-left { content: "시설명 : ${css(facility)}"; font: 9pt "굴림", Gulim, sans-serif; vertical-align: bottom; padding-bottom: 2mm; }
        @top-right { content: "페이지 : " counter(page) " / " counter(pages); font: 9pt "굴림", Gulim, sans-serif; vertical-align: bottom; padding-bottom: 2mm; } }`}</style>
      <h1 className="rpt-title">{title}</h1>
      <p className="rpt-tag">{tag}</p>
      <table className="rpt-grid">
        <colgroup>{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
        <thead>{head}</thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

// ── 계좌별 현금출납부 ──────────────────────────────────────────────
export interface CashRow { kind: 'carry' | 'line' | 'month' | 'ytd'; date?: string; no?: string; account?: string; summary?: string; inc: number; exp: number; bal: number }
export function CashbookPrint({ facility, from, to, blocks }: { facility: string; from: string; to: string; blocks: { bank: BankAccount; rows: CashRow[] }[] }) {
  const n = (v: number) => won(v);
  return (
    <Frame facility={facility} title="계좌별 현금출납부" tag={monthTag(from, to)} widths={['9.5%', '16.5%', '14%', '21%', '13%', '13%', '13%']}
      head={<tr><th>날짜</th><th>증빙서번호</th><th>계정과목</th><th>적 요</th><th>수입</th><th>지출</th><th>잔액</th></tr>}>
      {blocks.map(({ bank, rows }) => {
        // 기간 안에 거래가 없는 계좌도 월계·연누계 줄을 낸다
        const list = rows.some(r => r.kind === 'month') ? rows : [...rows,
          { kind: 'month' as const, inc: 0, exp: 0, bal: rows[0].bal }, { kind: 'ytd' as const, inc: rows[0].inc, exp: rows[0].exp, bal: rows[0].bal }];
        let lastDate = '';
        return list.map((r, i) => {
          if (r.kind === 'line') {
            const show = r.date !== lastDate; lastDate = r.date!;
            return <tr key={bank.id + i}><td className="c">{show ? r.date!.slice(5) : ''}</td><td className="c nw">{r.no}</td><td>{r.account}</td><td>{r.summary}</td>
              <td className="r">{r.inc ? n(r.inc) : ''}</td><td className="r">{r.exp ? n(r.exp) : ''}</td><td className="r">{n(r.bal)}</td></tr>;
          }
          lastDate = '';
          const label = r.kind === 'carry' ? '[이월]' : r.kind === 'month' ? '[월계]' : '[연누계]';
          return <tr key={bank.id + i} className={'sum ' + r.kind}><td className="c nw">{label}</td><td colSpan={3}>{r.kind === 'carry' ? `[${bank.name}]` : ''}</td>
            <td className="r">{n(r.inc)}</td><td className="r">{n(r.exp)}</td><td className="r">{n(r.bal)}</td></tr>;
        });
      })}
    </Frame>
  );
}

// ── 총계정원장 · 계좌별원장 ─────────────────────────────────────────
const SUM_NAME = ['', '(관계)', '(항계)', '(목계)', '(세목계)'];
/** 계정 번호: 관 1. / 항 [1] / 목 (1) / 세목 - */
function numberer() {
  const c = [0, 0, 0, 0, 0];
  return (lv: number) => {
    c[lv]++; for (let k = lv + 1; k < 5; k++) c[k] = 0;
    return lv === 1 ? `${c[1]}.` : lv === 2 ? `[${c[2]}]` : lv === 3 ? `(${c[3]})` : '-';
  };
}
export type LedgerRow = { type: 'node'; acc: Account; total: number } | { type: 'line'; p: Posting };
export function LedgerPrint({ facility, title, from, to, rows, grand }: { facility: string; title: string; from: string; to: string; rows: LedgerRow[]; grand: number }) {
  const num = numberer();
  return (
    <Frame facility={facility} title={title} tag={monthTag(from, to)} widths={['29%', '8%', '17%', '31%', '15%']}
      head={<tr><th>계 정 과 목</th><th>날짜</th><th>증빙서번호</th><th>적요</th><th>금액</th></tr>}>
      {rows.map((r, i) => r.type === 'node' ? (
        <tr key={i} className={`node lv${r.acc.level}`}>
          <td style={{ paddingLeft: `${1.2 + (r.acc.level - 1) * 3}mm` }}>{num(r.acc.level)} {r.acc.name}</td><td /><td /><td className="c">{SUM_NAME[r.acc.level]}</td><td className="r">{won(r.total)}</td>
        </tr>
      ) : (
        <tr key={i}><td /><td className="c">{r.p.entry_date.slice(5)}</td><td className="c nw">{r.p.voucher_no}</td><td>{r.p.line_summary || r.p.summary}</td><td className="r">{won(r.p.amount)}</td></tr>
      ))}
      <tr className="sum total"><td>총계</td><td /><td /><td className="c">[총계]</td><td className="r">{won(grand)}</td></tr>
    </Frame>
  );
}

// ── 세입결산서 · 세출결산서 ────────────────────────────────────────
export interface SettleRow { acc: Account | null; label: string; a: number; b: number; c: number }
export function SettlementPrint({ facility, title, from, to, rows, total }: { facility: string; title: string; from: string; to: string; rows: SettleRow[]; total: SettleRow }) {
  const num = numberer();
  const pct = (r: SettleRow) => (r.a ? ((r.c / r.a) * 100).toFixed(2) : '');
  const cells = (r: SettleRow) => <><td className="r">{won(r.a)}</td><td className="r">{won(r.b)}</td><td className="r">{won(r.c)}</td><td className="r">{won(r.a - r.c)}</td><td className="r">{pct(r)}</td></>;
  return (
    <Frame facility={facility} title={title} tag={monthTag(from, to)} widths={['30%', '14%', '14%', '14%', '14%', '14%']}
      head={<tr><th>계 정 과 목</th><th>예산액(A)</th><th>결산액(B)</th><th>연누계액(C)</th><th>잔액(A-C)</th><th>비율(C/A)%</th></tr>}>
      {rows.map((r, i) => (
        <tr key={i} className={`node lv${r.acc!.level}`}>
          <td style={{ paddingLeft: `${1.2 + (r.acc!.level - 1) * 3}mm` }}>{num(r.acc!.level)} {r.label}</td>{cells(r)}
        </tr>
      ))}
      <tr className="sum total"><td>{total.label}</td>{cells(total)}</tr>
    </Frame>
  );
}
