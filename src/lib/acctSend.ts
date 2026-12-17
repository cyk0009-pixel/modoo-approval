// 결의서 전송: 저장한 결의서를 결재 문서로 만들어(또는 임시저장·반려된 문서를 이어) 바로 결재선에 올린다.
// 결의서 화면의 '전송하기'와 결의서 결재 화면이 같이 쓴다.
import { getFile } from './files';
import { addAttachment, createDraft, deleteDraft, getDoc, listAttachments, submitSheetDoc, updateDraft } from './api';
import { VOUCHER_NAME, approvals, getVoucher, linkDoc, listReceipts } from './acct';
import type { Doc, OrgSettings, Profile } from './types';

const won = (n: number) => n.toLocaleString('ko-KR');

/** 결의서 증빙 파일 중 결재 문서에 아직 안 붙은 것을 붙인다 (결재자는 회계 권한이 없어도 첨부로 본다). 못 붙인 파일 이름들을 돌려준다 */
export async function syncReceipts(voucherId: string, d: Doc, maxKb: number) {
  const rc = await listReceipts(voucherId);
  const have = new Set((await listAttachments(d.id)).map(a => `${a.name}|${a.size}`));
  const failed: string[] = [];
  for (const r of rc) {
    if (have.has(`${r.name}|${r.size}`)) continue;
    try {
      // 증빙은 R2 에 있을 수 있다 (store 를 보고 받아 온다)
      const bytes = await getFile('receipts', r.path, r.store);
      await addAttachment(d, new File([bytes], r.name, { type: r.mime || 'application/octet-stream' }), maxKb);
    } catch { failed.push(r.name); }
  }
  return failed;
}

/** 결의서를 결재에 올린다. 결재 문서 id 를 돌려준다 */
export async function sendVoucher(o: {
  voucherId: string; line: string[]; cols: number; unitId: string; me: Profile; settings: OrgSettings;
}) {
  const { voucher: v } = await getVoucher(o.voucherId);
  if (!v.amount) throw new Error('결의서 금액이 0원입니다. 금액을 넣어야 결재에 올릴 수 있습니다. (결의서는 저장해 두었습니다)');
  if (!o.line.length) throw new Error('결재자를 1명 이상 고르세요 (결의서는 저장해 두었습니다)');
  if (o.cols && o.line.length > o.cols - 1) throw new Error(`이 시설의 결재란은 ${o.cols}칸입니다(담당 포함). 결재자를 줄이세요.`);
  const fields = {
    title: `${VOUCHER_NAME[v.side]}${v.pumui ? '·품의서' : ''} ${v.voucher_no} ${v.summary}`.slice(0, 200),
    recipient: '내부결재', unit_id: o.unitId, body_text: `${v.voucher_no} ${v.summary} ${won(v.amount)}원`,
  };
  // 이미 이어진 결재 문서가 있으면: 결재 중·완료면 못 올리고, 임시저장·반려면 그 문서로
  const a = (await approvals(v.book_id, v.entry_date, v.entry_date)).get(v.id);
  if (a && (a.status === 'in_progress' || a.status === 'approved')) throw new Error('이 결의서는 이미 결재 중이거나 결재가 끝났습니다.');
  let d: Doc;
  let made = false;
  if (a) d = (await getDoc(a.document_id)).doc;
  else { d = await createDraft({ template_id: null, kind: 'form', ...fields }); made = true; }
  try {
    await linkDoc(v.id, d.id);   // 지금 결의서 내용을 결재 문서에 얼린다
    d = await updateDraft(d, fields);
  } catch (e) { if (made) await deleteDraft(d).catch(() => {}); throw e; }
  const failed = await syncReceipts(v.id, d, o.settings.attach_max_kb);
  await submitSheetDoc(d, o.line, o.me, o.settings);
  return { docId: d.id, failed };
}
