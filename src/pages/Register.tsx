import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../lib/auth';
import { listDocs } from '../lib/api';
import { downloadBytes } from '../lib/hwp';
import { errMsg } from '../lib/supabase';
import type { DocRow } from '../lib/types';
import { KIND_LABEL, SERIES_LABEL, type Series } from '../lib/types';
import Icon from '../components/Icon';
import { PageHead, fmtDay } from '../components/common';

/** 공문 대장: 문서번호와 본문을 한꺼번에 죽 훑어보는 화면 (인쇄·엑셀용 CSV) */
export default function Register() {
  const { units, main } = useAuth();
  const [sp, setSp] = useSearchParams();
  const unitId = sp.get('unit') || main?.id || '';
  const tab = sp.get('series') || 'external';            // external | internal | form | all
  const series = tab === 'all' ? '' : tab;
  const [year, setYear] = useState(new Date().getFullYear());
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<DocRow[] | null>(null);
  const [msg, setMsg] = useState('');

  const load = (search = q) => listDocs('all', { unit: unitId, series, year, search, limit: 1000 })
    .then(r => setRows(r.sort((a, b) => (a.doc_no ?? '').localeCompare(b.doc_no ?? '', 'ko', { numeric: true }))))
    .catch(e => setMsg(errMsg(e)));
  useEffect(() => { setRows(null); load(); }, [unitId, series, year]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n); };
  const unit = units.find(u => u.id === unitId);
  const label = series ? SERIES_LABEL[series as Series] : '전체 문서';

  function csv() {
    const esc = (s: string) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = [['문서번호', '시행일', '종류', '수신', '제목', '팀', '기안자', '내용'].map(esc).join(',')];
    for (const d of rows ?? []) {
      lines.push([d.doc_no ?? '', fmtDay(d.completed_at), KIND_LABEL[d.kind], d.recipient, d.title, d.drafter_team, d.drafter_name, d.body_text].map(esc).join(','));
    }
    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    const body = new TextEncoder().encode(lines.join('\r\n'));
    const out = new Uint8Array(bom.length + body.length); out.set(bom); out.set(body, bom.length);
    downloadBytes(out, `${unit?.name ?? ''} ${label} 대장 ${year || '전체'}.csv`);
  }

  return (
    <div className="page register">
      <PageHead title="공문 대장" sub="결재가 끝난 문서의 번호와 내용을 한눈에 봅니다. 인쇄하거나 엑셀(CSV)로 받을 수 있습니다.">
        <button className="btn" disabled={!rows?.length} onClick={csv}><Icon name="download" size={16} />엑셀(CSV)로 받기</button>
        <button className="btn" disabled={!rows?.length} onClick={() => window.print()}><Icon name="print" size={16} />대장 인쇄</button>
      </PageHead>
      <div className="filters no-print">
        <label className="inline">기관
          <select value={unitId} onChange={e => set('unit', e.target.value)}>
            {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <div className="tabs">
          {[['external', `외부공문`], ['internal', `내부공문`], ['form', `별도서식`], ['', '전체']].map(([v, l]) => (
            <button key={v} className={'tab' + (tab === (v || 'all') ? ' on' : '')} onClick={() => set('series', v || 'all')}>{l}</button>
          ))}
        </div>
        <label className="inline">연도
          <select value={year} onChange={e => setYear(Number(e.target.value))}>
            {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y} value={y}>{y}년</option>)}
            <option value={0}>전체</option>
          </select>
        </label>
        <form onSubmit={e => { e.preventDefault(); load(); }} className="search">
          <input placeholder="제목·번호·내용 검색" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn">검색</button>
        </form>
      </div>
      <h2 className="print-only">{unit?.name} {label} 대장 ({year ? `${year}년` : '전체'})</h2>
      {msg && <div className="error">{msg}</div>}
      {rows === null ? <p className="empty">불러오는 중…</p> : rows.length === 0 ? <section className="panel"><p className="empty">문서가 없습니다.</p></section> : (
        <div className="ledger">
          {rows.map(d => (
            <article key={d.id} className="ledger-item">
              <header>
                <Link to={`/doc/${d.id}`} className="ledger-no">{d.doc_no}</Link>
                <span className="ledger-title">{d.title}</span>
                <span className="ledger-meta">
                  {fmtDay(d.completed_at)} · 수신 {d.recipient || '-'} · {d.drafter_team ? `${d.drafter_team} ` : ''}{d.drafter_name}{d.attach_count ? ` · ${d.attach_count}` : ''}
                </span>
              </header>
              <pre className="ledger-body">{d.body_text || '(본문 글자 없음)'}</pre>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
