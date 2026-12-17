import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ensureTemplates } from '../lib/api';
import { unitShort, useAuth } from '../lib/auth';
import type { Template } from '../lib/types';
import { errMsg } from '../lib/supabase';
import Icon, { type IconName } from './Icon';

const GROUPS: { kind: string; label: string; icon: IconName; hint: string }[] = [
  { kind: 'internal', label: '내부기안', icon: 'folder', hint: '기관 안에서 결재받는 문서 (내부결재)' },
  { kind: 'external', label: '외부 발송공문', icon: 'send', hint: '결재 후 다른 기관에 보내는 공문' },
  { kind: 'other', label: '그 외 서식', icon: 'form', hint: '휴가신청서·업무연락 등' },
];

/** '기안 생성하기' 버튼: 누르면 어떤 문서를 쓸지 고르는 판이 열린다 */
export default function NewDraftButton({ block = false }: { block?: boolean }) {
  const { me, units } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Template[] | null>(null);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties | undefined>();
  // 사이드바 안에서는 사이드바가 판을 잘라 내지 않도록 화면 기준으로 띄운다
  const toggle = () => {
    if (!open && block && box.current) { const r = box.current.getBoundingClientRect(); setPos({ position: 'fixed', top: r.bottom + 8, left: r.left }); }
    setOpen(o => !o);
  };

  // 열 때마다 새로 읽는다 (관리자가 양식을 바꾼 뒤에도 바로 보이게)
  useEffect(() => {
    if (!open) return;
    setErr('');
    ensureTemplates(me!, units).then(setList).catch(e => { setErr(errMsg(e)); setList(l => l ?? []); });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  const go = (t: Template) => { setOpen(false); nav(`/compose?tpl=${t.id}`); };
  const unitName = (id: string | null) => { const u = units.find(x => x.id === id); return u ? unitShort(u) : '공통'; };
  // 내 기관 양식을 먼저
  const mineFirst = (a: Template, b: Template) => Number(b.unit_id === me!.unit_id) - Number(a.unit_id === me!.unit_id) || a.sort_order - b.sort_order;
  const of = (g: string) => (list ?? []).filter(t => t.is_active !== false && (g === 'other' ? !['external', 'internal'].includes(t.kind) : t.kind === g)).sort(mineFirst);

  return (
    <div className={'new-draft' + (block ? ' block' : '')} ref={box}>
      <button className={'btn primary' + (block ? ' block compose-btn' : '')} aria-expanded={open} onClick={toggle}>
        <Icon name="pen" />기안 생성하기
      </button>
      {open && (
        <div className="draft-panel" role="menu" style={pos}>
          <div className="draft-panel-head">어떤 문서를 만들까요?</div>
          {list === null ? <p className="muted small pad">불러오는 중…</p> : GROUPS.map(g => {
            const ts = of(g.kind);
            if (!ts.length) return null;
            return (
              <div key={g.kind} className="draft-group">
                <div className="draft-group-head"><Icon name={g.icon} size={16} /><b>{g.label}</b><span>{g.hint}</span></div>
                {ts.map(t => (
                  <button key={t.id} role="menuitem" className="draft-item" onClick={() => go(t)}>
                    <span>{t.name}</span>{g.kind !== 'other' && <small>{unitName(t.unit_id)}</small>}
                    <Icon name="chevron" size={14} />
                  </button>
                ))}
              </div>
            );
          })}
          {err && <p className="error small pad">양식을 불러오지 못했습니다: {err}</p>}
          {list?.length === 0 && !err && <p className="muted small pad">아직 공문 양식이 없습니다. 관리자가 한 번 로그인해 '기안 생성하기'를 누르면 기본 양식이 자동으로 설치됩니다.</p>}
        </div>
      )}
    </div>
  );
}
