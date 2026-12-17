import { useEffect, useState } from 'react';
import { toast, working } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { download, orgAiKeyStatus, saveUnit, setOrgAiKey, setUnitSeal, updateSettings, uploadLogo } from '../../lib/api';
import { errMsg } from '../../lib/supabase';
import { formatNo, type OrgUnit } from '../../lib/types';
import Icon from '../../components/Icon';
import { PageHead } from '../../components/common';

/** 로고 이미지를 높이 최대 160px PNG 로 줄인다 (가로세로 비율 유지) */
async function normalizeLogo(file: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 160 / bmp.height, 800 / bmp.width);
  const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** 직인 스캔 이미지: 최대 600px, 흰 바탕을 투명하게 (글자 위에 찍혀도 글자가 보이게) */
async function normalizeSeal(file: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const light = Math.min(d[i], d[i + 1], d[i + 2]);       // 가장 어두운 채널이 밝으면 바탕
    if (light > 225) d[i + 3] = 0;
    else if (light > 170) d[i + 3] = Math.round(d[i + 3] * (225 - light) / 55);
  }
  g.putImageData(img, 0, 0);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

const blankUnit: Partial<OrgUnit> = {
  name: '', sender_title: '', no_format_external: '{연도}-{번호}호', no_format_internal: '내부{연도}-{번호}호', no_format_form: '서식{연도}-{번호}호',
  zipcode: '', address: '', homepage: '', phone: '', fax: '', email: '', is_active: true, is_main: false,
};
const FORMATS: [keyof OrgUnit, string][] = [['no_format_external', '외부공문'], ['no_format_internal', '내부공문'], ['no_format_form', '별도서식']];

function UnitForm({ unit, mainName, onSave, onCancel }: { unit: Partial<OrgUnit>; mainName: string; onSave: (u: Partial<OrgUnit>) => void; onCancel?: () => void }) {
  const [u, setU] = useState(unit);
  const f = (k: keyof OrgUnit, label: string, hint?: string, ph?: string) => (
    <label>{label}<input value={String(u[k] ?? '')} placeholder={ph} onChange={e => setU({ ...u, [k]: e.target.value })} />{hint && <small className="muted">{hint}</small>}</label>
  );
  return (
    <form className="unit-form" onSubmit={e => { e.preventDefault(); onSave(u); }}>
      <div className="form-grid">
        {f('name', u.is_main ? '기관명' : '부설 기관명', u.is_main ? '공문·화면 왼쪽 위에 나옵니다' : `공문: ${mainName} 부설 ${u.name?.replace(/^부설\s*/, '') || '○○'}`, u.is_main ? '' : '예: OO노인주간보호센터')}
        {f('sender_title', '발신명의', '외부공문 맨 아래', u.is_main ? '예: OO복지관장' : '예: ○○원장')}
      </div>
      <h3 className="sub">문서번호 형식 <small className="muted">{'{연도}'}는 {new Date().getFullYear()}, {'{번호}'}는 001부터 (해마다 새로)</small></h3>
      <div className="form-grid three">
        {FORMATS.map(([k, label]) => (
          <label key={k}>{label}<input value={String(u[k] ?? '')} onChange={e => setU({ ...u, [k]: e.target.value })} />
            <small className="no-preview">→ {formatNo(String(u[k] ?? ''))}</small></label>
        ))}
      </div>
      <h3 className="sub">공문 하단 정보</h3>
      <div className="form-grid">
        {f('zipcode', '우편번호', '', '04195')}
        {f('address', '주소')}
        {f('phone', '전화', '', '02-000-0000')}
        {f('fax', '전송(팩스)')}
        {f('email', '이메일')}
        {f('homepage', '홈페이지', '', 'https://')}
      </div>
      <div className="row gap">
        {!u.is_main && <label className="inline"><input type="checkbox" checked={u.is_active !== false} onChange={e => setU({ ...u, is_active: e.target.checked })} /> 사용 (끄면 메뉴·기안 화면에서 숨김, 문서는 남음)</label>}
        <span className="grow" />
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>취소</button>}
        <button className="btn primary">저장</button>
      </div>
    </form>
  );
}

/** 기관 직인: 외부공문이 최종 결재되면 발신명의 끝에 찍힌다 */
function SealBox({ unit, run }: { unit: OrgUnit; run: (fn: () => Promise<string>) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    if (unit.seal_path) download('branding', unit.seal_path).then(b => { u = URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/png' })); setUrl(u); }).catch(() => setUrl(null));
    else setUrl(null);
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [unit.seal_path]);
  return (
    <div className="seal-row">
      <div className="seal-preview">{url ? <img src={url} alt="직인" /> : <span className="muted small">직인 없음</span>}</div>
      <div>
        <p className="muted small">스캔한 직인 그림(JPG·PNG)을 올리면 흰 바탕을 지워 둡니다. 외부공문이 최종 결재되면 발신명의 끝 글자 위에 자동으로 찍힙니다.</p>
        <label className="btn"><Icon name="upload" size={16} />직인 올리기
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => {
            const file = e.target.files?.[0]; e.target.value = '';
            if (file) run(async () => { await setUnitSeal(unit, await normalizeSeal(file)); return `${unit.name} 직인을 등록했습니다.`; });
          }} />
        </label>
        {unit.seal_path && <button className="btn ghost" onClick={() => confirm('직인을 내릴까요? 이미 찍힌 문서는 그대로입니다.') && run(async () => { await setUnitSeal(unit, null); return '직인을 내렸습니다.'; })}>내리기</button>}
      </div>
    </div>
  );
}

export default function AdminSettings() {
  const { settings, units, main, logoUrl, reload } = useAuth();
  const [teams, setTeams] = useState(settings!.teams);
  const [newTeam, setNewTeam] = useState('');
  const [days, setDays] = useState(String(Number(settings!.annual_leave_days)));
  const [maxKb, setMaxKb] = useState(String(settings!.attach_max_kb));
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { const t = await working(fn()); await reload(); setMsg({ ok: true, text: t }); toast(t); }
    catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
  };
  const save = (u: Partial<OrgUnit>) => run(async () => {
    if (!u.name?.trim()) throw new Error('기관명을 입력하세요');
    const fm = FORMATS.map(([k]) => String(u[k] ?? '').trim());
    if (fm.some(x => !x.includes('{번호}'))) throw new Error('문서번호 형식마다 {번호} 를 넣어 주세요 (예: 제{연도}-{번호})');
    if (new Set(fm).size < 3) throw new Error('외부공문·내부공문·별도서식 번호 형식은 서로 달라야 합니다');
    await saveUnit({ ...u, name: u.name.trim(), no_format_external: fm[0], no_format_internal: fm[1], no_format_form: fm[2] });
    setAdding(false);
    return `'${u.name}' 정보를 저장했습니다. 새로 결재되는 문서부터 적용됩니다.`;
  });
  const saveTeams = (next: string[]) => run(async () => { await updateSettings({ teams: next }); setTeams(next); return '팀 목록을 저장했습니다.'; });

  return (
    <div className="page narrow">
      <PageHead title="기관 설정" />
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}

      <section className="panel">
        <h2>대표 로고</h2>
        <div className="logo-row">
          <div className="logo-preview">{logoUrl ? <img src={logoUrl} alt="로고" /> : <span className="muted">로고 없음</span>}</div>
          <div>
            <p className="muted small">화면 왼쪽 위에 기관명과 함께 나옵니다. 가로로 긴 PNG(배경 투명)가 잘 어울립니다.</p>
            <label className="btn">로고 이미지 올리기
              <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden onChange={e => {
                const file = e.target.files?.[0]; e.target.value = '';
                if (file) run(async () => { await uploadLogo(await normalizeLogo(file)); return '로고를 바꿨습니다.'; });
              }} />
            </label>
            {settings!.logo_path && <button className="btn ghost" onClick={() => run(async () => { await updateSettings({ logo_path: null }); return '로고를 내렸습니다.'; })}>로고 내리기</button>}
            {settings!.logo_path && (
              <label className="check-line">
                <input type="checkbox" checked={!!settings!.logo_hide_name}
                  onChange={e => { const v = e.target.checked; run(async () => { await updateSettings({ logo_hide_name: v }); return v ? '로고만 보이게 했습니다.' : '로고 옆에 기관명도 보이게 했습니다.'; }); }} />
                로고에 기관명이 들어 있어 왼쪽 위 기관명 글자는 숨기기
              </label>
            )}
          </div>
        </div>
      </section>

      <OrgAiKey run={run} />

      <section className="panel">
        <h2>본회</h2>
        {main && <>
          <UnitForm key={main.id + main.name + main.no_format_external} unit={main} mainName={main.name} onSave={save} />
          <SealBox unit={main} run={run} />
        </>}
      </section>

      <section className="panel">
        <h2>부설 기관</h2>
        <p className="muted small">부설 기관은 문서함과 문서번호를 따로 씁니다. 직원은 '내 정보'에서 자기 소속 기관을 고릅니다.</p>
        {units.filter(u => !u.is_main).map(u => (
          <details key={u.id} className="unit-item">
            <summary><b>{u.name}</b> {!u.is_active && <span className="badge st-draft">사용 안 함</span>} <small className="muted">{formatNo(u.no_format_external)} · {formatNo(u.no_format_internal)} · {formatNo(u.no_format_form)}</small></summary>
            <UnitForm key={u.id + u.name + u.is_active} unit={u} mainName={main?.name ?? ''} onSave={save} />
            <SealBox unit={u} run={run} />
          </details>
        ))}
        {adding ? <UnitForm unit={{ ...blankUnit, sort_order: units.length * 10 }} mainName={main?.name ?? ''} onSave={save} onCancel={() => setAdding(false)} />
          : <button className="btn" onClick={() => setAdding(true)}>+ 부설 기관 추가</button>}
      </section>

      <section className="panel">
        <h2>팀</h2>
        <p className="muted small">직원이 '내 정보'에서 고르는 팀 목록입니다. 문서함에서 팀별로 모아 볼 수 있습니다.</p>
        <div className="chips team-chips">
          {teams.map((t, i) => (
            <span key={t} className="chip">
              {i > 0 && <button className="chip-x" title="앞으로" onClick={() => { const n = [...teams]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; saveTeams(n); }}>‹</button>}
              {t}
              <button className="chip-x" title="빼기" onClick={() => confirm(`'${t}' 팀을 목록에서 뺄까요? (이미 이 팀으로 된 직원·문서는 그대로입니다)`) && saveTeams(teams.filter(x => x !== t))}>×</button>
            </span>
          ))}
        </div>
        <form className="row gap" onSubmit={e => { e.preventDefault(); const t = newTeam.trim(); if (!t || teams.includes(t)) return; setNewTeam(''); saveTeams([...teams, t]); }}>
          <input value={newTeam} onChange={e => setNewTeam(e.target.value)} placeholder="새 팀 이름" />
          <button className="btn">추가</button>
        </form>
      </section>

      <section className="panel">
        <h2>첨부파일</h2>
        <form className="row gap" onSubmit={e => {
          e.preventDefault();
          run(async () => {
            const v = Math.round(Number(maxKb));
            if (!(v >= 100 && v <= 51200)) throw new Error('100 ~ 51,200KB(50MB) 사이로 정하세요');
            await updateSettings({ attach_max_kb: v });
            return `첨부파일은 1개당 ${v.toLocaleString()}KB 까지 올릴 수 있습니다.`;
          });
        }}>
          <label className="inline">파일 1개당 최대 <input type="number" step="1" className="w-num wide" value={maxKb} onChange={e => setMaxKb(e.target.value)} /> KB</label>
          <button className="btn">저장</button>
          <small className="muted">기본 10,240KB(10MB). Supabase 무료 저장공간은 1GB 입니다.</small>
        </form>
      </section>

      <section className="panel">
        <h2>휴가·결재란</h2>
        <form className="row gap" onSubmit={e => {
          e.preventDefault();
          run(async () => {
            const v = Number(days);
            if (!(v >= 0 && v <= 60)) throw new Error('연차 일수를 확인하세요');
            await updateSettings({ annual_leave_days: v });
            return `기본 연차를 ${v}일로 정했습니다. 개인별로 다르면 '휴가 관리'에서 고치세요.`;
          });
        }}>
          <label className="inline">기본 연차 <input type="number" step="0.5" className="w-num" value={days} onChange={e => setDays(e.target.value)} /> 일</label>
          <button className="btn">저장</button>
        </form>
        <fieldset>
          <legend>결재 표시 방식</legend>
          <label className="inline"><input type="radio" checked={settings!.sign_style === 'stamp'} onChange={() => run(async () => { await updateSettings({ sign_style: 'stamp' }); return '이름 옆에 도장을 찍습니다.'; })} /> 이름 + 도장</label>
          <label className="inline"><input type="radio" checked={settings!.sign_style === 'text'} onChange={() => run(async () => { await updateSettings({ sign_style: 'text' }); return '이름만 씁니다.'; })} /> 이름만 (공공기관 방식)</label>
        </fieldset>
      </section>
    </div>
  );
}

/** AI 공문 초안: 기관 공용 Anthropic 키. 직원이 개인 키를 넣으면 그 키가 먼저 쓰인다 */
function OrgAiKey({ run }: { run: (fn: () => Promise<string>) => Promise<void> }) {
  const [st, setSt] = useState<{ set: boolean; tail?: string } | null>(null);
  const [key, setKey] = useState('');
  const refresh = () => orgAiKeyStatus().then(setSt).catch(() => setSt(null));
  useEffect(() => { refresh(); }, []);
  return (
    <section className="panel">
      <h2>AI 공문 초안 (기관 공용 키)</h2>
      <p className="muted small">
        기안할 때 'AI 초안'은 Google Gemini 키(무료 가능, AIza… · AQ.…) 또는 Claude 키(sk-ant-…)로 동작합니다. 여기에 기관 키를 넣으면 개인 키가 없는 직원도 씁니다.
        Gemini 무료 키는 <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>에서 만들 수 있습니다(무료 한도: 분당·하루 요청 수 제한).
        직원이 오른쪽 위 'AI 키'에 자기 키를 넣으면 그 키가 먼저 쓰입니다. 넣은 키는 화면에서 다시 볼 수 없고 서버에서만 씁니다.
      </p>
      <p><b>{st === null ? '확인 중…' : st.set ? <>기관 공용 키 있음 <code>…{st.tail}</code></> : '기관 공용 키 없음'}</b></p>
      <form className="row gap" onSubmit={e => { e.preventDefault(); run(async () => { await setOrgAiKey(key); setKey(''); await refresh(); return '기관 공용 AI 키를 저장했습니다.'; }); }}>
        <input type="password" autoComplete="off" placeholder="Gemini 키(AIza… · AQ.…) 또는 Claude 키(sk-ant-…)" value={key} onChange={e => setKey(e.target.value)} style={{ flex: 1 }} />
        <button className="btn primary" disabled={!key.trim()}>{st?.set ? '바꾸기' : '저장'}</button>
        {st?.set && <button type="button" className="btn ghost" onClick={() => run(async () => { await setOrgAiKey(''); await refresh(); return '기관 공용 AI 키를 지웠습니다.'; })}>지우기</button>}
      </form>
    </section>
  );
}
