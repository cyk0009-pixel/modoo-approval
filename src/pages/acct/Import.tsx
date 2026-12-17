// 기존 회계 프로그램(마이다스 등) 자료 옮기기: 엑셀 표를 복사해 붙여넣으면 결의서로 만든다
import { useMemo, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { errMsg } from '../../lib/supabase';
import { SOURCES, parseWon, saveVoucher, vouchersBetween, won, type BankAccount, type Book, type Chart, type Side } from '../../lib/acct';

type Run = (fn: () => Promise<string | void>) => Promise<void>;
interface Row { n: number; seq: number; date: string; side: Side | null; amount: number; mok: string; leaf: string; acctText: string; summary: string; bank: string; party: string; source: string; oldNo: string; err: string; dup?: boolean }

const H: Record<string, string[]> = {
  date: ['일자', '등기일', '거래일', '거래일자', '날짜', '회계일자', '결의일자', '발의일'],
  side: ['구분', '수입지출', '수지구분', '세입세출'],
  inAmt: ['수입', '수입액', '수입금액', '입금', '입금액', '세입'],
  outAmt: ['지출', '지출액', '지출금액', '출금', '출금액', '세출'],
  amount: ['금액', '결의금액', '거래금액'],
  acct: ['세목', '목', '계정', '계정과목', '계정과목목', '과목', '관항목', '관항목세목', '예산과목'],
  summary: ['적요', '건명', '내용', '적요내용'],
  bank: ['통장', '계좌', '계좌명', '통장명', '은행'],
  party: ['거래처', '수령인', '지급처', '입금처', '수입원', '지출원'],
  source: ['재원', '재원구분'],
  no: ['증빙서번호', '결의서번호', '전표번호', '번호'],
};
const SKIP = /^(전월이월|전기이월|월계|누계|합계|소계|총계|이월)$/;
const norm = (s: string) => s.replace(/[\s()/·.]/g, '');

function parseDate(s: string, year: number) {
  const t = s.trim();
  let m = t.match(/^(\d{4})[-./년\s]*(\d{1,2})[-./월\s]*(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{2})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (m) return `20${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[-./월\s]+(\d{1,2})일?$/);           // 월-일만 있으면 고른 연도
  if (m) return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return '';
}

export default function ImportTab({ book, chart, banks, run, reload }: { book: Book; chart: Chart; banks: BankAccount[]; run: Run; reload: () => Promise<void> }) {
  const { me } = useAuth();
  const [text, setText] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());
  const [defBank, setDefBank] = useState('');
  const [defSource, setDefSource] = useState('자부담금');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [keepNo, setKeepNo] = useState(true);
  const [check, setCheck] = useState<{ bank: string; known: boolean; carry: [number, number, number] | null; month: [number, number] | null; read: [number, number] }[]>([]);
  const [busy, setBusy] = useState('');

  /** 세목 찾기: 칸 글자를 잘라 뒤에서부터 세목 → 목 이름과 맞춘다 */
  const findAcct = useMemo(() => {
    const leaves = (side: Side) => chart.walk(side).filter(a => a.level === 4 && a.is_active);
    const moks = (side: Side) => chart.walk(side).filter(a => a.level === 3 && a.is_active);
    return (side: Side, t: string) => {
      const parts = t.split(/[>\-/·,|]+|\s{2,}/).map(x => norm(x)).filter(Boolean);
      for (const p of [...parts.reverse(), norm(t)]) {
        const leaf = leaves(side).find(a => norm(a.name) === p);
        if (leaf) return leaf;
        const mok = moks(side).find(a => norm(a.name) === p);
        if (mok) return chart.kids(side, mok.id).find(k => norm(k.name) === p) ?? chart.kids(side, mok.id)[0];
      }
      // 관·항 이름만 맞고 그 아래 세목이 하나뿐이면 그 세목 (예: 잡수입 → 기타잡수입)
      for (const p of [...parts, norm(t)]) {
        const up = chart.walk(side).find(a => a.level <= 2 && a.is_active && norm(a.name) === p);
        if (!up) continue;
        const under = leaves(side).filter(l => chart.path(l.id).some(a => a.id === up.id));
        if (under.length === 1) return under[0];
      }
      return undefined;
    };
  }, [chart]);

  /** 미리보기에서 세목을 직접 고른 줄: 같은 계정 글자를 쓴 다른 줄도 함께 맞춘다 */
  function pickLeaf(row: Row, id: string) {
    const a = chart.walk(row.side!).find(x => x.id === id);
    if (!a || !rows) return;
    const t = row.acctText;
    setRows(rows.map(r => (r.side === row.side && !r.leaf && r.acctText === t
      ? { ...r, leaf: a.id, mok: a.parent_id ?? '', acctText: chart.path(a.id).map(x => x.name).join(' > '), err: r.err.startsWith('계정') ? '' : r.err }
      : r)));
  }

  async function preview() {
    const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
    if (lines.length < 2) throw new Error('머리줄(일자·적요·금액 …)을 포함해 두 줄 이상 붙여넣으세요.');
    const head = lines[0].split('\t').map(norm);
    const col = (k: string) => head.findIndex(h => H[k].includes(h));
    const c = Object.fromEntries(Object.keys(H).map(k => [k, col(k)])) as Record<string, number>;
    if (c.date < 0) throw new Error(`첫 줄에서 '일자' 칸을 찾지 못했습니다. 첫 줄 칸 이름: ${lines[0].split('\t').join(', ')}`);
    if (c.acct < 0) throw new Error("첫 줄에서 계정 칸(세목·목·계정과목·관항목 중 하나)을 찾지 못했습니다.");
    if (c.amount < 0 && c.inAmt < 0 && c.outAmt < 0) throw new Error("첫 줄에서 금액 칸(금액 또는 수입·지출)을 찾지 못했습니다.");
    const bankByName = (s: string) => { const n = norm(s); return n ? banks.find(b => norm(b.name) === n || (b.account_no && norm(b.account_no) === n)) : undefined; };
    const out: Row[] = [];
    // 기존 프로그램 현금출납부는 통장별로 묶여 있다: '[이월] [통장명]' 줄이 통장 구간을 연다.
    // 날짜는 그날 첫 줄에만 있고, [월계]·[연누계] 줄은 합계라 건너뛴다(대조에만 쓴다).
    type Sec = { bank: string; known: boolean; carry: [number, number, number] | null; month: [number, number] | null; read: [number, number] };
    const secs: Sec[] = [];
    let cur: Sec | null = null; let curBank: BankAccount | undefined; let lastDate = '';
    const nums = (v: string[]) => [c.inAmt, c.outAmt].map(k => (k >= 0 ? parseWon(v[k] ?? '') : 0));
    lines.slice(1).forEach((l, i) => {
      const v = l.split('\t').map(x => x.replace(/^"(.*)"$/, '$1')); const g = (k: string) => (c[k] >= 0 ? (v[k === 'x' ? 0 : c[k]] ?? '').trim() : '');
      const tag = v.map(x => x.trim()).find(x => /^\[.+\]$/.test(x)) ?? '';
      if (tag) {
        const t = tag.slice(1, -1).replace(/\s/g, '');
        const name = v.map(x => x.trim()).find(x => /^\[.+\]$/.test(x) && x !== tag)?.slice(1, -1);
        const bal = c.amount >= 0 ? 0 : parseWon(v[v.length - 1] ?? '');
        if (/이월/.test(t) && name) {
          curBank = bankByName(name);
          const [a1, a2] = nums(v);
          cur = { bank: name, known: !!curBank, carry: [a1, a2, bal], month: null, read: [0, 0] }; secs.push(cur);
        } else if (/월계/.test(t) && cur) { const [a1, a2] = nums(v); cur.month = [a1, a2]; }
        return;
      }
      const summary = g('summary');
      if (SKIP.test(norm(summary)) || SKIP.test(norm(g('date')))) return;
      if (!v.some(x => x.trim())) return;
      let side: Side | null = null; let amount = 0;
      const inA = parseWon(g('inAmt')), outA = parseWon(g('outAmt'));
      if (inA || outA) { side = inA ? 'in' : 'out'; amount = inA || outA; }
      else {
        amount = parseWon(g('amount'));
        const sv = g('side');
        side = /수입|세입|입금/.test(sv) ? 'in' : /지출|세출|출금/.test(sv) ? 'out' : null;
      }
      const date = parseDate(g('date'), year) || lastDate;
      if (date) lastDate = date;
      const oldNo = g('no');
      const m = oldNo.match(/^(\d{6})-(003[01])-(\d{1,4})$/);
      if (m && !side) side = m[2] === '0030' ? 'in' : 'out';
      const seq = m && date && m[1] === date.slice(2).replace(/-/g, '') ? Number(m[3]) : 0;
      const acctText = g('acct');
      const acc = side ? findAcct(side, acctText) : undefined;
      const bank = bankByName(g('bank')) ?? curBank ?? (cur ? undefined : banks.find(b => b.id === defBank));
      if (cur && side) cur.read[side === 'in' ? 0 : 1] += amount;
      const src = (SOURCES as readonly string[]).includes(g('source')) ? g('source') : defSource;
      const err = !date ? '일자를 읽지 못함' : !side ? '수입/지출 구분을 알 수 없음' : !amount ? '금액 없음'
        : !acc ? `계정 '${acctText}'을 이 회계의 세목에서 찾지 못함`
        : !bank ? (cur ? `통장 '${cur.bank}'이 등록되어 있지 않음` : '통장을 정하세요(위에서 기본 통장 선택)') : !summary ? '적요 없음' : '';
      out.push({
        n: i + 2, seq, date, side, amount, mok: acc?.parent_id ?? '', leaf: acc?.id ?? '', acctText: acc ? chart.path(acc.id).map(a => a.name).join(' > ') : acctText,
        summary: summary || '', bank: bank?.id ?? '', party: g('party'), source: src, oldNo, err,
      });
    });
    setCheck(secs.filter(x => x.read[0] || x.read[1] || x.month?.[0] || x.month?.[1]));
    // 이미 들어간 자료(같은 날·구분·금액·적요)는 건너뛴다
    const ok = out.filter(r => r.date && r.side && r.amount);
    if (ok.length) {
      const ds = ok.map(r => r.date).sort();
      const vs = await vouchersBetween(book.id, ds[0], ds[ds.length - 1]);
      const have = new Set(vs.map(v => `${v.entry_date}|${v.side}|${v.amount}|${v.summary}`));
      const nos = new Set(vs.map(v => v.voucher_no));
      for (const r of ok) {
        if (have.has(`${r.date}|${r.side}|${r.amount}|${r.summary}`)) { r.dup = true; r.err = ''; }
        else if (!r.err && keepNo && r.seq && nos.has(r.oldNo)) r.err = `증빙서번호 ${r.oldNo}이(가) 이미 다른 결의서에 쓰였음`;
      }
    }
    setRows(out);
    return `${out.length}줄을 읽었습니다. 가져올 수 있는 줄 ${out.filter(r => !r.err && !r.dup).length}건, 고칠 줄 ${out.filter(r => r.err).length}건, 이미 있는 줄 ${out.filter(r => r.dup).length}건.`;
  }

  async function doImport() {
    const todo = rows!.filter(r => !r.err && !r.dup);
    if (!todo.length) return '가져올 줄이 없습니다.';
    if (!confirm(`${book.name}에 결의서 ${todo.length}건을 만듭니다. 계속할까요?`)) return;
    let done = 0; const fails: string[] = [];
    for (const r of todo) {
      setBusy(`가져오는 중… ${done + 1}/${todo.length}`);
      try {
        await saveVoucher(null, {
          book_id: book.id, side: r.side!, entry_date: r.date, propose_date: r.date, mok_id: r.mok, summary: r.summary.slice(0, 200),
          detail: '', remark: r.oldNo && !(keepNo && r.seq) ? `이전번호 ${r.oldNo}`.slice(0, 200) : '기존 프로그램에서 옮김',
          ...(keepNo && r.seq ? { seq: r.seq } : {}), payer: '', writer: me!.name, document_id: null, pumui: null,
        }, [{ account_id: r.leaf, summary: '', amount: r.amount, bank_account_id: r.bank, counterparty: r.party.slice(0, 100), source: r.source }]);
        r.dup = true; done++;
      } catch (e) { r.err = errMsg(e); fails.push(`${r.n}행: ${errMsg(e)}`); }
    }
    setBusy(''); setRows([...rows!]); await reload();
    return `결의서 ${done}건을 만들었습니다.${fails.length ? ` 실패 ${fails.length}건: ${fails.slice(0, 3).join(' / ')}` : ''} 현금출납부·결산서 합계를 기존 프로그램 출력과 맞춰 보세요.`;
  }

  const good = rows?.filter(r => !r.err && !r.dup).length ?? 0;
  return (
    <div className="import-tab">
      <section className="panel">
        <h2>기존 회계 자료 옮기기</h2>
        <ol className="steps">
          <li><b>계정과목·예산</b>이 기존 프로그램과 같은지 확인합니다. 이름이 같아야 자동으로 짝지어집니다.</li>
          <li><b>통장계좌</b>를 모두 등록합니다. 계좌명을 기존 프로그램과 똑같이 쓰면 통장도 자동으로 짝지어집니다.</li>
          <li>기존 프로그램에서 옮길 기간의 <b>현금출납부(또는 결의서 목록)를 엑셀로 내보냅니다.</b></li>
          <li>엑셀에서 <b>머리줄(일자·적요·금액 …)부터 끝까지 선택해 복사</b>하고 아래 칸에 붙여넣은 뒤 '미리보기'를 누릅니다.</li>
          <li>빨간 줄을 고친 뒤(엑셀에서 고쳐 다시 붙여넣기) '가져오기'를 누릅니다. 같은 자료를 두 번 붙여도 이미 있는 줄은 건너뜁니다.</li>
          <li><b>현금출납부·세입세출결산서의 월 합계를 기존 프로그램 출력과 대조</b>하고, 맞으면 그 달을 마감합니다.</li>
        </ol>
        <p className="muted small">
          알아보는 칸 이름: 일자(등기일) · 구분(수입/지출) 또는 수입·지출 금액 칸 · 금액 · 세목(목·계정과목·관항목) · 적요 · 통장(계좌명) · 거래처 · 재원 · 증빙서번호.
          '전월이월·월계·누계' 줄은 건너뜁니다. 연초 통장 잔액은 '전년도이월금' 같은 수입 세목으로 통장마다 한 줄씩 넣으면 됩니다. '원래 증빙서번호 그대로 쓰기'를 켜 두면 기존 번호를 그대로 쓰고, 끄면 새로 매긴 뒤 예전 번호를 비고에 남깁니다. 기존 프로그램 현금출납부처럼 통장별로 '[이월] [통장명]' 줄이 있으면 통장을 저절로 나누고, 통장마다 월계와 맞는지 대조합니다.
        </p>
        <div className="row gap wrap">
          <label>연도 (일자에 연도가 없을 때)<input type="number" value={year} onChange={e => setYear(Number(e.target.value))} style={{ width: 100 }} /></label>
          <label>기본 통장 (통장 칸이 없을 때)
            <select value={defBank} onChange={e => setDefBank(e.target.value)}><option value="">선택</option>{banks.filter(b => b.is_active).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </label>
          <label className="inline check"><input type="checkbox" checked={keepNo} onChange={e => { setKeepNo(e.target.checked); setRows(null); }} />원래 증빙서번호 그대로 쓰기</label>
          <label>기본 재원<select value={defSource} onChange={e => setDefSource(e.target.value)}>{SOURCES.map(s => <option key={s}>{s}</option>)}</select></label>
        </div>
        <textarea rows={8} className="paste" value={text} onChange={e => { setText(e.target.value); setRows(null); }}
          placeholder={'엑셀에서 복사해 여기에 붙여넣으세요. 예)\n일자\t구분\t세목\t적요\t금액\t통장\t거래처\n2026-01-05\t지출\t사무용품비\t복사용지 구입\t150,000\t복지관_운영비\t○○문구'} />
        <div className="row gap">
          <button className="btn" disabled={!text.trim() || !!busy} onClick={() => run(preview)}>미리보기</button>
          <button className="btn primary" disabled={!good || !!busy} onClick={() => run(doImport)}>{busy || `가져오기${good ? ` (${good}건)` : ''}`}</button>
        </div>
      </section>
      {rows && check.length > 0 && (
        <section className="panel">
          <h2>통장별 대조 (파일의 월계 ↔ 읽은 줄 합계)</h2>
          <table className="grid">
            <thead><tr><th>통장</th><th className="num">파일 이월 잔액</th><th className="num">월계 수입</th><th className="num">읽은 수입</th><th className="num">월계 지출</th><th className="num">읽은 지출</th><th>결과</th></tr></thead>
            <tbody>
              {check.map(x => {
                const same = !x.month || (x.month[0] === x.read[0] && x.month[1] === x.read[1]);
                return (
                  <tr key={x.bank}>
                    <td>{x.bank}{!x.known && <span className="neg"> (등록 안 됨)</span>}</td>
                    <td className="num">{x.carry ? won(x.carry[2]) : ''}</td>
                    <td className="num">{x.month ? won(x.month[0]) : ''}</td><td className="num">{won(x.read[0])}</td>
                    <td className="num">{x.month ? won(x.month[1]) : ''}</td><td className="num">{won(x.read[1])}</td>
                    <td>{same ? '같음' : <span className="neg">다름</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted small">
            '파일 이월 잔액'은 이 기간 전까지 쌓인 잔액입니다. 이 프로그램에 그 이전 결의서가 없으면 현금출납부 잔액이 그만큼 다르게 나오니,
            연초부터(1월~) 한꺼번에 내보내 가져오거나 연초 잔액을 '전년도이월금'으로 먼저 넣으세요.
          </p>
        </section>
      )}
      {rows && (
        <section className="panel">
          <h2>미리보기</h2>
          <div className="table-wrap">
            <table className="grid">
              <thead><tr><th>행</th><th>증빙서번호</th><th>일자</th><th>구분</th><th>세목</th><th>적요</th><th className="num">금액</th><th>통장</th><th>거래처</th><th>상태</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.n} className={r.err ? 'row-err' : r.dup ? 'muted' : ''}>
                    <td>{r.n}</td><td>{r.oldNo}</td><td>{r.date}</td><td>{r.side === 'in' ? '수입' : r.side === 'out' ? '지출' : ''}</td><td>{r.side && !r.leaf && !r.dup ? (
                      <select value="" onChange={e => pickLeaf(r, e.target.value)} title={`'${r.acctText}'에 맞는 세목을 고르세요`}>
                        <option value="">{r.acctText} → 세목 고르기</option>
                        {chart.walk(r.side).filter(a => a.level === 4 && a.is_active).map(a => <option key={a.id} value={a.id}>{chart.path(a.id).slice(1).map(x => x.name).join(' > ')}</option>)}
                      </select>
                    ) : r.acctText}</td>
                    <td>{r.summary}</td><td className="num">{won(r.amount)}</td><td>{banks.find(b => b.id === r.bank)?.name ?? ''}</td><td>{r.party}</td>
                    <td>{r.err ? <span className="neg">{r.err}</span> : r.dup ? '이미 있음' : '가져옴 대상'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
