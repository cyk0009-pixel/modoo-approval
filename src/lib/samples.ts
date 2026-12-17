// 처음 설치한 기관이 흐름을 바로 볼 수 있도록 예시 문서(내부기안·외부공문·업무협조·휴가신청서)를 만든다
import { createDraft, download, getTemplates, saveDraft, submitDoc } from './api';
import { drafterTitle } from './types';
import { unitTitle } from './auth';
import { bodyText, fmtDate, fmtKoDate, fmtLeaveRange, openHwp, setFields } from './hwp';
import type { OrgSettings, OrgUnit, Profile } from './types';

type Sample = { kind: 'internal' | 'external' | 'form' | 'leave'; tpl: string; title: string; recipient: string; body: string; leave?: { type: string; start: string; end: string; days: number; reason: string } };
const SAMPLES: Sample[] = [
  {
    kind: 'internal', tpl: '내부기안', title: '[예시] 2027년 상반기 직원 직무교육 실시 계획(안)', recipient: '내부결재',
    body: [
      '1. 관련: 2027년 사업계획',
      '2. 직원 역량 강화를 위하여 2027년 상반기 직무교육을 아래와 같이 실시하고자 합니다.',
      '',
      '  가. 일시: 2027. 3. 10.(수) 14:00~17:00',
      '  나. 장소: 복지관 3층 강당',
      '  다. 대상: 전 직원',
      '  라. 내용: 전자결재 사용법, 회계 처리 기준, 개인정보 보호',
      '  마. 소요예산: 없음 (내부 강사)',
      '',
      '붙임  교육 일정표 1부.',
    ].join('\n'),
  },
  {
    kind: 'external', tpl: '외부공문', title: '[예시] 지역 복지욕구 조사 협조 요청', recipient: 'OO구청장(복지정책과장)',
    body: [
      '1. 귀 기관의 무궁한 발전을 기원합니다.',
      '2. 우리 기관에서는 지역 복지 서비스 개선을 위하여 지역 주민 복지욕구 조사를 실시하고자 하오니, 붙임 조사지를 관내 동 행정복지센터에 배부하여 주시기 바랍니다.',
      '',
      '  가. 조사 기간: 2027. 5. 3.(월) ~ 5. 14.(금)',
      '  나. 대상: 관내 주민 300명',
      '  다. 회신 방법: 이메일 또는 팩스',
      '',
      '붙임  복지욕구 조사지 1부.',
    ].join('\n'),
  },
  {
    kind: 'form', tpl: '업무협조', title: '[예시] 어르신 나들이 행사 차량·인력 지원 협조', recipient: '사례관리팀',
    body: [
      '1. 재가복지팀에서 진행하는 어르신 봄 나들이 행사에 차량과 인력 지원을 요청합니다.',
      '',
      '  가. 일시: 2027. 4. 22.(목) 09:30~16:00',
      '  나. 장소: OO수목원',
      '  다. 요청 사항: 승합차 1대, 인솔 직원 2명',
      '  라. 담당: 재가복지팀 사회복지사',
    ].join('\n'),
  },
  {
    kind: 'leave', tpl: '휴가신청서', title: '[예시] 연차 휴가 신청', recipient: '',
    body: '', leave: { type: '연차', start: '2027-01-14', end: '2027-01-15', days: 2, reason: '개인 사유' },
  },
];

/**
 * 예시 문서 4건을 만든다. approvers 가 있으면 그 결재선으로 전송하고, 없으면 임시저장으로 둔다.
 * 결재가 끝나면 문서번호를 받으므로, 실제 번호를 아끼려면 임시저장으로 만들거나 반려하면 된다.
 */
export async function makeSampleDocs(o: { me: Profile; unit: OrgUnit; main: OrgUnit | null; people: Profile[]; settings: OrgSettings; approvers: string[] }) {
  const ts = (await getTemplates()).filter(t => t.is_active && (!t.unit_id || t.unit_id === o.unit.id));
  const byId = new Map(o.people.map(p => [p.id, p]));
  const unitVals: Record<string, string> = {
    기관명: unitTitle(o.unit, o.main), 발신명의: o.unit.sender_title ?? '', 시행기관: o.unit.name.replace(/^부설\s*/, ''),
    우편번호: o.unit.zipcode ?? '', 주소: o.unit.address ?? '', 홈페이지: o.unit.homepage ?? '',
    전화번호: o.unit.phone ?? '', 팩스: o.unit.fax ?? '', 이메일: o.unit.email ?? '',
  };
  let made = 0;
  for (const s of SAMPLES) {
    const t = ts.find(x => x.kind === s.kind && x.unit_id === o.unit.id && x.name.endsWith(s.tpl)) ?? ts.find(x => x.kind === s.kind && x.name.endsWith(s.tpl))
      ?? ts.find(x => x.kind === s.kind && x.unit_id === o.unit.id) ?? ts.find(x => x.kind === s.kind);
    if (!t) throw new Error(`${s.tpl} 양식이 없습니다. 먼저 기본 양식을 설치하세요.`);
    const h = await openHwp(await download('templates', t.file_path));
    const vals: Record<string, string> = {
      ...unitVals, 제목: s.title, 수신: s.recipient, 본문: s.body, 공개구분: '공개',
      기안자: `${o.me.position} ${o.me.name}`.trim(), 기안일자: fmtDate(), 담당자: `${o.me.name} ${o.me.position}`.trim(),
      직위1: drafterTitle(o.me.position), 협조기한: '2027. 4. 15.까지',
    };
    if (s.leave) Object.assign(vals, {
      신청인: o.me.name, 신청일: fmtKoDate(), 소속: [unitVals.기관명, o.me.department].filter(Boolean).join(' '), 직책: o.me.position,
      휴가종류: s.leave.type, 휴가기간: fmtLeaveRange(s.leave.start, s.leave.end), 휴가일수: `${s.leave.days}일`, 사유: s.leave.reason, 비상연락처: '010-0000-0000',
    });
    o.approvers.forEach((id, i) => { const p = byId.get(id); vals[`직위${i + 2}`] = p ? (p.position || p.name) : ''; });
    setFields(h, vals);
    const bytes = h.exportHwpx();
    const text = s.leave ? `${s.leave.type} ${fmtLeaveRange(s.leave.start, s.leave.end)} (${s.leave.days}일)\n사유: ${s.leave.reason}` : bodyText(h, [unitVals.기관명, unitVals.발신명의]);
    h.free();
    const d = await createDraft({ template_id: t.id, kind: s.kind, title: s.title, recipient: s.recipient, unit_id: o.unit.id });
    const saved = await saveDraft(d, bytes, { title: s.title, recipient: s.recipient, unit_id: o.unit.id, body_text: text, leave: s.leave ?? null });
    if (o.approvers.length) await submitDoc(saved, bytes, o.approvers, o.me, o.settings);
    made++;
  }
  return made;
}
