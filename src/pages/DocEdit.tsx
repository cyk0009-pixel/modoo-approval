import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { RhwpEditor } from '@rhwp/editor';
import { unitTitle, useAuth } from '../lib/auth';
import { canEditInApproval, download, getDoc, replaceDocFile } from '../lib/api';
import { bodyText, openHwp } from '../lib/hwp';
import { errMsg, notifyChanged } from '../lib/supabase';
import type { Doc, Step } from '../lib/types';
import HwpEditor from '../components/HwpEditor';
import Icon from '../components/Icon';
import { toast } from '../components/Toast';

/**
 * 결재 중 문서를 지금 결재 차례인 사람이, 결재 완료 문서를 관리자가 직접 고친다.
 * 고친 내용은 새 파일로 저장되고(이전 파일은 남는다) 검토의견에 '고쳤습니다' 기록이 남는다.
 */
export default function DocEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me, units, main } = useAuth();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [studio, setStudio] = useState<RhwpEditor | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const opened = useRef(false);

  useEffect(() => { getDoc(id!).then(r => { setDoc(r.doc); setSteps(r.steps); }).catch(e => setMsg({ ok: false, text: errMsg(e) })); }, [id]);

  const myTurn = !!doc && doc.status === 'in_progress' && steps.some(s => s.step_no === doc.current_step && s.approver_id === me!.id);
  const canEdit = !!doc && !!doc.file_path && canEditInApproval(doc, steps, me!);

  useEffect(() => {
    if (!studio || !doc || !canEdit || opened.current) return;
    opened.current = true;
    download('docs', doc.file_path!)
      .then(b => studio.loadFile(b.slice().buffer, '문서.hwpx', { skipUnsavedGuard: true }))
      .catch(e => setMsg({ ok: false, text: errMsg(e) }));
  }, [studio, doc, canEdit]);

  async function save(thenApprove: boolean) {
    if (!doc || !studio) return;
    setBusy('저장 중…'); setMsg(null);
    try {
      const bytes = await studio.exportHwpx();
      const unit = units.find(u => u.id === doc.unit_id) ?? main;
      const h = await openHwp(bytes);
      const text = bodyText(h, [unitTitle(unit, main), unit?.sender_title ?? '']);
      h.free();
      await replaceDocFile(doc, bytes, text);
      await studio.notifySaved().catch(() => {});
      notifyChanged();
      toast('고친 문서를 저장했습니다');
      nav(`/doc/${doc.id}${thenApprove && myTurn ? '?decide=1' : ''}`);
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); }
    setBusy('');
  }

  if (!doc) return <div className="page">{msg ? <div className="error">{msg.text}</div> : <p className="empty">불러오는 중…</p>}</div>;
  if (!canEdit) return <div className="page"><div className="error">이 문서를 고칠 수 없습니다. 결재 중에는 기안자와 결재선 사람이, 결재가 끝난 뒤에는 관리자만 고칠 수 있습니다.</div></div>;

  return (
    <div className="compose">
      <div className="compose-form edit-head">
        <div>
          <b>{doc.status === 'approved' ? '결재 완료 문서 고치기 (관리자)' : '결재하면서 문서 고치기'}</b>
          <span className="muted"> · {doc.doc_no ? `${doc.doc_no} ` : ''}{doc.title}</span>
        </div>
      </div>
      <div className="compose-body">
        <HwpEditor onReady={setStudio} />
        <aside className="side-panel">
          <h3>고치기</h3>
          <p className="muted small">편집기에서 바로 고친 뒤 저장하세요. 고친 내용은 새 파일로 남고, 이전 파일도 보관됩니다.
            검토의견에 <b>'{me!.name}님이 문서를 고쳤습니다'</b> 기록이 자동으로 남아 기안자와 다른 결재자도 알 수 있습니다.</p>
          {doc.status === 'approved' && <p className="muted small">결재 완료 문서입니다. 문서번호·결재 서명은 그대로 두고 내용만 고치세요.</p>}
          {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
          <div className="side-actions">
            <button className="btn ghost" disabled={!!busy} onClick={() => nav(`/doc/${doc.id}`)}>취소</button>
            <button className="btn" disabled={!!busy || !studio} onClick={() => save(false)}>{busy || '저장'}</button>
            {myTurn && <button className="btn primary" disabled={!!busy || !studio} onClick={() => save(true)}><Icon name="check" size={16} />저장하고 결재하러 가기</button>}
          </div>
        </aside>
      </div>
    </div>
  );
}
