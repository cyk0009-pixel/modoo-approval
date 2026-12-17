import { useState, type FormEvent } from 'react';
import { supabase, loginEmail, errMsg } from '../lib/supabase';
import { BRAND } from '../lib/brand';

export default function Login() {
  const [id, setId] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(id), password: pw });
    if (error) setErr(errMsg(error));
    setBusy(false);
  }

  return (
    <div className="login-wrap">
      <div className="login-col">
        <img src={BRAND.logoFull} alt={`${BRAND.en} ${BRAND.name}`} className="login-brand" />
        <p className="login-tagline">{BRAND.tagline}</p>
        <form className="login-box" onSubmit={submit}>
          <label>아이디<input value={id} onChange={e => setId(e.target.value)} autoFocus autoComplete="username" /></label>
          <label>비밀번호<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" /></label>
          {err && <div className="error">{err}</div>}
          <button className="btn primary block" disabled={busy || !id || !pw}>{busy ? '로그인 중…' : '로그인'}</button>
          <p className="muted small">계정이 없거나 비밀번호를 잊었으면 기관 관리자에게 문의하세요.</p>
        </form>
        <p className="login-foot">{BRAND.copyright} · 오픈소스({BRAND.license}) · 웹 한글 기안기 rhwp 사용</p>
      </div>
    </div>
  );
}
