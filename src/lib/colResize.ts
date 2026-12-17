// 회계 표 칸 너비 조절: 머리칸 오른쪽 끝을 끌어 넓히고 좁힌다. 너비는 화면별로 이 브라우저에 기억한다.
// 두 번 누르면 원래 너비로 돌아간다.
const KEY = 'colw:';

function keyOf(table: HTMLTableElement, ti: number, ci: number) {
  return `${KEY}${location.pathname}|${table.className}|${ti}|${ci}`;
}

function setW(th: HTMLElement, w: string) {
  th.style.width = w; th.style.minWidth = w; th.style.maxWidth = w;
}

export function enhanceTables(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>('.acct table.grid').forEach((table, ti) => {
    const head = table.tHead;
    if (!head || !head.rows.length) return;
    const row = head.rows[head.rows.length - 1];
    [...row.cells].forEach((th, ci) => {
      if (th.querySelector(':scope > .col-grip')) return;
      th.classList.add('col-rs');
      const key = keyOf(table, ti, ci);
      const saved = localStorage.getItem(key);
      if (saved) setW(th, saved);
      const g = document.createElement('span');
      g.className = 'col-grip';
      g.title = '끌어서 칸 너비 조절 · 두 번 누르면 원래대로';
      g.addEventListener('click', e => e.stopPropagation());
      g.addEventListener('mousedown', e => {
        e.preventDefault(); e.stopPropagation();
        const x0 = e.clientX, w0 = th.getBoundingClientRect().width;
        document.body.classList.add('col-resizing');
        const move = (ev: MouseEvent) => setW(th, `${Math.max(36, Math.round(w0 + ev.clientX - x0))}px`);
        const up = () => {
          document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
          document.body.classList.remove('col-resizing');
          if (th.style.width) localStorage.setItem(key, th.style.width);
        };
        document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
      });
      g.addEventListener('dblclick', e => {
        e.stopPropagation();
        setW(th, ''); localStorage.removeItem(key);
      });
      th.appendChild(g);
    });
  });
}

/** 화면이 바뀌어 표가 새로 그려져도 손잡이를 붙인다 */
export function watchTables(root: HTMLElement) {
  let t = 0;
  const run = () => { cancelAnimationFrame(t); t = requestAnimationFrame(() => enhanceTables(root)); };
  run();
  const mo = new MutationObserver(run);
  mo.observe(root, { childList: true, subtree: true });
  return () => { mo.disconnect(); cancelAnimationFrame(t); };
}
