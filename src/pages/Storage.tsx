import { useState } from 'react';
import { storageUsage } from '../lib/api';
import { errMsg } from '../lib/supabase';
import { PageHead, fmtDateTime } from '../components/common';
import Icon from '../components/Icon';

type Usage = Awaited<ReturnType<typeof storageUsage>>;

// 무료 요금제 한도 (2026년 기준). 요금제를 올리면 여기 숫자를 바꾼다.
const LIMIT = { db: 500 * 1024 ** 2, sbStorage: 1024 ** 3, r2: 10 * 1024 ** 3 };
const BUCKET = { docs: '공문 한글 파일·서명', attachments: '공문 첨부파일', receipts: '회계 증빙', templates: '공문 양식', branding: '로고·직인', stamps: '직원 도장', assets: '편집기 프로그램' } as Record<string, string>;

const size = (b: number) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)}GB` : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)}MB` : `${Math.ceil(b / 1024)}KB`;

function Meter({ label, used, limit, note }: { label: string; used: number; limit: number; note: string }) {
  const pct = Math.min(100, (used / limit) * 100);
  return (
    <div className="meter">
      <div className="meter-head"><b>{label}</b><span>{size(used)} / {size(limit)} <small className="muted">· 남은 용량 {size(Math.max(0, limit - used))}</small></span></div>
      <div className="meter-bar"><span className={pct >= 90 ? 'hot' : ''} style={{ width: `${Math.max(pct, 0.5)}%` }} /></div>
      <small className="muted">{note}</small>
    </div>
  );
}

/** 저장 공간: Supabase(DB·저장소)와 Cloudflare R2 사용량. 직원 누구나 볼 수 있다 */
export default function Storage() {
  const [u, setU] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const check = async () => {
    setBusy(true); setErr('');
    try { setU(await storageUsage()); } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const sbFiles = u?.sb.buckets.reduce((a, b) => a + b.bytes, 0) ?? 0;
  const r2Files = u?.r2?.reduce((a, b) => a + b.bytes, 0) ?? 0;
  const rows = u ? [
    ...(u.r2 ?? []).map(b => ({ where: 'Cloudflare R2', ...b })),
    ...u.sb.buckets.map(b => ({ where: 'Supabase', ...b })),
  ] : [];

  return (
    <div className="page narrow">
      <PageHead title="저장 공간" sub="공문·첨부파일·회계 증빙이 쓰는 용량과 남은 용량을 봅니다." />
      <section className="panel">
        <div className="panel-head">
          <h2>남은 용량</h2>
          <button className="btn primary" disabled={busy} onClick={check}><Icon name="search" size={16} />{busy ? '확인 중…' : u ? '다시 확인하기' : '남은 용량 확인하기'}</button>
        </div>
        {err && <div className="error">{err}</div>}
        {!u && !err && <p className="empty">'남은 용량 확인하기'를 누르세요.</p>}
        {u && <>
          <Meter label="Cloudflare R2 (공문 파일·첨부·증빙)" used={r2Files} limit={LIMIT.r2}
            note={u.r2 ? '새로 올리는 파일은 여기에 저장됩니다. 무료 10GB.' : '이 화면(개발용)에서는 R2 가 연결되어 있지 않습니다.'} />
          <Meter label="Supabase 저장소 (양식·도장·예전 파일)" used={sbFiles} limit={LIMIT.sbStorage} note="양식·로고·도장과 R2로 옮기기 전에 올린 파일. 무료 1GB." />
          <Meter label="Supabase 데이터베이스 (문서 정보·결재·회계 기록)" used={u.sb.db_bytes} limit={LIMIT.db} note="글자 기록만 들어 있어 아주 천천히 늘어납니다. 무료 500MB." />
          <table className="grid usage">
            <thead><tr><th>저장소</th><th>내용</th><th className="num">파일 수</th><th className="num">크기</th></tr></thead>
            <tbody>
              {rows.map(r => <tr key={r.where + r.bucket}><td>{r.where}</td><td>{BUCKET[r.bucket] ?? r.bucket}</td><td className="num">{r.count.toLocaleString()}</td><td className="num">{size(r.bytes)}</td></tr>)}
            </tbody>
          </table>
          <p className="muted small">
            데이터베이스 깨우기 신호: {u.sb.heartbeat_at ? <>마지막 {fmtDateTime(u.sb.heartbeat_at)} (지금까지 {u.sb.heartbeat_count.toLocaleString()}번)</> : '아직 없음'}
            <br />Supabase 무료 요금제는 7일 동안 쓰지 않으면 잠기므로, 매일 새벽 4시에 아주 작은 신호를 보내 깨어 있게 합니다.
          </p>
        </>}
      </section>
    </div>
  );
}
