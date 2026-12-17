import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { deletePreset, getPresets, savePreset } from '../lib/api';
import { errMsg } from '../lib/supabase';
import type { Preset } from '../lib/types';
import LineEditor from '../components/LineEditor';
import { PageHead } from '../components/common';

export default function MyLines() {
  const { me, people } = useAuth();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [name, setName] = useState('');
  const [line, setLine] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const byId = new Map(people.map(p => [p.id, p]));

  useEffect(() => { getPresets().then(setPresets).catch(e => setMsg(errMsg(e))); }, []);
  useEffect(() => { if (!name) setName(`결재라인${presets.length + 1}`); }, [presets.length]); // eslint-disable-line react-hooks/exhaustive-deps

  async function add() {
    try {
      const p = await savePreset(name.trim(), line);
      setPresets(ps => [...ps, p]); setLine([]); setName(`결재라인${presets.length + 2}`); setMsg('저장했습니다.');
    } catch (e) { setMsg(errMsg(e)); }
  }

  return (
    <div className="page narrow">
      <PageHead title="내 결재선" sub="자주 쓰는 결재선을 저장해 두면 기안할 때 바로 불러올 수 있습니다." />
      {msg && <div className="notice">{msg}</div>}
      <section className="panel">
        <h2>저장된 결재선</h2>
        {presets.length === 0 ? <p className="empty">아직 없습니다.</p> : (
          <table className="grid">
            <tbody>
              {presets.map(p => (
                <tr key={p.id}>
                  <td className="w-name"><b>{p.name}</b></td>
                  <td>{[me!.name, ...p.approvers.map(id => byId.get(id)?.name ?? '?')].join(' → ')}</td>
                  <td className="w-act"><button className="btn small ghost" onClick={async () => {
                    if (!confirm(`'${p.name}'을 삭제할까요?`)) return;
                    await deletePreset(p.id); setPresets(ps => ps.filter(x => x.id !== p.id));
                  }}>삭제</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="panel">
        <h2>새 결재선</h2>
        <label>이름<input value={name} onChange={e => setName(e.target.value)} /></label>
        <LineEditor me={me!} people={people} value={line} onChange={setLine} max={7} />
        <button className="btn primary" disabled={!name.trim() || !line.length} onClick={add}>저장</button>
      </section>
    </div>
  );
}
