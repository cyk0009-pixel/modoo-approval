import { useEffect, useState } from 'react';
import { toast, working } from '../../components/Toast';
import { Link } from 'react-router';
import { useAuth } from '../../lib/auth';
import { addLeaveRecord, deleteLeaveRecord, leaveBalance, leaveRecords, setLeaveQuota } from '../../lib/api';
import { fmtLeaveRange, weekdaysBetween } from '../../lib/hwp';
import { errMsg } from '../../lib/supabase';
import type { LeaveBalance, LeaveRecord } from '../../lib/types';
import { DEDUCT_TYPES, LEAVE_TYPES } from '../../lib/types';
import { PageHead } from '../../components/common';

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function AdminLeave() {
  const { people, settings } = useAuth();
  const [year, setYear] = useState(new Date().getFullYear());
  const [bal, setBal] = useState<LeaveBalance[]>([]);
  const [recs, setRecs] = useState<LeaveRecord[]>([]);
  const [who, setWho] = useState('');
  const [form, setForm] = useState({ user_id: '', leave_type: '연차', start_date: today(), end_date: today(), days: 1, memo: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const name = new Map(people.map(p => [p.id, p.name]));

  const load = () => Promise.all([leaveBalance(year), leaveRecords(year)]).then(([b, r]) => { setBal(b); setRecs(r); })
    .catch(e => setMsg({ ok: false, text: errMsg(e) }));
  useEffect(() => { load(); }, [year]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { const t = await working(fn()); await load(); setMsg({ ok: true, text: t }); toast(t); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
  };

  const shown = who ? recs.filter(r => r.user_id === who) : recs;

  return (
    <div className="page">
      <PageHead title="휴가 관리" sub={`기본 연차는 ${Number(settings?.annual_leave_days ?? 15)}일입니다(기관 설정에서 변경). 사람마다 다르면 '연차' 칸을 고치세요.`}>
        <select value={year} onChange={e => setYear(Number(e.target.value))}>
          {[0, 1, 2, 3].map(i => new Date().getFullYear() + 1 - i).map(y => <option key={y} value={y}>{y}년</option>)}
        </select>
      </PageHead>
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
      <section className="panel">
        <h2>{year}년 연차 현황</h2>
        <table className="grid">
          <thead><tr><th>이름</th><th>팀</th><th className="w-num">연차</th><th>사용</th><th>결재 중</th><th>남음</th><th></th></tr></thead>
          <tbody>
            {bal.map(b => (
              <tr key={b.user_id} className={who === b.user_id ? 'selected' : ''}>
                <td><b>{b.name}</b> <small className="muted">{b.position}</small></td>
                <td>{b.team || <span className="muted">-</span>}</td>
                <td className="w-num">
                  <input type="number" step="0.5" defaultValue={b.quota} key={`${b.user_id}-${year}-${b.quota}`}
                    className={b.quota_custom ? 'custom' : ''} title={b.quota_custom ? '개인 연차' : '기본값'}
                    onBlur={e => { const v = Number(e.target.value); if (v !== Number(b.quota)) run(async () => { await setLeaveQuota(b.user_id, year, v); return `${b.name}의 ${year}년 연차를 ${v}일로 정했습니다.`; }); }} />
                </td>
                <td>{b.used}일</td>
                <td>{b.pending ? `${b.pending}일` : <span className="muted">-</span>}</td>
                <td><b className={b.remaining < 0 ? 'neg' : ''}>{b.remaining}일</b></td>
                <td className="w-act nowrap">
                  <button className="btn small ghost" onClick={() => setWho(who === b.user_id ? '' : b.user_id)}>{who === b.user_id ? '전체 보기' : '기록 보기'}</button>
                  {b.quota_custom && <button className="btn small ghost" onClick={() => run(async () => { await setLeaveQuota(b.user_id, year, null); return `${b.name}의 연차를 기본값으로 되돌렸습니다.`; })}>기본값</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>휴가 기록 {who && `· ${name.get(who)}`}</h2>
        {shown.length === 0 ? <p className="empty">기록이 없습니다.</p> : (
          <table className="grid">
            <thead><tr><th>이름</th><th>기간</th><th>종류</th><th>일수</th><th>차감</th><th>근거</th><th></th></tr></thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.id}>
                  <td>{name.get(r.user_id) ?? '?'}</td>
                  <td>{fmtLeaveRange(r.start_date, r.end_date)}</td>
                  <td>{r.leave_type}</td><td>{Number(r.days)}일</td>
                  <td>{r.deduct ? '예' : <span className="muted">아니오</span>}</td>
                  <td>{r.document_id ? <Link to={`/doc/${r.document_id}`}>휴가신청서</Link> : <span className="muted">{r.memo || '직접 입력'}</span>}</td>
                  <td className="w-act">
                    <button className="btn small danger" onClick={() => {
                      if (!confirm(`${name.get(r.user_id)}의 ${fmtLeaveRange(r.start_date, r.end_date)} ${r.leave_type} 기록을 지울까요?\n${r.deduct ? `연차 ${r.days}일이 다시 늘어납니다.` : ''}\n(결재 문서는 그대로 남습니다)`)) return;
                      run(async () => { await deleteLeaveRecord(r.id); return '휴가 기록을 지웠습니다.'; });
                    }}>삭제</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h2>휴가 기록 직접 넣기</h2>
        <p className="muted small">이 시스템을 쓰기 전에 쓴 휴가나 종이로 결재한 휴가를 넣을 때 씁니다.</p>
        <form className="form-grid" onSubmit={e => {
          e.preventDefault();
          run(async () => {
            if (!form.user_id) throw new Error('직원을 고르세요');
            await addLeaveRecord({ ...form, year: Number(form.start_date.slice(0, 4)), days: Number(form.days), deduct: DEDUCT_TYPES.has(form.leave_type) });
            return '휴가 기록을 넣었습니다.';
          });
        }}>
          <label>직원<select value={form.user_id} onChange={e => setForm({ ...form, user_id: e.target.value })}>
            <option value="">선택</option>
            {people.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name} ({p.position})</option>)}
          </select></label>
          <label>종류<select value={form.leave_type} onChange={e => setForm({ ...form, leave_type: e.target.value, ...(e.target.value.includes('반차') ? { end_date: form.start_date, days: 0.5 } : {}) })}>
            {LEAVE_TYPES.map(t => <option key={t}>{t}</option>)}
          </select></label>
          <label>메모<input value={form.memo} onChange={e => setForm({ ...form, memo: e.target.value })} placeholder="예: 종이 결재분" /></label>
          <label>시작<input type="date" value={form.start_date} onChange={e => { const s = e.target.value; const end = form.end_date < s ? s : form.end_date; setForm({ ...form, start_date: s, end_date: end, days: form.leave_type.includes('반차') ? 0.5 : Math.max(weekdaysBetween(s, end), 1) }); }} /></label>
          <label>끝<input type="date" value={form.end_date} min={form.start_date} onChange={e => setForm({ ...form, end_date: e.target.value, days: Math.max(weekdaysBetween(form.start_date, e.target.value), 1) })} /></label>
          <label>일수<input type="number" step="0.5" min="0.5" value={form.days} onChange={e => setForm({ ...form, days: Number(e.target.value) })} /></label>
          <button className="btn primary">넣기</button>
        </form>
      </section>
    </div>
  );
}
