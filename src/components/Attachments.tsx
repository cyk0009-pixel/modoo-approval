// 공문 붙임 파일: 기안 화면에서는 올리고 지우고, 문서 화면에서는 보고 받는다
import { useEffect, useRef, useState } from 'react';
import {
  addAttachment, attachmentBytes, canPreview, isHwp, listAttachments, openAttachment, removeAttachment, saveAttachment,
} from '../lib/api';
import { errMsg } from '../lib/supabase';
import type { Attachment, Doc } from '../lib/types';
import { fmtSize } from '../lib/types';
import Icon from './Icon';
import DocPages from './DocPages';
import { shrinkPhoto, shrinkReceipt } from '../lib/image';

/** 파일 종류 표시 (작은 글자 꼬리표) */
export const fileExt = (name: string) => {
  const e = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? '').toLowerCase();
  return e === 'hwpx' ? 'HWP' : e === 'jpeg' ? 'JPG' : (e || 'FILE').toUpperCase().slice(0, 4);
};
export const FileTag = ({ name }: { name: string }) => <span className={`ftag ft-${fileExt(name).toLowerCase()}`}>{fileExt(name)}</span>;

/** 한글 파일 미리보기 (rhwp 로 쪽 그림) */
export function HwpPreview({ att, onClose }: { att: Attachment; onClose: () => void }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { attachmentBytes(att).then(setBytes).catch(e => setErr(errMsg(e))); }, [att]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal wide" onClick={e => e.stopPropagation()}>
        <div className="panel-head">
          <h2><FileTag name={att.name} />{att.name}</h2>
          <div className="row gap">
            <button className="btn small" onClick={() => saveAttachment(att)}><Icon name="download" size={16} />받기</button>
            <button className="btn small ghost" onClick={onClose}>닫기</button>
          </div>
        </div>
        {err ? <div className="error">{err}</div> : <div className="att-preview"><DocPages bytes={bytes} /></div>}
      </div>
    </div>
  );
}

/** 보기·받기 버튼 */
export function AttachActions({ a, onHwp }: { a: Attachment; onHwp: (a: Attachment) => void }) {
  const [busy, setBusy] = useState(false);
  const go = (fn: () => Promise<unknown>) => { setBusy(true); fn().catch(e => alert(errMsg(e))).finally(() => setBusy(false)); };
  return (
    <span className="att-actions">
      {isHwp(a) ? <button className="btn small ghost" disabled={busy} onClick={() => onHwp(a)}><Icon name="eye" size={16} />보기</button>
        : canPreview(a) ? <button className="btn small ghost" disabled={busy} onClick={() => go(() => openAttachment(a))}><Icon name="eye" size={16} />보기</button> : null}
      <button className="btn small" disabled={busy} onClick={() => go(() => saveAttachment(a))}><Icon name="download" size={16} />받기</button>
    </span>
  );
}

export default function Attachments({ doc, editable, maxKb, ensureDoc, onNames, receipt, inApproval }: {
  doc: Doc | null;
  inApproval?: boolean;                  // 문서 화면: 결재 중에 결재선 사람이 붙이고 뺀다
  receipt?: boolean;                     // 증빙(영수증) 자리: 사진을 컬러 150KB 로
  editable: boolean;
  maxKb: number;
  ensureDoc?: () => Promise<Doc>;        // 기안 화면: 아직 저장 전이면 임시저장부터
  onNames?: (names: string[]) => void;
}) {
  const [list, setList] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [hwp, setHwp] = useState<Attachment | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!doc) { setList([]); return; }
    listAttachments(doc.id).then(setList).catch(e => setErr(errMsg(e)));
  }, [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onNames?.(list.map(a => a.name)); }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  async function add(files: File[]) {
    if (!files.length) return;
    setErr('');
    if (files.some(f => f.type.startsWith('image/'))) {
      setBusy('사진 줄이는 중…');
      files = await Promise.all(files.map(f => (receipt ? shrinkReceipt : shrinkPhoto)(f)));
      setBusy('');
    }
    const big = files.filter(f => f.size > maxKb * 1024);
    if (big.length) { setErr(`${big.map(f => `'${f.name}'(${Math.round(f.size / 1024).toLocaleString()}KB)`).join(', ')} — 파일 1개당 ${maxKb.toLocaleString()}KB 이하만 올릴 수 있습니다.`); files = files.filter(f => !big.includes(f)); }
    if (!files.length) return;
    try {
      setBusy('준비 중…');
      const d = doc ?? await ensureDoc!();
      for (const [i, f] of files.entries()) {
        setBusy(`올리는 중 ${i + 1}/${files.length}`);
        const a = await addAttachment(d, f, maxKb);
        setList(l => [...l, a]);
      }
    } catch (e) { setErr(errMsg(e)); }
    setBusy('');
  }
  async function remove(a: Attachment) {
    if (!confirm(`'${a.name}' 을(를) ${inApproval ? '삭제할까요? 되돌릴 수 없습니다.' : '뺄까요?'}`)) return;
    try { await removeAttachment(a); setList(l => l.filter(x => x.id !== a.id)); } catch (e) { setErr(errMsg(e)); }
  }

  if (!editable && !list.length) return null;
  const total = list.reduce((n, a) => n + a.size, 0);
  return (
    <section className="attach-box">
      <h3><Icon name="clip" size={16} />첨부파일 {list.length > 0 && <small className="muted">{list.length}개 · {fmtSize(total)}</small>}</h3>
      {list.length > 0 && (
        <ul className="att-list">
          {list.map(a => (
            <li key={a.id}>
              {/* 이름은 윗줄에 다 보이게, 크기·버튼은 아랫줄에 */}
              <div className="att-top"><FileTag name={a.name} /><span className="att-name" title={a.name}>{a.name}</span></div>
              <div className="att-bottom">
                <small className="muted">{fmtSize(a.size)}</small>
                <span className="grow" />
                {(!editable || inApproval) && <AttachActions a={a} onHwp={setHwp} />}
                {editable && <button className="btn small ghost danger-text" onClick={() => remove(a)}><Icon name="trash" size={15} />삭제</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className={'drop' + (drag ? ' on' : '')}
          onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); add([...e.dataTransfer.files]); }}
          onClick={() => !busy && input.current?.click()}>
          {busy || <>파일을 끌어다 놓거나 <u>눌러서 고르세요</u></>}
          <small>{receipt ? '사진은 150KB 안팎으로 줄여 올립니다 · ' : '큰 사진은 줄여 올립니다 · '}파일 1개당 <b>{maxKb.toLocaleString()}KB</b>({(maxKb / 1024).toFixed(maxKb % 1024 ? 1 : 0)}MB) 이하 · 여러 개 가능</small>
          <input ref={input} type="file" multiple hidden onChange={e => { const f = [...(e.target.files ?? [])]; e.target.value = ''; add(f); }} />
        </div>
      )}
      {editable && receipt && <p className="muted small">결의서와 함께 결재자가 열어 보는 증빙·붙임 파일입니다. 결의서 화면에서 올린 증빙은 저장·전송할 때 여기에 저절로 붙습니다.</p>}
      {editable && inApproval && <p className="muted small">결재가 끝나기 전까지 기안자와 결재선 사람이 붙이거나 삭제할 수 있습니다.</p>}
      {editable && !receipt && !inApproval && <p className="muted small">공문은 표지입니다. 붙임 문서(계획서·명단·안내문 등)를 여기에 올리면 결재자와 직원 모두 함께 보고 받을 수 있습니다. 상신한 뒤에는 바꿀 수 없습니다.</p>}
      {err && <div className="error">{err}</div>}
      {hwp && <HwpPreview att={hwp} onClose={() => setHwp(null)} />}
    </section>
  );
}
