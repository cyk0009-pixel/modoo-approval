export type DocStatus = 'draft' | 'in_progress' | 'approved' | 'rejected';
export type StepStatus = 'waiting' | 'pending' | 'approved' | 'rejected' | 'skipped';   // skipped: 앞 사람이 전결
export type DocKind = 'internal' | 'external' | 'leave' | 'form';
export type Series = 'internal' | 'external' | 'form';

export interface Profile {
  id: string;
  login_id: string;
  name: string;
  position: string;
  department: string;          // 팀
  unit_id: string | null;      // 소속 기관 (null = 본회)
  is_admin: boolean;
  can_account: boolean;          // 회계 담당 (관리자는 항상 가능)
  can_delegate: boolean;         // 전결권 (남은 결재를 생략하고 최종 결재)
  is_active: boolean;
  stamp_path: string | null;
  sort_order: number;
}

export interface OrgSettings {
  sign_style: 'stamp' | 'text';
  logo_path: string | null;
  teams: string[];
  annual_leave_days: number;
  attach_max_kb: number;       // 첨부파일 1개 최대 크기 (KB)
  logo_hide_name?: boolean;    // 로고에 기관명이 들어 있으면 왼쪽 위 기관명 글자 숨김
}

/** 본회·부설 기관. 기관마다 외부공문·내부공문·별도서식 번호를 따로 매긴다 */
export interface OrgUnit {
  id: string;
  name: string;
  is_main: boolean;
  sender_title: string;
  no_format_external: string;  // 제{연도}-{번호}
  no_format_internal: string;  // 내부{연도}-{번호}
  no_format_form: string;      // 서식{연도}-{번호}
  zipcode: string;
  address: string;
  homepage: string;
  phone: string;
  fax: string;
  email: string;
  seal_path: string | null;    // 직인 그림 (branding 버킷)
  is_active: boolean;
  sort_order: number;
}

export const LEAVE_TYPES = ['연차', '오전반차', '오후반차', '병가', '공가', '경조사', '특별휴가', '대체휴가', '기타'] as const;
export const DEDUCT_TYPES = new Set(['연차', '오전반차', '오후반차']);
export interface LeaveInfo { type: string; start: string; end: string; days: number; reason?: string }

export interface LeaveRecord {
  id: string;
  user_id: string;
  document_id: string | null;
  year: number;
  leave_type: string;
  start_date: string;
  end_date: string;
  days: number;
  deduct: boolean;
  memo: string;
  created_at: string;
}

export interface LeaveBalance {
  user_id: string; name: string; position: string; team: string;
  quota: number; quota_custom: boolean; used: number; pending: number; remaining: number;
}

export interface CalEvent {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  category: string;
  memo: string;
  created_by: string;
}
export const EVENT_CATEGORIES = ['일반', '회의', '행사', '출장', '교육'] as const;

export interface Template {
  id: string;
  name: string;
  kind: DocKind;
  unit_id: string | null;      // 이 기관 전용 (null = 모든 기관)
  file_path: string;
  default_line: string[];
  is_active: boolean;
  sort_order: number;
}

export interface Preset {
  id: string;
  name: string;
  approvers: string[];
}

export interface Step {
  step_no: number;
  approver_id: string;
  name: string;
  position: string;
  status: StepStatus;
  delegated?: boolean;           // 이 차례에서 전결
  kind?: 'approve' | 'coop';     // coop: 협조 (승인해야 넘어가지만 결재칸은 쓰지 않음)
  acted_at: string | null;
  comment?: string | null;
}

export interface Doc {
  id: string;
  template_id: string | null;
  kind: DocKind;
  series: Series;
  unit_id: string;
  title: string;
  recipient: string;
  drafter_id: string;
  drafter_team: string;
  body_text: string;
  leave: LeaveInfo | null;
  status: DocStatus;
  current_step: number | null;
  doc_no: string | null;
  file_path: string | null;
  file_version: number;
  submitted_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  reserved_no?: string | null;    // 가지번호 문서: 결재가 끝나면 이 번호
  reserved_date?: string | null;  //               와 이 날짜로 완료된다
  parent_id?: string | null;
}
/** 검토의견 (결재하면서 남기는 댓글, 수정 기록) */
export interface DocComment { id: string; document_id: string; author_id: string; name: string; position: string; kind: 'note' | 'edit'; body: string; created_at: string }
/** 첫 결재칸(기안자) 직위 기본값: 과장·팀장처럼 '장'으로 끝나는 직위면 그 직위, 아니면 '담당' */
export const drafterTitle = (position: string) => (/장$/.test(position.trim()) ? position.trim() : '담당');

/** list_documents 가 돌려주는 목록 행 */
export interface DocRow extends Doc {
  drafter_name: string;
  drafter_position: string;
  unit_name: string;
  attach_count: number;
  steps: Step[] | null;
}

/** 공문에 딸린 붙임 파일 */
export interface Attachment {
  id: string;
  document_id: string;
  name: string;
  size: number;
  mime: string;
  path: string;
  store?: 'r2' | 'sb';
  uploaded_by: string;
  created_at: string;
}
/** list_attachments (첨부파일함) 행 */
export interface AttachmentRow extends Attachment {
  doc_title: string; doc_no: string | null; doc_status: DocStatus; series: Series;
  unit_id: string; unit_name: string; completed_at: string | null; uploader_name: string;
}

export const STATUS_LABEL: Record<DocStatus, string> = {
  draft: '임시저장', in_progress: '결재중', approved: '완료', rejected: '반려',
};
export const SERIES_LABEL: Record<Series, string> = { external: '외부공문', internal: '내부공문', form: '별도서식' };
export const KIND_LABEL: Record<DocKind, string> = {
  external: '외부공문', internal: '내부공문', leave: '휴가신청서', form: '별도서식',
};
/** 번호 형식 {연도}·{번호} 를 예시로 */
export const formatNo = (fmt: string, year = new Date().getFullYear(), n = 1) =>
  fmt.replaceAll('{연도}', String(year)).replaceAll('{번호}', String(n).padStart(3, '0'));
/** 파일 크기 표시: 1.2MB / 340KB */
export const fmtSize = (b: number) => b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`;

/** 결재선 한 차례가 양식의 몇 번째 칸인지: 결재는 서명N(기안자 1부터), 협조는 협조N */
export function signSlot(steps: Pick<Step, 'step_no' | 'kind'>[], stepNo: number) {
  const me = steps.find(s => s.step_no === stepNo);
  const coop = me?.kind === 'coop';
  const n = steps.filter(s => s.step_no <= stepNo && (s.kind === 'coop') === coop).length;
  return { coop, n: n || stepNo };
}
