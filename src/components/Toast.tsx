/** 화면 위쪽 가운데에 잠깐 떴다 사라지는 알림 ('저장되었습니다' 등). 어디서든 toast('…') 로 부른다.
 *  화면 어디를 보고 있든 보이므로, 버튼을 누른 결과(성공·실패)는 늘 이것으로도 알린다. */
let box: HTMLDivElement | null = null;
function ensureBox() {
  if (!box) {
    box = document.createElement('div');
    box.className = 'toast-box';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  return box;
}
const ICON_OK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_BAD = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 7v6M12 17h.01"/></svg>';

export function toast(text: string, ok = true) {
  const el = document.createElement('div');
  el.className = `toast ${ok ? 'ok' : 'bad'}`;
  el.innerHTML = ok ? ICON_OK : ICON_BAD;
  const t = document.createElement('span');
  t.textContent = text;
  el.append(t);
  ensureBox().append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  // 잘못된 점은 읽을 시간을 더 준다. 누르면 바로 닫힌다
  const close = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); };
  el.addEventListener('click', close);
  setTimeout(close, ok ? 2600 : 6000);
}

/** 오래 걸리는 일: 0.3초가 넘으면 '처리 중…'(돌아가는 동그라미)을 띄웠다가 끝나면 지운다 */
export async function working<T>(p: Promise<T>, label = '처리 중…'): Promise<T> {
  let el: HTMLDivElement | null = null;
  const timer = setTimeout(() => {
    el = document.createElement('div');
    el.className = 'toast busy in';
    el.innerHTML = '<span class="mini-spin" aria-hidden></span>';
    el.append(document.createTextNode(label));
    ensureBox().append(el);
  }, 300);
  try { return await p; } finally { clearTimeout(timer); (el as HTMLDivElement | null)?.remove(); }
}
