import { getFile } from '../../lib/files';
import { useEffect, useState } from 'react';
import { toast, working } from '../../components/Toast';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../lib/auth';
import { addAttachment, listAttachments, createDraft, deleteDraft, getDoc, getPresets, savePreset, submitSheetDoc, updateDraft } from '../../lib/api';
import { errMsg } from '../../lib/supabase';
import type { Doc, Preset } from '../../lib/types';
import {
  VOUCHER_NAME, approvalBusy, approvalHref, approvals, approversFor, docSheet, getBanks, getBooks, getChart, getVoucher, linkDoc, listReceipts, won,
  type Receipt,
} from '../../lib/acct';
import LineEditor from '../../components/LineEditor';
import Attachments from '../../components/Attachments';
import { PumuiSheet, VoucherSheet, makeSheet, type Sheet } from './sheets';

/**
 * 결의서 결재 올리기: /acct/approve?voucher=… (새로) 또는 ?doc=… (임시저장·반려 문서 이어서)
 * 결재 문서는 한글 파일 없이 기관 결의서·품의서 양식 그대로 보인다. 상신할 때의 결의서 내용을 얼려 둔다.
 */
export default function Approve() {
  const { me, people, settings, main } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [voucherId, setVoucherId] = useState<string | null>(null);
  const [bookId, setBookId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [doc, setDoc] = useState<Doc | null>(null);
  const [line, setLine] = useState<string[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [withReceipts, setWithReceipts] = useState(true);
  const [attKey, setAttKey] = useState(0);   // 증빙을 붙인 뒤 첨부 목록을 다시 읽게
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  /** 결의서의 지금 내용 (화면 미리보기용. 상신할 때 DB에서 다시 얼린다) */
  async function liveSheet(vid: string) {
    const { voucher, lines } = await getVoucher(vid);
    const [books, chart, banks, rc] = await Promise.all([getBooks(), getChart(voucher.book_id), getBanks(voucher.book_id), listReceipts(vid)]);
    const book = books.find(b => b.id === voucher.book_id)!;
    setReceipts(rc);
    return { book, voucher, sheet: makeSheet(book, chart, banks, voucher, lines, main?.name ?? '') };
  }

  useEffect(() => {
    getPresets().then(setPresets).catch(() => {});
    const vid = sp.get('voucher'), did = sp.get('doc');
    (async () => {
      if (did) {
        const { doc: d, steps } = await getDoc(did);
        if (d.drafter_id !== me!.id || !['draft', 'rejected'].includes(d.status)) { nav(`/doc/${did}`, { replace: true }); return; }
        const frozen = await docSheet(did);
        if (!frozen) { nav(`/compose?doc=${did}`, { replace: true }); return; }
        setDoc(d); setUnitId(d.unit_id); setBookId(frozen.book_id); setVoucherId(frozen.voucher_id);
        setLine(steps.filter(s => s.step_no > 1).map(s => s.approver_id));
        setSheet(frozen.voucher_id ? (await liveSheet(frozen.voucher_id)).sheet : frozen.sheet);
        if (!frozen.voucher_id) setMsg({ ok: false, text: '이 문서의 결의서가 지워졌습니다. 결재 문서에는 올릴 때의 내용이 남아 있습니다.' });
        else if (d.status === 'rejected') setMsg({ ok: false, text: '반려된 결의서입니다. 결의서를 고친 뒤 다시 상신하세요. 상신할 때 지금 결의서 내용으로 바뀝니다.' });
      } else if (vid) {
        const { book, voucher, sheet: sh } = await liveSheet(vid);
        // 이미 결재 문서가 있으면 그리로
        const a = (await approvals(book.id, voucher.entry_date, voucher.entry_date)).get(vid);
        if (a && (approvalBusy(a) || a.status === 'draft')) { nav(approvalHref(a), { replace: true }); return; }
        setVoucherId(vid); setBookId(book.id); setUnitId(book.unit_id ?? me!.unit_id ?? main?.id ?? '');
        setLine(approversFor(book, people, me!.id));
        setSheet(sh);
      }
    })().catch(e => setMsg({ ok: false, text: errMsg(e) }));
  }, [sp]); // eslint-disable-line react-hooks/exhaustive-deps

  const v = sheet?.voucher;
  const title = v ? `${VOUCHER_NAME[v.side]}${v.pumui ? '·품의서' : ''} ${v.voucher_no} ${v.summary}`.slice(0, 200) : '';
  const fields = () => ({ title, recipient: '내부결재', unit_id: unitId, body_text: `${v!.voucher_no} ${v!.summary} ${won(v!.amount)}원` });
  const cols = sheet?.book.approval_titles.length ?? 0;

  async function ensureDoc() {
    if (doc) return doc;
    const d = await createDraft({ template_id: null, kind: 'form', ...fields() });
    try { await linkDoc(voucherId!, d.id); } catch (e) { await deleteDraft(d).catch(() => {}); throw e; }
    await syncReceipts(d);
    setDoc(d);
    nav(`/acct/approve?doc=${d.id}`, { replace: true });
    return d;
  }
  /** 결의서 증빙 파일 중 아직 결재 문서에 안 붙은 것을 붙인다 (결재자는 회계 권한이 없어도 첨부로 본다) */
  async function syncReceipts(d: Doc) {
    if (!withReceipts || !voucherId) return;
    const rc = await listReceipts(voucherId);
    setReceipts(rc);
    const have = new Set((await listAttachments(d.id)).map(a => `${a.name}|${a.size}`));
    let n = 0;
    for (const r of rc) {
      if (have.has(`${r.name}|${r.size}`)) continue;
      // 증빙은 R2 에 있을 수 있다 (store 를 보고 받아 온다)
      const bytes = await getFile('receipts', r.path, r.store);
      await addAttachment(d, new File([bytes], r.name, { type: r.mime || 'application/octet-stream' }), settings!.attach_max_kb)
        .then(() => { n++; }).catch(e => setMsg({ ok: false, text: `증빙 '${r.name}'을 붙이지 못했습니다: ${errMsg(e)}` }));
    }
    if (n) setAttKey(k => k + 1);
  }
  /** 문서 제목과 얼려 둔 결의서를 지금 내용으로 */
  async function refresh(d: Doc) {
    if (voucherId) await linkDoc(voucherId, d.id);
    return updateDraft(d, fields());
  }

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label); setMsg(null);
    try { const t = await working(fn(), label || '처리 중…'); if (t) { setMsg({ ok: true, text: t }); toast(t); } } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
    setBusy('');
  }
  const save = () => run('저장 중…', async () => {
    const d = await ensureDoc();
    setDoc(await refresh(d));
    await syncReceipts(d);
    return '임시저장했습니다.';
  });
  const submit = () => run('전송 중…', async () => {
    if (!voucherId) throw new Error('결의서가 지워져 상신할 수 없습니다');
    if (!sheet?.voucher.amount) throw new Error('결의서 금액이 0원입니다. 결의서 화면에서 금액을 넣고 저장한 뒤 올리세요.');
    if (!line.length) throw new Error('결재자를 1명 이상 지정하세요');
    if (line.length > cols - 1) throw new Error(`이 시설의 결재란은 ${cols}칸입니다(담당 포함). 결재자를 줄이거나 회계 설정에서 결재란을 늘리세요.`);
    const names = [me!.name, ...line.map(id => people.find(p => p.id === id)?.name)].join(' → ');
    if (!confirm(`결재선: ${names}\n전송하면 내 결재(기안)가 끝나고 다음 결재자에게 넘어갑니다. 전송할까요? 전송하면 결의서의 지금 내용이 결재 문서에 고정됩니다.`)) return;
    const d = await refresh(await ensureDoc());
    await syncReceipts(d);
    await submitSheetDoc(d, line, me!, settings!);
    nav(`/doc/${d.id}`);
  });
  const reload = () => run('', async () => {
    if (!voucherId) return;
    setSheet((await liveSheet(voucherId)).sheet);
    return '결의서의 지금 내용을 불러왔습니다.';
  });
  const remove = () => run('삭제 중…', async () => {
    if (!doc || !confirm('임시저장한 결재 문서를 지울까요? 결의서는 그대로 남습니다.')) return;
    await deleteDraft(doc);
    nav(`/acct?${new URLSearchParams({ book: bookId, ...(voucherId ? { v: voucherId } : {}) })}`);
  });
  const addPreset = (name: string) => run('', async () => {
    const p = await savePreset(name, line);
    setPresets(ps => [...ps, p]);
    return `'${name}' 결재선을 저장했습니다.`;
  });

  return (
    <div className="compose acct-approve">
      <div className="compose-body">
        <div className="sheet-scroll">
          {!sheet ? <p className="empty">{msg?.text ?? '불러오는 중…'}</p> : (
            <div className="a4-stack">
              {sheet.voucher.pumui && <PumuiSheet s={sheet} />}
              <VoucherSheet s={sheet} />
            </div>
          )}
        </div>
        <aside className="side-panel">
          <h3>결의서 결재</h3>
          {v && (
            <div className="acct-box">
              <p className="acct-line"><b>{v.voucher_no}</b> {VOUCHER_NAME[v.side]}{v.pumui ? ' · 품의서' : ''}</p>
              <p className="acct-line">{v.summary}</p>
              <p className="acct-line strong">{won(v.amount)}원 <span className="muted small">{sheet!.book.name}</span></p>
              <div className="row gap">
                {voucherId && <button type="button" className="btn small" onClick={() => nav(`/acct?${new URLSearchParams({ book: bookId, v: voucherId })}`)}>결의서 고치기</button>}
                {voucherId && doc && <button type="button" className="btn small" disabled={!!busy} onClick={reload}>지금 내용 불러오기</button>}
              </div>
              <p className="muted small">왼쪽은 결재 문서에 보일 결의서{v.pumui ? '·품의서' : ''}입니다. 결재란 칸은 회계 설정의 시설 결재란을 따릅니다.</p>
            </div>
          )}
          <h3>결재선</h3>
          <LineEditor me={me!} people={people} value={line} onChange={setLine} max={Math.max(cols - 1, 1)} presets={presets} onSavePreset={addPreset} />
          {receipts.length > 0 && (!doc || ['draft', 'rejected'].includes(doc.status)) && (
            <label className="inline check"><input type="checkbox" checked={withReceipts} onChange={e => setWithReceipts(e.target.checked)} />
              증빙 파일 {receipts.length}개를 붙임으로 올리기</label>
          )}
          <Attachments key={attKey} receipt doc={doc} editable={!doc || ['draft', 'rejected'].includes(doc.status)} maxKb={settings!.attach_max_kb} ensureDoc={ensureDoc} />
          {msg && sheet && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
          <div className="side-actions">
            {doc?.status === 'draft' && <button className="btn ghost" disabled={!!busy} onClick={remove}>삭제</button>}
            <button className="btn" disabled={!!busy || !sheet || !voucherId} onClick={save}>임시저장</button>
            <button className="btn primary" disabled={!!busy || !sheet || !voucherId} onClick={submit}>{busy || '전송하기'}</button>
          </div>
        </aside>
      </div>
    </div>
  );
}
