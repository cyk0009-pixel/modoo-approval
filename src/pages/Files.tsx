import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { unitShort, useAuth } from '../lib/auth';
import { listSharedAttachments } from '../lib/api';
import { errMsg } from '../lib/supabase';
import type { Attachment, AttachmentRow, Series } from '../lib/types';
import { SERIES_LABEL, fmtSize } from '../lib/types';
import { AttachActions, FileTag, HwpPreview } from '../components/Attachments';
import { PageHead, fmtDay } from '../components/common';

/** 첨부파일함: 결재가 끝난 공문의 붙임 파일을 모두 함께 보고 받는다 */
export default function Files() {
  const { units } = useAuth();
  const [sp, setSp] = useSearchParams();
  const unitId = sp.get('unit') ?? '';
  const series = (sp.get('series') ?? '') as Series | '';
  const [year, setYear] = useState(new Date().getFullYear());
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<AttachmentRow[] | null>(null);
  const [msg, setMsg] = useState('');
  const [hwp, setHwp] = useState<Attachment | null>(null);

  const load = (search = q) => listSharedAttachments({ unit: unitId, series, year, search })
    .then(setRows).catch(e => setMsg(errMsg(e)));
  useEffect(() => { setRows(null); load(); }, [unitId, series, year]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n); };

  // 같은 문서의 파일끼리 묶는다
  const groups = useMemo(() => {
    const m = new Map<string, AttachmentRow[]>();
    for (const r of rows ?? []) m.set(r.document_id, [...(m.get(r.document_id) ?? []), r]);
    return [...m.values()];
  }, [rows]);
  const total = (rows ?? []).reduce((n, r) => n + r.size, 0);

  return (
    <div className="page">
      <PageHead title="첨부파일함" sub="결재가 끝난 공문에 붙은 파일을 직원 모두가 함께 보고 받을 수 있습니다.">
        <form onSubmit={e => { e.preventDefault(); load(); }} className="search">
          <input placeholder="파일 이름·공문 제목·번호" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn">검색</button>
        </form>
      </PageHead>
      <div className="filters">
        <label className="inline">기관
          <select value={unitId} onChange={e => set('unit', e.target.value)}>
            <option value="">전체</option>
            {units.map(u => <option key={u.id} value={u.id}>{unitShort(u)}</option>)}
          </select>
        </label>
        <div className="tabs">
          {([['', '전체'], ['external', `외부공문`], ['internal', `내부공문`], ['form', `별도서식`]] as const).map(([v, l]) => (
            <button key={v} className={'tab' + (series === v ? ' on' : '')} onClick={() => set('series', v)}>{l}</button>
          ))}
        </div>
        <label className="inline">연도
          <select value={year} onChange={e => setYear(Number(e.target.value))}>
            {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y} value={y}>{y}년</option>)}
            <option value={0}>전체</option>
          </select>
        </label>
        <span className="grow" />
        {rows && <span className="muted small">공문 {groups.length}건 · 파일 {rows.length}개 · {fmtSize(total)}</span>}
      </div>
      {msg && <div className="error">{msg}</div>}
      <section className="panel">
        {rows === null ? <p className="empty">불러오는 중…</p> : !rows.length ? <p className="empty">첨부파일이 없습니다.</p> : (
          <table className="grid files">
            <thead>
              <tr><th className="w-no">문서번호</th><th>공문 제목</th><th>파일</th><th className="w-size">크기</th><th className="w-date">결재일</th><th className="w-act" /></tr>
            </thead>
            <tbody>
              {groups.map(g => g.map((r, i) => (
                <tr key={r.id} className={i === 0 ? 'grp-first' : 'grp-more'}>
                  {i === 0 && <>
                    <td className="w-no" rowSpan={g.length}><Link to={`/doc/${r.document_id}`}>{r.doc_no ?? '-'}</Link></td>
                    <td rowSpan={g.length} className="title-cell">
                      <span className={`kind k-${r.series}`}>{SERIES_LABEL[r.series]}</span> <Link to={`/doc/${r.document_id}`}>{r.doc_title}</Link>
                      <div className="muted small">{unitShort({ name: r.unit_name })}</div>
                    </td>
                  </>}
                  <td className="file-cell"><FileTag name={r.name} />{r.name}</td>
                  <td className="w-size">{fmtSize(r.size)}</td>
                  {i === 0 && <td className="w-date" rowSpan={g.length}>{fmtDay(r.completed_at)}</td>}
                  <td className="w-act"><AttachActions a={r} onHwp={setHwp} /></td>
                </tr>
              )))}
            </tbody>
          </table>
        )}
      </section>
      {hwp && <HwpPreview att={hwp} onClose={() => setHwp(null)} />}
    </div>
  );
}
