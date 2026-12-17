import { useEffect, useState } from 'react';

/** 새로 배포되면 알려 준다: 지금 화면의 스크립트 파일 이름과 서버의 index.html 을 비교 */
export default function UpdateBanner() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const mine = [...document.scripts].map(s => s.getAttribute('src')).find(s => s?.includes('/assets/index-'));
    if (!mine) return;                       // 개발 서버
    const check = async () => {
      try {
        const html = await (await fetch('/', { cache: 'no-store' })).text();
        if (!html.includes(mine)) setStale(true);
      } catch { /* 네트워크 오류는 무시 */ }
    };
    const t = setInterval(check, 5 * 60 * 1000);
    const onFocus = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onFocus);
    check();
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onFocus); };
  }, []);
  if (!stale) return null;
  return (
    <div className="update-banner" role="status">
      새 버전이 나왔습니다. 작성 중인 문서를 임시저장한 뒤 새로고침하세요.
      <button className="btn small primary" onClick={() => location.reload()}>새로고침</button>
    </div>
  );
}
