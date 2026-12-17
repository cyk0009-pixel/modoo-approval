// 메뉴 검색: 이름(또는 초성)을 치면 바로 그 화면으로. Ctrl+K 로 어디서든 검색칸으로.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import Icon, { type IconName } from './Icon';
import { getTemplates, listDocs } from '../lib/api';
import { STATUS_LABEL, type DocRow } from '../lib/types';

export interface MenuEntry { to: string; label: string; group: string; icon: IconName; keys?: string }

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
/** 한글 → 초성 (결의서 → ㄱㅇㅅ) */
export const chosung = (s: string) => [...s].map(c => {
  const n = c.charCodeAt(0) - 0xac00;
  return n >= 0 && n < 11172 ? CHO[Math.floor(n / 588)] : c;
}).join('');
const flat = (s: string) => s.replace(/[\s·›>()]/g, '').toLowerCase();

/** 검색어가 글자(또는 초성)에 들어 있는지 */
export function matches(text: string, q: string) {
  const t = flat(text), w = flat(q);
  if (!w) return false;
  if (t.includes(w)) return true;
  return /^[ㄱ-ㅎ]+$/.test(w) && chosung(t).includes(w);
}

export default function MenuSearch({ entries }: { entries: MenuEntry[] }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  // 양식: '출장신청서' 라고 치면 바로 그 양식으로 기안 (처음 검색할 때 한 번 불러온다)
  const [tpls, setTpls] = useState<MenuEntry[] | null>(null);
  useEffect(() => {
    if (!q || tpls) return;
    getTemplates().then(ts => setTpls(ts.filter(t => t.is_active).map(t => ({
      to: `/compose?tpl=${t.id}`, icon: 'pen' as IconName, label: `${t.name} 작성`, group: '기안 생성하기', keys: '양식 기안 작성 공문',
    })))).catch(() => setTpls([]));
  }, [q, tpls]);
  // 공문: 제목·문서번호·본문에서 찾는다 (결재 완료 문서 + 내가 쓴 문서)
  const [docs, setDocs] = useState<DocRow[]>([]);
  useEffect(() => {
    const w = q.trim();
    if (w.length < 2 || /^[ㄱ-ㅎ]+$/.test(w)) { setDocs([]); return; }
    let live = true;
    const t = setTimeout(() => {
      Promise.all([listDocs('all', { search: w, limit: 8 }), listDocs('mine', { search: w, limit: 5 })]).then(([a, b]) => {
        if (!live) return;
        const seen = new Set<string>();
        setDocs([...b, ...a].filter(d => !seen.has(d.id) && seen.add(d.id)).slice(0, 8));
      }).catch(() => live && setDocs([]));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const hits = useMemo(() => {
    const seen = new Set<string>();
    const menu = [...entries, ...(tpls ?? [])].filter(e => matches(`${e.label} ${e.group} ${e.keys ?? ''}`, q) && !seen.has(e.to) && seen.add(e.to)).slice(0, 10);
    const found: MenuEntry[] = docs.map(d => ({
      to: `/doc/${d.id}`, icon: 'file' as IconName, label: d.title,
      group: [d.doc_no, d.status === 'approved' ? (d.completed_at ?? '').slice(0, 10) : STATUS_LABEL[d.status]].filter(Boolean).join(' · '), keys: 'doc',
    }));
    return [...menu, ...found];
  }, [entries, tpls, docs, q]);

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); ref.current?.select(); }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);

  const go = (e?: MenuEntry) => { if (!e) return; nav(e.to); setQ(''); ref.current?.blur(); };

  return (
    <div className="menu-search">
      <div className="ms-box">
        <Icon name="search" size={16} />
        <input ref={ref} value={q} placeholder="메뉴·공문 검색 (Ctrl+K)" aria-label="메뉴·공문 검색"
          onChange={e => { setQ(e.target.value); setI(0); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI(x => Math.min(x + 1, hits.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setI(x => Math.max(x - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); go(hits[i]); }
            else if (e.key === 'Escape') { setQ(''); ref.current?.blur(); }
          }} />
        {q && <button className="ms-x" aria-label="지우기" onClick={() => setQ('')}><Icon name="x" size={14} /></button>}
      </div>
      {q && (
        <div className="ms-list" role="listbox">
          {hits.length === 0 && <p className="ms-empty">'{q}'에 맞는 메뉴·공문이 없습니다.</p>}
          {hits.map((e, k) => (<div key={e.to}>
            {e.keys === 'doc' && (k === 0 || hits[k - 1].keys !== 'doc') && <p className="ms-sec">공문</p>}
            <button role="option" aria-selected={k === i} className={'ms-item' + (k === i ? ' on' : '')}
              onMouseEnter={() => setI(k)} onMouseDown={ev => { ev.preventDefault(); go(e); }}>
              <Icon name={e.icon} size={16} /><span className="ms-label">{e.label}</span><span className="ms-group">{e.group}</span>
            </button>
          </div>))}
        </div>
      )}
    </div>
  );
}
