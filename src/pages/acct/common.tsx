import { useCallback, useEffect, useRef, useState } from 'react';
import { getWorkYear, useWorkYear } from '../../lib/workYear';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../lib/auth';
import { errMsg } from '../../lib/supabase';
import { Chart, getBanks, getBooks, getChart, getLocks, type BankAccount, type Book } from '../../lib/acct';

/** 회계시설(장부): 주소의 ?book= → (?unit= 기관의 시설) → 내 소속 기관의 시설 → 첫 시설 */
export function useBooks() {
  const { me, main } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [err, setErr] = useState('');
  const reload = useCallback(() => getBooks().then(setBooks).catch(e => setErr(errMsg(e))), []);
  useEffect(() => { reload(); }, [reload]);
  // 내 소속 기관의 시설을 맨 앞에 (부설 기관 직원은 그 기관 장부)
  // 소속이 비어 있으면 본 기관 직원
  const myUnit = me!.unit_id ?? main?.id ?? null;
  const mine = (b: Book) => (b.unit_id ?? main?.id ?? null) === myUnit;
  const list = (books ?? []).filter(b => b.is_active || b.id === sp.get('book'))
    .map((b, i) => ({ b, i })).sort((x, y) => Number(mine(y.b)) - Number(mine(x.b)) || x.i - y.i).map(x => x.b);
  const unitParam = sp.get('unit');
  const book = list.find(b => b.id === sp.get('book'))
    ?? (unitParam ? list.find(b => b.unit_id === unitParam) : undefined)
    ?? list[0] ?? null;
  const setBook = (id: string) => {
    const n = new URLSearchParams(sp);
    n.set('book', id); ['unit', 'v', 'bank', 'doc', 'account'].forEach(k => n.delete(k));
    setSp(n);
  };
  return { books: list, book, setBook, loaded: books !== null, err, reload };
}

/** 시설의 계정과목 · 통장계좌 · 마감 */
export function useBookData(bookId: string | undefined) {
  const [chart, setChart] = useState<Chart | null>(null);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [locks, setLocks] = useState<Set<string>>(new Set());
  const [err, setErr] = useState('');
  const reload = useCallback(async () => {
    if (!bookId) return;
    try {
      const [c, b, l] = await Promise.all([getChart(bookId), getBanks(bookId), getLocks(bookId)]);
      setChart(c); setBanks(b); setLocks(l);
    } catch (e) { setErr(errMsg(e)); }
  }, [bookId]);
  useEffect(() => { setChart(null); reload(); }, [reload]);
  return { chart, banks, locks, err, reload, setLocks };
}

/** 회계시설 탭 (복지관 / 후원금 / 주간보호센터 …) */
export function BookTabs({ books, value, onChange }: { books: Book[]; value: string | undefined; onChange: (id: string) => void }) {
  if (books.length < 2) return null;
  return (
    <nav className="svc-tabs no-print">
      {books.map(b => (
        <button key={b.id} className={'svc-tab' + (b.id === value ? ' on' : '')} onClick={() => onChange(b.id)}>{b.name}</button>
      ))}
    </nav>
  );
}

/** 시설이 없거나 계정·통장이 아직 없을 때 안내 */
export function SetupNotice({ book, chart, banks, loaded = true }: { book: Book | null; chart: Chart | null; banks: BankAccount[]; loaded?: boolean }) {
  const { me } = useAuth();
  if (!loaded) return null;
  if (!book) return (
    <div className="notice warn">
      아직 회계시설(장부)이 없습니다. {me!.is_admin ? <Link to="/acct/settings?tab=books">회계 설정 → 회계시설</Link> : '관리자에게 부탁해 회계 설정 → 회계시설'}에서 먼저 만드세요.
    </div>
  );
  if (!chart) return null;
  const noAcc = chart.list.length === 0, noBank = banks.length === 0;
  if (!noAcc && !noBank) return null;
  return (
    <div className="notice warn">
      먼저 <Link to={`/acct/settings?book=${book.id}&tab=${noAcc ? 'accounts' : 'banks'}`}>{noAcc ? '계정과목' : '통장계좌'}</Link>을(를) 정하세요.
      {noAcc && ' 기본 계정과목(관·항·목·세목)은 버튼 하나로 넣을 수 있습니다.'}
    </div>
  );
}

/** 목록 아래 안내 (지금 쓰는 프로그램과 같은 위치·같은 기능) */
export const MenuHint = () => <p className="menu-hint no-print">목록에서 마우스 오른쪽 버튼을 누르면 메뉴(보기·추가·인쇄·엑셀/텍스트/PDF 내보내기)가 나옵니다.</p>;

export const yearOptions = (around = new Date().getFullYear()) => Array.from({ length: 7 }, (_, i) => around + 1 - i);

/** 기간: 월 단위(연도 + 시작월~끝월) 또는 일 단위(시작일~끝일). 한 회계연도 안에서만. */
export interface PeriodState { mode: 'month' | 'day'; year: number; m1: number; m2: number; d1: string; d2: string }
export function initPeriod(fullYear = false): PeriodState {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1, wy = getWorkYear();
  if (wy !== y) return { mode: 'month', year: wy, m1: 1, m2: 12, d1: `${wy}-01-01`, d2: `${wy}-12-31` };   // 지난 연도: 한 해 전체
  return { mode: 'month', year: y, m1: fullYear ? 1 : m, m2: m, d1: `${y}-${String(m).padStart(2, '0')}-01`, d2: ymdLocal(now) };
}
/** 기간 상태: 위쪽 작업 연도를 바꾸면 그 해로 다시 맞춘다 */
export function usePeriod(fullYear = false) {
  const wy = useWorkYear();
  const [p, setP] = useState(() => initPeriod(fullYear));
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } setP(initPeriod(fullYear)); }, [wy]); // eslint-disable-line react-hooks/exhaustive-deps
  return [p, setP] as const;
}
const ymdLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function periodRange(p: PeriodState) {
  if (p.mode === 'month') {
    const a = Math.min(p.m1, p.m2), b = Math.max(p.m1, p.m2);
    return { year: p.year, from: `${p.year}-${String(a).padStart(2, '0')}-01`, to: ymdLocal(new Date(p.year, b, 0)),
      label: a === b ? `${p.year}년 ${a}월` : `${p.year}년 ${a}월 ~ ${b}월` };
  }
  const from = p.d1 <= p.d2 ? p.d1 : p.d2;
  let to = p.d1 <= p.d2 ? p.d2 : p.d1;
  const year = Number(from.slice(0, 4));
  if (to.slice(0, 4) !== from.slice(0, 4)) to = `${year}-12-31`;
  return { year, from, to, label: `${from.replace(/-/g, '.')} ~ ${to.replace(/-/g, '.')}` };
}
export function PeriodPicker({ value: p, onChange }: { value: PeriodState; onChange: (p: PeriodState) => void }) {
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  return (
    <div className="period">
      <div className="seg">
        <button className={p.mode === 'month' ? 'on' : ''} onClick={() => onChange({ ...p, mode: 'month' })}>월</button>
        <button className={p.mode === 'day' ? 'on' : ''} onClick={() => onChange({ ...p, mode: 'day' })}>일</button>
      </div>
      {p.mode === 'month' ? (
        <>
          <select value={p.year} onChange={e => onChange({ ...p, year: Number(e.target.value) })}>{yearOptions().map(y => <option key={y} value={y}>{y}년</option>)}</select>
          <select value={p.m1} onChange={e => onChange({ ...p, m1: Number(e.target.value) })}>{months.map(m => <option key={m} value={m}>{m}월</option>)}</select>
          <span className="muted">~</span>
          <select value={p.m2} onChange={e => onChange({ ...p, m2: Number(e.target.value) })}>{months.map(m => <option key={m} value={m}>{m}월</option>)}</select>
        </>
      ) : (
        <>
          <input type="date" value={p.d1} onChange={e => e.target.value && onChange({ ...p, d1: e.target.value })} />
          <span className="muted">~</span>
          <input type="date" value={p.d2} onChange={e => e.target.value && onChange({ ...p, d2: e.target.value })} />
        </>
      )}
    </div>
  );
}

/** 회계 문서(결의서·품의서·장부)에 찍는 기관명: 시설에 따로 정한 이름, 없으면 본회 이름 (부설은 따로 표시하지 않음) */
export function useOrgName(book: { org_name: string; name: string } | null | undefined) {
  const { main } = useAuth();
  return book?.org_name || main?.name || book?.name || '';
}
