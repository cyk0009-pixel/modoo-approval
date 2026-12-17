import { useEffect, useState } from 'react';
import { toast, working } from '../components/Toast';
import { useAuth } from '../lib/auth';
import { changePassword, clearMyStamp, download, setMyTeam, uploadMyStamp } from '../lib/api';
import { errMsg } from '../lib/supabase';
import { PageHead } from '../components/common';

const toUrl = (b: Uint8Array) => URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/png' }));

/** 올린 이미지를 정사각형 PNG(최대 300px)로 맞춘다 */
async function normalizeStamp(file: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(300, Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(s, s);
  const scale = s / Math.max(bmp.width, bmp.height);
  const w = bmp.width * scale, h = bmp.height * scale;
  c.getContext('2d')!.drawImage(bmp, (s - w) / 2, (s - h) / 2, w, h);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

export default function MyAccount() {
  const { me, settings, units, main, reload } = useAuth();
  const [team, setTeam] = useState(me!.department);
  const [unitId, setUnitId] = useState(me!.unit_id ?? main?.id ?? '');
  const [stampUrl, setStampUrl] = useState('');
  const [pw, setPw] = useState(['', '']);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (me!.stamp_path) download('stamps', me!.stamp_path).then(b => setStampUrl(toUrl(b))).catch(() => {}); else setStampUrl('');
  }, [me]);

  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { const t = await working(fn()); setMsg({ ok: true, text: t }); toast(t); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); toast(errMsg(e), false); }
  };

  return (
    <div className="page narrow">
      <PageHead title="내 정보·팀·도장" />
      {msg && <div className={msg.ok ? 'notice' : 'error'}>{msg.text}</div>}
      <section className="panel">
        <h2>내 정보</h2>
        <dl className="info">
          <dt>아이디</dt><dd>{me!.login_id}</dd>
          <dt>이름</dt><dd>{me!.name}</dd>
          <dt>직위</dt><dd>{me!.position || '-'}</dd>
        </dl>
        <p className="muted small">이름·직위가 틀리면 관리자에게 고쳐 달라고 하세요.</p>
      </section>
      <section className="panel">
        <h2>소속 팀</h2>
        <form className="row gap wrap" onSubmit={e => {
          e.preventDefault();
          run(async () => {
            await setMyTeam(team, unitId && unitId !== main?.id ? unitId : null);
            await reload();
            return '소속을 바꿨습니다. 앞으로 기안하는 문서에 이 팀이 기록됩니다.';
          });
        }}>
          {units.filter(u => u.is_active).length > 1 && (
            <label className="inline">기관
              <select value={unitId} onChange={e => setUnitId(e.target.value)}>
                {units.filter(u => u.is_active || u.id === unitId).map(u => <option key={u.id} value={u.id}>{u.is_main ? `${u.name} (본회)` : u.name}</option>)}
              </select>
            </label>
          )}
          <label className="inline">팀
            <select value={team} onChange={e => setTeam(e.target.value)}>
              <option value="">(팀 없음)</option>
              {settings!.teams.map(t => <option key={t}>{t}</option>)}
              {team && !settings!.teams.includes(team) && <option>{team}</option>}
            </select>
          </label>
          <button className="btn primary" disabled={team === me!.department && unitId === (me!.unit_id ?? main?.id)}>저장</button>
        </form>
        <p className="muted small">팀 목록에 원하는 팀이 없으면 관리자에게 추가를 요청하세요. 이미 올린 문서의 팀은 바뀌지 않습니다.</p>
      </section>
      <section className="panel">
        <h2>결재 도장</h2>
        <div className="stamp-row">
          {stampUrl ? <img src={stampUrl} className="stamp-preview" alt="도장" /> : <span className="stamp-text">{me!.name}</span>}
          <div>
            <p className="muted">
              {me!.stamp_path ? '올린 도장 이미지를 씁니다.' : '도장 이미지를 올리지 않으면 결재란에 이름이 글자로 들어갑니다.'}
              {settings!.sign_style === 'text' && <><br /><b>지금 기관 설정은 도장 대신 이름·날짜만 표시합니다.</b></>}
            </p>
            <label className="btn">도장 이미지 올리기 (PNG·JPG, 배경 투명 권장)
              <input type="file" accept="image/png,image/jpeg" hidden onChange={e => {
                const f = e.target.files?.[0];
                if (f) run(async () => { await uploadMyStamp(me!, await normalizeStamp(f)); await reload(); return '도장을 바꿨습니다.'; });
              }} />
            </label>
            {me!.stamp_path && <button className="btn ghost" onClick={() => run(async () => { await clearMyStamp(); await reload(); return '도장 이미지를 지웠습니다. 이제 결재란에 이름이 글자로 들어갑니다.'; })}>도장 이미지 지우기</button>}
          </div>
        </div>
      </section>
      <section className="panel">
        <h2>비밀번호 바꾸기</h2>
        <form onSubmit={e => {
          e.preventDefault();
          run(async () => {
            if (pw[0].length < 8) throw new Error('비밀번호는 8자 이상이어야 합니다');
            if (pw[0] !== pw[1]) throw new Error('두 비밀번호가 다릅니다');
            await changePassword(pw[0]); setPw(['', '']); return '비밀번호를 바꿨습니다.';
          });
        }}>
          <label>새 비밀번호<input type="password" value={pw[0]} onChange={e => setPw([e.target.value, pw[1]])} autoComplete="new-password" /></label>
          <label>새 비밀번호 확인<input type="password" value={pw[1]} onChange={e => setPw([pw[0], e.target.value])} autoComplete="new-password" /></label>
          <button className="btn primary" disabled={!pw[0]}>바꾸기</button>
        </form>
      </section>
    </div>
  );
}
