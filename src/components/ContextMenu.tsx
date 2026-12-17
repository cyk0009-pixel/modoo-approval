import { useEffect, useRef, useState } from 'react';
import { EXPORT_LABEL, exportTable, type ExportKind, type ExportTable } from '../lib/export';
import Icon, { type IconName } from './Icon';

export interface MenuItem { label: string; icon?: IconName; onClick: () => void; disabled?: boolean; danger?: boolean }

const KINDS: ExportKind[] = ['xlsx', 'txt', 'html', 'pdf'];

/**
 * 목록에서 마우스 오른쪽 버튼 메뉴 (지금 쓰는 회계 프로그램과 같은 흐름):
 * 행에 맞는 일(결의서 조회 등) + 인쇄 + 파일로 내보내기(엑셀·텍스트·웹문서·PDF)
 */
/** table 이 null 이면 인쇄·내보내기 없이 고른 항목만 보인다 */
export function useContextMenu(table: (() => ExportTable | null) | null) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e instanceof MouseEvent) || !box.current?.contains(e.target as Node)) setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key); window.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); window.removeEventListener('scroll', close, true); };
  }, [menu]);

  const open = (e: React.MouseEvent, items: MenuItem[] = []) => {
    e.preventDefault();
    const w = 248, h = 40 + (items.length + (table ? KINDS.length + 2 : 0)) * 36;
    setMenu({ x: Math.min(e.clientX, window.innerWidth - w - 8), y: Math.min(e.clientY, window.innerHeight - h - 8), items });
  };
  const run = (fn: () => void) => { setMenu(null); setTimeout(fn, 0); };
  const element = menu && (
    <div className="ctx-menu" ref={box} style={{ left: menu.x, top: menu.y }} role="menu" onContextMenu={e => e.preventDefault()}>
      {menu.items.map(it => (
        <button key={it.label} role="menuitem" className={it.danger ? 'danger' : undefined} disabled={it.disabled} onClick={() => run(it.onClick)}>
          {it.icon ? <Icon name={it.icon} size={16} /> : <span className="ico-gap" />}{it.label}
        </button>
      ))}
      {table && <>
        <button role="menuitem" onClick={() => run(() => window.print())}><Icon name="print" size={16} />인쇄</button>
        <div className="ctx-sep">파일로 내보내기</div>
        {KINDS.map(k => (
          <button key={k} role="menuitem" onClick={() => run(() => { const t = table(); if (t) exportTable(t, k); })}>
            <Icon name="download" size={16} />{EXPORT_LABEL[k]}
          </button>
        ))}
      </>}
    </div>
  );
  return { open, element };
}

/** 화면 위 '내보내기' 버튼 (오른쪽 버튼 메뉴와 같은 기능) */
export function ExportButton({ table, disabled }: { table: () => ExportTable | null; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="menu-wrap" ref={box}>
      <button className="btn" disabled={disabled} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <Icon name="download" size={16} />내보내기<Icon name="chevron" size={14} className="down" />
      </button>
      {open && (
        <div className="ctx-menu drop" role="menu">
          {KINDS.map(k => (
            <button key={k} role="menuitem" onClick={() => { setOpen(false); const t = table(); if (t) exportTable(t, k); }}>
              <Icon name="download" size={16} />{EXPORT_LABEL[k]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
