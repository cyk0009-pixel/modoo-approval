import { useEffect, useState } from 'react';
import type { RhwpEditor } from '@rhwp/editor';
import HwpEditor from '../../components/HwpEditor';
import Icon from '../../components/Icon';
import { toast, working } from '../../components/Toast';
import { unitShort, useAuth } from '../../lib/auth';
import { deleteTemplate, download, getTemplates, installDefaultTemplates, replaceTemplateFile, updateTemplate, uploadTemplate } from '../../lib/api';
import { approvalColumns, downloadBytes, fieldNames, openHwp } from '../../lib/hwp';
import { errMsg } from '../../lib/supabase';
import type { DocKind, Template } from '../../lib/types';
import { KIND_LABEL } from '../../lib/types';
import LineEditor from '../../components/LineEditor';
import DocPages from '../../components/DocPages';
import { PageHead } from '../../components/common';
import { makeSampleDocs } from '../../lib/samples';

/** 올리는 양식에 결재칸 누름틀이 있는지 확인 */
async function inspect(bytes: Uint8Array) {
  const h = await openHwp(bytes);
  const n = fieldNames(h);
  h.free();
  const cols = approvalColumns(n);
  if (!cols) throw new Error("이 파일에는 결재칸 누름틀(서명1, 일자1, 직위1 …)이 없습니다. 기본 양식을 받아서 고쳐 쓰세요.");
  return cols;
}

export default function AdminTemplates() {
  const { me, people, units } = useAuth();
  const [list, setList] = useState<Template[] | null>(null);
  const [sel, setSel] = useState<Template | null>(null);
  const [preview, setPreview] = useState<Uint8Array | null>(null);
  const [cols, setCols] = useState(0);
  const [editing, setEditing] = useState(false);
  const [studio, setStudio] = useState<RhwpEditor | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newT, setNewT] = useState<{ name: string; kind: DocKind; unit_id: string; file: File | null }>({ name: '', kind: 'internal', unit_id: '', file: null });
  const unitName = (id: string | null) => { const u = units.find(x => x.id === id); return u ? unitShort(u) : '모든 기관'; };
  const unitSelect = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={e => onChange(e.target.value)}>
      <option value="">모든 기관 공통</option>
      {units.map(u => <option key={u.id} value={u.id}>{u.name} 전용</option>)}
    </select>
  );

  const load = () => getTemplates().then(setList).catch(e => setMsg({ ok: false, text: errMsg(e) }));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    setPreview(null); setEditing(false); setStudio(null);
    if (sel) download('templates', sel.file_path).then(async b => { setPreview(b); setCols(await inspect(b).catch(() => 0)); });
  }, [sel?.id, sel?.file_path]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { const t = await working(fn()); setMsg({ ok: true, text: t }); toast(t); await load(); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
    setBusy(false);
  };
  // 편집기가 준비되면 양식을 연다
  useEffect(() => {
    if (editing && studio && preview) studio.loadFile(preview.slice().buffer, `${sel?.name ?? '양식'}.hwpx`, { skipUnsavedGuard: true }).catch(e => setMsg({ ok: false, text: errMsg(e) }));
  }, [editing, studio]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 편집기에서 고친 양식 저장: 누름틀(제목·본문·결재칸 등)이 빠졌으면 확인한다 */
  const saveEdit = () => run(async () => {
    const bytes = await studio!.exportHwpx();
    const before = await openHwp(preview!); const had = fieldNames(before); before.free();
    const after = await openHwp(bytes); const now = fieldNames(after); after.free();
    const lost = [...had].filter(n => !now.has(n));
    if (lost.length && !confirm(`고친 양식에서 다음 칸(누름틀)이 없어졌습니다: ${lost.join(', ')}\n이 칸들은 기안할 때 자동으로 채워지는 곳입니다. 그래도 저장할까요?`)) return '저장하지 않았습니다.';
    await replaceTemplateFile(sel!, bytes);
    await studio!.notifySaved().catch(() => {});
    const u = (await getTemplates()).find(x => x.id === sel!.id)!;
    setSel(u); setEditing(false);
    return '양식을 고쳐 저장했습니다. 다음 기안부터 고친 양식이 쓰입니다(이미 쓴 문서는 그대로).';
  });
  const removeSel = () => run(async () => {
    if (!confirm(`'${sel!.name}' 양식을 삭제할까요?\n이 양식으로 이미 쓴 문서는 그대로 남습니다. 삭제한 양식은 되살릴 수 없으니, 잠시 안 쓸 양식이면 '숨기기'를 쓰세요.`)) return '취소했습니다.';
    await deleteTemplate(sel!);
    setSel(null);
    return `'${sel!.name}' 양식을 삭제했습니다.`;
  });

  const patchSel = (patch: Partial<Template>) => run(async () => {
    await updateTemplate(sel!.id, patch); setSel({ ...sel!, ...patch }); return '저장했습니다.';
  });

  return (
    <div className="page">
      <PageHead title="공문 양식" sub="기안할 때 고르는 양식과 기본 결재선을 관리합니다. 기관 전용 양식은 그 기관으로 기안할 때만 보입니다.">
        <button className={'btn' + (list?.length === 0 ? ' primary' : '')} disabled={busy} onClick={() => run(async () => {
          if (list?.length && !confirm('기본 양식을 최신으로 맞출까요?\n없는 양식은 새로 넣고, 같은 이름의 기본 양식은 파일만 새것으로 바꿉니다(결재선 설정은 그대로).')) return '취소했습니다.';
          const r = await installDefaultTemplates(units);
          return `기본 양식을 맞췄습니다. 새로 넣음 ${r.added}종, 파일 바꿈 ${r.updated}종 (기관별 외부공문·내부기안과 용도별 공문, 휴가신청서, 업무협조, 출장·회의록 등 별도서식).`;
        })}>기본 양식 설치</button>
      </PageHead>
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
      {!!list?.length && <SampleDocs run={run} busy={busy} />}
      <div className="two-col wide-right">
        <div>
          <section className="panel">
            <h2>양식 목록</h2>
            {list?.length === 0 && <p className="empty">등록된 양식이 없습니다. 오른쪽 위 '기본 양식 설치'를 누르세요.</p>}
            <ul className="tpl-list">
              {list?.map(t => (
                <li key={t.id} className={(sel?.id === t.id ? 'on ' : '') + (t.is_active ? '' : 'inactive')} onClick={() => setSel(t)}>
                  <b>{t.name}</b> <span className={`kind k-${t.kind === 'leave' ? 'form' : t.kind}`}>{KIND_LABEL[t.kind]}</span>
                  <small className="muted"> {unitName(t.unit_id)}</small>{!t.is_active && <span className="muted small"> (숨김)</span>}
                </li>
              ))}
            </ul>
          </section>
          <section className="panel">
            <h2>새 양식 올리기</h2>
            <p className="muted small">한글에서 만든 HWPX 파일. 기본 양식을 '한글 파일로 받기'로 내려받아 로고·문구를 고친 뒤 올리면 쉽습니다. 결재칸 등 누름틀 이름은 그대로 두세요.</p>
            <label>이름<input value={newT.name} onChange={e => setNewT({ ...newT, name: e.target.value })} placeholder="예: 후원금 영수증 발급 기안" /></label>
            <label>종류<select value={newT.kind} onChange={e => setNewT({ ...newT, kind: e.target.value as DocKind })}>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
            <label>기관{unitSelect(newT.unit_id, v => setNewT({ ...newT, unit_id: v }))}</label>
            <label>파일<input type="file" accept=".hwpx" onChange={e => setNewT({ ...newT, file: e.target.files?.[0] ?? null })} /></label>
            <button className="btn primary" disabled={busy || !newT.name || !newT.file} onClick={() => run(async () => {
              const bytes = new Uint8Array(await newT.file!.arrayBuffer());
              await inspect(bytes);
              await uploadTemplate({ name: newT.name, kind: newT.kind, unit_id: newT.unit_id || null, bytes });
              setNewT({ name: '', kind: 'internal', unit_id: '', file: null });
              return '양식을 올렸습니다.';
            })}>올리기</button>
          </section>
        </div>
        {sel ? (
          <section className="panel">
            <div className="panel-head">
              <h2>{sel.name}</h2>
              <div className="row gap">
                <button className="btn small" disabled={!preview} onClick={() => downloadBytes(preview!, `${sel.name}.hwpx`)}>한글 파일로 받기</button>
                <label className="btn small">파일 바꾸기<input type="file" accept=".hwpx" hidden onChange={e => {
                  const f = e.target.files?.[0];
                  if (f) run(async () => { const b = new Uint8Array(await f.arrayBuffer()); await inspect(b); await replaceTemplateFile(sel, b); const u = (await getTemplates()).find(x => x.id === sel.id)!; setSel(u); return '양식 파일을 바꿨습니다.'; });
                }} /></label>
                <button className="btn small ghost" onClick={() => patchSel({ is_active: !sel.is_active })}>{sel.is_active ? '숨기기' : '다시 쓰기'}</button>
                <button className="btn small danger" disabled={busy} onClick={removeSel}>삭제</button>
              </div>
            </div>
            <div className="row gap">
              <label>이름<input defaultValue={sel.name} key={sel.id + 'n'} onBlur={e => e.target.value !== sel.name && patchSel({ name: e.target.value })} /></label>
              <label>종류<select value={sel.kind} onChange={e => patchSel({ kind: e.target.value as DocKind })}>
                {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></label>
              <label>기관{unitSelect(sel.unit_id ?? '', v => patchSel({ unit_id: v || null }))}</label>
              <label>순서<input type="number" defaultValue={sel.sort_order} key={sel.id + 'o'} onBlur={e => Number(e.target.value) !== sel.sort_order && patchSel({ sort_order: Number(e.target.value) })} /></label>
            </div>
            <h3>기본 결재선 <small className="muted">(기안할 때 처음에 채워짐 · 결재칸 {cols}칸)</small></h3>
            <LineEditor me={me!} people={people} value={sel.default_line} max={Math.max(cols - 1, 0)}
              forTemplate onChange={ids => patchSel({ default_line: ids })} />
            <p className="muted small">기안하는 사람이 결재선에 들어 있으면 그 사람은 자동으로 빠집니다.</p>
            <div className="panel-head tpl-prev-head">
              <h3>{editing ? '양식 편집' : '미리보기'}</h3>
              {editing ? (
                <div className="row gap">
                  <button className="btn small ghost" disabled={busy} onClick={() => { if (confirm('고친 내용을 버리고 편집을 끝낼까요?')) setEditing(false); }}>취소</button>
                  <button className="btn small primary" disabled={busy || !studio} onClick={saveEdit}>{busy ? '저장 중…' : '양식 저장'}</button>
                </div>
              ) : <button className="btn small" disabled={!preview} onClick={() => setEditing(true)}><Icon name="pen" size={14} />편집하기</button>}
            </div>
            {editing && <p className="muted small">글자·표·로고를 바로 고치세요. 회색 칸(누름틀: 제목, 본문, 수신, 결재칸 등)은 기안할 때 자동으로 채워지는 곳이니 지우지 마세요.</p>}
            {editing
              ? <div className="tpl-editor"><HwpEditor onReady={setStudio} /></div>
              : <div className="tpl-preview"><DocPages bytes={preview} /></div>}
          </section>
        ) : <section className="panel"><p className="empty">왼쪽에서 양식을 고르세요.</p></section>}
      </div>
    </div>
  );
}

/** 처음 설치한 뒤 흐름을 보려고 예시 문서(내부기안·외부공문·업무협조·휴가신청서)를 만든다 */
function SampleDocs({ run, busy }: { run: (fn: () => Promise<string>) => Promise<void>; busy: boolean }) {
  const { me, people, units, main, settings } = useAuth();
  const [open, setOpen] = useState(false);
  const [unitId, setUnitId] = useState(me!.unit_id ?? main?.id ?? '');
  const [line, setLine] = useState<string[]>([]);
  if (!open) return (
    <div className="notice sample-bar">
      <span>처음 써 보신다면 예시 문서 4건(내부기안·외부공문·업무협조·휴가신청서)을 만들어 결재 흐름을 확인해 보세요.</span>
      <button className="btn small" onClick={() => setOpen(true)}>예시 문서 만들기</button>
    </div>
  );
  return (
    <section className="panel">
      <h2>예시 문서 만들기</h2>
      <p className="muted small">
        제목이 '[예시]'로 시작하는 문서 4건을 내 이름으로 만듭니다. 결재자를 고르면 바로 전송되어 그 사람의 결재 대기함에 들어가고,
        고르지 않으면 내 임시저장함에 남습니다. 결재가 끝난 문서는 실제 문서번호를 받으니, 번호를 아끼려면 결재자가 '반려'하면 됩니다.
      </p>
      <div className="row gap wrap">
        <label>기관<select value={unitId} onChange={e => setUnitId(e.target.value)}>{units.filter(u => u.is_active).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
      </div>
      <LineEditor me={me!} people={people} value={line} onChange={setLine} max={5} />
      <div className="row gap">
        <button className="btn primary" disabled={busy} onClick={() => run(async () => {
          const unit = units.find(u => u.id === unitId)!;
          const n = await makeSampleDocs({ me: me!, unit, main, people, settings: settings!, approvers: line });
          setOpen(false);
          return line.length ? `예시 문서 ${n}건을 전송했습니다. 결재자의 '결재 대기'에서 확인하세요.` : `예시 문서 ${n}건을 임시저장함에 만들었습니다.`;
        })}>{line.length ? '만들어 전송하기' : '임시저장으로 만들기'}</button>
        <button className="btn ghost" onClick={() => setOpen(false)}>닫기</button>
      </div>
    </section>
  );
}
