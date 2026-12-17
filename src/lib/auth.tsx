import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { download, getProfiles, getSettings, getUnits } from './api';
import type { OrgSettings, OrgUnit, Profile } from './types';

interface AuthState {
  session: Session | null;
  me: Profile | null;
  settings: OrgSettings | null;
  units: OrgUnit[];           // 본회 + 부설 (본회가 맨 앞)
  main: OrgUnit | null;       // 본회
  logoUrl: string | null;     // 대표 로고 (화면 왼쪽 위)
  people: Profile[];          // 전체 직원 (결재선 고르기용)
  loading: boolean;
  reload: () => Promise<void>;
}

const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

/** 문서에 쓰는 기관명: 부설이면 "본회명 부설 ○○" */
export function unitTitle(u: OrgUnit | undefined | null, main: OrgUnit | null) {
  if (!u) return main?.name ?? '';
  if (u.is_main || !main) return u.name;
  return `${main.name} ${/^부설/.test(u.name) ? u.name : `부설 ${u.name}`}`;
}
/** 메뉴·목록에 쓰는 짧은 기관명: 부설 OO노인주간보호센터 → OO노인주간보호센터 */
export const unitShort = (u: Pick<OrgUnit, 'name'>) => u.name.replace(/^(사단법인|사회복지법인|부설)\s*/g, '') || u.name;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<OrgSettings | null>(null);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [people, setPeople] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (s: Session | null) => {
    if (!s) { setMe(null); setPeople([]); setSettings(null); setUnits([]); setLogoUrl(null); return; }
    const [ps, st, us] = await Promise.all([getProfiles(), getSettings(), getUnits()]);
    setPeople(ps);
    setSettings(st);
    setUnits([...us].sort((a, b) => Number(b.is_main) - Number(a.is_main)));
    setMe(ps.find(p => p.id === s.user.id) ?? null);
    const url = st.logo_path
      ? await download('branding', st.logo_path).then(b => URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/png' }))).catch(() => null)
      : null;
    setLogoUrl(old => { if (old) URL.revokeObjectURL(old); return url; });
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await load(data.session).catch(console.error);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') setTimeout(() => load(s).catch(console.error));
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  const reload = useCallback(() => load(session), [load, session]);
  const main = units.find(u => u.is_main) ?? null;
  return <Ctx.Provider value={{ session, me, settings, units, main, logoUrl, people, loading, reload }}>{children}</Ctx.Provider>;
}
