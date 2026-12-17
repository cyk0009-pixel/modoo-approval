// 기관이 써 온 결의서·품의서 양식 그대로 (A4). 회계 인쇄와 전자결재 문서 화면이 같은 것을 쓴다.
//   지출/수입결의서: 지금 회계 프로그램의 결의서 출력 배치
//   품의 및 요구서: 기관 엑셀 품의서 배치 (칸 너비·줄 높이·글자 크기를 엑셀 인쇄 배율 89%로 옮김)
import type { ReactNode } from 'react';
import type { Step } from '../../lib/types';
import { amountKo, won, type BankAccount, type Book, type Chart, type Line, type Pumui, type Side, type Voucher } from '../../lib/acct';

export interface SheetLine { account: string; summary: string; amount: number; bank: string; account_no: string; counterparty: string; source: string }
/** 결의서 한 장을 그리는 데 필요한 값 (전자결재에는 상신할 때의 값을 얼려 둔다) */
export interface Sheet {
  book: { name: string; org_name: string; approval_titles: string[] };
  voucher: Pick<Voucher, 'id' | 'voucher_no' | 'entry_date' | 'propose_date' | 'summary' | 'detail' | 'remark' | 'payer' | 'writer' | 'amount'> & { side: Side; pumui: Pumui | null };
  path: string[];               // 관, 항, 목
  lines: SheetLine[];
}
/** 결재란 한 칸: 도장 그림(없으면 이름), 날짜 */
export interface Sign { name: string; date: string; img?: string | null; note?: string }

/** orgName: 문서에 찍는 기관명 (시설에 따로 정하지 않았으면 본회 이름) */
export function makeSheet(book: Book, chart: Chart, banks: BankAccount[], v: Voucher, lines: Line[], orgName: string): Sheet {
  return {
    book: { name: book.name, org_name: book.org_name || orgName || book.name, approval_titles: book.approval_titles },
    voucher: {
      id: v.id, side: v.side, voucher_no: v.voucher_no, entry_date: v.entry_date, propose_date: v.propose_date, summary: v.summary,
      detail: v.detail, remark: v.remark, payer: v.payer, writer: v.writer, amount: v.amount, pumui: v.pumui,
    },
    path: chart.path(v.mok_id).map(a => a.name),
    lines: lines.map(l => {
      const b = banks.find(x => x.id === l.bank_account_id);
      return { account: chart.name(l.account_id), summary: l.summary, amount: l.amount, bank: b?.bank || b?.name || '', account_no: b?.account_no ?? '', counterparty: l.counterparty, source: l.source };
    }),
  };
}

/** 결재란: 결/재 + 시설에 정한 칸 제목 */
/** 결재란 직위: 6자 이상(교육연구위원장 등)은 두 줄로 나눈다 */
function ttlLines(t: string) {
  const w = t.replace(/\s/g, '');
  if (w.length < 6) return t;
  const cut = Math.ceil(w.length / 2);
  return <>{w.slice(0, cut)}<br />{w.slice(cut)}</>;
}

function SignTable({ titles, signs, className }: { titles: string[]; signs?: (Sign | null)[]; className: string }) {
  return (
    <table className={className}>
      <colgroup><col className="sd" />{titles.map((_, i) => <col key={i} />)}</colgroup>
      <tbody>
        <tr><td rowSpan={2} className="sd">결<br /><br />재</td>{titles.map((t, i) => <td key={i} className={'ttl' + (t.replace(/\s/g, '').length >= 5 ? ' long' : '')}>{ttlLines(t)}</td>)}</tr>
        <tr>{titles.map((_, i) => <td key={i} className="sign"><SignMark s={signs?.[i] ?? null} /></td>)}</tr>
      </tbody>
    </table>
  );
}
function SignMark({ s }: { s: Sign | null }) {
  if (!s) return null;
  return (
    <span className="mark">
      {s.note ? <b className="note">{s.note}</b> : s.img ? <img src={s.img} alt={s.name} /> : <b className="name-text">{s.name}</b>}
    </span>
  );
}

const spaced = (s: string) => s.split('').join(' ');

/** 지출결의서 · 수입결의서 */
/** 이름으로 날인 찾기: 결재선에서 그 이름의 사람이 결재(기안자는 상신)했으면 그 도장 */
export type SealOf = (name: string) => Sign | null;
/** '(인)' 자리: 왼편 이름을 읽어 그 사람이 결재했으면 도장(없으면 이름 글자)을 (인) 위에 겹쳐 찍는다 */
function Seal({ name, sealOf }: { name: string; sealOf?: SealOf }) {
  const s = sealOf?.(name);
  return <span className="in">(인){s && (s.img ? <img className="payer-stamp" src={s.img} alt={s.name} /> : <b className="payer-stamp name-text">{s.name}</b>)}</span>;
}

/** sealOf: (인) 자리 날인 규칙 */
export function VoucherSheet({ s, signs, sealOf }: { s: Sheet; signs?: (Sign | null)[]; sealOf?: SealOf }) {
  const v = s.voucher;
  const out = v.side === 'out';
  const [gwan = '', hang = '', mok = ''] = s.path;
  // 전표 칸은 다섯 줄 높이까지 빈 칸으로 채우고, 그보다 많으면 늘어난다
  const filler = Math.max(0, 5 - s.lines.length);
  return (
    <section className="a4 fs fs-voucher">
      <div className="fs-head">
        <h1 className="fs-title">{spaced(out ? '지출결의서' : '수입결의서')}</h1>
        <SignTable className="fs-sign" titles={s.book.approval_titles} signs={signs} />
      </div>
      <table className="fs-grid info">
        <colgroup><col style={{ width: '5.3%' }} /><col style={{ width: '33%' }} /><col style={{ width: '11.7%' }} /><col style={{ width: '22%' }} /><col style={{ width: '11.6%' }} /><col /></colgroup>
        <tbody>
          <tr><td colSpan={3} className="l br">증빙서 번호 :&nbsp; {v.voucher_no}</td><td colSpan={3} className="r nt">{v.entry_date.slice(0, 4)} &nbsp;년도 회계</td></tr>
          <tr><td colSpan={2} className="c">{spaced(out ? '세출계정' : '세입계정')}</td><td className="c">시 설 명</td><td colSpan={3} className="c">{s.book.org_name}</td></tr>
          <tr><td className="c">관</td><td className="l">{gwan}</td><td className="c">{spaced(out ? '지출원' : '수입원')}</td><td className="c payer-cell"><span className="payer">{v.payer}</span><Seal name={v.payer} sealOf={sealOf} /></td><td className="c">발 의 일</td><td className="c">{v.propose_date}</td></tr>
          <tr><td className="c">항</td><td className="l">{hang}</td><td className="c">작 성 자</td><td className="c">{v.writer}</td><td className="c">등 기 일</td><td className="c">{v.entry_date}</td></tr>
          <tr><td className="c">목</td><td className="l">{mok}</td><td /><td /><td /><td /></tr>
          <tr><td /><td /><td /><td /><td /><td /></tr>
        </tbody>
      </table>
      <table className="fs-grid lines">
        <colgroup><col style={{ width: '5.3%' }} /><col style={{ width: '20.6%' }} /><col style={{ width: '23%' }} /><col style={{ width: '12.1%' }} /><col style={{ width: '17.2%' }} /><col style={{ width: '13.7%' }} /><col /></colgroup>
        <tbody>
          <tr className="hd"><td>NO</td><td>계정과목(세목)</td><td>적요</td><td>금액</td><td>계좌</td><td>거래처</td><td>재원</td></tr>
          {s.lines.map((l, i) => (
            <tr key={i} className="vrow">
              <td className="c">{i + 1}</td><td className="l">{l.account}</td><td className="l">{l.summary || v.summary}</td><td className="r">{won(l.amount)}</td>
              <td className="c acct">{l.bank}{l.account_no && <><br />{l.account_no}</>}</td><td className="l">{l.counterparty}</td><td className={'c src' + (l.source.length > 4 ? ' long' : '')}>{l.source}</td>
            </tr>
          ))}
          {filler > 0 && <tr className="fill" style={{ height: `${filler * 9.1}mm` }}><td colSpan={7} /></tr>}
        </tbody>
      </table>
      <table className="fs-grid total">
        <colgroup><col style={{ width: '16.7%' }} /><col /></colgroup>
        <tbody>
          <tr className="amt"><td className="c">금 액</td><td className="c big">{amountKo(v.amount)}</td></tr>
          <tr className="memo" style={{ height: `${Math.max(30, 100 - Math.max(0, s.lines.length - 5) * 9.1)}mm` }}><td className="c">적 요</td><td className="txt">{v.detail || v.summary}{v.remark && `\n\n비고: ${v.remark}`}</td></tr>
        </tbody>
      </table>
    </section>
  );
}

// 엑셀 품의서의 열 너비(픽셀) A~P
const PW = [82, 20, 117, 14, 37, 56, 31, 30, 28, 42, 22, 66, 66, 67, 44, 30];
const pct = (from: number, n = 1) => `${(PW.slice(from, from + n).reduce((a, b) => a + b, 0) / PW.reduce((a, b) => a + b, 0)) * 100}%`;
const ACTIONS = [['지급', '제조'], ['수리', '운반']] as const;
const koDate = (d: string, sep = '  ') => `${d.slice(0, 4)} 년${sep}${Number(d.slice(5, 7))} 월${sep}${Number(d.slice(8))} 일`;
/** 엑셀의 '균등 분할' 맞춤 */
const Dist = ({ children }: { children: string }) => <span className="dist">{children.split('').map((c, i) => <span key={i}>{c}</span>)}</span>;

/** 품의 및 요구서 */
export function PumuiSheet({ s, signs, sealOf }: { s: Sheet; signs?: (Sign | null)[]; sealOf?: SealOf }) {
  const v = s.voucher;
  const p = v.pumui!;
  const [gwan = '', hang = '', mok = ''] = s.path;
  const items = (p.items.length ? p.items : [{ name: v.summary, qty: 1, price: v.amount }]).slice(0, 10);
  const sum = items.reduce((a, it) => a + it.qty * it.price, 0);
  const ko = amountKo(sum);                       // 금19,000원(금일만구천원)
  const [num, han] = [ko.slice(0, ko.indexOf('(')), ko.slice(ko.indexOf('('))];
  let k = 0;
  const row = (h: number, cells: ReactNode) => <tr key={k++} style={{ height: `${h * 0.89}pt` }}>{cells}</tr>;
  return (
    <section className="a4 fs fs-pumui">
      <table className="pm">
        <colgroup>{PW.map((_, i) => <col key={i} style={{ width: pct(i) }} />)}</colgroup>
        <tbody>
          {row(40.5, <td colSpan={16} className="pm-title">품 의 &nbsp; 및 &nbsp; 요 구 서</td>)}
          {row(27.95, <>
            <td className="b c">관</td><td colSpan={7} className="b"><Dist>{gwan}</Dist></td>
            <td colSpan={8} rowSpan={3} className="pm-signcell"><SignTable className="pm-sign" titles={s.book.approval_titles} signs={signs} /></td>
          </>)}
          {row(27.95, <><td className="b c">항</td><td colSpan={7} className="b"><Dist>{hang}</Dist></td></>)}
          {row(27.95, <><td className="b c">목</td><td colSpan={7} className="b"><Dist>{mok}</Dist></td></>)}
          {row(27.95, <><td className="b c">금 &nbsp;액</td><td colSpan={2} className="b nr r">{num}</td><td colSpan={13} className="b nl l">{han}</td></>)}
          {row(27.95, <td colSpan={16} className="b c">다음과 같이 품의합니다.</td>)}
          {row(27.95, <><td className="b c">건 &nbsp;명</td><td colSpan={15} className="b l">{v.summary}</td></>)}
          {row(27.95, <><td className="b c">적 &nbsp;요</td><td colSpan={15} className="b l">{v.summary}</td></>)}
          {row(27.95, <td colSpan={16} className="b c pm-sec">물 &nbsp; &nbsp;품 &nbsp; &nbsp;명 &nbsp; &nbsp;세</td>)}
          {row(27.95, <><td colSpan={4} className="b c">품 &nbsp; 명</td><td colSpan={3} className="b c">수 &nbsp; 량</td><td colSpan={5} className="b c">단 &nbsp; 가</td><td colSpan={4} className="b c">금 &nbsp; 액</td></>)}
          {Array.from({ length: 10 }, (_, i) => {
            const it = items[i];
            return <tr key={i} style={{ height: `${(i === 0 ? 30.75 : 27.75) * 0.89}pt` }}>
              <td colSpan={4} className="b c">{it?.name}</td><td colSpan={3} className="b r">{it ? it.qty.toLocaleString('ko-KR') : ''}</td>
              <td colSpan={5} className="b r">{it ? won(it.price) : ''}</td><td colSpan={4} className="b r">{it ? won(it.qty * it.price) : ''}</td>
            </tr>;
          })}
          {row(27.95, <><td colSpan={4} className="b c">합 &nbsp; 계</td><td colSpan={5} className="b nr r">{num}</td><td colSpan={7} className="b nl l">{han}</td></>)}
          {row(24.75, <td colSpan={16} className="bl br" />)}
          {ACTIONS.map(([a, b], i) => row(24.75, <>
            {i === 0 && <td colSpan={5} rowSpan={2} className="bl r big nw">위 내역을 &nbsp;{Number(p.due.slice(5, 7))} 월 &nbsp;{Number(p.due.slice(8))} 일까지</td>}
            <td /><td className={'r big nw' + (p.action === a ? ' on' : '')}>{a}</td><td colSpan={3} className={'c big nw' + (p.action === b ? ' on' : '')}>{b}</td><td />
            {i === 0 && <td colSpan={5} rowSpan={2} className="br l big">하고자 합니다.</td>}
          </>))}
          {row(24.75, <td colSpan={16} className="bl br" />)}
          {row(24.75, <td colSpan={16} className="bl br c big">{koDate(v.propose_date)}</td>)}
          {row(24.75, <td colSpan={16} className="bl br r big payer-cell">담당자 &nbsp;{v.writer} <Seal name={v.writer} sealOf={sealOf} /></td>)}
          {row(24.75, <td colSpan={16} className="bl br bb l big strong">지 &nbsp;출 &nbsp;원 &nbsp;귀하</td>)}
          {row(33, <td colSpan={16} className="r pm-org">{s.book.org_name}</td>)}
        </tbody>
      </table>
    </section>
  );
}

/**
 * 결재한 사람을 결재란 칸에 놓는다: 직위가 칸 제목과 같으면 그 칸, 아니면 앞 칸 다음 빈칸. 기안자는 직위 칸이 없으면 첫 칸.
 * 전결: 전결한 사람 칸에 '전결', 맨 끝(최종 결재권자) 칸에 그 사람의 서명.
 */
/** (인) 날인 규칙: 이름(공백 무시)이 같은 결재선 사람이 결재했으면 그 도장 */
export function sealRule(steps: Step[], imgs: Map<number, string>): SealOf {
  return (name: string) => {
    const p = name.replace(/\s/g, '');
    const s = p ? steps.find(x => x.status === 'approved' && x.name.replace(/\s/g, '') === p) : undefined;
    return s ? { name: s.name, img: imgs.get(s.step_no) ?? null, date: '' } : null;
  };
}

export function placeSigns(titles: string[], steps: Step[], imgs: Map<number, string>): (Sign | null)[] {
  const norm = (x: string) => x.replace(/\s/g, '');
  const out: (Sign | null)[] = titles.map(() => null);
  const day = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}.${d.getDate()}`; };
  let last = -1;
  for (const s of [...steps].sort((a, b) => a.step_no - b.step_no)) {
    if (s.status === 'skipped' || s.kind === 'coop') continue;   // 협조는 결재란 칸을 쓰지 않는다
    // 기안자: 직위와 같은 칸(과장이 올리면 과장 칸), 없으면 첫 칸(담당)
    let col = titles.findIndex((t, i) => i > last && norm(t) === norm(s.position));
    if (col < 0 && s.step_no === 1) col = 0;
    if (col < 0) col = out.findIndex((x, i) => i > last && !x);
    if (col < 0) break;
    last = col;
    if (s.status !== 'approved' || !s.acted_at) continue;
    const sign = { name: s.name, img: imgs.get(s.step_no) ?? null, date: day(s.acted_at) };
    if (s.delegated && col < titles.length - 1) {
      out[col] = { name: s.name, date: '', note: '전결' };
      out[titles.length - 1] = sign;
      break;
    }
    out[col] = sign;
  }
  return out;
}
