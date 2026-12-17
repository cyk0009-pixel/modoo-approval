import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { eventsInRange, leaveBalance, leaveInRange, listDocs, myCounts } from '../lib/api';
import type { CalEvent, DocRow, LeaveBalance, LeaveRecord } from '../lib/types';
import { KIND_LABEL } from '../lib/types';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
import Icon from '../components/Icon';
import NewDraftButton from '../components/NewDraft';
import { StatusBadge, StepChips, fmtDay } from '../components/common';

export default function Home() {
  const { me, people } = useAuth();
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [away, setAway] = useState<LeaveRecord[]>([]);
  const [bal, setBal] = useState<LeaveBalance | null>(null);
  const name = new Map(people.map(p => [p.id, p.name]));
  const today = ymd(new Date());
  const nav = useNavigate();
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof myCounts>> | null>(null);
  const [todo, setTodo] = useState<DocRow[]>([]);
  const [mine, setMine] = useState<DocRow[]>([]);
  const [recent, setRecent] = useState<DocRow[]>([]);

  useEffect(() => {
    myCounts().then(setCounts);
    listDocs('todo').then(setTodo);
    listDocs('mine').then(r => setMine(r.filter(d => d.status !== 'draft').slice(0, 6)));
    listDocs('all', { limit: 8 }).then(setRecent);
    const in2w = ymd(new Date(Date.now() + 14 * 864e5));
    eventsInRange(today, in2w).then(e => setEvents(e.slice(0, 6))).catch(() => {});
    leaveInRange(today, today).then(setAway).catch(() => {});
    leaveBalance(new Date().getFullYear()).then(b => setBal(b.find(x => x.user_id === me!.id) ?? null)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const card = (label: string, n: number | undefined, to: string, tone = '') => (
    <Link to={to} className={`stat ${tone}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-num">{n ?? '-'}<small>건</small></span>
    </Link>
  );

  const list = (rows: DocRow[], empty: string) => rows.length === 0 ? <p className="empty">{empty}</p> : (
    <table className="grid">
      <tbody>
        {rows.map(d => (
          <tr key={d.id} onClick={() => nav(`/doc/${d.id}`)} className="clickable">
            <td className="w-kind"><span className={`kind k-${d.series}`}>{KIND_LABEL[d.kind]}</span></td>
            <td className="title-cell">{d.title}</td>
            <td className="w-name nowrap">{d.drafter_name}</td>
            <td className="w-status"><StatusBadge status={d.status} /></td>
            <td className="w-date">{fmtDay(d.completed_at ?? d.submitted_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div className="page">
      <div className="welcome">
        <div><h1>안녕하세요, {me!.name}님 </h1><p className="muted">오늘 처리할 결재를 확인하세요.</p></div>
        <NewDraftButton />
      </div>
      <div className="stats one-row">
        {card('결재 대기', counts?.todo, '/box/todo', counts?.todo ? 'hot' : '')}
        {card('내 상신 진행 중', counts?.progress, '/box/mine?status=in_progress')}
        {card('반려됨', counts?.rejected, '/box/mine?status=rejected', counts?.rejected ? 'warn' : '')}
        {card('임시저장', counts?.drafts, '/box/mine?status=draft')}
        {card('이번 달 완료', counts?.done_month, '/box/mine?status=approved')}
        <Link to="/leave" className="stat"><span className="stat-label">남은 연차</span><span className="stat-num">{bal?.remaining ?? '-'}<small>일</small></span></Link>
      </div>
      {(me!.is_admin || me!.can_account) && (
        <nav className="acct-quick" aria-label="회계 바로가기">
          <span className="acct-quick-label">회계</span>
          {([['/acct', 'pen', '일일결의서'], ['/acct/cashbook', 'wallet', '현금출납부'], ['/acct/settlement', 'chart', '세입세출결산서'],
            ['/acct/ledger', 'book', '총계정원장'], ['/acct/settings?tab=accounts', 'wallet', '예산']] as const).map(([to, icon, label]) => (
            <Link key={to} to={to} className="acct-quick-btn"><Icon name={icon} size={18} />{label}</Link>
          ))}
        </nav>
      )}
      <div className="two-col">
        <section className="panel">
          <div className="panel-head"><h2>다가오는 일정 <small className="muted">2주</small></h2><Link to="/calendar">캘린더</Link></div>
          {events.length === 0 ? <p className="empty">등록된 일정이 없습니다.</p> : (
            <ul className="agenda">
              {events.map(e => (
                <li key={e.id}><span className="agenda-date">{md(e.start_date)}{e.end_date !== e.start_date ? `~${md(e.end_date)}` : ''}</span>
                  <span className="agenda-cat">{e.category}</span> {e.start_time && <b>{e.start_time.slice(0, 5)} </b>}{e.title}</li>
              ))}
            </ul>
          )}
        </section>
        <section className="panel">
          <div className="panel-head"><h2>오늘 휴가</h2><Link to="/calendar">더보기</Link></div>
          {away.length === 0 ? <p className="empty">오늘 휴가인 직원이 없습니다.</p> : (
            <ul className="agenda">{away.map(l => <li key={l.id}><b>{name.get(l.user_id) ?? '?'}</b> <span className="agenda-cat">{l.leave_type}</span> {md(l.start_date)}{l.end_date !== l.start_date ? `~${md(l.end_date)}` : ''}</li>)}</ul>
          )}
        </section>
      </div>
      <div className="two-col">
        <section className="panel">
          <div className="panel-head"><h2>결재할 문서</h2><Link to="/box/todo">더보기</Link></div>
          {list(todo.slice(0, 8), '결재할 문서가 없습니다.')}
        </section>
        <section className="panel">
          <div className="panel-head"><h2>결재 완료 문서 <small className="muted">모든 직원이 볼 수 있습니다</small></h2><Link to="/register">공문 대장</Link></div>
          {list(recent, '완료된 문서가 없습니다.')}
        </section>
      </div>
      <section className="panel">
        <div className="panel-head"><h2>내가 올린 문서</h2><Link to="/box/mine?status=in_progress">더보기</Link></div>
        {list(mine, '상신한 문서가 없습니다.')}
      </section>
    </div>
  );
}
