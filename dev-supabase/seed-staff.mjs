// 개발 화면용 계정: 가상의 'OO복지관' 직원 명단 (가짜 Supabase 에만 들어감).
// 관리자: 아이디 admin / 비밀번호 admin (개발용). 직원 비밀번호는 모두 DEV_PASSWORD.
// 운영(Supabase)에는 직원 관리 → '여러 명 한꺼번에 추가'로 직원 명단을 넣는다.
import { DEV_PASSWORD } from './seed.mjs';
const DOMAIN = 'eapproval.local';

const admin = { login_id: 'admin', name: '관리자', position: '', department: '' };   // 첫 계정 → 자동 관리자
export const staff = [
  ['관장', '홍길동', 'hgd'],
  ['사무국장', '김복지', 'kbj'],
  ['팀장', '이나눔', 'lnn'],
  ['팀장', '박사랑', 'psr'],
  ['과장', '최희망', 'chm'],
  ['주임', '정다솜', 'jds'],
  ['사회복지사', '강한빛', 'khb'],
  ['사회복지사', '윤새봄', 'ysb'],
  ['센터장', '서온유', 'sou'],
];

export const seedUsers = [
  { email: `admin@${DOMAIN}`, password: 'admin', user_metadata: admin },
  ...staff.map(([position, name, login_id]) => ({ email: `${login_id}@${DOMAIN}`, password: DEV_PASSWORD, user_metadata: { login_id, name, position, department: '' } })),
];

export const seedSql = `
update public.profiles set sort_order = case login_id ${staff.map(([, , id], i) => `when '${id}' then ${i + 1}`).join(' ')} else 0 end;
update public.profiles set can_delegate = true where login_id = 'kbj';
`;
