// 결재 흐름·권한 점검: 임시 DB 로 가짜 Supabase 를 띄워 supabase-js 로 실제 앱처럼 호출한다.
//   npm run test:db
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { DEV_PASSWORD } from './seed.mjs';
import { ANON_KEY } from './keys.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const data = mkdtempSync(join(tmpdir(), 'eapproval-test-'));
const PORT = 54399;
const srv = spawn(process.execPath, [join(HERE, 'server.mjs')], {
  env: { ...process.env, DEV_SUPABASE_DATA: data, DEV_SUPABASE_PORT: String(PORT), DEV_SUPABASE_SEED: 'test' }, stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((ok, fail) => { srv.stdout.on('data', d => String(d).includes('ready') && ok()); srv.on('exit', fail); });

let failed = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? '  ok ' : 'FAIL '} ${name} ${cond ? '' : extra}`); if (!cond) failed++; };

async function login(id, pw = DEV_PASSWORD) {
  const c = createClient(`http://localhost:${PORT}`, ANON_KEY, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email: `${id}@eapproval.local`, password: pw });
  if (error) throw error;
  return c;
}

try {
  const kim = await login('kim'), lee = await login('lee'), park = await login('park'), admin = await login('admin'), jung = await login('jung');
  const { data: people } = await kim.from('profiles').select('id,login_id,name,is_admin');
  const id = Object.fromEntries(people.map(p => [p.login_id, p.id]));
  check('첫 계정(admin)이 관리자', people.find(p => p.login_id === 'admin').is_admin === true);
  check('두 번째 계정은 관리자 아님', people.find(p => p.login_id === 'kim').is_admin === false);

  // 기안 작성 → 파일 업로드 → 상신
  const { data: doc, error: e1 } = await kim.from('documents').insert({ title: '경로잔치 계획', kind: 'internal' }).select().single();
  check('기안 작성', !e1 && doc.status === 'draft', e1?.message);
  const up = await kim.storage.from('docs').upload(`${doc.id}/v1.hwpx`, new Blob([new Uint8Array([1, 2, 3])]));
  check('기안자 파일 업로드', !up.error, up.error?.message);
  const sub = await kim.rpc('submit_document', { p_doc: doc.id, p_approvers: [id.lee, id.park, id.admin], p_file_path: `${doc.id}/v1.hwpx` });
  check('상신', !sub.error && sub.data.current_step === 2, sub.error?.message);

  // 권한
  const hack = await kim.from('documents').update({ status: 'approved' }).eq('id', doc.id).select();
  check('기안자가 상태를 직접 바꿀 수 없음', hack.error || hack.data.length === 0);
  const notTurn = await park.rpc('approve_document', { p_doc: doc.id, p_file_path: 'x' });
  check('차례가 아닌 결재자는 승인 불가', !!notTurn.error);
  const jungSee = await jung.from('documents').select('id').eq('id', doc.id);
  check('결재선에 없는 직원은 진행 중 문서를 못 봄', jungSee.data.length === 0);
  const leeSee = await lee.from('documents').select('*').eq('id', doc.id).single();
  check('결재선의 직원은 진행 중 문서를 직접 조회함', !leeSee.error && leeSee.data.id === doc.id, leeSee.error?.message);
  const leeSteps = await lee.from('approval_steps').select('*').eq('document_id', doc.id);
  check('결재선의 직원은 결재 단계를 봄', leeSteps.data?.length === 4);
  const jungFile = await jung.storage.from('docs').download(`${doc.id}/v1.hwpx`);
  check('결재선에 없는 직원은 진행 중 파일을 못 받음', !!jungFile.error);
  const parkFile = await park.storage.from('docs').download(`${doc.id}/v1.hwpx`);
  check('결재선의 직원은 파일을 받음', !parkFile.error && (await parkFile.data.arrayBuffer()).byteLength === 3);

  const { data: todoLee } = await lee.rpc('list_documents', { p_box: 'todo' });
  check('이팀장 결재함에 문서가 있음', todoLee.length === 1 && todoLee[0].steps.length === 4);
  const { data: counts } = await lee.rpc('my_counts');
  check('결재 대기 숫자', counts.todo === 1, JSON.stringify(counts));

  // 결재 진행: lee → park(반려) → kim 재상신 → lee → park → admin(최종)
  let up2 = await lee.storage.from('docs').upload(`${doc.id}/v2.hwpx`, new Blob([new Uint8Array([2])]));
  check('결재 차례인 사람은 파일 업로드 가능', !up2.error, up2.error?.message);
  let r = await lee.rpc('approve_document', { p_doc: doc.id, p_file_path: `${doc.id}/v2.hwpx`, p_comment: '좋습니다' });
  check('이팀장 승인', !r.error && r.data.current_step === 3, r.error?.message);
  const wd = await kim.rpc('withdraw_document', { p_doc: doc.id });
  check('결재가 진행된 뒤에는 회수 불가', !!wd.error);
  r = await park.rpc('reject_document', { p_doc: doc.id, p_comment: '예산 다시 확인' });
  check('박국장 반려', !r.error && r.data.status === 'rejected', r.error?.message);
  const edit = await kim.from('documents').update({ title: '경로잔치 계획(수정)' }).eq('id', doc.id).select();
  check('반려 문서는 기안자가 고칠 수 있음', !edit.error && edit.data.length === 1, edit.error?.message);
  await kim.storage.from('docs').upload(`${doc.id}/v3.hwpx`, new Blob([new Uint8Array([3])]));
  r = await kim.rpc('submit_document', { p_doc: doc.id, p_approvers: [id.lee, id.park, id.admin], p_file_path: `${doc.id}/v3.hwpx` });
  check('재상신', !r.error, r.error?.message);
  for (const [who, c] of [['lee', lee], ['park', park]]) {
    r = await c.rpc('approve_document', { p_doc: doc.id, p_file_path: `${doc.id}/v3.hwpx` });
    check(`${who} 승인`, !r.error, r.error?.message);
  }
  r = await admin.rpc('approve_document', { p_doc: doc.id, p_file_path: `${doc.id}/v3.hwpx` });
  const year = new Date().getFullYear();
  check('최종 승인 → 내부공문 번호', !r.error && r.data.doc_no === `내부${year}-001`, r.error?.message ?? JSON.stringify(r.data));
  up2 = await admin.storage.from('docs').upload(`${doc.id}/final.hwpx`, new Blob([new Uint8Array([9])]));
  r = await admin.rpc('set_final_file', { p_doc: doc.id, p_file_path: `${doc.id}/final.hwpx` });
  check('마지막 결재자가 문서번호 반영 파일로 교체', !up2.error && !r.error, (up2.error ?? r.error)?.message);
  const jungAfter = await jung.from('documents').select('id,doc_no').eq('id', doc.id);
  check('완료 문서는 모든 직원이 봄', jungAfter.data.length === 1);
  const { data: all } = await jung.rpc('list_documents', { p_box: 'all' });
  check('문서함 목록', all.length === 1 && all[0].doc_no.endsWith('-001') && all[0].drafter_team === '사례관리팀');

  // 전결: 사무총장(park)에게 전결권 → 회장 결재 생략하고 최종 결재
  const { data: dz } = await kim.from('documents').insert({ title: '전결 시험', kind: 'internal' }).select().single();
  await kim.storage.from('docs').upload(`${dz.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
  await kim.rpc('submit_document', { p_doc: dz.id, p_approvers: [id.lee, id.park, id.admin], p_file_path: `${dz.id}/v1.hwpx` });
  r = await lee.rpc('approve_document', { p_doc: dz.id, p_file_path: `${dz.id}/v1.hwpx`, p_delegate: true });
  check('전결권 없는 사람은 전결 불가', /전결 권한/.test(r.error?.message ?? ''), JSON.stringify(r.error));
  const pk = await park.from('profiles').update({ can_delegate: true }).eq('id', id.park).select();
  check('직원이 스스로 전결권을 줄 수 없음', !!pk.error || (pk.data ?? []).length === 0);
  await admin.from('profiles').update({ can_delegate: true }).eq('id', id.park);
  await lee.rpc('approve_document', { p_doc: dz.id, p_file_path: `${dz.id}/v1.hwpx` });
  r = await park.rpc('approve_document', { p_doc: dz.id, p_file_path: `${dz.id}/v2.hwpx`, p_comment: '전결', p_delegate: true });
  check('사무총장 전결 → 바로 최종 결재·문서번호', r.data?.status === 'approved' && !!r.data?.doc_no, JSON.stringify(r.data ?? r.error));
  const { data: sz } = await kim.from('approval_steps').select('*').eq('document_id', dz.id).order('step_no');
  check('결재 단계: 전결 표시, 회장은 생략', sz[2].delegated && sz[2].status === 'approved' && sz[3].status === 'skipped', JSON.stringify(sz.map(x => [x.status, x.delegated])));
  const { data: todoAdmin } = await admin.rpc('list_documents', { p_box: 'todo' });
  check('생략된 회장 결재함에는 없음', !todoAdmin.some(x => x.id === dz.id));
  const fin = await park.rpc('set_final_file', { p_doc: dz.id, p_file_path: `${dz.id}/final.hwpx` });
  check('전결한 사람이 최종 파일을 바꿀 수 있음', !fin.error, fin.error?.message);
  r = await admin.rpc('approve_document', { p_doc: dz.id, p_file_path: 'x' });
  check('전결된 문서는 더 결재 안 됨', !!r.error);
  await admin.from('profiles').update({ can_delegate: false }).eq('id', id.park);

  // AI 키: 개인 키는 본인만, 기관 공용 키는 화면에서 아무도 못 읽음
  let k = await kim.from('user_ai_keys').upsert({ api_key: 'sk-ant-test-kim-0000000000001' }, { onConflict: 'user_id' }).select();
  check('직원이 자기 AI 키 저장', !k.error && k.data?.length === 1, k.error?.message);
  k = await lee.from('user_ai_keys').select('*');
  check('남의 AI 키는 안 보임', !k.error && k.data.length === 0);
  k = await admin.from('user_ai_keys').select('*');
  check('관리자도 직원 AI 키는 못 봄', !k.error && k.data.length === 0);
  k = await kim.rpc('set_org_ai_key', { p_key: 'sk-ant-test-org-000000000000' });
  check('직원은 기관 공용 키를 못 넣음', !!k.error);
  k = await admin.rpc('set_org_ai_key', { p_key: 'sk-ant-test-org-00000000abcd' });
  check('관리자가 기관 공용 키 저장', !k.error, k.error?.message);
  k = await admin.rpc('org_ai_key_status');
  check('관리자 화면엔 끝 네 글자만', k.data?.set === true && k.data?.tail === 'abcd' && !JSON.stringify(k.data).includes('sk-ant'), JSON.stringify(k.data));
  k = await admin.from('org_ai_key').select('*');
  check('기관 공용 키는 관리자도 직접 못 읽음', !!k.error || k.data.length === 0);
  k = await kim.rpc('org_ai_key_status');
  check('직원은 공용 키 상태도 못 봄', k.data === null);
  await admin.rpc('set_org_ai_key', { p_key: '' });

  // 두 번째 문서: 휴가신청 → 번호 이어짐 + 회수 + 연차 차감
  const { data: d2 } = await kim.from('documents').insert({ title: '휴가신청', kind: 'leave' }).select().single();
  await kim.storage.from('docs').upload(`${d2.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
  r = await kim.rpc('submit_document', { p_doc: d2.id, p_approvers: [id.lee], p_file_path: `${d2.id}/v1.hwpx` });
  check('휴가 기간 없이는 휴가신청 상신 불가', !!r.error);
  await kim.from('documents').update({ leave: { type: '연차', start: `${year}-12-28`, end: `${year}-12-29`, days: 2 } }).eq('id', d2.id);
  await kim.rpc('submit_document', { p_doc: d2.id, p_approvers: [id.lee], p_file_path: `${d2.id}/v1.hwpx` });
  r = await kim.rpc('withdraw_document', { p_doc: d2.id });
  check('아무도 결재 전이면 회수 가능', !r.error, r.error?.message);
  await kim.rpc('submit_document', { p_doc: d2.id, p_approvers: [id.lee], p_file_path: `${d2.id}/v1.hwpx` });
  let { data: bal } = await kim.rpc('leave_balance', { p_year: year });
  check('결재 중인 휴가 일수 표시', bal.length === 1 && Number(bal[0].pending) === 2 && Number(bal[0].remaining) === 15, JSON.stringify(bal));
  r = await lee.rpc('approve_document', { p_doc: d2.id, p_file_path: `${d2.id}/v1.hwpx` });
  check('휴가신청서는 별도서식 번호', r.data?.doc_no === `서식${year}-001`, JSON.stringify(r.data ?? r.error));
  ({ data: bal } = await kim.rpc('leave_balance', { p_year: year }));
  check('휴가 결재 완료 → 연차 15일에서 2일 차감', Number(bal[0].used) === 2 && Number(bal[0].remaining) === 13, JSON.stringify(bal));
  const { data: lr } = await kim.from('leave_records').select('*').eq('document_id', d2.id);
  check('휴가 기록이 생김', lr.length === 1 && lr[0].leave_type === '연차');
  const del1 = await kim.from('leave_records').delete().eq('id', lr[0].id).select();
  check('직원은 휴가 기록을 못 지움', del1.error || del1.data.length === 0);
  const { data: balAll } = await admin.rpc('leave_balance', { p_year: year });
  check('관리자는 전 직원 연차 현황을 봄', balAll.length >= 7);
  const { data: balLee } = await lee.rpc('leave_balance', { p_year: year });
  check('직원은 자기 연차만 봄', balLee.length === 1);
  const del2 = await admin.from('leave_records').delete().eq('id', lr[0].id).select();
  ({ data: bal } = await kim.rpc('leave_balance', { p_year: year }));
  check('관리자가 휴가 기록을 지우면 연차가 돌아옴', !del2.error && Number(bal[0].remaining) === 15, JSON.stringify(bal));
  const q = await admin.from('leave_quota').upsert({ user_id: id.kim, year, days: 16 }, { onConflict: 'user_id,year' }).select();
  ({ data: bal } = await kim.rpc('leave_balance', { p_year: year }));
  check('관리자가 개인 연차 일수 조정', !q.error && Number(bal[0].quota) === 16, q.error?.message ?? JSON.stringify(bal));

  // 외부공문은 번호를 따로 매김
  const { data: d3 } = await kim.from('documents').insert({ title: '협조 요청', kind: 'external' }).select().single();
  await kim.storage.from('docs').upload(`${d3.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
  await kim.rpc('submit_document', { p_doc: d3.id, p_approvers: [id.lee], p_file_path: `${d3.id}/v1.hwpx` });
  r = await lee.rpc('approve_document', { p_doc: d3.id, p_file_path: `${d3.id}/v1.hwpx` });
  check('외부공문 번호는 따로 001부터', r.data?.doc_no === `제${year}-001`, JSON.stringify(r.data ?? r.error));
  const { data: ext } = await jung.rpc('list_documents', { p_box: 'all', p_series: 'external' });
  const { data: intl } = await jung.rpc('list_documents', { p_box: 'all', p_series: 'internal' });
  const { data: forms } = await jung.rpc('list_documents', { p_box: 'all', p_series: 'form' });
  check('외부공문함·내부공문함·별도서식함 구분', ext.length === 1 && intl.length === 2 && forms.length === 1, `${ext.length}/${intl.length}/${forms.length}`);
  const { data: team } = await jung.rpc('list_documents', { p_box: 'all', p_team: '사례관리팀' });
  check('팀별 문서함', team.length === 4 && team.every(d => d.drafter_team === '사례관리팀'), JSON.stringify(team.map(d => d.drafter_team)));

  // 부설 기관 문서는 부설 번호
  const han = await login('han'), oh = await login('oh');
  const { data: units } = await han.from('org_units').select('*').order('sort_order');
  const annex = units.find(u => !u.is_main);
  const { data: d4 } = await han.from('documents').insert({ title: '연구 계획', kind: 'internal', unit_id: annex.id }).select().single();
  await han.storage.from('docs').upload(`${d4.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
  await han.rpc('submit_document', { p_doc: d4.id, p_approvers: [id.oh], p_file_path: `${d4.id}/v1.hwpx` });
  r = await oh.rpc('approve_document', { p_doc: d4.id, p_file_path: `${d4.id}/v1.hwpx` });
  check('부설 기관 문서번호', r.data?.doc_no === `내부${year}-001호`, JSON.stringify(r.data ?? r.error));
  const { data: annexBox } = await jung.rpc('list_documents', { p_box: 'all', p_unit: annex.id });
  check('부설 문서함', annexBox.length === 1 && annexBox[0].unit_name === annex.name);

  // 첨부파일: 작성 중인 기안자만 붙이고, 문서를 볼 수 있는 사람은 모두 받음
  const { data: d5 } = await kim.from('documents').insert({ title: '첨부 시험', kind: 'external' }).select().single();
  const ap = `${d5.id}/a1-붙임.pdf`;
  let at = await kim.storage.from('attachments').upload(ap, new Blob([new Uint8Array([1, 2, 3])]));
  check('기안자가 첨부 파일 올림', !at.error, at.error?.message);
  at = await kim.from('attachments').insert({ document_id: d5.id, name: '붙임.pdf', size: 3, path: ap }).select().single();
  check('첨부 기록 저장', !at.error, at.error?.message);
  const big = await kim.from('attachments').insert({ document_id: d5.id, name: '큰파일.zip', size: 11 * 1024 * 1024, path: `${d5.id}/big.zip` }).select();
  check('최대 크기(10MB)를 넘는 첨부는 거부', big.error || big.data.length === 0);
  const leeUp = await lee.storage.from('attachments').upload(`${d5.id}/x.pdf`, new Blob([new Uint8Array([1])]));
  check('남의 문서에는 첨부 못 올림', !!leeUp.error);
  let { data: leeAtt } = await lee.from('attachments').select('id').eq('document_id', d5.id);
  check('작성 중 문서의 첨부는 남이 못 봄', leeAtt.length === 0);
  await kim.storage.from('docs').upload(`${d5.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
  await kim.rpc('submit_document', { p_doc: d5.id, p_approvers: [id.lee], p_file_path: `${d5.id}/v1.hwpx` });
  ({ data: leeAtt } = await lee.from('attachments').select('id').eq('document_id', d5.id));
  check('결재자는 첨부를 봄', leeAtt.length === 1);
  const lateAdd = await park.storage.from('attachments').upload(`${d5.id}/late.pdf`, new Blob([new Uint8Array([1])]));
  check('결재선 밖 사람은 상신한 문서의 첨부를 못 바꿈', !!lateAdd.error);
  await lee.rpc('approve_document', { p_doc: d5.id, p_file_path: `${d5.id}/v1.hwpx` });
  const parkDl = await park.storage.from('attachments').download(ap);
  check('결재 완료 문서의 첨부는 직원 모두 받음', !parkDl.error && parkDl.data.size === 3, parkDl.error?.message);
  const { data: shared } = await park.rpc('list_attachments', {});
  check('첨부파일함 목록', shared.length === 1 && shared[0].doc_no === `제${year}-002` && shared[0].name === '붙임.pdf', JSON.stringify(shared));
  const { data: boxCnt } = await park.rpc('list_documents', { p_box: 'all', p_series: 'external' });
  check('문서함에 첨부 개수', boxCnt.find(d => d.id === d5.id)?.attach_count === 1);

  // 팀 설정
  r = await kim.rpc('set_my_team', { p_team: '재가복지팀', p_unit: null });
  const { data: kimP } = await kim.from('profiles').select('department').eq('id', id.kim).single();
  check('내 정보에서 팀 변경', !r.error && kimP.department === '재가복지팀', r.error?.message);
  r = await kim.rpc('set_my_team', { p_team: '없는팀', p_unit: null });
  check('목록에 없는 팀은 거부', !!r.error);
  r = await kim.from('profiles').update({ is_admin: true }).eq('id', id.kim).select();
  check('직원은 자기 권한을 못 바꿈', r.error || r.data.length === 0);

  // 공유 캘린더
  const ev = await kim.from('events').insert({ title: '월례회의', start_date: `${year}-12-20`, end_date: `${year}-12-20`, category: '회의' }).select().single();
  check('일정 등록', !ev.error && ev.data.created_by === id.kim, ev.error?.message);
  const evLee = await lee.from('events').delete().eq('id', ev.data.id).select();
  check('남의 일정은 못 지움', evLee.error || evLee.data.length === 0);
  const { data: evs } = await jung.from('events').select('*');
  check('일정은 모두가 봄', evs.length === 1);
  const evAdm = await admin.from('events').delete().eq('id', ev.data.id).select();
  check('관리자는 일정을 지울 수 있음', !evAdm.error && evAdm.data.length === 1);

  // 관리자 기능
  const st = await kim.from('org_settings').update({ sign_style: 'text' }).eq('id', 1).select();
  check('일반 직원은 기관 설정 못 바꿈', st.error || st.data.length === 0);
  const st2 = await admin.from('org_settings').update({ teams: ['운영지원팀', '사례관리팀'] }).eq('id', 1).select();
  check('관리자는 기관 설정 변경', !st2.error && st2.data[0].teams.length === 2, st2.error?.message);
  const un = await kim.from('org_units').update({ no_format_external: '해킹{번호}' }).eq('is_main', true).select();
  check('일반 직원은 문서번호 형식 못 바꿈', un.error || un.data.length === 0);
  const lg = await kim.storage.from('branding').upload('logo-x.png', new Blob([new Uint8Array([1])]));
  check('일반 직원은 로고 못 올림', !!lg.error);
  const lg2 = await admin.storage.from('branding').upload('logo-x.png', new Blob([new Uint8Array([1])]));
  check('관리자는 로고 올림', !lg2.error, lg2.error?.message);
  const tpl = await kim.storage.from('templates').upload('x.hwpx', new Blob([new Uint8Array([1])]));
  check('일반 직원은 양식 업로드 불가', !!tpl.error);
  const pr = await kim.from('approval_presets').insert({ name: '결재라인1', approvers: [id.lee, id.admin] }).select().single();
  check('결재선 프리셋 저장', !pr.error && pr.data.approvers.length === 2, pr.error?.message);
  const prOther = await lee.from('approval_presets').select('id');
  check('다른 사람 프리셋은 안 보임', prOther.data.length === 0);

  // ── 회계 ──────────────────────────────────────────────────────
  {
    const y = new Date().getFullYear();
    const d = (m, dd) => `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    const self = await kim.from('profiles').update({ can_account: true }).eq('id', id.kim).select();
    check('회계: 직원이 스스로 회계 담당이 될 수 없음', !!self.error || self.data.length === 0);
    const grant = await admin.from('profiles').update({ can_account: true }).eq('id', id.jung).select();
    check('회계: 관리자가 회계 담당 지정', !grant.error && grant.data[0].can_account === true, grant.error?.message);
    const nb = await jung.from('acct_books').insert({ name: '시험 시설' }).select();
    check('회계: 회계 담당은 회계시설을 못 만듦 (관리자만)', !!nb.error || nb.data.length === 0);
    const bk = await admin.from('acct_books').insert([{ name: 'OO복지관', code: '001', unit_id: null, org_name: '', sort_order: 0, is_active: true },
      { name: 'OO노인주간보호센터', code: '003', unit_id: null, org_name: '', sort_order: 1, is_active: true }]).select();
    check('회계: 관리자가 회계시설 만들기', !bk.error && bk.data.length === 2, bk.error?.message);
    const [B, B2] = bk.data.map(x => x.id);
    const seeKim = await kim.from('acct_books').select('id');
    check('회계: 일반 직원은 회계시설이 안 보임', !seeKim.error && seeKim.data.length === 0);
    const seeded = await jung.rpc('acct_seed_defaults', { p_book: B });
    check('회계: 기본 계정과목(관·항·목·세목) 넣기', !seeded.error && seeded.data > 60, seeded.error?.message ?? String(seeded.data));
    const again = await jung.rpc('acct_seed_defaults', { p_book: B });
    check('회계: 두 번 눌러도 중복 없음', again.data === 0, String(again.data) + (again.error?.message ?? ''));
    check('회계: 일반 직원은 계정과목 못 넣음', !!(await kim.rpc('acct_seed_defaults', { p_book: B })).error);
    await jung.rpc('acct_seed_defaults', { p_book: B2 });
    const { data: acc } = await jung.from('acct_accounts').select('*').eq('book_id', B);
    const { data: acc2 } = await jung.from('acct_accounts').select('*').eq('book_id', B2);
    const node = (list, side, level, name) => list.find(a => a.side === side && a.level === level && a.name === name);
    const mokOut = node(acc, 'out', 3, '수용비 및 수수료'), semok = node(acc, 'out', 4, '사무용품비');
    const mokIn = node(acc, 'in', 3, '회비'), semokIn = node(acc, 'in', 4, '정회원 회비');
    const bad4 = await jung.from('acct_accounts').insert({ book_id: B, side: 'in', level: 4, parent_id: mokOut.id, name: 'x' }).select();
    check('회계: 세입 세목을 세출 목 아래에 못 만듦', !!bad4.error);
    const bank = (x) => ({ bank: '', deposit_kind: '', account_no: '', holder: '', branch: '', opened_on: null, sort_order: 0, is_active: true, ...x });
    const ba = await jung.from('acct_bank_accounts').insert([bank({ book_id: B, name: '운영비(농협)', bank: 'NH농협', account_no: '000-0000' }),
      bank({ book_id: B, name: '현금' })]).select();
    check('회계: 통장계좌 만들기', !ba.error && ba.data.length === 2, ba.error?.message);
    const [A1, A2] = ba.data.map(x => x.id);
    const ba2 = (await jung.from('acct_bank_accounts').insert({ book_id: B2, name: '센터_운영비' }).select()).data[0].id;
    const voucher = async (v, lines, vid = null) => {
      const r = await jung.rpc('acct_save_voucher', { p_id: vid, p_voucher: { book_id: B, writer: '정회계', propose_date: v.entry_date, ...v },
        p_lines: lines.map(x => ({ bank_account_id: A1, ...x })) });
      return r.error ? r : await jung.from('acct_vouchers').select('*').eq('id', r.data).single();
    };
    let v1 = await voucher({ side: 'in', entry_date: d(1, 5), mok_id: mokIn.id, summary: '1월 회비' }, [{ account_id: semokIn.id, amount: 300000 }]);
    check('회계: 수입결의서 + 전표', !v1.error && v1.data.amount === 300000 && v1.data.voucher_no === `${String(y).slice(2)}0105-0030-001`, v1.error?.message ?? JSON.stringify(v1.data));
    let v2 = await voucher({ side: 'out', entry_date: d(1, 5), mok_id: mokOut.id, summary: '사무용품 구입',
      pumui: { due: d(1, 5), action: '지급', items: [{ name: '복사지', qty: 2, price: 22500 }] } },
      [{ account_id: semok.id, amount: 45000, counterparty: '문구점' }, { account_id: semok.id, amount: -5000, summary: '반품' }]);
    check('회계: 지출결의서(품의 포함) 번호는 같은 날 이어서 002', !v2.error && v2.data.voucher_no.endsWith('-0031-002') && v2.data.amount === 40000 && v2.data.pumui.items.length === 1,
      v2.error?.message ?? JSON.stringify(v2.data));
    const v3 = await voucher({ side: 'out', entry_date: d(2, 1), mok_id: mokOut.id, summary: '현금 지출' }, [{ account_id: semok.id, amount: 30000, bank_account_id: A2 }]);
    check('회계: 다른 날은 001부터', !v3.error && v3.data.voucher_no.endsWith('-0031-001'), v3.error?.message);
    let e = await voucher({ side: 'in', entry_date: d(1, 6), mok_id: mokOut.id, summary: 'x' }, [{ account_id: semok.id, amount: 1 }]);
    check('회계: 수입결의서에 세출 목은 거절', !!e.error);
    e = await voucher({ side: 'out', entry_date: d(1, 6), mok_id: mokOut.id, summary: 'x' }, []);
    check('회계: 전표 없는 결의서는 거절', !!e.error);
    e = await voucher({ side: 'out', entry_date: d(1, 6), mok_id: mokOut.id, summary: 'x' }, [{ account_id: semokIn.id, amount: 1 }]);
    check('회계: 목 아래가 아닌 세목 전표는 거절', !!e.error);
    e = await voucher({ side: 'out', entry_date: d(1, 6), mok_id: node(acc2, 'out', 3, '수용비 및 수수료').id, summary: 'x' }, [{ account_id: node(acc2, 'out', 4, '사무용품비').id, amount: 1 }]);
    check('회계: 다른 시설의 계정은 거절', !!e.error);
    e = await voucher({ side: 'out', entry_date: d(1, 7), mok_id: mokOut.id, summary: 'x' }, [{ account_id: semok.id, amount: 1, bank_account_id: ba2 }]);
    check('회계: 다른 시설의 통장은 거절', !!e.error);
    const tr = await jung.from('acct_transfers').insert({ book_id: B, entry_date: d(1, 20), from_id: A1, to_id: A2, amount: 100000, summary: '현금 인출' }).select();
    check('회계: 계좌간 이체', !tr.error, tr.error?.message);
    const po = await jung.rpc('acct_postings', { p_book: B, p_from: d(1, 1), p_to: d(12, 31) });
    check('회계: 기간 전표·이체 목록', !po.error && po.data.length === 5 && po.data.filter(p => p.kind === 'transfer').length === 1, po.error?.message ?? String(po.data?.length));
    const bal = (acct) => po.data.reduce((s, p) => s + (p.kind === 'transfer' ? (p.to_bank_account_id === acct ? p.amount : p.bank_account_id === acct ? -p.amount : 0)
      : p.bank_account_id === acct ? (p.side === 'in' ? p.amount : -p.amount) : 0), 0);
    check('회계: 통장 잔액 계산', bal(A1) === 300000 - 40000 - 100000 && bal(A2) === 100000 - 30000, `${bal(A1)} ${bal(A2)}`);
    const sums = await jung.rpc('acct_sums', { p_book: B, p_from: d(1, 1), p_to: d(12, 31) });
    check('회계: 기간 합계', !sums.error && sums.data[0].in_sum === 300000 && sums.data[0].out_count === 2 && sums.data[0].out_sum === 70000, JSON.stringify(sums.data));
    const bud = await jung.from('acct_budgets').upsert({ account_id: semok.id, year: y, version: 0, amounts: { 자부담금: 400000, 보조금: 100000 }, basis: '월 4만원 × 12' }, { onConflict: 'account_id,year,version' }).select();
    check('회계: 재원별 예산 (합계 자동)', !bud.error && bud.data[0].amount === 500000, bud.error?.message ?? JSON.stringify(bud.data));
    const badBud = await jung.from('acct_budgets').insert({ account_id: mokOut.id, year: y, version: 0, amounts: {}, basis: '' }).select();
    check('회계: 예산은 세목에만', !!badBud.error);
    const lock = await jung.from('acct_locks').insert({ book_id: B, ym: `${y}-01` }).select();
    check('회계: 1월 마감', !lock.error, lock.error?.message);
    const ed1 = await jung.from('acct_vouchers').update({ summary: '고침' }).eq('id', v1.data.id).select();
    check('회계: 마감된 달 결의서는 못 고침', !!ed1.error);
    const edl = await jung.from('acct_lines').update({ amount: 1 }).eq('voucher_id', v1.data.id).select();
    check('회계: 마감된 달 전표도 못 고침', !!edl.error);
    e = await voucher({ side: 'in', entry_date: d(1, 9), mok_id: mokIn.id, summary: 'x' }, [{ account_id: semokIn.id, amount: 1 }]);
    check('회계: 마감된 달에 새 결의서 못 넣음', !!e.error);
    await jung.from('acct_locks').delete().eq('book_id', B).eq('ym', `${y}-01`);
    const ed2 = await voucher({ side: 'in', entry_date: d(1, 8), mok_id: mokIn.id, summary: '1월 회비(고침)' }, [{ account_id: semokIn.id, amount: 300000 }], v1.data.id);
    check('회계: 마감 풀면 고칠 수 있고, 날짜를 바꾸면 번호도 다시', !ed2.error && ed2.data.updated_by === id.jung && ed2.data.voucher_no === `${String(y).slice(2)}0108-0030-001`, ed2.error?.message ?? JSON.stringify(ed2.data));
    const cnt = (await jung.from('acct_vouchers').select('id').eq('book_id', B)).data.length;
    check('회계: 실패한 저장은 흔적을 남기지 않음', cnt === 3, String(cnt));
    const co = await jung.rpc('acct_carry_over', { p_book: B, p_year: y + 1 });
    check('회계: 다음 해 이월금 결의서 만들기', !co.error && co.data === 2, co.error?.message ?? String(co.data));
    const co2 = await jung.rpc('acct_carry_over', { p_book: B, p_year: y + 1 });
    check('회계: 이월금은 한 번만', co2.data === 0);
    const nextPo = (await jung.rpc('acct_postings', { p_book: B, p_from: `${y + 1}-01-01`, p_to: `${y + 1}-01-01` })).data;
    check('회계: 이월금 = 작년 말 잔액', nextPo.find(p => p.bank_account_id === A1)?.amount === 160000 && nextPo.find(p => p.bank_account_id === A2)?.amount === 70000, JSON.stringify(nextPo));
    const rc = await jung.storage.from('receipts').upload(`${v2.data.id}/r.pdf`, new Blob([new Uint8Array([1])]));
    const rcRow = await jung.from('acct_receipts').insert({ voucher_id: v2.data.id, name: 'r.pdf', size: 1, path: `${v2.data.id}/r.pdf` }).select();
    check('회계: 증빙 파일 올리기', !rc.error && !rcRow.error, rc.error?.message ?? rcRow.error?.message);
    check('회계: 일반 직원은 증빙을 못 받음', !!(await kim.storage.from('receipts').download(`${v2.data.id}/r.pdf`)).error);
    // 결의서 전자결재
    const { data: vd } = await jung.from('documents').insert({ title: '지출결의서 사무용품', kind: 'form' }).select().single();
    const ln = await jung.rpc('acct_link_doc', { p_voucher: v2.data.id, p_doc: vd.id });
    check('회계: 결의서에 결재 문서 잇기', !ln.error, ln.error?.message);
    const { data: kd } = await kim.from('documents').insert({ title: '남의 결의서', kind: 'form' }).select().single();
    check('회계: 회계 권한 없으면 잇기 불가', !!(await kim.rpc('acct_link_doc', { p_voucher: v2.data.id, p_doc: kd.id })).error);
    let ap = (await jung.rpc('acct_approvals', { p_book: B, p_from: `${y}-01-01`, p_to: `${y}-12-31` })).data;
    check('회계: 결재 상태 = 작성 중', ap.length === 1 && ap[0].voucher_id === v2.data.id && ap[0].status === 'draft', JSON.stringify(ap));
    check('회계: 일반 직원은 결재 상태 못 봄', ((await kim.rpc('acct_approvals', { p_book: B, p_from: `${y}-01-01`, p_to: `${y}-12-31` })).data ?? []).length === 0);
    let sh = (await jung.rpc('acct_doc_sheet', { p_doc: vd.id })).data;
    check('회계: 결의서 내용을 문서에 얼림', sh?.sheet?.voucher?.voucher_no && sh.sheet.lines.length === 2 && sh.sheet.path.length === 3, JSON.stringify(sh));
    // 한글 파일 없이 상신 (결재란 도장은 sign-N.png)
    const vs = await jung.rpc('submit_document', { p_doc: vd.id, p_approvers: [id.admin], p_file_path: null });
    check('회계: 결의서 문서 상신 (한글 파일 없이)', !vs.error, vs.error?.message);
    ap = (await jung.rpc('acct_approvals', { p_book: B, p_from: `${y}-01-01`, p_to: `${y}-12-31` })).data;
    check('회계: 결재 상태 = 결재 중 (상신한 문서는 RLS 밖이어도 보임)', ap[0]?.status === 'in_progress', JSON.stringify(ap));
    const { data: vd2 } = await jung.from('documents').insert({ title: '두 번째', kind: 'form' }).select().single();
    check('회계: 결재 중이면 새 문서로 바꿀 수 없음', !!(await jung.rpc('acct_link_doc', { p_voucher: v2.data.id, p_doc: vd2.id })).error);
    check('회계: 결재 중인 문서는 다시 얼릴 수 없음', !!(await jung.rpc('acct_link_doc', { p_voucher: v2.data.id, p_doc: vd.id })).error);
    sh = (await admin.rpc('acct_doc_sheet', { p_doc: vd.id })).data;
    check('회계: 결재자는 결의서 양식을 봄', sh?.voucher_id === v2.data.id && !!sh.sheet, JSON.stringify(sh)?.slice(0, 120));
    check('회계: 관계없는 직원은 결의서 양식 못 봄', !(await kim.rpc('acct_doc_sheet', { p_doc: vd.id })).data);
    const up = await jung.from('acct_vouchers').update({ summary: '결재 뒤 고친 적요' }).eq('id', v2.data.id).select();
    sh = (await admin.rpc('acct_doc_sheet', { p_doc: vd.id })).data;
    check('회계: 결의서를 고쳐도 결재 문서 내용은 그대로', up.error || sh?.sheet?.voucher?.summary !== '결재 뒤 고친 적요', JSON.stringify(sh?.sheet?.voucher?.summary));
    const st = await admin.storage.from('docs').upload(`${vd.id}/sign-2.png`, new Blob([new Uint8Array([1])]));
    check('회계: 결재자 도장 올리기', !st.error, st.error?.message);
    const fa = await admin.rpc('approve_document', { p_doc: vd.id, p_file_path: null, p_comment: null });
    check('회계: 결의서 최종 결재 (한글 파일 없이)', !fa.error && fa.data?.status === 'approved', fa.error?.message ?? JSON.stringify(fa.data));
    ap = (await jung.rpc('acct_approvals', { p_book: B, p_from: `${y}-01-01`, p_to: `${y}-12-31` })).data;
    check('회계: 결재 상태 = 결재 완료', ap[0]?.status === 'approved', JSON.stringify(ap));
    check('회계: 결재 끝난 결의서는 새 문서로 못 바꿈', !!(await jung.rpc('acct_link_doc', { p_voucher: v2.data.id, p_doc: vd2.id })).error);
    const lk = await jung.from('acct_voucher_docs').select('voucher_id').eq('document_id', vd.id);
    check('회계: 문서에서 결의서 찾기', lk.data?.[0]?.voucher_id === v2.data.id, JSON.stringify(lk));
    check('회계: 잇기 표는 직접 못 씀', !!(await jung.from('acct_voucher_docs').insert({ voucher_id: v3.data.id, document_id: vd2.id, book_id: B, sheet: {} }).select()).error
      || ((await jung.from('acct_voucher_docs').select('voucher_id').eq('voucher_id', v3.data.id)).data ?? []).length === 0);
    const del = await jung.from('acct_vouchers').delete().eq('id', v3.data.id).select();
    check('회계: 결의서 지우면 전표도 함께', !del.error && (await jung.from('acct_lines').select('id').eq('voucher_id', v3.data.id)).data.length === 0, del.error?.message);
  }

  // 관리자 사용자 생성 (Pages Function → service_role)
  const token = (await admin.auth.getSession()).data.session.access_token;
  const mk = await fetch(`http://localhost:${PORT}/api/admin/users`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ login_id: 'newbie', name: '한신입', position: '사회복지사', password: 'newpass123' }),
  });
  check('관리자가 직원 계정 생성', mk.ok, await mk.clone().text());
  const tokenKim = (await kim.auth.getSession()).data.session.access_token;
  const mk2 = await fetch(`http://localhost:${PORT}/api/admin/users`, {
    method: 'POST', headers: { authorization: `Bearer ${tokenKim}`, 'content-type': 'application/json' },
    body: JSON.stringify({ login_id: 'evil', name: 'x', password: 'newpass123' }),
  });
  check('일반 직원은 계정 생성 불가', mk2.status === 403, String(mk2.status));
  const newbie = await login('newbie', 'newpass123').catch(() => null);
  check('새 계정으로 로그인', !!newbie);
  const del = (who, tk) => fetch(`http://localhost:${PORT}/api/admin/users`, {
    method: 'DELETE', headers: { authorization: `Bearer ${tk}`, 'content-type': 'application/json' }, body: JSON.stringify({ id: who }),
  });
  const newbieId = (await mk.json()).id;
  check('일반 직원은 계정 삭제 불가', (await del(newbieId, tokenKim)).status === 403);
  const dk = await del(id.kim, token);
  check('기록 있는 직원은 삭제 안 됨 (사용 끄기 안내)', dk.status === 409, String(dk.status));
  check('관리자 자기 자신은 삭제 불가', (await del(id.admin, token)).status === 400);
  const dn = await del(newbieId, token);
  check('기록 없는 계정 삭제', dn.ok, await dn.clone().text());
  check('지운 계정은 로그인 불가', !(await login('newbie', 'newpass123').catch(() => null)));
  check('지운 계정의 프로필도 사라짐', ((await admin.from('profiles').select('id').eq('id', newbieId)).data ?? []).length === 0);
  // ── 첫 결재칸 직위 · 결재 중 수정 · 검토의견 · 가지번호 ──
  {
    const { data: d6 } = await kim.from('documents').insert({ title: '노래자랑 계획', kind: 'internal' }).select().single();
    await kim.storage.from('docs').upload(`${d6.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
    let x = await kim.rpc('submit_document', { p_doc: d6.id, p_approvers: [id.lee, id.park], p_file_path: `${d6.id}/v1.hwpx`, p_first_title: '담당' });
    const { data: st6 } = await kim.from('approval_steps').select('step_no,position').eq('document_id', d6.id).order('step_no');
    check('첫 결재칸 직위를 기안자가 정함 (담당)', !x.error && st6[0].position === '담당', x.error?.message ?? JSON.stringify(st6));
    x = await park.rpc('replace_doc_file', { p_doc: d6.id, p_file_path: `${d6.id}/edit.hwpx` });
    check('결재 차례가 아니어도 결재선 사람은 문서를 고침', !x.error, x.error?.message);
    const upL = await lee.storage.from('docs').upload(`${d6.id}/edit-v2.hwpx`, new Blob([new Uint8Array([2])]));
    x = await lee.rpc('replace_doc_file', { p_doc: d6.id, p_file_path: `${d6.id}/edit-v2.hwpx`, p_body: '고친 본문' });
    const { data: d6b } = await lee.from('documents').select('file_path,body_text').eq('id', d6.id).single();
    check('결재 차례인 사람이 문서를 고침', !upL.error && !x.error && d6b.file_path === `${d6.id}/edit-v2.hwpx` && d6b.body_text === '고친 본문', upL.error?.message ?? x.error?.message);
    const { data: logs } = await kim.from('doc_comments').select('kind,name').eq('document_id', d6.id);
    check('고친 기록이 검토의견에 남음', logs?.some(c => c.kind === 'edit'), JSON.stringify(logs));
    x = await lee.from('doc_comments').insert({ document_id: d6.id, body: '일정 다시 확인하세요' }).select().single();
    check('결재자가 검토의견을 남김 (이름 자동)', !x.error && x.data.name.length > 0, x.error?.message);
    x = await jung.from('doc_comments').insert({ document_id: d6.id, body: '끼어들기' }).select();
    check('문서를 볼 수 없는 사람은 의견을 못 남김', !!x.error || !x.data?.length);
    x = await lee.from('doc_comments').insert({ document_id: d6.id, body: '가짜 수정', kind: 'edit' }).select();
    check('수정 기록은 직접 만들 수 없음', !!x.error || !x.data?.length);
    await lee.rpc('approve_document', { p_doc: d6.id, p_file_path: `${d6.id}/edit-v2.hwpx`, p_comment: '승인. 예산 확인 바랍니다' });
    const fin = await park.rpc('approve_document', { p_doc: d6.id, p_file_path: `${d6.id}/edit-v2.hwpx` });
    check('고친 문서로 결재 완료', fin.data?.status === 'approved', JSON.stringify(fin.error));
    x = await kim.rpc('replace_doc_file', { p_doc: d6.id, p_file_path: `${d6.id}/x.hwpx` });
    check('결재 완료 문서는 기안자도 못 고침', !!x.error);
    x = await admin.rpc('replace_doc_file', { p_doc: d6.id, p_file_path: `${d6.id}/admin-v9.hwpx` });
    check('결재 완료 문서를 관리자는 고칠 수 있음', !x.error, x.error?.message);

    // 가지번호
    const no = fin.data.doc_no;
    const s1 = await jung.rpc('reserve_sub_no', { p_parent: d6.id });
    const s2 = await jung.rpc('reserve_sub_no', { p_parent: d6.id });
    check('가지번호 -1, -2 차례로', s1.data?.doc_no === `${no}-1` && s2.data?.doc_no === `${no}-2`, JSON.stringify([s1.data ?? s1.error, s2.data ?? s2.error]));
    x = await jung.from('documents').update({ reserved_no: `${no}-99` }).eq('id', s1.data.id).select();
    check('가지번호는 직접 바꿀 수 없음', !!x.error || !x.data?.length);
    x = await jung.rpc('reserve_sub_no', { p_parent: s1.data.id });
    check('결재 전 문서에서는 가지번호를 못 땀', !!x.error);
    await jung.storage.from('docs').upload(`${s1.data.id}/v1.hwpx`, new Blob([new Uint8Array([1])]));
    await jung.from('documents').update({ title: '계약서 (다시 문서)' }).eq('id', s1.data.id);
    await jung.rpc('submit_document', { p_doc: s1.data.id, p_approvers: [id.lee], p_file_path: `${s1.data.id}/v1.hwpx` });
    const sf = await lee.rpc('approve_document', { p_doc: s1.data.id, p_file_path: `${s1.data.id}/v1.hwpx` });
    const { data: sd } = await jung.from('documents').select('doc_no,completed_at').eq('id', s1.data.id).single();
    const { data: pd } = await jung.from('documents').select('completed_at').eq('id', d6.id).single();
    const day = t => new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
    check('가지번호 문서는 그 번호·원래 날짜로 완료', sf.data?.doc_no === `${no}-1` && sd.doc_no === `${no}-1` && day(sd.completed_at) === day(pd.completed_at) && sf.data?.date === day(pd.completed_at),
      JSON.stringify([sf.data ?? sf.error, sd, pd]));
    const s3 = await jung.rpc('reserve_sub_no', { p_parent: s1.data.id });
    check('가지번호 문서에서 다시 따면 원번호 아래로 이어짐 (-3)', s3.data?.doc_no === `${no}-3`, JSON.stringify(s3.data ?? s3.error));
  }

  // ── 문서 삭제 (0008) ──
  {
    const mk = async (c, title) => {
      const { data: me } = await c.auth.getUser();
      const { data } = await c.from('documents').insert({ title, kind: 'internal', drafter_id: me.user.id, status: 'draft' }).select().single();
      await c.storage.from('docs').upload(`${data.id}/v1.hwpx`, new Blob([new Uint8Array([1, 2])]));
      return data;
    };
    const g = await mk(jung, '삭제 시험 (결재 중)');
    await jung.rpc('submit_document', { p_doc: g.id, p_approvers: [id.lee], p_file_path: `${g.id}/v1.hwpx` });
    let x = await lee.rpc('delete_document', { p_doc: g.id });
    check('남의 결재 중 문서는 못 지움', !!x.error);
    const fr = await jung.storage.from('docs').remove([`${g.id}/v1.hwpx`]);
    check('기안자는 결재 중 문서의 파일을 지울 수 있음', !fr.error && fr.data?.length === 1, JSON.stringify(fr));
    x = await jung.rpc('delete_document', { p_doc: g.id });
    const gone = await admin.from('documents').select('id').eq('id', g.id);
    const st = await admin.from('approval_steps').select('id').eq('document_id', g.id);
    check('기안자는 결재 중 문서를 지움 (결재선도 같이)', !x.error && gone.data.length === 0 && st.data.length === 0, x.error?.message);
    const a = await mk(jung, '삭제 시험 (완료)');
    await jung.rpc('submit_document', { p_doc: a.id, p_approvers: [id.lee], p_file_path: `${a.id}/v1.hwpx` });
    await lee.rpc('approve_document', { p_doc: a.id, p_file_path: `${a.id}/v1.hwpx` });
    x = await jung.rpc('delete_document', { p_doc: a.id });
    check('기안자는 결재 완료 문서를 못 지움', /관리자만/.test(x.error?.message ?? ''), JSON.stringify(x.error));
    const cd = await jung.rpc('can_delete_document', { p_doc: a.id });
    check('can_delete_document: 완료 문서는 기안자에게 false', cd.data === false);
    x = await admin.rpc('delete_document', { p_doc: a.id });
    const gone2 = await admin.from('documents').select('id').eq('id', a.id);
    check('관리자는 결재 완료 문서를 지움', !x.error && gone2.data.length === 0, x.error?.message);
  }

  // ── 관리자 회수 (0009) ──
  {
    const { data: me } = await jung.auth.getUser();
    const { data: r } = await jung.from('documents').insert({ title: '회수 시험', kind: 'internal', drafter_id: me.user.id, status: 'draft' }).select().single();
    await jung.rpc('submit_document', { p_doc: r.id, p_approvers: [id.lee, id.park], p_file_path: `${r.id}/v1.hwpx` });
    await lee.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v2.hwpx` });
    await park.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v3.hwpx` });
    const done = (await admin.from('documents').select('*').eq('id', r.id).single()).data;
    let x = await jung.rpc('admin_recall_document', { p_doc: r.id, p_mode: 'restart' });
    check('관리자 아니면 회수 못 함', /관리자만/.test(x.error?.message ?? ''), JSON.stringify(x.error));
    x = await admin.rpc('admin_recall_document', { p_doc: r.id, p_mode: 'restart', p_file_path: `${r.id}/v4.hwpx` });
    let d = (await admin.from('documents').select('*').eq('id', r.id).single()).data;
    let st = (await admin.from('approval_steps').select('step_no,status,acted_at').eq('document_id', r.id).order('step_no')).data;
    check('완료 문서를 처음부터 다시 결재로 되돌림', !x.error && d.status === 'in_progress' && d.current_step === 2 && d.doc_no === null
      && d.reserved_no === done.doc_no && d.file_path === `${r.id}/v4.hwpx`
      && st.map(s => s.status).join() === 'approved,pending,waiting' && !st[1].acted_at, x.error?.message ?? JSON.stringify([d, st]));
    await lee.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v5.hwpx` });
    x = await park.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v6.hwpx` });
    check('다시 완료되면 같은 문서번호', x.data?.doc_no === done.doc_no, JSON.stringify(x));
    x = await admin.rpc('admin_recall_document', { p_doc: r.id, p_mode: 'reject', p_comment: '금액 확인' });
    d = (await admin.from('documents').select('*').eq('id', r.id).single()).data;
    const notes = (await admin.from('doc_comments').select('body').eq('document_id', r.id)).data;
    check('완료 문서를 반려로 돌림 (의견 남김)', !x.error && d.status === 'rejected' && d.doc_no === null && notes.some(n => n.body.includes('금액 확인')), x.error?.message);
    x = await jung.rpc('submit_document', { p_doc: r.id, p_approvers: [id.lee], p_file_path: `${r.id}/v8.hwpx` });
    x = await lee.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v9.hwpx` });
    check('반려 후 다시 올려 완료해도 같은 번호', x.data?.doc_no === done.doc_no, JSON.stringify(x));
  }

  // ── 사유 없이 반려 (0013) ──
  {
    const { data: me } = await jung.auth.getUser();
    const { data: r } = await jung.from('documents').insert({ title: '사유 없는 반려', kind: 'internal', drafter_id: me.user.id, status: 'draft' }).select().single();
    await jung.rpc('submit_document', { p_doc: r.id, p_approvers: [id.lee], p_file_path: `${r.id}/v1.hwpx` });
    const x = await lee.rpc('reject_document', { p_doc: r.id, p_comment: '' });
    const d = (await admin.from('documents').select('status').eq('id', r.id).single()).data;
    check('사유 없이도 반려됨', !x.error && d.status === 'rejected', x.error?.message);
  }

  // ── 결재 중 고치기 (0014): 기안자·결재선 누구나, 완료 뒤에는 관리자만 ──
  {
    const { data: me } = await jung.auth.getUser();
    const { data: r } = await jung.from('documents').insert({ title: '결재 중 고치기', kind: 'internal', drafter_id: me.user.id, status: 'draft' }).select().single();
    await jung.rpc('submit_document', { p_doc: r.id, p_approvers: [id.lee, id.park], p_file_path: `${r.id}/v1.hwpx` });
    let x = await park.rpc('replace_doc_file', { p_doc: r.id, p_file_path: `${r.id}/edit-a.hwpx` });
    check('아직 차례가 아닌 결재자도 결재 중 문서를 고침', !x.error, x.error?.message);
    x = await jung.rpc('replace_doc_file', { p_doc: r.id, p_file_path: `${r.id}/edit-b.hwpx` });
    check('기안자도 결재 중 문서를 고침', !x.error, x.error?.message);
    x = await kim.rpc('replace_doc_file', { p_doc: r.id, p_file_path: `${r.id}/edit-c.hwpx` });
    check('결재선 밖 사람은 못 고침', !!x.error);
    const att = await park.from('attachments').insert({ document_id: r.id, name: 'a.txt', size: 3, mime: 'text/plain', path: `${r.id}/a.txt`, uploaded_by: id.park }).select().single();
    check('결재선 사람이 결재 중 첨부를 붙임', !att.error, att.error?.message);
    const del = await lee.from('attachments').delete().eq('id', att.data?.id).select();
    check('결재선 사람이 결재 중 첨부를 삭제', !del.error && del.data?.length === 1, del.error?.message);
    await lee.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v2.hwpx` });
    await park.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v3.hwpx` });
    x = await lee.rpc('replace_doc_file', { p_doc: r.id, p_file_path: `${r.id}/edit-d.hwpx` });
    check('최종 결재 뒤에는 결재선 사람도 못 고침', !!x.error);
    x = await admin.rpc('replace_doc_file', { p_doc: r.id, p_file_path: `${r.id}/edit-e.hwpx` });
    check('최종 결재 뒤에는 관리자만 고침', !x.error, x.error?.message);
  }

  // ── 협조자 (0011) ──
  {
    const { data: me } = await jung.auth.getUser();
    const { data: r } = await jung.from('documents').insert({ title: '협조 시험', kind: 'internal', drafter_id: me.user.id, status: 'draft' }).select().single();
    let x = await jung.rpc('submit_document', { p_doc: r.id, p_approvers: [id.lee, id.park], p_file_path: `${r.id}/v1.hwpx`, p_kinds: ['approve', 'coop'] });
    check('협조자를 마지막에 두면 못 올림', /최종 결재자 앞/.test(x.error?.message ?? ''), JSON.stringify(x.error));
    x = await jung.rpc('submit_document', { p_doc: r.id, p_approvers: [id.park, id.lee], p_file_path: `${r.id}/v1.hwpx`, p_kinds: ['coop', 'approve'] });
    const st = (await admin.from('approval_steps').select('step_no,kind,status').eq('document_id', r.id).order('step_no')).data;
    check('협조자 차례가 결재선에 들어감', !x.error && st.map(s => `${s.kind}:${s.status}`).join() === 'approve:approved,coop:pending,approve:waiting', x.error?.message ?? JSON.stringify(st));
    x = await lee.rpc('approve_document', { p_doc: r.id, p_file_path: 'x' });
    check('협조자가 승인하기 전에는 다음 결재자 차례 아님', !!x.error, JSON.stringify(x));
    await park.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v2.hwpx` });
    x = await lee.rpc('approve_document', { p_doc: r.id, p_file_path: `${r.id}/v3.hwpx` });
    check('협조 승인 뒤 결재자가 최종 결재', x.data?.status === 'approved', JSON.stringify(x));
  }
} catch (e) {
  console.error(e); failed++;
} finally {
  srv.kill();
  setTimeout(() => rmSync(data, { recursive: true, force: true }), 500);
}
console.log(failed ? `\n${failed}건 실패` : '\n모두 통과');
process.exitCode = failed ? 1 : 0;
