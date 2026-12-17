import { BRAND } from '../lib/brand';

/** 모든 화면 아래: 서비스 정보 · 오픈소스 · 웹 한글 기안기(rhwp) 안내 */
export default function Footer() {
  return (
    <footer className="app-footer">
      <img src={BRAND.logoMark} alt={`${BRAND.en} ${BRAND.name}`} className="footer-logo" />
      <div className="footer-text">
        <p><b>{BRAND.name}</b> · {BRAND.tagline}</p>
        <p>
          웹 한글 기안기는 오픈소스 HWP 엔진 <a href="https://edwardkim.github.io/rhwp/" target="_blank" rel="noreferrer">rhwp</a>(MIT)를
          사용해 한글(HWP·HWPX) 공문을 프로그램 설치 없이 브라우저에서 쓰고 결재합니다.
        </p>
        <p className="muted">{BRAND.copyright} · 오픈소스 소프트웨어({BRAND.license}) · 누구나 무료로 쓰고 고칠 수 있습니다.</p>
      </div>
    </footer>
  );
}
