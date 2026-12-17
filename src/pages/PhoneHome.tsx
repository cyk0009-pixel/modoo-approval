import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { listDocs, myCounts } from '../lib/api';
import type { DocRow } from '../lib/types';
import { KIND_LABEL } from '../lib/types';
import Icon from '../components/Icon';
import NewDraftButton from '../components/NewDraft';
import { StatusBadge, fmtDay } from '../components/common';
import { StepProgress, stepSummary } from '../components/StepProgress';

/**
 * 스마트폰 첫 화면: 기안보다 '결재하기'와 '진행 상황 보기'가 중심.
 * 글자·단추를 크게 하고, 결재할 문서를 맨 위에 카드로 보여 준다.
 */
export default function PhoneHome() {
  const { me } = useAuth();
  const nav = useNavigate();
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof myCounts>> | null>(null);
  const [todo, setTodo] = useState<DocRow[] | null>(null);
  const [mine, setMine] = useState<DocRow[]>([]);

  useEffect(() => {
    myCounts().then(setCounts).catch(() => {});
    listDocs('todo').then(setTodo).catch(() => setTodo([]));
    listDocs('mine').then(r => setMine(r.filter(d => d.status === 'in_progress' || d.status === 'rejected').slice(0, 5))).catch(() => {});
  }, []);

  return (
    <div className="page phone-home">
      <h1 className="ph-hello">{me!.name}님, 안녕하세요</h1>
      <div className="ph-new">
        <NewDraftButton block />
        {(me!.is_admin || me!.can_account) && (
          <button className="btn acct-new block compose-btn" onClick={() => nav('/acct?new=out')}><Icon name="wallet" />결의서 작성</button>
        )}
      </div>

      <section className={'ph-todo' + (todo?.length ? ' hot' : '')}>
        <div className="ph-todo-head">
          <span>결재할 문서</span>
          <b>{todo?.length ?? '-'}<small>건</small></b>
        </div>
        {todo && todo.length === 0 && <p className="ph-empty">지금 결재할 문서가 없습니다.</p>}
        {todo?.slice(0, 10).map(d => (
          <article key={d.id} className="ph-card" onClick={() => nav(`/doc/${d.id}`)}>
            <div className="ph-card-top"><span className={`kind k-${d.series}`}>{KIND_LABEL[d.kind]}</span><span className="ph-date">{fmtDay(d.submitted_at)}</span></div>
            <h2 className="ph-title">{d.title}</h2>
            <div className="ph-who">기안 {d.drafter_name}{d.drafter_position ? ` ${d.drafter_position}` : ''}</div>
            <button className="btn primary ph-go" onClick={e => { e.stopPropagation(); nav(`/doc/${d.id}`); }}>열어서 결재하기<Icon name="chevron" size={20} /></button>
          </article>
        ))}
        {!!todo && todo.length > 10 && <Link className="btn block ph-more" to="/box/todo">결재할 문서 모두 보기 ({todo.length}건)</Link>}
      </section>

      <section className="ph-sec">
        <h2 className="ph-sec-title">내가 올린 문서 진행 상황</h2>
        {mine.length === 0 && <p className="ph-empty">결재 중인 문서가 없습니다.</p>}
        {mine.map(d => (
          <article key={d.id} className="ph-card" onClick={() => nav(`/doc/${d.id}`)}>
            <div className="ph-card-top"><StatusBadge status={d.status} /><span className="ph-date">{fmtDay(d.submitted_at)}</span></div>
            <h2 className="ph-title">{d.title}</h2>
            <div className="ph-sum">{stepSummary(d.steps, d.status)}</div>
            <StepProgress steps={d.steps} current={d.current_step} />
          </article>
        ))}
      </section>

      <nav className="ph-tiles" aria-label="바로가기">
        <Link to="/box/mine?status=in_progress" className="ph-tile"><Icon name="clock" size={26} /><span>진행 중</span><b>{counts?.progress ?? 0}</b></Link>
        <Link to="/box/mine?status=rejected" className="ph-tile"><Icon name="undo" size={26} /><span>반려</span><b className={counts?.rejected ? 'red' : ''}>{counts?.rejected ?? 0}</b></Link>
        <Link to="/box/involved" className="ph-tile"><Icon name="check" size={26} /><span>내가 결재한 문서</span></Link>
        <Link to="/register" className="ph-tile"><Icon name="book" size={26} /><span>결재 완료 공문</span></Link>
        <Link to="/calendar" className="ph-tile"><Icon name="calendar" size={26} /><span>캘린더</span></Link>
        <Link to="/leave" className="ph-tile"><Icon name="leave" size={26} /><span>내 휴가</span></Link>
      </nav>
    </div>
  );
}
