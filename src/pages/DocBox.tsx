import { useEffect, useMemo, useState } from 'react';
import { useWorkYear } from '../lib/workYear';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { unitShort, useAuth } from '../lib/auth';
import { deleteDocs, listDocs, printDocs, reserveSubNo } from '../lib/api';
import { toast } from '../components/Toast';
import { errMsg } from '../lib/supabase';
import type { DocRow, Series } from '../lib/types';
import { KIND_LABEL, SERIES_LABEL, formatNo } from '../lib/types';
import Icon from '../components/Icon';
import { useContextMenu } from '../components/ContextMenu';
import { PageHead, StatusBadge, StepChips, fmtDay } from '../components/common';

const TITLES: Record<string, [string, string]> = {
  todo: ['결재 대기', '내 결재 차례인 문서입니다.'],
  involved: ['내가 결재한 문서', '내가 승인하거나 반려한 문서입니다.'],
  all: ['전체 완료 문서', '결재가 끝난 모든 문서입니다.'],
};
const SERIES_SUB: Record<Series, string> = {
  external: '다른 기관으로 보낸 공문입니다.',
  internal: '계획·결과보고 등 기관 안에서 결재한 공문입니다.',
  form: '휴가신청서처럼 정해진 서식으로 결재한 문서입니다.',
};
const MINE: Record<string, string> = { in_progress: '진행 중', approved: '결재 완료', rejected: '반려', draft: '임시저장' };
type Sort = 'recent' | 'team' | 'docno';

export default function DocBox() {
  const { box = 'todo' } = useParams();
  const [sp, setSp] = useSearchParams();
  const { settings, units, me } = useAuth();
  const menu = useContextMenu(null);
  const status = sp.get('status') ?? undefined;
  const unitId = sp.get('unit') ?? '';
  const series = sp.get('series') ?? '';
  const nav = useNavigate();
  const [rows, setRows] = useState<DocRow[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [team, setTeam] = useState('');
  const wy = useWorkYear();
  const [year, setYear] = useState(box === 'todo' ? 0 : wy);
  const [sort, setSort] = useState<Sort>('recent');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<string | false>(false);

  // 완료 문서함은 서버에서 연도로 거르고(완료일 기준), 나머지는 화면에서 거른다(완료·상신·작성일 기준)
  const docYear = (d: DocRow) => new Date(d.completed_at ?? d.submitted_at ?? d.created_at).getFullYear();
  const load = (search = q) => listDocs(box as 'todo', {
    status: box === 'mine' ? status : undefined, search, unit: unitId, series, team, year: box === 'all' ? year : undefined,
    limit: box === 'all' ? 3000 : 1000,
    // 연도를 골라도 아직 진행 중인 문서(작성·결재중·반려)는 늘 보인다 (작년 말에 올린 문서가 새해에 사라지지 않게)
  }).then(r => setRows(box === 'all' || !year ? r : r.filter(d => docYear(d) === year || ['draft', 'in_progress', 'rejected'].includes(d.status)))).catch(e => setMsg(errMsg(e)));
  useEffect(() => { setRows(null); setChecked(new Set()); setMsg(''); load(); }, [box, status, unitId, series, team, year]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQ(''); setTeam(''); setYear(box === 'todo' ? 0 : wy); }, [box, status, unitId, series, wy]);
  const years = Array.from({ length: Math.max(1, new Date().getFullYear() - 2025) + 4 }, (_, i) => new Date().getFullYear() + 1 - i).filter(y => y >= 2020);

  const unit = units.find(u => u.id === unitId);
  let [title, sub] = box === 'mine' ? [`상신한 문서 · ${MINE[status ?? ''] ?? '전체'}`, '내가 기안한 문서입니다.'] : TITLES[box] ?? ['문서', ''];
  if (box === 'all' && unit) {
    const s = series as Series | '';
    title = s ? `${unitShort(unit)} ${SERIES_LABEL[s]}함` : `${unitShort(unit)} 문서함`;
    const fmt = s === 'external' ? unit.no_format_external : s === 'internal' ? unit.no_format_internal : s === 'form' ? unit.no_format_form : '';
    sub = s ? `${SERIES_SUB[s]} 문서번호 ${formatNo(fmt)} …` : `${unit.name} 문서 전체입니다. 외부공문 ${formatNo(unit.no_format_external)}, 내부공문 ${formatNo(unit.no_format_internal)}, 별도서식 ${formatNo(unit.no_format_form)}`;
  }

  const sorted = useMemo(() => {
    if (!rows) return null;
    const r = [...rows];
    if (sort === 'team') r.sort((a, b) => (a.drafter_team || '힣').localeCompare(b.drafter_team || '힣', 'ko') || (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
    if (sort === 'docno') r.sort((a, b) => (b.doc_no ?? '').localeCompare(a.doc_no ?? '', 'ko', { numeric: true }));
    return r;
  }, [rows, sort]);

  const toggle = (id: string) => setChecked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = !!rows?.length && rows.every(r => checked.has(r.id));
  const setSeries = (v: string) => { const n = new URLSearchParams(sp); v ? n.set('series', v) : n.delete('series'); setSp(n); };

  async function print() {
    setBusy('인쇄 준비 중…'); setMsg('');
    try {
      const n = await printDocs(sorted!.filter(r => checked.has(r.id)), (i, t) => setBusy(`인쇄 준비 중… ${i + 1}/${t}`));
      setMsg(`${checked.size}건 (${n}쪽) 인쇄 창을 열었습니다.`);
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  }

  // 지울 수 있는 문서: 내가 기안한 미완료 문서, 관리자는 모두
  const canDelete = (d: DocRow) => !!me?.is_admin || (d.drafter_id === me?.id && d.status !== 'approved');
  async function remove(list: DocRow[]) {
    const bad = list.filter(d => !canDelete(d));
    if (bad.length) { alert(`결재가 끝난 문서는 관리자만 지울 수 있습니다.\n선택에서 빼 주세요: ${bad.slice(0, 3).map(d => d.title).join(', ')}${bad.length > 3 ? ` 외 ${bad.length - 3}건` : ''}`); return; }
    const going = list.filter(d => d.status === 'in_progress').length;
    const done = list.filter(d => d.status === 'approved').length;
    if (!confirm(`${list.length === 1 ? `'${list[0].title}'` : `${list.length}건`}을(를) 삭제할까요?\n`
      + (going ? `결재 중인 문서 ${going}건은 결재자의 대기함에서도 사라집니다.\n` : '')
      + (done ? `결재가 끝난 문서 ${done}건의 문서번호는 비게 됩니다(번호를 다시 쓰지 않음).\n` : '')
      + '첨부파일까지 함께 지워지며 되살릴 수 없습니다.')) return;
    setBusy('삭제 중…'); setMsg('');
    try {
      const n = await deleteDocs(list.map(d => d.id));
      toast(`${n}건을 삭제했습니다`);
      setChecked(new Set());
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
    load();
  }

  // 팀 묶음 제목을 끼워 넣기 (팀별 정렬일 때)
  let lastTeam: string | null = null;

  return (
    <div className="page">
      <PageHead title={title} sub={sub}>
        {box !== 'todo' && (
          <label className="year-pick">
            <select value={year} onChange={e => setYear(Number(e.target.value))} aria-label="연도">
              {years.map(y => <option key={y} value={y}>{y}년</option>)}
              <option value={0}>전체 연도</option>
            </select>
          </label>
        )}
        <form onSubmit={e => { e.preventDefault(); load(); }} className="search">
          <input placeholder="제목·문서번호·내용 검색" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn">검색</button>
        </form>
        <button className="btn" disabled={!checked.size || !!busy} onClick={print}>
          <Icon name="print" size={16} />{busy || `선택 인쇄${checked.size ? ` (${checked.size}건)` : ''}`}
        </button>
      </PageHead>
      <div className="filters">
        {box === 'all' && unit && (
          <div className="tabs">
            {([['', '전체'], ['external', `외부공문`], ['internal', `내부공문`], ['form', `별도서식`]] as const).map(([v, l]) => (
              <button key={v} className={'tab' + (series === v ? ' on' : '')} onClick={() => setSeries(v)}>{l}</button>
            ))}
          </div>
        )}
        <label className="inline">팀
          <select value={team} onChange={e => setTeam(e.target.value)}>
            <option value="">전체</option>
            {settings?.teams.map(t => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="inline">정렬
          <select value={sort} onChange={e => setSort(e.target.value as Sort)}>
            <option value="recent">최신순</option>
            <option value="team">팀별</option>
            <option value="docno">문서번호순</option>
          </select>
        </label>
        <span className="grow" />
        {box === 'all' && <Link className="btn small ghost" to={`/files?${new URLSearchParams({ unit: unitId, series }).toString()}`}><Icon name="clip" size={16} />첨부파일 모아보기</Link>}
        {box === 'all' && <Link className="btn small ghost" to={`/register?${new URLSearchParams({ unit: unitId, series: series || 'all' }).toString()}`}><Icon name="book" size={16} />공문 대장으로 보기</Link>}
      </div>
      {!!sorted?.length && (
        <div className="bulk-bar">
          <span>{year ? `${year}년` : '전체 연도'} {sorted.length}건{checked.size ? ` 중 ${checked.size}건 선택` : ''}</span>
          <button className="btn small ghost" onClick={() => setChecked(allOn ? new Set() : new Set(sorted.map(r => r.id)))}>{allOn ? '선택 해제' : `${sorted.length}건 모두 선택`}</button>
          {checked.size > 0 && <button className="btn small primary" disabled={!!busy} onClick={print}><Icon name="print" size={14} />{busy || `${checked.size}건 한꺼번에 인쇄`}</button>}
          {checked.size > 0 && sorted.some(d => checked.has(d.id) && canDelete(d)) && (
            <button className="btn small danger" disabled={!!busy} onClick={() => remove(sorted.filter(d => checked.has(d.id)))}><Icon name="trash" size={14} />{`선택 삭제 (${checked.size}건)`}</button>
          )}
        </div>
      )}
      {msg && <div className="notice">{msg}</div>}
      <section className="panel">
        {sorted === null ? <p className="empty">불러오는 중…</p> : sorted.length === 0 ? <p className="empty">문서가 없습니다.</p> : (
          <table className="grid doc-grid">
            <thead>
              <tr>
                <th className="w-chk"><input type="checkbox" checked={allOn} onChange={() => setChecked(allOn ? new Set() : new Set(sorted.map(r => r.id)))} /></th>
                <th className="w-no">문서번호</th><th className="w-kind">종류</th><th>제목</th><th className="w-att" title="첨부파일"><Icon name="clip" size={14} /></th><th className="w-team">팀</th><th className="w-name">기안자</th>
                <th>결재선</th><th className="w-status">상태</th><th className="w-date">일자</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map(d => {
                const head = sort === 'team' && d.drafter_team !== lastTeam;
                lastTeam = d.drafter_team;
                return [
                  head && <tr key={'h' + d.id} className="group-row"><td colSpan={10}>{d.drafter_team || '팀 없음'}</td></tr>,
                  <tr key={d.id} className="clickable" onClick={() => nav(d.status === 'draft' ? `/compose?doc=${d.id}` : `/doc/${d.id}`)}
                    onContextMenu={e => menu.open(e, [
                      { label: d.status === 'draft' ? '이어 쓰기' : '열기', icon: 'eye', onClick: () => nav(d.status === 'draft' ? `/compose?doc=${d.id}` : `/doc/${d.id}`) },
                      { label: '복사 후 편집', icon: 'pen', onClick: () => nav(`/compose?copy=${d.id}`) },
                      ...(d.status === 'approved' && d.doc_no ? [{ label: `가지번호 따기 (${d.doc_no}-…)`, icon: 'plus' as const, onClick: () => {
                        if (!confirm(`${d.doc_no} 아래에 가지번호를 따서 ${fmtDay(d.completed_at)} 날짜로 새 기안을 씁니다. 진행할까요?`)) return;
                        reserveSubNo(d.id).then(r => { toast(`가지번호 ${r.doc_no} 을(를) 땄습니다`); nav(`/compose?doc=${r.id}`); }).catch(er => alert(errMsg(er)));
                      } }] : []),
                      { label: '인쇄', icon: 'print', onClick: () => { printDocs([d]).catch(er => alert(errMsg(er))); } },
                      ...(canDelete(d) ? [{ label: '삭제', icon: 'trash' as const, danger: true, onClick: () => remove([d]) }] : []),
                    ])}>
                    <td className="w-chk" onClick={e => e.stopPropagation()}><input type="checkbox" checked={checked.has(d.id)} onChange={() => toggle(d.id)} /></td>
                    <td className="w-no">{d.doc_no ?? (d.reserved_no ? <span className="muted" title="가지번호: 결재가 끝나면 이 번호가 붙습니다">{d.reserved_no} (예약)</span> : <span className="muted">-</span>)}</td>
                    <td className="w-kind"><span className={`kind k-${d.series}`}>{d.kind === 'leave' ? KIND_LABEL.leave : SERIES_LABEL[d.series]}</span></td>
                    <td className="title-cell">{d.title}{!d.unit_name || unit ? null : units.find(u => u.id === d.unit_id && !u.is_main) ? <small className="muted"> · {d.unit_name}</small> : null}</td>
                    <td className="w-att">{d.attach_count ? <span className="att-count">{d.attach_count}</span> : ''}</td>
                    <td className="w-team">{d.drafter_team || <span className="muted">-</span>}</td>
                    <td className="w-name">{d.drafter_name}</td>
                    <td><StepChips steps={d.steps} /></td>
                    <td className="w-status"><StatusBadge status={d.status} /></td>
                    <td className="w-date">{fmtDay(d.completed_at ?? d.submitted_at ?? d.created_at)}</td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        )}
      </section>
      {menu.element}
    </div>
  );
}
