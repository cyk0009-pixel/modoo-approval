import { useEffect, useState } from 'react';
import { toast, working } from '../../components/Toast';
import { useYearState } from '../../lib/workYear';
import { useSearchParams } from 'react-router';
import { useAuth } from '../../lib/auth';
import { errMsg } from '../../lib/supabase';
import {
  LEVEL_NAME, SIDE_NAME, SOURCES, VERSION_NAME, addTransfer, budgetMap, budgetVersions, carryOver, deleteAccount, deleteBank,
  deleteTransfer, getBudgets, parseWon, saveAccount, saveBank, saveBook, saveBudget, seedChart, setLock, transfersBetween, won, ymd,
  type Account, type BankAccount, type Book, type Budget, type Chart, type Side, type Transfer,
} from '../../lib/acct';
import { PageHead } from '../../components/common';
import Icon from '../../components/Icon';
import { BookTabs, useBookData, useBooks, yearOptions } from './common';
import ImportTab from './Import';

type Tab = 'accounts' | 'banks' | 'close' | 'books' | 'import';
const TABS: [Tab, string][] = [['accounts', '계정과목·예산'], ['banks', '통장계좌·이체'], ['close', '마감·이월'], ['books', '회계시설·결재란'], ['import', '기존 자료 가져오기']];

export default function Setup() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'accounts';
  const { books, book, setBook, err: bookErr, reload: reloadBooks } = useBooks();
  const data = useBookData(book?.id);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const setTab = (t: Tab) => { const n = new URLSearchParams(sp); n.set('tab', t); setSp(n, { replace: true }); setMsg(null); };
  const run = async (fn: () => Promise<string | void>) => {
    setMsg(null);
    try { const t = await working(fn()); if (t) { setMsg({ ok: true, text: t }); toast(t); } } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
  };

  return (
    <div className="page wide acct">
      <PageHead title="회계 설정" sub="계정과목과 예산, 통장계좌, 월 마감과 이월, 회계시설과 결재란을 정합니다." />
      {tab !== 'books' && <BookTabs books={books} value={book?.id} onChange={setBook} />}
      <div className="tabs setup-tabs">
        {TABS.map(([t, l]) => <button key={t} className={'tab' + (tab === t ? ' on' : '')} onClick={() => setTab(t)}>{l}</button>)}
      </div>
      {(bookErr || data.err) && <div className="error">{bookErr || data.err}</div>}
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
      {tab === 'books' ? <BooksTab books={books} run={run} reload={reloadBooks} />
        : !book ? <div className="notice warn">회계시설이 없습니다. '회계시설·결재란'에서 먼저 만드세요.</div>
        : !data.chart ? <p className="empty">불러오는 중…</p>
        : tab === 'accounts' ? <AccountsTab book={book} chart={data.chart} run={run} reload={data.reload} />
        : tab === 'import' ? <ImportTab book={book} chart={data.chart} banks={data.banks} run={run} reload={data.reload} />
        : tab === 'banks' ? <BanksTab book={book} banks={data.banks} run={run} reload={data.reload} />
        : <CloseTab book={book} locks={data.locks} run={run} reload={data.reload} />}
    </div>
  );
}

type Run = (fn: () => Promise<string | void>) => Promise<void>;

// ── 계정과목 · 예산 ───────────────────────────────────────────────
function AccountsTab({ book, chart, run, reload }: { book: Book; chart: Chart; run: Run; reload: () => Promise<void> }) {
  const [side, setSide] = useState<Side>('out');
  const [year, setYear] = useYearState();
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [version, setVersion] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ parent: string | null; level: number; name: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const loadBudgets = () => getBudgets(chart, year).then(b => { setBudgets(b); setVersion(v => (budgetVersions(b).includes(v) ? v : Math.max(...budgetVersions(b)))); });
  useEffect(() => { loadBudgets().catch(() => {}); }, [chart, year]); // eslint-disable-line react-hooks/exhaustive-deps

  const versions = budgetVersions(budgets);
  const eff = budgetMap(budgets, version);
  const sumUnder = (a: Account): number => a.level === 4 ? eff.get(a.id)?.amount ?? 0 : chart.kids(a.side, a.id).reduce((s, k) => s + sumUnder(k), 0);
  const rows = chart.walk(side);
  const selAcc = sel ? chart.byId.get(sel) : undefined;
  const total = chart.kids(side, null).reduce((s, a) => s + sumUnder(a), 0);

  const addVersion = () => run(async () => {
    const next = Math.max(...versions) + 1;
    if (!confirm(`${year}년 ${VERSION_NAME(next)}을 만들까요? 지금 ${VERSION_NAME(version)} 금액을 그대로 옮겨 두고, 바뀐 세목만 고치면 됩니다.`)) return;
    for (const b of eff.values()) await saveBudget({ account_id: b.account_id, year, version: next, amounts: b.amounts, basis: b.basis });
    await loadBudgets(); setVersion(next);
    return `${VERSION_NAME(next)}을 만들었습니다.`;
  });

  return (
    <>
      <div className="filters">
        <div className="seg">{(['in', 'out'] as const).map(s => <button key={s} className={side === s ? 'on' : ''} onClick={() => { setSide(s); setSel(null); }}>{SIDE_NAME[s]}</button>)}</div>
        <label className="inline">예산 연도<select value={year} onChange={e => setYear(Number(e.target.value))}>{yearOptions().map(y => <option key={y} value={y}>{y}년</option>)}</select></label>
        <label className="inline">차수<select value={version} onChange={e => setVersion(Number(e.target.value))}>{versions.map(v => <option key={v} value={v}>{VERSION_NAME(v)}</option>)}</select></label>
        <button className="btn small" onClick={addVersion}><Icon name="plus" size={14} />추경 만들기</button>
        <span className="grow" />
        <button className="btn small" onClick={() => run(async () => { const n = await seedChart(book.id); await reload(); return n ? `기본 계정과목 ${n}개를 넣었습니다.` : '이미 기본 계정과목이 모두 있습니다.'; })}>
          기본 계정과목 넣기</button>
      </div>
      <div className="acct-body">
        <section className="panel flush">
          <table className="grid ledger-grid tree-grid acc-tree">
            <thead><tr><th>계정 ({SIDE_NAME[side]})</th><th className="num">{year}년 {VERSION_NAME(version)}</th><th className="w-tools" /></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={3} className="empty">계정이 없습니다. '기본 계정과목 넣기'를 누르거나 아래에서 관을 추가하세요.</td></tr>}
              {rows.map(a => (
                <tr key={a.id} className={`node lv${a.level}` + (a.is_active ? '' : ' inactive') + (sel === a.id ? ' selected' : '') + (a.level === 4 ? ' clickable' : '')}
                  onClick={() => a.level === 4 && setSel(a.id)}>
                  <td>
                    <span className="lv-tag">{LEVEL_NAME[a.level]}</span>
                    {renaming?.id === a.id ? (
                      <form className="inline-form" onSubmit={e => { e.preventDefault(); run(async () => { await saveAccount({ id: a.id, name: renaming.name, sort_order: a.sort_order, is_active: a.is_active }); setRenaming(null); await reload(); }); }}>
                        <input autoFocus value={renaming.name} onChange={e => setRenaming({ ...renaming, name: e.target.value })} onClick={e => e.stopPropagation()} />
                        <button className="btn small">저장</button><button type="button" className="btn small ghost" onClick={() => setRenaming(null)}>취소</button>
                      </form>
                    ) : <>{a.name}{!a.is_active && <small className="muted"> (사용 안 함)</small>}</>}
                  </td>
                  <td className="num">{won(sumUnder(a)) || <span className="muted">0</span>}</td>
                  <td className="w-tools" onClick={e => e.stopPropagation()}>
                    {a.level < 4 && <button className="btn small ghost" title={`${LEVEL_NAME[a.level + 1]} 추가`} onClick={() => setAdding({ parent: a.id, level: a.level + 1, name: '' })}><Icon name="plus" size={14} /></button>}
                    <button className="btn small ghost" title="이름 바꾸기" onClick={() => setRenaming({ id: a.id, name: a.name })}><Icon name="pen" size={14} /></button>
                    <button className="btn small ghost" title={a.is_active ? '사용 안 함' : '다시 사용'} onClick={() => run(async () => { await saveAccount({ id: a.id, name: a.name, sort_order: a.sort_order, is_active: !a.is_active }); await reload(); })}>
                      {a.is_active ? '끄기' : '켜기'}</button>
                    <button className="btn small ghost" title="지우기" onClick={() => confirm(`'${a.name}'을(를) 지울까요?`) && run(async () => { await deleteAccount(a.id); await reload(); })}><Icon name="x" size={14} /></button>
                  </td>
                </tr>
              ))}
              {adding && (
                <tr className="new-row"><td colSpan={3}>
                  <form className="inline-form" onSubmit={e => { e.preventDefault(); run(async () => {
                    const kids = chart.kids(side, adding.parent);
                    await saveAccount({ book_id: book.id, side, level: adding.level, parent_id: adding.parent, name: adding.name, sort_order: (kids.at(-1)?.sort_order ?? 0) + 10 });
                    setAdding(null); await reload();
                  }); }}>
                    <span className="lv-tag">{LEVEL_NAME[adding.level]}</span>
                    {adding.parent && <span className="muted">{chart.path(adding.parent).map(x => x.name).join(' › ')} › </span>}
                    <input autoFocus placeholder={`새 ${LEVEL_NAME[adding.level]} 이름`} value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} />
                    <button className="btn small primary">추가</button><button type="button" className="btn small ghost" onClick={() => setAdding(null)}>취소</button>
                  </form>
                </td></tr>
              )}
            </tbody>
            <tfoot><tr><td><button className="btn small ghost" onClick={() => setAdding({ parent: null, level: 1, name: '' })}><Icon name="plus" size={14} />관 추가</button> <span className="muted">{SIDE_NAME[side]} 합계</span></td>
              <td className="num">{won(total)}</td><td /></tr></tfoot>
          </table>
        </section>
        <aside className="panel entry-form">
          {selAcc ? <BudgetForm key={`${selAcc.id}-${year}-${version}`} acc={selAcc} chart={chart} year={year} version={version}
            current={eff.get(selAcc.id)} own={budgets.find(b => b.account_id === selAcc.id && b.version === version)}
            onSaved={() => loadBudgets()} run={run} /> : (
            <>
              <h2>세목 예산</h2>
              <p className="muted">왼쪽 목록에서 세목을 누르면 재원별 예산과 산출근거를 넣을 수 있습니다. 관·항·목 금액은 아래 세목을 더한 값입니다.</p>
              <p className="muted small">계정 위치(관·항·목)는 바꿀 수 없습니다. 쓰지 않는 계정은 '끄기'로 숨기세요. 이미 결의서에 쓴 계정은 지울 수 없습니다.</p>
            </>
          )}
        </aside>
      </div>
    </>
  );
}

function BudgetForm({ acc, chart, year, version, current, own, onSaved, run }: {
  acc: Account; chart: Chart; year: number; version: number; current?: Budget; own?: Budget; onSaved: () => Promise<void>; run: Run;
}) {
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(SOURCES.map(s => [s, current?.amounts[s] ? won(current.amounts[s]) : ''])));
  const [basis, setBasis] = useState(current?.basis ?? '');
  const sum = SOURCES.reduce((a, s) => a + parseWon(amounts[s] ?? ''), 0);
  return (
    <>
      <h2>{acc.name} <small className="muted">{year}년 {VERSION_NAME(version)}</small></h2>
      <p className="muted small">{chart.path(acc.id).slice(0, 3).map(a => a.name).join(' › ')}</p>
      {!own && current && <p className="notice warn small">{VERSION_NAME(current.version)} 금액을 보여 줍니다. 저장하면 {VERSION_NAME(version)} 금액이 됩니다.</p>}
      <div className="src-grid">
        {SOURCES.map(s => (
          <label key={s}>{s}<input className="amount" inputMode="numeric" value={amounts[s] ?? ''} placeholder="0"
            onChange={e => { const n = parseWon(e.target.value); setAmounts({ ...amounts, [s]: n ? won(n) : '' }); }} /></label>
        ))}
      </div>
      <div className="amount-ko">예산 합계 {won(sum)}원</div>
      <label>산출근거<textarea rows={4} value={basis} onChange={e => setBasis(e.target.value)} placeholder="예: 월 40,000원 × 12개월" /></label>
      <div className="side-actions">
        <button className="btn primary" onClick={() => run(async () => {
          await saveBudget({ account_id: acc.id, year, version, basis, amounts: Object.fromEntries(SOURCES.map(s => [s, parseWon(amounts[s] ?? '')])) });
          await onSaved();
          return `${acc.name} ${year}년 ${VERSION_NAME(version)} ${won(sum)}원을 저장했습니다.`;
        })}>예산 저장</button>
      </div>
    </>
  );
}

// ── 통장계좌 · 이체 ──────────────────────────────────────────────
const blankBank = (book: string): Partial<BankAccount> => ({ book_id: book, name: '', bank: '', deposit_kind: '보통예금', account_no: '', holder: '', branch: '', opened_on: null, sort_order: 0, is_active: true });

function BanksTab({ book, banks, run, reload }: { book: Book; banks: BankAccount[]; run: Run; reload: () => Promise<void> }) {
  const [form, setForm] = useState<Partial<BankAccount>>(() => blankBank(book.id));
  const [year, setYear] = useYearState();
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [tf, setTf] = useState({ entry_date: ymd(new Date()), from_id: '', to_id: '', amountText: '', summary: '' });
  const loadT = () => transfersBetween(book.id, `${year}-01-01`, `${year}-12-31`).then(setTransfers);
  useEffect(() => { loadT().catch(() => {}); }, [book.id, year]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (id: string) => banks.find(b => b.id === id)?.name ?? '';
  const f = (k: keyof BankAccount) => ({ value: (form[k] as string) ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value }) });

  return (
    <div className="acct-body">
      <div>
        <section className="panel flush">
          <div className="panel-head pad"><h2>통장계좌</h2></div>
          <table className="grid ledger-grid">
            <thead><tr><th>계좌명</th><th>은행 · 예금</th><th>계좌번호</th><th>예금주</th><th>개설일</th><th /></tr></thead>
            <tbody>
              {banks.length === 0 && <tr><td colSpan={6} className="empty">통장계좌가 없습니다. 오른쪽에서 추가하세요.</td></tr>}
              {banks.map(b => (
                <tr key={b.id} className={'clickable' + (b.is_active ? '' : ' inactive') + (form.id === b.id ? ' selected' : '')} onClick={() => setForm(b)}>
                  <td className="strong">{b.name}</td><td>{[b.bank, b.deposit_kind].filter(Boolean).join(' · ')}</td><td>{b.account_no}</td><td>{b.holder}</td>
                  <td className="muted">{b.opened_on ?? ''}</td><td className="muted small">{b.is_active ? '' : '사용 안 함'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="panel">
          <div className="panel-head"><h2>통장계좌간 이체</h2>
            <select className="w-auto" value={year} onChange={e => setYear(Number(e.target.value))}>{yearOptions().map(y => <option key={y} value={y}>{y}년</option>)}</select></div>
          <p className="muted small">한 시설 안의 통장끼리 돈을 옮긴 것입니다. 수입·지출 결산에는 들어가지 않고 현금출납부의 통장 잔액에만 반영됩니다.</p>
          <form className="tf-form" onSubmit={e => { e.preventDefault(); run(async () => {
            const amount = parseWon(tf.amountText);
            if (!tf.from_id || !tf.to_id) throw new Error('보내는 계좌와 받는 계좌를 고르세요');
            if (!(amount > 0)) throw new Error('금액을 넣으세요');
            await addTransfer({ book_id: book.id, entry_date: tf.entry_date, from_id: tf.from_id, to_id: tf.to_id, amount, summary: tf.summary.trim() || '계좌간 이체' });
            setTf({ ...tf, amountText: '', summary: '' }); await loadT();
            return '이체를 기록했습니다.';
          }); }}>
            <input type="date" value={tf.entry_date} onChange={e => setTf({ ...tf, entry_date: e.target.value })} />
            <select value={tf.from_id} onChange={e => setTf({ ...tf, from_id: e.target.value })}><option value="">보내는 계좌</option>{banks.filter(b => b.is_active).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            <span className="muted">→</span>
            <select value={tf.to_id} onChange={e => setTf({ ...tf, to_id: e.target.value })}><option value="">받는 계좌</option>{banks.filter(b => b.is_active && b.id !== tf.from_id).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            <input className="amount" inputMode="numeric" placeholder="금액" value={tf.amountText} onChange={e => { const n = parseWon(e.target.value); setTf({ ...tf, amountText: n ? won(n) : '' }); }} />
            <input placeholder="적요" value={tf.summary} onChange={e => setTf({ ...tf, summary: e.target.value })} />
            <button className="btn primary">이체 기록</button>
          </form>
          <table className="grid ledger-grid">
            <thead><tr><th className="w-date">날짜</th><th>보낸 계좌 → 받은 계좌</th><th>적요</th><th className="num">금액</th><th /></tr></thead>
            <tbody>
              {transfers.length === 0 && <tr><td colSpan={5} className="empty">{year}년 이체 기록이 없습니다.</td></tr>}
              {transfers.map(t => (
                <tr key={t.id}><td className="w-date">{t.entry_date.slice(5).replace('-', '.')}</td><td>{name(t.from_id)} → {name(t.to_id)}</td><td>{t.summary}</td><td className="num">{won(t.amount)}</td>
                  <td><button className="btn small ghost" aria-label="지우기" onClick={() => confirm('이 이체 기록을 지울까요?') && run(async () => { await deleteTransfer(t.id); await loadT(); return '지웠습니다.'; })}><Icon name="x" size={14} /></button></td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <aside className="panel entry-form">
        <div className="panel-head"><h2>{form.id ? '계좌 고치기' : '계좌 추가'}</h2>
          {form.id && <button className="btn small ghost" onClick={() => setForm(blankBank(book.id))}><Icon name="plus" size={14} />새로</button>}</div>
        <label>계좌명 <small className="muted">(예: 복지관_운영비)</small><input {...f('name')} /></label>
        <div className="row gap"><label>은행명<input {...f('bank')} /></label><label>예금명<input {...f('deposit_kind')} /></label></div>
        <label>계좌번호<input {...f('account_no')} /></label>
        <div className="row gap"><label>예금주<input {...f('holder')} /></label><label>개설지점<input {...f('branch')} /></label></div>
        <div className="row gap">
          <label>개설일<input type="date" value={form.opened_on ?? ''} onChange={e => setForm({ ...form, opened_on: e.target.value || null })} /></label>
          <label>순서<input type="number" value={form.sort_order ?? 0} onChange={e => setForm({ ...form, sort_order: Number(e.target.value) })} /></label>
        </div>
        <label className="inline check"><input type="checkbox" checked={form.is_active ?? true} onChange={e => setForm({ ...form, is_active: e.target.checked })} />사용</label>
        <div className="side-actions">
          {form.id && <button className="btn danger" onClick={() => confirm(`'${form.name}' 계좌를 지울까요?`) && run(async () => { await deleteBank(form.id!); setForm(blankBank(book.id)); await reload(); return '지웠습니다.'; })}>지우기</button>}
          <button className="btn primary" onClick={() => run(async () => {
            if (!form.name?.trim()) throw new Error('계좌명을 넣으세요');
            const saved = await saveBank(form); setForm(saved); await reload();
            return `${saved.name} 계좌를 저장했습니다.`;
          })}>저장</button>
        </div>
      </aside>
    </div>
  );
}

// ── 월 마감 · 이월 ───────────────────────────────────────────────
function CloseTab({ book, locks, run, reload }: { book: Book; locks: Set<string>; run: Run; reload: () => Promise<void> }) {
  const [year, setYear] = useYearState();
  return (
    <div className="acct-body one">
      <section className="panel">
        <div className="panel-head"><h2>월 마감</h2>
          <select className="w-auto" value={year} onChange={e => setYear(Number(e.target.value))}>{yearOptions().map(y => <option key={y} value={y}>{y}년</option>)}</select></div>
        <p className="muted small">마감한 달은 결의서·전표·이체를 넣거나 고칠 수 없습니다. 고쳐야 하면 마감을 풀고 고친 뒤 다시 마감하세요.</p>
        <div className="month-locks">
          {Array.from({ length: 12 }, (_, i) => {
            const ym = `${year}-${String(i + 1).padStart(2, '0')}`, on = locks.has(ym);
            return (
              <button key={ym} className={'lock-cell' + (on ? ' on' : '')} onClick={() => run(async () => {
                if (!on && !confirm(`${year}년 ${i + 1}월을 마감할까요?`)) return;
                await setLock(book.id, ym, !on); await reload();
                return on ? `${i + 1}월 마감을 풀었습니다.` : `${i + 1}월을 마감했습니다.`;
              })}>
                <b>{i + 1}월</b><span>{on ? <><Icon name="lock" size={13} />마감</> : '열림'}</span>
              </button>
            );
          })}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head"><h2>전년도 이월금</h2></div>
        <p className="muted">{year - 1}년 말 통장계좌별 잔액을 {year}년 1월 1일 '전년도 이월금({year - 1}년)' 수입결의서로 넣습니다. 이미 넣은 계좌는 건너뜁니다.</p>
        <p className="muted small">세입 계정에 이름에 '이월금'이 들어간 세목이 있어야 합니다 (기본 계정과목: 이월금 › 이월금 › 이월금 › 전년도 이월금).</p>
        <button className="btn primary" onClick={() => run(async () => {
          if (!confirm(`${year}년 1월 1일 이월금 수입결의서를 만들까요?`)) return;
          const n = await carryOver(book.id, year);
          return n ? `이월금 수입결의서 ${n}장을 만들었습니다. 일일결의서 ${year}년 1월 1일에서 볼 수 있습니다.` : '새로 넣을 이월금이 없습니다 (잔액이 0이거나 이미 넣었습니다).';
        })}>{year}년 이월금 만들기</button>
      </section>
    </div>
  );
}

// ── 회계시설 · 결재란 (관리자) ────────────────────────────────────
function BooksTab({ books, run, reload }: { books: Book[]; run: Run; reload: () => Promise<unknown> }) {
  const { me, units, people } = useAuth();
  const blank: Partial<Book> = { code: '', name: '', unit_id: null, org_name: '', approval_titles: ['담당', '팀장', '사무국장', '관장'], sort_order: books.length, is_active: true, approval_people: [] };
  // 결의서 화면의 '결재란 고치기'로 오면 그 시설을 바로 연다
  const [form, setForm] = useState<Partial<Book>>(() => books.find(b => b.id === new URLSearchParams(location.search).get('book')) ?? blank);
  useEffect(() => {
    const want = new URLSearchParams(location.search).get('book');
    if (want && !form.id) { const b = books.find(x => x.id === want); if (b) setForm(b); }
  }, [books]); // eslint-disable-line react-hooks/exhaustive-deps
  const admin = me!.is_admin;
  const titles = form.approval_titles ?? [];
  const who = form.approval_people ?? [];
  const active = people.filter(p => p.is_active);
  const nameOf = (id?: string | null) => people.find(p => p.id === id)?.name ?? '';
  // 칸 제목과 결재자를 함께 움직인다 (who[i-1] = titles[i] 칸의 결재자)
  const setCols = (t: string[], w: (string | null)[]) => setForm({ ...form, approval_titles: t, approval_people: w.slice(0, Math.max(t.length - 1, 0)) });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d; if (i < 1 || j < 1 || j >= titles.length) return;
    const t = [...titles]; [t[i], t[j]] = [t[j], t[i]];
    const w = titles.slice(1).map((_, k) => who[k] ?? null); [w[i - 1], w[j - 1]] = [w[j - 1], w[i - 1]];
    setCols(t, w);
  };
  const personSelect = (value: string | null | undefined, onChange: (id: string | null) => void, empty: string) => (
    <select value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
      <option value="">{empty}</option>
      {active.map(p => <option key={p.id} value={p.id}>{p.name} ({p.position || '직위 없음'})</option>)}
    </select>
  );
  return (
    <div className="acct-body">
      <section className="panel flush">
        <div className="panel-head pad"><h2>회계시설</h2>
          {admin && books.length === 0 && <button className="btn small" onClick={() => run(async () => {
            let i = 0;
            for (const u of units.filter(x => x.is_active)) await saveBook({ code: String(++i).padStart(3, '0'), name: u.name, unit_id: u.id, sort_order: i });
            await reload(); return '기관마다 회계시설을 만들었습니다. 특별회계 등은 오른쪽에서 더 추가하세요.';
          })}>기관마다 만들기</button>}
        </div>
        <table className="grid ledger-grid">
          <thead><tr><th>코드</th><th>시설명</th><th>관련 기관</th><th>결재란</th><th /></tr></thead>
          <tbody>
            {books.length === 0 && <tr><td colSpan={5} className="empty">회계시설이 없습니다.</td></tr>}
            {books.map(b => (
              <tr key={b.id} className={'clickable' + (b.is_active ? '' : ' inactive') + (form.id === b.id ? ' selected' : '')} onClick={() => setForm(b)}>
                <td>{b.code}</td><td className="strong">{b.name}</td><td>{units.find(u => u.id === b.unit_id)?.name ?? ''}</td>
                <td className="muted small">{b.approval_titles.map((t, i) => i === 0 ? `${t}${b.clerk_id ? ` ${nameOf(b.clerk_id)}` : ''}` : `${t}${b.approval_people?.[i - 1] ? ` ${nameOf(b.approval_people[i - 1])}` : ''}`).join(' → ')}
                  {b.payer_id && <><br />지출원 {nameOf(b.payer_id)}</>}</td><td className="muted small">{b.is_active ? '' : '사용 안 함'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small pad">회계시설은 따로 장부를 두는 단위입니다 (예: 복지관, 복지관 후원금, 주간보호센터). 시설마다 계정과목·통장·결의서 번호가 따로 갑니다.</p>
      </section>
      <aside className="panel entry-form">
        <div className="panel-head"><h2>{form.id ? '회계시설 고치기' : '회계시설 추가'}</h2>
          {form.id && admin && <button className="btn small ghost" onClick={() => setForm(blank)}><Icon name="plus" size={14} />새로</button>}</div>
        {!admin && <p className="notice warn small">회계시설과 결재란은 관리자만 바꿀 수 있습니다.</p>}
        <fieldset disabled={!admin} className="plain">
          <div className="row gap">
            <label style={{ maxWidth: 90 }}>코드<input value={form.code ?? ''} onChange={e => setForm({ ...form, code: e.target.value })} placeholder="001" /></label>
            <label>시설명<input value={form.name ?? ''} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          </div>
          <label>관련 기관 <small className="muted">(결재 문서의 '회계에 기록'이 이 시설로 갑니다)</small>
            <select value={form.unit_id ?? ''} onChange={e => setForm({ ...form, unit_id: e.target.value || null })}>
              <option value="">없음</option>{units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label>문서에 찍는 기관명 <small className="muted">(비우면 본회 이름. 결의서 시설명·품의서·장부 인쇄)</small><input value={form.org_name ?? ''} onChange={e => setForm({ ...form, org_name: e.target.value })} /></label>
          <label>결의서 결재란 <small className="muted">(결의서·품의서 위 도장 칸, 2~6칸. 조직이 바뀌면 칸을 더하거나 빼세요)</small></label>
          <ol className="col-list">
            {titles.map((t, i) => (
              <li key={i} className="col-item">
                <span className="step">{i + 1}</span>
                <input value={t} aria-label={`${i + 1}번째 칸 직위`} placeholder="직위 (예: 과장)"
                  onChange={e => setCols(titles.map((x, j) => (j === i ? e.target.value : x)), titles.slice(1).map((_, k) => who[k] ?? null))} />
                {i === 0
                  ? personSelect(form.clerk_id, id => setForm({ ...form, clerk_id: id }), '회계담당자 (쓰는 사람)')
                  : personSelect(who[i - 1], id => setCols(titles, titles.slice(1).map((_, k) => (k === i - 1 ? id : who[k] ?? null))), '직위가 같은 직원 자동')}
                <span className="col-act">
                  {i > 0 && <>
                    <button type="button" className="btn small ghost" disabled={i <= 1} aria-label="앞으로" onClick={() => move(i, -1)}><Icon name="chevron" size={13} className="up" /></button>
                    <button type="button" className="btn small ghost" disabled={i >= titles.length - 1} aria-label="뒤로" onClick={() => move(i, 1)}><Icon name="chevron" size={13} className="down" /></button>
                    <button type="button" className="btn small ghost" disabled={titles.length <= 2} aria-label="칸 빼기"
                      onClick={() => setCols(titles.filter((_, j) => j !== i), titles.slice(1).map((_, k) => who[k] ?? null).filter((_, k) => k !== i - 1))}><Icon name="x" size={13} /></button>
                  </>}
                </span>
              </li>
            ))}
          </ol>
          <button type="button" className="btn small" disabled={titles.length >= 6}
            onClick={() => setCols([...titles, ''], [...titles.slice(1).map((_, k) => who[k] ?? null), null])}><Icon name="plus" size={14} />결재 칸 추가</button>
          <p className="muted small">첫 칸은 결의서를 쓰는 사람(회계담당자) 칸입니다. 그다음 칸부터 차례대로 결재를 받습니다. 결재자를 비워 두면 칸 직위와 직위가 같은 직원을 찾아 넣습니다.</p>
          <label>지출원 <small className="muted">(결의서 '지출원' 칸에 처음 들어갈 사람)</small>
            {personSelect(form.payer_id, id => setForm({ ...form, payer_id: id }), '정하지 않음 (쓰는 사람 이름)')}
          </label>
          <div className="row gap">
            <label>순서<input type="number" value={form.sort_order ?? 0} onChange={e => setForm({ ...form, sort_order: Number(e.target.value) })} /></label>
            <label className="inline check"><input type="checkbox" checked={form.is_active ?? true} onChange={e => setForm({ ...form, is_active: e.target.checked })} />사용</label>
          </div>
          <div className="side-actions">
            <button className="btn primary" onClick={() => run(async () => {
              if (!form.name?.trim()) throw new Error('시설명을 넣으세요');
              if (titles.some(x => !x.trim())) throw new Error('직위가 빈 결재 칸이 있습니다. 직위를 넣거나 칸을 빼세요');
              const t = titles.map(x => x.trim());
              if (t.length < 2) throw new Error('결재란은 2칸 이상이어야 합니다');
              const w = t.slice(1).map((_, k) => who[k] ?? null);
              const ids = w.filter(Boolean);
              if (new Set(ids).size !== ids.length) throw new Error('같은 사람을 두 칸에 넣을 수 없습니다');
              const saved = await saveBook({ ...form, approval_titles: t, approval_people: w }); setForm(saved); await reload();
              return `${saved.name}을(를) 저장했습니다.`;
            })}>저장</button>
          </div>
        </fieldset>
      </aside>
    </div>
  );
}
