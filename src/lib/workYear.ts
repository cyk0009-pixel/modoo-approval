// 작업 연도(회계연도): 위쪽 '연도'에서 고르면 문서함·회계 화면이 모두 그 해로 열린다.
// 해가 바뀌면 저절로 새해로 돌아간다(지난해를 골라 둔 채로 새해를 맞아도 새해부터 시작).
import { useEffect, useState, useSyncExternalStore } from 'react';

const KEY = 'work-year';
const thisYear = () => new Date().getFullYear();
const subs = new Set<() => void>();

export function getWorkYear(): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { year: number; setIn: number } | null;
    if (v && v.setIn === thisYear() && v.year >= 2000 && v.year <= thisYear() + 1) return v.year;
  } catch { /* 무시 */ }
  return thisYear();
}
export function setWorkYear(year: number) {
  if (year === thisYear()) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify({ year, setIn: thisYear() }));
  subs.forEach(f => f());
}
export const isPastYear = (y = getWorkYear()) => y !== thisYear();

export function useWorkYear() {
  return useSyncExternalStore(
    f => { subs.add(f); const s = (e: StorageEvent) => e.key === KEY && f(); addEventListener('storage', s); return () => { subs.delete(f); removeEventListener('storage', s); }; },
    getWorkYear,
  );
}

/** 고를 수 있는 연도: 내년 ~ 2020 */
export const workYearOptions = () => Array.from({ length: thisYear() + 2 - 2020 }, (_, i) => thisYear() + 1 - i);

/** 화면 안의 연도 칸: 처음엔 작업 연도, 위쪽 연도를 바꾸면 따라 바뀐다. 화면에서 따로 바꿔도 된다 */
export function useYearState() {
  const wy = useWorkYear();
  const [y, setY] = useState(wy);
  useEffect(() => setY(wy), [wy]);
  return [y, setY] as const;
}
