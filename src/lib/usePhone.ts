import { useEffect, useState } from 'react';

/** 스마트폰 화면(폭 760px 이하)인지. 화면을 돌리거나 창 크기가 바뀌면 다시 계산한다 */
const Q = '(max-width: 760px)';
export function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(Q).matches);
  useEffect(() => {
    const m = window.matchMedia(Q);
    const f = () => setPhone(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return phone;
}
