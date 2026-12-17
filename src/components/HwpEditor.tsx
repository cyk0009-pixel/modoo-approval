import { useEffect, useRef } from 'react';
import { createStudio, type RhwpEditor } from '@rhwp/editor';

// 운영에서는 rhwp-studio 를 직접 호스팅한 주소를 넣는다 (기본: 개발자 공개 주소)
const STUDIO_BASE = (import.meta.env.VITE_RHWP_STUDIO_URL as string | undefined) || 'https://edwardkim.github.io/rhwp/';
// chrome=embed: 앱 안에 심는 모드. 편집기 자체의 '문서 복구' 창과 파일 열기·저장·인쇄 메뉴가 빠진다
// (저장·인쇄는 앱 단추로 하고, 임시저장도 앱이 DB에 하므로 편집기 복구본은 필요 없다)
const STUDIO_URL = (() => { const u = new URL(STUDIO_BASE, location.href); u.searchParams.set('chrome', 'embed'); return u.href; })();

/** 웹 한글 편집기. 준비되면 onReady 로 편집기 객체를 넘긴다 */
export default function HwpEditor({ onReady }: { onReady: (studio: RhwpEditor) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    let studio: RhwpEditor | null = null;
    let cancelled = false;
    const host = document.createElement('div');   // React 가 다시 그려도 iframe 이 옮겨지지 않게 직접 붙인다
    host.style.cssText = 'width:100%;height:100%';
    box.current!.append(host);
    createStudio(host, { plugins: ['hwpctrl'], studioUrl: STUDIO_URL })
      .then(s => { if (cancelled) s.destroy(); else { studio = s; ready.current(s); } })
      .catch(e => { host.textContent = `편집기를 불러오지 못했습니다: ${e?.message ?? e}`; });
    return () => { cancelled = true; studio?.destroy(); host.remove(); };
  }, []);

  return <div ref={box} className="editor-box" />;
}
