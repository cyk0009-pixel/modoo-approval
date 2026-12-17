// 자동 시험(test-db.mjs)용 계정 (가짜 Supabase 에만 들어감, 운영과 무관). 화면 개발용 직원은 seed-staff.mjs
// 로그인 아이디는 이메일 앞부분이고, 비밀번호는 모두 아래 DEV_PASSWORD 입니다.
export const DEV_PASSWORD = 'devpass1234';
const DOMAIN = 'eapproval.local';

const people = [
  { login_id: 'admin', name: '최회장', position: '회장', department: '' },             // 첫 계정 → 자동 관리자
  { login_id: 'kim', name: '김주임', position: '주임', department: '사례관리팀' },
  { login_id: 'lee', name: '이팀장', position: '팀장', department: '사례관리팀' },
  { login_id: 'park', name: '박국장', position: '사무국장', department: '운영지원팀' },
  { login_id: 'jung', name: '정대리', position: '대리', department: '재가복지팀' },
  { login_id: 'oh', name: '오센터', position: '센터장', department: '' },              // 부설 기관
  { login_id: 'han', name: '한상담', position: '상담원', department: '' },             // 부설 기관
];

export const seedUsers = people.map(p => ({
  email: `${p.login_id}@${DOMAIN}`,
  password: DEV_PASSWORD,
  user_metadata: p,
}));

// 기관(OO복지관·부설 OO노인주간보호센터)은 스키마에 들어 있다. 직원 순서·소속만
export const seedSql = `
update public.profiles set unit_id = (select id from public.org_units where name = 'OO노인주간보호센터') where login_id in ('oh', 'han');
update public.profiles set sort_order = case login_id
  when 'admin' then 1 when 'park' then 2 when 'lee' then 3 when 'kim' then 4 when 'jung' then 5 when 'oh' then 6 else 7 end;
`;
