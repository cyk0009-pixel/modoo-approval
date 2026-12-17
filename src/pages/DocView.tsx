import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../lib/auth';
import { acctEditInApproval, canEditInApproval, addComment, adminRecall, approveDoc, download, getDoc, listComments, printDocs, rejectDoc, removeComment, reserveSubNo, signImages, withdrawDoc } from '../lib/api';
import { VOUCHER_NAME, docSheet } from '../lib/acct';
import { PumuiSheet, VoucherSheet, placeSigns, sealRule, type SealOf, type Sign } from './acct/sheets';
import { downloadBytes, openHwp, setFields } from '../lib/hwp';
import { errMsg, notifyChanged } from '../lib/supabase';
import type { Doc, DocComment, Step } from '../lib/types';
import { KIND_LABEL } from '../lib/types';
import Attachments from '../components/Attachments';
import DocPages from '../components/DocPages';
import Icon from '../components/Icon';
import { StatusBadge, fmtDateTime } from '../components/common';
import { toast, working } from '../components/Toast';
import { usePhone } from '../lib/usePhone';
import { StepProgress, stepSummary } from '../components/StepProgress';
import AcctEdit from './acct/AcctEdit';

const STEP_LABEL = { waiting: '대기', pending: '결재 차례', approved: '승인', rejected: '반려', skipped: '전결로 생략' };

export default function DocView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me, settings, units } = useAuth();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // 회계 결의서 결재 문서: 한글 파일 대신 얼려 둔 결의서를 기관 양식 그대로 보여 준다
  const [acct, setAcct] = useState<Awaited<ReturnType<typeof docSheet>>>(null);
  const [acctEdit, setAcctEdit] = useState(false);
  const [signs, setSigns] = useState<(Sign | null)[]>([]);
  const [sealOf, setSealOf] = useState<SealOf | undefined>(undefined);
  const [notes, setNotes] = useState<DocComment[]>([]);
  const [note, setNote] = useState('');
  const [sp] = useSearchParams();
  const phone = usePhone();
  const [sheet, setSheet] = useState<'approve' | 'reject' | 'delegate' | null>(null);

  const load = useCallback(async () => {
    const r = await getDoc(id!);
    setDoc(r.doc); setSteps(r.steps);
    listComments(r.doc.id).then(setNotes).catch(() => setNotes([]));
    setBytes(r.doc.file_path ? await download('docs', r.doc.file_path) : null);
    if (!r.doc.file_path) {
      const a = await docSheet(r.doc.id).catch(() => null);
      setAcct(a);
      if (a) {
        const imgs = await signImages(r.doc, r.steps);
        setSigns(placeSigns(a.sheet.book.approval_titles, r.steps, imgs));
        const rule = sealRule(r.steps, imgs); setSealOf(() => rule);
      }
    }
  }, [id]);
  useEffect(() => { load().catch(e => setMsg({ ok: false, text: errMsg(e) })); }, [load]);
  // 회계 결의서를 올린 문서면 결의서로 가는 버튼

  if (!doc) return <div className="page">{msg ? <div className="error">{msg.text}</div> : <p className="empty">불러오는 중…</p>}</div>;

  const myTurn = doc.status === 'in_progress' && steps.some(s => s.step_no === doc.current_step && s.approver_id === me!.id);
  const isDrafter = doc.drafter_id === me!.id;
  // 결재 중: 기안자·결재선 누구나 고칠 수 있다. 최종 결재 뒤에는 관리자만
  const editable = canEditInApproval(doc, steps, me!);
  const canWithdraw = isDrafter && doc.status === 'in_progress' && doc.current_step === 2;

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label); setMsg(null);
    try { const t = await working(fn(), label || '처리 중…'); if (t) { setMsg({ ok: true, text: t }); toast(t); } notifyChanged(); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
    setBusy('');
  }

  const lastStep = steps.length ? Math.max(...steps.map(s => s.step_no)) : 0;
  const canDelegate = myTurn && !!me!.can_delegate && doc.current_step! < lastStep;
  const delegate = () => run('전결 중…', async () => {
    const rest = steps.filter(s => s.step_no > doc.current_step!).map(s => `${s.position} ${s.name}`).join(', ');
    if (!phone && !confirm(`전결로 최종 결재할까요?\n남은 결재(${rest})는 생략되고, 결재란에는 내 칸에 '전결', 마지막 칸에 내 서명이 들어갑니다.`)) return;
    const r = await approveDoc(doc, me!, settings!, comment, units.find(u => u.id === doc.unit_id), { delegate: true, lastStep });
    setComment('');
    await load();
    return `전결로 최종 결재했습니다. 문서번호 ${r.doc_no}`;
  });
  const approve = () => run('승인 중…', async () => {
    const r = await approveDoc(doc, me!, settings!, comment, units.find(u => u.id === doc.unit_id));
    setComment('');
    await load();
    return r.status === 'approved' ? `최종 결재되었습니다. 문서번호 ${r.doc_no}` : '승인했습니다. 다음 결재자에게 넘어갔습니다.';
  });
  const reject = () => run('반려 중…', async () => {
    if (!phone && !confirm('이 문서를 반려할까요?')) return;
    await rejectDoc(doc, comment.trim());
    setComment('');
    await load();
    return '반려했습니다.';
  });
  const withdraw = () => run('회수 중…', async () => {
    if (!confirm('상신을 취소하고 임시저장 상태로 되돌릴까요?')) return;
    await withdrawDoc(doc);
    nav(`/compose?doc=${doc.id}`);
  });
  const canRecall = !!me!.is_admin && ['in_progress', 'approved'].includes(doc.status) && steps.length > 1;
  const recall = (mode: 'restart' | 'reject') => run('회수 중…', async () => {
    const what = doc.status === 'approved' ? '결재가 끝난 문서' : '결재 중인 문서';
    let reason = '';
    if (mode === 'reject') {
      const r = prompt(`${what}를 관리자 권한으로 반려합니다. 기안자가 고쳐서 다시 올리게 됩니다.\n반려 사유를 적어 주세요 (비워 두어도 됩니다).`, '');
      if (r === null) return;
      reason = r.trim();
    } else if (!confirm(`${what}를 회수해 처음부터 다시 결재합니다.\n기안자 결재만 남기고 나머지 결재(도장)는 지워지며, ${steps[1]?.name ?? '첫 결재자'}님부터 다시 결재합니다.${doc.doc_no ? `\n문서번호 ${doc.doc_no} 는 그대로 두었다가 다시 완료되면 같은 번호로 붙습니다.` : ''}\n진행할까요?`)) return;
    await adminRecall(doc, mode, reason);
    await load();
    return mode === 'restart' ? '회수했습니다. 첫 결재자부터 다시 결재합니다.' : '반려했습니다. 기안자가 고쳐서 다시 올리면 됩니다.';
  });
  const recallEl = canRecall && (
    <div className="admin-recall">
      <b>관리자</b> <small className="muted">결재 중이거나 끝난 문서를 되돌립니다</small>
      <div className="side-actions wrap">
        <button className="btn" disabled={!!busy} onClick={() => recall('restart')}><Icon name="undo" size={16} />처음부터 다시 결재</button>
        <button className="btn danger" disabled={!!busy} onClick={() => recall('reject')}>반려로 돌리기</button>
      </div>
    </div>
  );
  const canEdit = !acct && !!doc.file_path && editable;
  const editBtn = editable && (acct?.voucher_id
    ? <button className="btn" disabled={!!busy} onClick={() => setAcctEdit(true)}><Icon name="pen" size={16} />결의서 고치기</button>
    : canEdit ? <button className="btn" disabled={!!busy} onClick={() => nav(`/doc/${doc.id}/edit`)}><Icon name="pen" size={16} />문서 고치기</button> : null);
  const acctEditEl = acctEdit && acct && (
    <AcctEdit sheet={acct.sheet} busy={!!busy} onClose={() => setAcctEdit(false)}
      onSave={(v, lines) => run('결의서 고치는 중…', async () => {
        await acctEditInApproval(doc.id, v, lines);
        setAcctEdit(false);
        await load();
        return '결의서를 고쳤습니다. 결재선 사람들에게 고친 내용이 보입니다.';
      })} />
  );
  const subNo = () => run('', async () => {
    if (!confirm(`${doc.doc_no} 아래에 가지번호(예: ${doc.doc_no}-1)를 따서 ${fmtDateTime(doc.completed_at!).slice(0, 10)} 날짜로 새 기안을 씁니다.\n결재가 끝나면 그 번호·날짜로 완료됩니다. 진행할까요?`)) return;
    const r = await reserveSubNo(doc.id);
    toast(`가지번호 ${r.doc_no} 을(를) 땄습니다`);
    nav(`/compose?doc=${r.id}`);
  });
  const postNote = () => run('', async () => {
    if (!note.trim()) return;
    const c = await addComment(doc.id, note.trim());
    setNotes(n => [...n, c]); setNote('');
    toast('검토의견을 남겼습니다');
  });
  const saveFile = () => run('', async () => {
    let b = bytes!;
    if (doc.doc_no) { const h = await openHwp(b); setFields(h, { 문서번호: doc.doc_no }); b = h.exportHwpx(); h.free(); }
    downloadBytes(b, `${doc.doc_no ? doc.doc_no + ' ' : ''}${doc.title}.hwpx`.replace(/[\\/:*?"<>|]/g, '_'));
  });

  const notesEl = (
    <>
      <ul className="notes">
        {steps.filter(s => s.comment).map(s => (
          <li key={'s' + s.step_no} className="note">
            <div className="note-head"><b>{s.name}</b> <small>{s.position}</small> <span className={`tl-state st-${s.status}`}>{s.step_no === 1 ? '기안' : STEP_LABEL[s.status]}</span><small className="muted">{s.acted_at ? fmtDateTime(s.acted_at) : ''}</small></div>
            <div className="note-body">{s.comment}</div>
          </li>
        ))}
        {notes.map(c => (
          <li key={c.id} className={`note ${c.kind}`}>
            <div className="note-head"><b>{c.name}</b> <small>{c.position}</small>{c.kind === 'edit' && <span className="tl-state st-edit">수정</span>}<small className="muted">{fmtDateTime(c.created_at)}</small>
              {c.kind === 'note' && (c.author_id === me!.id || me!.is_admin) && (
                <button className="link-btn" onClick={() => run('', async () => { if (!confirm('이 의견을 지울까요?')) return; await removeComment(c.id); setNotes(n => n.filter(x => x.id !== c.id)); })}>지우기</button>
              )}
            </div>
            <div className="note-body">{c.body}</div>
          </li>
        ))}
        {!notes.length && !steps.some(s => s.comment) && <li className="muted small">아직 의견이 없습니다.</li>}
      </ul>
      <div className="note-add">
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="의견 남기기 (예: 붙임 서류 확인했습니다)"
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) postNote(); }} />
        <button className="btn small" disabled={!note.trim() || !!busy} onClick={postNote}>남기기</button>
      </div>
    </>
  );
  const docEl = acct ? (
    <div className="a4-stack acct-doc">
      {acct.sheet.voucher.pumui && <PumuiSheet s={acct.sheet} signs={signs} sealOf={sealOf} />}
      <VoucherSheet s={acct.sheet} signs={signs} sealOf={sealOf} />
    </div>
  ) : <DocPages bytes={bytes} docNo={doc.doc_no} />;

  // ── 스마트폰: 문서 확인 → 아래 큰 단추로 바로 결재 ──
  if (phone) {
    const drafter = steps.find(s => s.step_no === 1);
    const ready = !!bytes || !!acct;
    const confirmSheet = sheet && (
      <div className="psheet-dim" onClick={() => !busy && setSheet(null)}>
        <div className="psheet" role="dialog" aria-modal onClick={e => e.stopPropagation()}>
          <h2>{sheet === 'approve' ? '이 문서를 승인할까요?' : sheet === 'delegate' ? '전결로 최종 결재할까요?' : '이 문서를 반려할까요?'}</h2>
          <p className="psheet-title">{doc.title}</p>
          {sheet === 'delegate' && <p className="muted">남은 결재는 생략되고 여기서 최종 결재됩니다.</p>}
          <label>{sheet === 'reject' ? '반려 사유 (적지 않아도 됩니다)' : '의견 (적지 않아도 됩니다)'}
            <textarea rows={3} value={comment} onChange={e => setComment(e.target.value)} placeholder={sheet === 'reject' ? '예) 예산 항목을 다시 확인해 주세요' : '예) 승인합니다'} />
          </label>
          {msg && !msg.ok && <div className="error">{msg.text}</div>}
          <div className="psheet-btns">
            <button className="btn pbig" disabled={!!busy} onClick={() => setSheet(null)}>취소</button>
            {sheet === 'reject'
              ? <button className="btn pbig pbig-red" disabled={!!busy} onClick={async () => { await reject(); setSheet(null); }}>{busy || '반려하기'}</button>
              : <button className="btn primary pbig" disabled={!!busy || !ready} onClick={async () => { await (sheet === 'delegate' ? delegate() : approve()); setSheet(null); }}>{busy || (sheet === 'delegate' ? '전결하기' : '승인하기')}</button>}
          </div>
        </div>
      </div>
    );
    return (
      <div className={'pview' + (myTurn ? ' has-bar' : '')}>
        <header className="pview-head">
          <div className="row gap"><span className={`kind k-${doc.series}`}>{KIND_LABEL[doc.kind]}</span><StatusBadge status={doc.status} />{doc.doc_no && <span className="docno">{doc.doc_no}</span>}</div>
          <h1 className="pview-title">{doc.title}</h1>
          {drafter && <div className="pview-who">기안 {drafter.name} {drafter.position} · {fmtDateTime(doc.submitted_at ?? doc.created_at).slice(0, 10)}</div>}
          {myTurn && <div className="pview-turn">지금 내 결재 차례입니다. 문서를 확인하고 아래 단추를 누르세요.</div>}
          <div className="pview-sum">{stepSummary(steps, doc.status)}</div>
          <StepProgress steps={steps} current={doc.current_step} />
        </header>
        {msg && <div className={msg.ok ? 'notice pview-msg' : 'error pview-msg'}>{msg.text}</div>}
        <div className="pview-doc">{docEl}</div>
        <section className="pview-sec"><Attachments doc={doc} editable={editable} inApproval maxKb={settings!.attach_max_kb} /></section>
        <section className="pview-sec"><h2>검토의견</h2>{notesEl}</section>
        <section className="pview-sec side-actions wrap">
          {canWithdraw && <button className="btn" disabled={!!busy} onClick={withdraw}>회수</button>}
          {isDrafter && doc.status === 'rejected' && <button className="btn primary" onClick={() => nav(acct ? `/acct/approve?doc=${doc.id}` : `/compose?doc=${doc.id}`)}>고쳐서 다시 상신</button>}
          {editBtn}
          {!acct && <button className="btn" disabled={!bytes} onClick={saveFile}><Icon name="download" size={16} />한글 파일로 받기</button>}
        </section>
        {recallEl && <section className="pview-sec">{recallEl}</section>}
        {myTurn && (
          <div className="pdecide">
            {canDelegate && <button className="btn pdecide-sub" disabled={!!busy || !ready} onClick={() => { setMsg(null); setSheet('delegate'); }}>전결</button>}
            <button className="btn pbig pbig-red" disabled={!!busy} onClick={() => { setMsg(null); setSheet('reject'); }}><Icon name="undo" size={22} />반려</button>
            <button className="btn primary pbig" disabled={!!busy || !ready} onClick={() => { setMsg(null); setSheet('approve'); }}><Icon name="check" size={24} />승인</button>
          </div>
        )}
        {confirmSheet}
        {acctEditEl}
      </div>
    );
  }

  return (
    <div className="view">
      <div className="view-doc">
        {acct ? (
          <div className="a4-stack acct-doc">
            {acct.sheet.voucher.pumui && <PumuiSheet s={acct.sheet} signs={signs} sealOf={sealOf} />}
            <VoucherSheet s={acct.sheet} signs={signs} sealOf={sealOf} />
          </div>
        ) : <DocPages bytes={bytes} docNo={doc.doc_no} />}
      </div>
      <aside className="side-panel">
        <div className="view-meta">
          <span className={`kind k-${doc.series}`}>{KIND_LABEL[doc.kind]}</span> <StatusBadge status={doc.status} />
          <h2>{doc.title}</h2>
          {doc.doc_no && <div className="docno">{doc.doc_no}</div>}
        </div>

        <Attachments doc={doc} editable={editable} inApproval maxKb={settings!.attach_max_kb} />

        <h3>결재 진행</h3>
        <ol className="timeline">
          {steps.map(s => (
            <li key={s.step_no} className={`tl tl-${s.status}`}>
              <div className="tl-head">
                <b>{s.name}</b> <small>{s.position}</small>{s.kind === 'coop' && <span className="tag coop-tag">협조</span>}
                <span className={`tl-state st-${s.delegated ? 'delegated' : s.status}`}>{s.step_no === 1 ? '기안' : s.delegated ? '전결' : STEP_LABEL[s.status]}</span>
              </div>
              {s.acted_at && <div className="tl-date">{fmtDateTime(s.acted_at)}</div>}
              {s.comment && <div className="tl-comment">“{s.comment}”</div>}
            </li>
          ))}
        </ol>

        <h3>검토의견</h3>
        <ul className="notes">
          {steps.filter(s => s.comment).map(s => (
            <li key={'s' + s.step_no} className="note">
              <div className="note-head"><b>{s.name}</b> <small>{s.position}</small> <span className={`tl-state st-${s.status}`}>{s.step_no === 1 ? '기안' : STEP_LABEL[s.status]}</span><small className="muted">{s.acted_at ? fmtDateTime(s.acted_at) : ''}</small></div>
              <div className="note-body">{s.comment}</div>
            </li>
          ))}
          {notes.map(c => (
            <li key={c.id} className={`note ${c.kind}`}>
              <div className="note-head"><b>{c.name}</b> <small>{c.position}</small>{c.kind === 'edit' && <span className="tl-state st-edit">수정</span>}<small className="muted">{fmtDateTime(c.created_at)}</small>
                {c.kind === 'note' && (c.author_id === me!.id || me!.is_admin) && (
                  <button className="link-btn" onClick={() => run('', async () => { if (!confirm('이 의견을 지울까요?')) return; await removeComment(c.id); setNotes(n => n.filter(x => x.id !== c.id)); })}>지우기</button>
                )}
              </div>
              <div className="note-body">{c.body}</div>
            </li>
          ))}
          {!notes.length && !steps.some(s => s.comment) && <li className="muted small">아직 의견이 없습니다.</li>}
        </ul>
        <div className="note-add">
          <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="의견 남기기 (예: 붙임 서류 확인했습니다)"
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) postNote(); }} />
          <button className="btn small" disabled={!note.trim() || !!busy} onClick={postNote}>남기기</button>
        </div>

        {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}

        {myTurn && (
          <div className="decide">
            {sp.get('decide') && <div className="notice">고친 문서를 저장했습니다. 확인하고 승인하세요.</div>}
            {editable && <div className="edit-row">{editBtn}</div>}
            <textarea placeholder="검토의견 (선택) 예) 승인합니다. 일정은 꼭 다시 확인하세요. / 반려 사유도 여기 적습니다 (안 적어도 반려됩니다)" value={comment} onChange={e => setComment(e.target.value)} rows={3} />
            <div className="side-actions">
              <button className="btn danger" disabled={!!busy} onClick={reject}>반려</button>
              {canDelegate && <button className="btn" disabled={!!busy || (!bytes && !acct)} onClick={delegate} title="남은 결재를 생략하고 여기서 최종 결재">전결</button>}
              <button className="btn primary" disabled={!!busy || (!bytes && !acct)} onClick={approve}>{busy || '승인'}</button>
            </div>
          </div>
        )}

        <div className="side-actions wrap">
          {canWithdraw && <button className="btn" disabled={!!busy} onClick={withdraw}>회수</button>}
          {isDrafter && doc.status === 'rejected' && <button className="btn primary" onClick={() => nav(acct ? `/acct/approve?doc=${doc.id}` : `/compose?doc=${doc.id}`)}>고쳐서 다시 상신</button>}
          {acct?.voucher_id && (me!.is_admin || me!.can_account) && (
            <button className="btn" onClick={() => nav(`/acct?${new URLSearchParams({ book: acct.book_id, v: acct.voucher_id! })}`)}>
              <Icon name="wallet" size={16} />{VOUCHER_NAME[acct.sheet.voucher.side]} {acct.sheet.voucher.voucher_no}
            </button>
          )}
          {!acct && doc.status === 'approved' && (me!.is_admin || me!.can_account) && (
            <button className="btn" onClick={() => nav(`/acct?${new URLSearchParams({ unit: doc.unit_id ?? '', doc: doc.id })}`)}><Icon name="wallet" size={16} />회계에 기록</button>
          )}
          {!myTurn && editBtn}
          {!acct && doc.status === 'approved' && doc.doc_no && <button className="btn" disabled={!!busy} onClick={subNo} title="이 문서번호 아래 가지번호(-1, -2…)를 따서 같은 날짜로 새 기안을 씁니다"><Icon name="plus" size={16} />가지번호 따기</button>}
          {acct?.voucher_id
            ? <button className="btn" onClick={() => nav(`/acct?${new URLSearchParams({ book: acct.book_id, copy: acct.voucher_id! })}`)} title="이 결의서를 복사해 새 결의서로 씁니다"><Icon name="pen" size={16} />복사 후 편집</button>
            : !acct && <button className="btn" onClick={() => nav(`/compose?copy=${doc.id}`)} title="이 공문을 복사해 새 기안으로 씁니다"><Icon name="pen" size={16} />복사 후 편집</button>}
          {acct ? <button className="btn" onClick={() => window.print()}><Icon name="print" size={16} />인쇄</button> : <>
            <button className="btn" disabled={!bytes || !!busy} onClick={() => run('', async () => { await printDocs([doc]); })}><Icon name="print" size={16} />인쇄</button>
            <button className="btn" disabled={!bytes} onClick={saveFile}><Icon name="download" size={16} />한글 파일로 받기</button>
          </>}
        </div>
        {recallEl}
        {acctEditEl}
      </aside>
    </div>
  );
}
