import { useEffect, useRef, useState } from 'react';
import { watchTables } from '../lib/colResize';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { unitShort, useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { myCounts } from '../lib/api';
import type { OrgUnit } from '../lib/types';
import NewDraftButton from './NewDraft';
import AiKeyButton from './AiKey';
import Footer from './Footer';
import UpdateBanner from './UpdateBanner';
import MenuSearch, { type MenuEntry } from './MenuSearch';
import Icon, { type IconName } from './Icon';
import { usePhone } from '../lib/usePhone';
import { setWorkYear, useWorkYear, workYearOptions } from '../lib/workYear';

type Counts = Awaited<ReturnType<typeof myCounts>>;

export default function Layout() {
  const { me, main, units, logoUrl, settings } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [counts, setCounts] = useState<Counts | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const phone = usePhone();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { setDrawer(false); }, [loc.pathname, loc.search]);
  useEffect(() => (mainRef.current ? watchTables(mainRef.current) : undefined), []);

  // 화면을 옮길 때마다 숫자를 새로 (10명 규모라 부담 없음)
  useEffect(() => { myCounts().then(setCounts).catch(() => {}); }, [loc.pathname, loc.search]);
  useEffect(() => {
    const f = () => { myCounts().then(setCounts).catch(() => {}); };
    window.addEventListener('docs-changed', f);
    return () => window.removeEventListener('docs-changed', f);
  }, []);

  // 메뉴 검색에 쓸 목록: 아래에서 메뉴를 그리면서 함께 모은다
  const entries: MenuEntry[] = [];
  let grp = '';
  const group = (name: string) => { grp = name; return <div className="nav-group">{name}</div>; };
  const item = (to: string, icon: IconName, label: string, count?: number, urgent = false) => {
    entries.push({ to, icon, label, group: grp || '메뉴' });
    const [path, query] = to.split('?');
    const here = new URLSearchParams(loc.search);
    const want = new URLSearchParams(query ?? '');
    const active = (path === '/' ? loc.pathname === '/' : loc.pathname === path || (!query && loc.pathname.startsWith(path + '/')))
      && (query ? [...want].every(([k, v]) => here.get(k) === v) : !here.get('status') && !here.get('unit') && !here.get('by'));
    return (
      <Link to={to} className={'nav-item' + (active ? ' active' : '')}>
        <Icon name={icon} /><span className="nav-label">{label}</span>
        {!!count && <span className={'nav-count' + (urgent ? ' urgent' : '')}>{count}</span>}
      </Link>
    );
  };
  const annexes = units.filter(u => !u.is_main && u.is_active);
  const boxes = (u: OrgUnit) => (
    <div key={u.id}>
      {group(`${unitShort(u)} 공문함`)}
      {item(`/box/all?unit=${u.id}&series=external`, 'send', '외부공문')}
      {item(`/box/all?unit=${u.id}&series=internal`, 'folder', '내부공문')}
      {item(`/box/all?unit=${u.id}&series=form`, 'form', '별도서식')}
    </div>
  );

  // 메뉴를 먼저 그려 검색 목록(entries)을 채운 뒤 검색칸에 넘긴다
  const navEl = (
          <nav>
            {item('/', 'home', '홈')}
            {group('결재')}
            {item('/box/todo', 'inbox', '결재 대기', counts?.todo, true)}
            {item('/box/involved', 'check', '내가 결재한 문서')}
            {group('상신한 문서')}
            {item('/box/mine?status=in_progress', 'clock', '진행 중', counts?.progress)}
            {item('/box/mine?status=approved', 'file', '결재 완료')}
            {item('/box/mine?status=rejected', 'undo', '반려', counts?.rejected, true)}
            {item('/box/mine?status=draft', 'draft', '임시저장', counts?.drafts)}
            {main && boxes(main)}
            {annexes.map(boxes)}
            {group('함께 보기')}
            {item('/files', 'clip', '첨부파일함')}
            {item('/register', 'book', '공문 대장')}
            {item('/calendar', 'calendar', '공유 캘린더')}
            {item('/leave', 'leave', '내 휴가')}
            {(me!.is_admin || me!.can_account) && <>
              {group('회계')}
              {item('/acct', 'pen', '일일결의서')}
              {item('/acct/vouchers', 'draft', '결의서현황')}
              {item('/acct/cashbook', 'wallet', '현금출납부')}
              {item('/acct/ledger', 'book', '총계정원장')}
              {item('/acct/ledger?by=bank', 'coins', '계좌별원장')}
              {item('/acct/settlement', 'chart', '세입세출결산서')}
              {item('/acct/settings', 'sliders', '회계 설정')}
            </>}
            {group('내 설정')}
            {item('/my/lines', 'route', '내 결재선')}
            {item('/my/account', 'user', '내 정보·팀·도장')}
            {item('/my/storage', 'folder', '저장 공간')}
            {me!.is_admin && <>
              {group('관리자')}
              {item('/admin/users', 'users', '직원 관리')}
              {item('/admin/leave', 'calendar', '휴가 관리')}
              {item('/admin/templates', 'file', '공문 양식')}
              {item('/admin/settings', 'gear', '기관 설정')}
            </>}
          </nav>
  );

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand" onClick={() => nav('/')}>
          {logoUrl && <img src={logoUrl} alt="" className="brand-logo" />}
          {!(logoUrl && settings?.logo_hide_name) && <span className={'brand-name' + (logoUrl ? ' with-logo' : '')}>{main?.name ?? ''}</span>}<span className="brand-tag">모두의 결재</span>
        </div>
        <div className="top-right">
          <YearPick />
          <AiKeyButton />
          <Link to="/my/account" className="me"><span className="avatar" aria-hidden>{me!.name.slice(-2)}</span><span className="me-name">{me!.name}</span> <small>{[me!.department, me!.position].filter(Boolean).join(' · ')}</small></Link>
          <button className="btn ghost small logout" onClick={async () => { await supabase.auth.signOut({ scope: 'local' }).catch(() => {}); location.replace("/"); }} aria-label="로그아웃"><Icon name="logout" size={16} /><span className="logout-text">로그아웃</span></button>
        </div>
      </header>
      <div className="body">
        {phone && drawer && <div className="drawer-dim" onClick={() => setDrawer(false)} />}
        <aside className={'sidebar' + (drawer ? ' open' : '')} aria-hidden={phone && !drawer}>
          {phone && <div className="drawer-head"><b>전체 메뉴</b><button className="btn ghost" onClick={() => setDrawer(false)} aria-label="메뉴 닫기"><Icon name="x" size={22} /></button></div>}
          <NewDraftButton block />
          {(me!.is_admin || me!.can_account) && (
            <button className="btn acct-new block compose-btn" onClick={() => nav('/acct?new=out')}><Icon name="wallet" />결의서 작성</button>
          )}
          <MenuSearch entries={[...entries, ...extraEntries(me!.is_admin, me!.is_admin || me!.can_account)]} />
          {navEl}
        </aside>
        <main className="content" ref={mainRef}><UpdateBanner /><Outlet /><Footer /></main>
      </div>
      {phone && (
        <nav className="tabbar" aria-label="주요 메뉴">
          {([['/', 'home', '홈', 0], ['/box/todo', 'inbox', '결재하기', counts?.todo ?? 0], ['/box/mine?status=in_progress', 'clock', '진행 상황', 0]] as const).map(([to, icon, label, n]) => {
            const on = to === '/' ? loc.pathname === '/' : (loc.pathname + loc.search).startsWith(to.split('?')[0]) && (!to.includes('?') || loc.search === '?' + to.split('?')[1]);
            return (
              <Link key={to} to={to} className={'tab-btn' + (on && !drawer ? ' on' : '')}>
                <span className="tab-ico"><Icon name={icon} size={26} />{!!n && <span className="tab-badge">{n}</span>}</span>{label}
              </Link>
            );
          })}
          <button className={'tab-btn' + (drawer ? ' on' : '')} onClick={() => setDrawer(d => !d)}><span className="tab-ico"><Icon name="sliders" size={26} /></span>전체 메뉴</button>
        </nav>
      )}
    </div>
  );
}

/** 메뉴에는 없지만 검색으로 바로 갈 수 있는 화면 (회계 설정 안의 탭 등) */
function extraEntries(admin: boolean, acct: boolean): MenuEntry[] {
  const out: MenuEntry[] = [
    { to: '/box/todo', icon: 'inbox', label: '결재하기', group: '결재', keys: '승인 반려 결재대기' },
    { to: '/my/account', icon: 'stamp', label: '내 도장 등록', group: '내 설정', keys: '서명 사인 비밀번호' },
    { to: '/my/storage', icon: 'folder', label: '남은 용량 확인하기', group: '내 설정', keys: '용량 저장공간 저장소 R2 supabase' },
  ];
  if (acct) out.push(
    { to: '/acct?new=out', icon: 'pen', label: '품의서·지출결의서 작성', group: '회계', keys: '품의서 품의 요구서 결의서 작성 지출 구입' },
    { to: '/acct?new=in', icon: 'pen', label: '수입결의서 작성', group: '회계', keys: '결의서 작성 수입' },
    { to: '/acct/settings?tab=accounts', icon: 'sliders', label: '계정과목·예산', group: '회계 설정', keys: '예산 추경 관항목 세목' },
    { to: '/acct/settings?tab=banks', icon: 'coins', label: '통장계좌·이체', group: '회계 설정', keys: '계좌 통장 이체 계좌번호' },
    { to: '/acct/settings?tab=close', icon: 'lock', label: '마감·이월', group: '회계 설정', keys: '월마감 이월' },
    { to: '/acct/settings?tab=books', icon: 'building', label: '회계시설·결재란', group: '회계 설정', keys: '결재란 직위' },
    { to: '/acct/settings?tab=import', icon: 'upload', label: '기존 자료 가져오기', group: '회계 설정', keys: '마이다스 엑셀 옮기기 마이그레이션' },
  );
  if (admin) out.push(
    { to: '/admin/users', icon: 'users', label: '직원 추가', group: '관리자', keys: '계정 비밀번호 초기화 권한' },
  );
  return out;
}

/** 작업 연도: 고르면 문서함·회계 화면이 그 해로 열린다. 올해가 아니면 눈에 띄게 */
function YearPick() {
  const y = useWorkYear();
  const past = y !== new Date().getFullYear();
  return (
    <label className={'year-chip' + (past ? ' past' : '')} title="문서함·회계 장부를 볼 연도. 해가 바뀌면 저절로 새해로 돌아갑니다">
      <Icon name="calendar" size={15} />
      <select value={y} onChange={e => setWorkYear(Number(e.target.value))} aria-label="작업 연도">
        {workYearOptions().map(o => <option key={o} value={o}>{o}년</option>)}
      </select>
      {past && <span className="year-past">지난 연도</span>}
    </label>
  );
}
