import { useEffect, useRef, useState } from 'react';
import { toast, working } from './Toast';
import { useAuth } from '../lib/auth';
import { deleteMyAiKey, myAiKey, saveMyAiKey } from '../lib/api';
import { errMsg } from '../lib/supabase';
import Icon from './Icon';

/** 오른쪽 위 'AI 키': 직원이 자기 Gemini(무료) 또는 Claude API 키를 넣어 AI 공문 초안에 쓴다 */
export default function AiKeyButton() {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ tail: string; kind: string } | null | undefined>(undefined);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { myAiKey().then(setState).catch(() => setState(null)); }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { const t = await working(fn()); setMsg({ ok: true, text: t }); toast(t); setState(await myAiKey()); setKey(''); }
    catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
    setBusy(false);
  };

  return (
    <div className="aikey" ref={box}>
      <button className={'btn ghost small' + (state ? ' on' : '')} onClick={() => { setOpen(o => !o); setMsg(null); }} title="AI 공문 초안에 쓸 내 API 키">
        <Icon name="key" size={16} />AI 키{state && <span className="aikey-dot" aria-label="연결됨" />}
      </button>
      {open && (
        <div className="aikey-pop" role="dialog" aria-label="AI 키 연동">
          <h3>AI 키 연동</h3>
          <p className="muted small">
            기안할 때 'AI 초안'이 공문 본문을 씁니다. <b>Google Gemini 무료 키</b>(AIza… 또는 AQ.…)나 Claude 키(sk-ant-…)를 넣으세요. 키 모양을 보고 알아서 골라 씁니다.
            내 키가 없으면 관리자가 넣은 기관 공용 키로 씁니다. 키는 나만 볼 수 있게 저장되고, 관리자도 볼 수 없습니다.
          </p>
          <p className="aikey-state">
            {state === undefined ? '확인 중…' : state ? <>내 {state.kind || 'AI'} 키 연결됨 <code>…{state.tail}</code></> : '내 키 없음'}
          </p>
          <form onSubmit={e => { e.preventDefault(); run(async () => { await saveMyAiKey(key); return '내 AI 키를 저장했습니다.'; }); }}>
            <input type="password" autoComplete="off" placeholder="Gemini 키(AIza… · AQ.…) 또는 Claude 키" value={key} onChange={e => setKey(e.target.value)} />
            <div className="row gap">
              <button className="btn primary small" disabled={busy || !key.trim()}>{state ? '바꾸기' : '저장'}</button>
              {state && <button type="button" className="btn ghost small" disabled={busy} onClick={() => run(async () => { await deleteMyAiKey(me!.id); return '내 AI 키를 지웠습니다.'; })}>지우기</button>}
              <a className="small" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Gemini 무료 키 발급</a>
            </div>
          </form>
          {msg && <p className={msg.ok ? 'ok small' : 'error small'}>{msg.text}</p>}
        </div>
      )}
    </div>
  );
}
