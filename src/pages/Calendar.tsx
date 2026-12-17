import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/auth';
import { deleteEvent, eventsInRange, leaveInRange, saveEvent } from '../lib/api';
import { errMsg } from '../lib/supabase';
import type { CalEvent, LeaveRecord } from '../lib/types';
import { EVENT_CATEGORIES } from '../lib/types';
import { PageHead } from '../components/common';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const CAT_CLASS: Record<string, string> = { 일반: 'c-gen', 회의: 'c-meet', 행사: 'c-event', 출장: 'c-trip', 교육: 'c-edu', 휴가: 'c-leave' };

type Item = { key: string; title: string; start: string; end: string; cls: string; time?: string; ev?: CalEvent };

export default function Calendar() {
  const { me, people } = useAuth();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [showLeave, setShowLeave] = useState(true);
  const [edit, setEdit] = useState<Partial<CalEvent> | null>(null);
  const [msg, setMsg] = useState('');
  const name = new Map(people.map(p => [p.id, p.name]));

  // 달력 칸: 그 달 1일이 든 주의 일요일부터 6주
  const days = useMemo(() => {
    const first = new Date(month); first.setDate(1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(first); d.setDate(first.getDate() + i); return d; });
  }, [month]);
  const from = ymd(days[0]), to = ymd(days[41]);

  const load = () => Promise.all([eventsInRange(from, to), leaveInRange(from, to)])
    .then(([e, l]) => { setEvents(e); setLeaves(l); }).catch(e => setMsg(errMsg(e)));
  useEffect(() => { load(); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo((): Item[] => [
    ...events.map(e => ({
      key: e.id, title: e.title, start: e.start_date, end: e.end_date, cls: CAT_CLASS[e.category] ?? 'c-gen', ev: e,
      time: e.start_time ? e.start_time.slice(0, 5) : undefined,
    })),
    ...(showLeave ? leaves.map((l): Item => ({
      key: l.id, title: `${name.get(l.user_id) ?? '?'} ${l.leave_type}`, start: l.start_date, end: l.end_date, cls: 'c-leave',
    })) : []),
  ].sort((a, b) => a.start.localeCompare(b.start) || (a.time ?? '').localeCompare(b.time ?? '')), [events, leaves, showLeave]); // eslint-disable-line react-hooks/exhaustive-deps

  const today = ymd(new Date());
  const canEdit = (e?: Partial<CalEvent>) => !e?.id || e.created_by === me!.id || me!.is_admin;

  async function submit() {
    if (!edit) return;
    setMsg('');
    try {
      if (!edit.title?.trim()) throw new Error('제목을 입력하세요');
      if ((edit.end_date ?? '') < (edit.start_date ?? '')) throw new Error('끝나는 날이 시작일보다 빠릅니다');
      await saveEvent({ ...edit, title: edit.title.trim(), start_time: edit.start_time || null, end_time: edit.end_time || null });
      setEdit(null); await load();
    } catch (e) { setMsg(errMsg(e)); }
  }

  return (
    <div className="page">
      <PageHead title="공유 캘린더" sub="직원 모두가 함께 보는 일정입니다. 결재된 휴가도 함께 표시됩니다.">
        <label className="inline small"><input type="checkbox" checked={showLeave} onChange={e => setShowLeave(e.target.checked)} /> 휴가 보기</label>
        <button className="btn primary" onClick={() => setEdit({ title: '', start_date: today, end_date: today, category: '일반', memo: '' })}>일정 추가</button>
      </PageHead>
      {msg && !edit && <div className="error">{msg}</div>}
      <div className="cal-head">
        <button className="btn ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
        <h2>{month.getFullYear()}년 {month.getMonth() + 1}월</h2>
        <button className="btn ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
        <button className="btn small ghost" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>오늘</button>
        <span className="grow" />
        <span className="cal-legend">{[...EVENT_CATEGORIES, '휴가'].map(c => <span key={c} className={'cal-dot ' + CAT_CLASS[c]}>{c}</span>)}</span>
      </div>
      <div className="cal">
        {WEEK.map((w, i) => <div key={w} className={'cal-wd' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>{w}</div>)}
        {days.map(d => {
          const k = ymd(d);
          const here = items.filter(it => it.start <= k && it.end >= k);
          return (
            <div key={k} className={'cal-day' + (d.getMonth() !== month.getMonth() ? ' other' : '') + (k === today ? ' today' : '') + (d.getDay() === 0 ? ' sun' : d.getDay() === 6 ? ' sat' : '')}
              onDoubleClick={() => setEdit({ title: '', start_date: k, end_date: k, category: '일반', memo: '' })}>
              <div className="cal-num">{d.getDate()}</div>
              {here.slice(0, 4).map(it => (
                <div key={it.key} className={'cal-item ' + it.cls + (it.start < k ? ' cont' : '')} title={it.title}
                  onClick={e => { e.stopPropagation(); if (it.ev) setEdit(it.ev); }}>
                  {it.time && it.start === k && <b>{it.time} </b>}{it.title}
                </div>
              ))}
              {here.length > 4 && <div className="cal-more">+{here.length - 4}</div>}
            </div>
          );
        })}
      </div>
      <p className="muted small">빈 날짜를 두 번 누르면 그날 일정을 바로 추가합니다. 일정은 등록한 사람과 관리자만 고칠 수 있습니다.</p>

      {edit && (
        <div className="modal-back" onClick={() => setEdit(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2>{edit.id ? '일정' : '일정 추가'}</h2>
            {edit.id && <p className="muted small">등록: {name.get(edit.created_by!) ?? '?'}</p>}
            <fieldset disabled={!canEdit(edit)} className="plain">
              <label>제목<input autoFocus value={edit.title ?? ''} onChange={e => setEdit({ ...edit, title: e.target.value })} /></label>
              <div className="row gap">
                <label>시작일<input type="date" value={edit.start_date} onChange={e => setEdit({ ...edit, start_date: e.target.value, end_date: (edit.end_date ?? '') < e.target.value ? e.target.value : edit.end_date })} /></label>
                <label>종료일<input type="date" value={edit.end_date} min={edit.start_date} onChange={e => setEdit({ ...edit, end_date: e.target.value })} /></label>
              </div>
              <div className="row gap">
                <label>시작 시각<input type="time" value={edit.start_time?.slice(0, 5) ?? ''} onChange={e => setEdit({ ...edit, start_time: e.target.value || null })} /></label>
                <label>끝 시각<input type="time" value={edit.end_time?.slice(0, 5) ?? ''} onChange={e => setEdit({ ...edit, end_time: e.target.value || null })} /></label>
                <label>구분<select value={edit.category} onChange={e => setEdit({ ...edit, category: e.target.value })}>
                  {EVENT_CATEGORIES.map(c => <option key={c}>{c}</option>)}
                </select></label>
              </div>
              <label>메모<textarea rows={3} value={edit.memo ?? ''} onChange={e => setEdit({ ...edit, memo: e.target.value })} /></label>
            </fieldset>
            {msg && <div className="error">{msg}</div>}
            <div className="row gap">
              {edit.id && canEdit(edit) && <button className="btn danger" onClick={async () => {
                if (!confirm('이 일정을 지울까요?')) return;
                try { await deleteEvent(edit.id!); setEdit(null); await load(); } catch (e) { setMsg(errMsg(e)); }
              }}>삭제</button>}
              <span className="grow" />
              <button className="btn ghost" onClick={() => { setEdit(null); setMsg(''); }}>닫기</button>
              {canEdit(edit) && <button className="btn primary" onClick={submit}>저장</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
