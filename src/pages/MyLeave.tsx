import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { leaveBalance, leaveRecords, listDocs } from '../lib/api';
import { fmtLeaveRange } from '../lib/hwp';
import { errMsg } from '../lib/supabase';
import type { DocRow, LeaveBalance, LeaveRecord } from '../lib/types';
import { PageHead, StatusBadge } from '../components/common';

export default function MyLeave() {
  const { me } = useAuth();
  const nav = useNavigate();
  const [year, setYear] = useState(new Date().getFullYear());
  const [bal, setBal] = useState<LeaveBalance | null>(null);
  const [recs, setRecs] = useState<LeaveRecord[]>([]);
  const [pending, setPending] = useState<DocRow[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    Promise.all([leaveBalance(year), leaveRecords(year, me!.id), listDocs('mine')])
      .then(([b, r, docs]) => {
        setBal(b.find(x => x.user_id === me!.id) ?? null);
        setRecs(r);
        setPending(docs.filter(d => d.kind === 'leave' && d.status !== 'approved' && d.leave && d.leave.start.startsWith(String(year))));
      })
      .catch(e => setMsg(errMsg(e)));
  }, [year, me]);

  return (
    <div className="page narrow">
      <PageHead title="내 휴가" sub="휴가신청서가 최종 결재되면 연차에서 자동으로 빠집니다.">
        <select value={year} onChange={e => setYear(Number(e.target.value))}>
          {[0, 1, 2].map(i => new Date().getFullYear() + 1 - i).map(y => <option key={y} value={y}>{y}년</option>)}
        </select>
        <button className="btn primary" onClick={() => nav('/compose?kind=leave')}>휴가 신청하기</button>
      </PageHead>
      {msg && <div className="error">{msg}</div>}
      {bal && (
        <div className="stats four">
          <div className="stat"><span className="stat-label">올해 연차</span><span className="stat-num">{bal.quota}<small>일</small></span></div>
          <div className="stat"><span className="stat-label">사용</span><span className="stat-num">{bal.used}<small>일</small></span></div>
          <div className="stat"><span className="stat-label">결재 중</span><span className="stat-num">{bal.pending}<small>일</small></span></div>
          <div className={'stat hot' + (bal.remaining < 0 ? ' warn' : '')}><span className="stat-label">남은 연차</span><span className="stat-num">{bal.remaining}<small>일</small></span></div>
        </div>
      )}
      <section className="panel">
        <h2>사용한 휴가</h2>
        {recs.length === 0 ? <p className="empty">아직 없습니다.</p> : (
          <table className="grid">
            <thead><tr><th>기간</th><th>종류</th><th>일수</th><th>연차 차감</th><th>근거</th></tr></thead>
            <tbody>
              {recs.map(r => (
                <tr key={r.id}>
                  <td>{fmtLeaveRange(r.start_date, r.end_date)}</td>
                  <td>{r.leave_type}</td>
                  <td>{Number(r.days)}일</td>
                  <td>{r.deduct ? '예' : <span className="muted">아니오</span>}</td>
                  <td>{r.document_id ? <Link to={`/doc/${r.document_id}`}>휴가신청서</Link> : <span className="muted">{r.memo || '관리자 입력'}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {pending.length > 0 && (
        <section className="panel">
          <h2>결재 중·작성 중인 휴가신청</h2>
          <table className="grid">
            <tbody>
              {pending.map(d => (
                <tr key={d.id} className="clickable" onClick={() => nav(d.status === 'draft' || d.status === 'rejected' ? `/compose?doc=${d.id}` : `/doc/${d.id}`)}>
                  <td>{fmtLeaveRange(d.leave!.start, d.leave!.end)}</td><td>{d.leave!.type}</td><td>{d.leave!.days}일</td>
                  <td className="w-status"><StatusBadge status={d.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p className="muted small">휴가를 취소했거나 기록이 틀렸으면 관리자에게 기록 삭제를 요청하세요. 지우면 연차가 다시 늘어납니다.</p>
    </div>
  );
}
