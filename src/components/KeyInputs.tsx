// 키보드만으로 입력하기 좋은 칸: 글자(초성)로 찾는 선택칸, 숫자로 치는 날짜칸
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { matches } from './MenuSearch';

export interface ComboOption { id: string; label: string; group?: string; searchOnly?: boolean }   // searchOnly: 검색어가 맞을 때만 보임

/**
 * 글자로 찾는 선택칸. 칸에 '수용' 처럼 치면 맞는 항목만 남고, ↑↓ 로 옮겨 Enter(또는 Tab)로 고른다.
 * 초성(ㅅㅇㅂ)도 된다. 아무것도 안 치고 열면 전체 목록.
 */
export function ComboSelect({ options, value, onChange, placeholder = '선택', disabled }: {
  options: ComboOption[]; value: string; onChange: (id: string) => void; placeholder?: string; disabled?: boolean;
}) {
  const cur = options.find(o => o.id === value);
  const [q, setQ] = useState<string | null>(null);      // null = 검색 중 아님 (고른 이름을 보여줌)
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => (q ? options.filter(o => matches(`${o.label} ${o.group ?? ''}`, q)) : options.filter(o => !o.searchOnly)), [options, q]);
  useEffect(() => { listRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }, [i, open]);

  const pick = (o?: ComboOption) => { if (o) onChange(o.id); setQ(null); setOpen(false); };
  return (
    <div className={'combo' + (open ? ' open' : '')}>
      <input value={q ?? cur?.label ?? ''} placeholder={placeholder} disabled={disabled} role="combobox" aria-expanded={open}
        onFocus={e => { setOpen(true); setI(Math.max(0, options.filter(o => !o.searchOnly).findIndex(o => o.id === value))); e.target.select(); }}
        onBlur={() => { setOpen(false); setQ(null); }}
        onChange={e => { setQ(e.target.value); setOpen(true); setI(0); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setI(x => Math.min(x + 1, hits.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI(x => Math.max(x - 1, 0)); }
          else if (e.key === 'Enter') { if (open && hits[i]) { e.preventDefault(); pick(hits[i]); } }
          else if (e.key === 'Tab') { if (open && q && hits[i]) pick(hits[i]); }
          else if (e.key === 'Escape') { setQ(null); setOpen(false); }
        }} />
      <Icon name="chevron" size={14} className="combo-caret" />
      {open && (
        <div className="combo-list" ref={listRef} role="listbox">
          {hits.length === 0 && <p className="combo-empty">맞는 항목이 없습니다</p>}
          {hits.map((o, k) => (
            <div key={o.id} role="option" aria-selected={o.id === value} className={'combo-item' + (k === i ? ' on' : '') + (o.id === value ? ' sel' : '')}
              onMouseEnter={() => setI(k)} onMouseDown={e => { e.preventDefault(); pick(o); }}>
              <span>{o.label}</span>{o.group && <small>{o.group}</small>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 2026-05-16 · 20260516 · 2026.5.16 · 5-16 · 0516 → YYYY-MM-DD (못 읽으면 '') */
export function parseDateText(t: string, baseYear: number) {
  const s = t.trim();
  let m = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/) ?? s.match(/^(\d{4})(\d{2})(\d{2})$/);
  let y = baseYear, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})\D+(\d{1,2})\D*$/) ?? s.match(/^(\d{2})(\d{2})$/))) { mo = +m[1]; d = +m[2]; }
  else return '';
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : '';
}

/** 키보드로 치는 날짜칸. 2026-05-16 처럼 치거나 달력 단추로 고른다. 칸을 떠나면 YYYY-MM-DD 로 맞춘다. */
export function DateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setText(value); setBad(false); }, [value]);
  const commit = () => {
    if (text === value) return;
    const v = parseDateText(text, Number(value.slice(0, 4)) || new Date().getFullYear());
    if (v) { setBad(false); setText(v); onChange(v); } else { setBad(true); }
  };
  return (
    <span className={'date-in' + (bad ? ' bad' : '')}>
      <input value={text} inputMode="numeric" placeholder="2026-01-31" maxLength={10} title={bad ? '날짜를 2026-05-16 처럼 써 주세요' : '2026-05-16 처럼 치거나 오른쪽 달력에서 고르세요'}
        onFocus={e => e.target.select()} onChange={e => setText(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
      <button type="button" tabIndex={-1} aria-label="달력" onClick={() => { try { pickRef.current?.showPicker(); } catch { pickRef.current?.click(); } }}>
        <Icon name="calendar" size={16} />
      </button>
      <input ref={pickRef} type="date" className="date-native" tabIndex={-1} aria-hidden value={value} onChange={e => e.target.value && onChange(e.target.value)} />
    </span>
  );
}
