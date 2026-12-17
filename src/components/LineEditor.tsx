import { useState } from 'react';
import Icon from './Icon';
import type { Preset, Profile } from '../lib/types';

interface Props {
  me: Profile;
  people: Profile[];
  value: string[];                       // 기안자 다음 결재자 id, 순서대로
  onChange: (ids: string[]) => void;
  max: number;                           // 양식 결재칸 수 - 1
  presets?: Preset[];
  onSavePreset?: (name: string) => void;
  onDeletePreset?: (p: Preset) => void;
  forTemplate?: boolean;                 // 양식 기본 결재선: 기안자 자리는 비워 두고 누구나 넣을 수 있음
  coop?: string[];                       // value 가운데 협조자 id (주면 '협조자 추가'가 보인다)
  onCoop?: (ids: string[]) => void;
}

/** 결재선 지정: 기안자(고정) + 결재자 추가·순서 변경·삭제, 프리셋 불러오기/저장 */
export default function LineEditor({ me, people, value, onChange, max, presets, onSavePreset, onDeletePreset, forTemplate, coop, onCoop }: Props) {
  const [adding, setAdding] = useState('');
  const [coopWho, setCoopWho] = useState('');
  const [coopAfter, setCoopAfter] = useState(-1);   // -1: 정하지 않음(최종 결재자 바로 앞)
  const isCoop = (id: string) => !!coop?.includes(id);
  const approveCount = value.filter(id => !isCoop(id)).length;
  const remove = (id: string) => { onChange(value.filter(x => x !== id)); if (isCoop(id)) onCoop?.(coop!.filter(x => x !== id)); };
  const addCoop = () => {
    if (!coopWho) return;
    // after: 0 = 기안자 다음, k = value[k-1] 다음. 기본은 마지막 결재자 바로 앞
    const at = coopAfter >= 0 ? coopAfter : Math.max(0, value.length - 1);
    const n = [...value]; n.splice(at, 0, coopWho);
    onChange(n); onCoop?.([...(coop ?? []), coopWho]);
    setCoopWho(''); setCoopAfter(-1);
  };
  const [naming, setNaming] = useState<string | null>(null);
  const byId = new Map(people.map(p => [p.id, p]));
  const candidates = people.filter(p => p.is_active && (forTemplate || p.id !== me.id) && !value.includes(p.id));

  const move = (i: number, d: number) => {
    const n = [...value]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n);
  };

  return (
    <div className="line-editor">
      {presets && (
        <div className="preset-box">
          <div className="preset-head"><b>저장한 결재선</b><span className="muted small">누르면 바로 적용</span></div>
          {presets.length === 0 ? <p className="muted small">아직 없습니다. 아래에서 결재자를 고른 뒤 '이 결재선 저장'을 누르세요.</p> : (
            <div className="preset-chips">
              {presets.map(p => {
                const ids = p.approvers.filter(id => byId.get(id)?.is_active);
                const on = ids.length === value.length && ids.every((id, i) => id === value[i]);
                return (
                  <span key={p.id} className={'preset-chip' + (on ? ' on' : '')}>
                    <button type="button" title={ids.map(id => byId.get(id)?.name).join(' → ')} onClick={() => onChange(ids.slice(0, max))}>{p.name}</button>
                    {onDeletePreset && <button type="button" className="x" title="이 결재선 삭제" onClick={() => onDeletePreset(p)}><Icon name="x" size={12} /></button>}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
      <ol className="line-list">
        <li className="line-item fixed"><span className="step">1</span><span className="who">{forTemplate ? '기안하는 사람' : <>{me.name} <small>{me.position}</small></>}</span><span className="tag">기안</span></li>
        {value.map((id, i) => {
          const p = byId.get(id);
          return (
            <li key={id} className={'line-item' + (isCoop(id) ? ' coop' : '')}>
              <span className="step">{i + 2}</span>
              <span className="who">{p?.name ?? '(알 수 없음)'} <small>{p?.position}</small></span>
              {isCoop(id) && <span className="tag coop-tag">협조</span>}
              <span className="tools">
                <button type="button" title="위로" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="chevron" size={14} className="up" /></button>
                <button type="button" title="아래로" disabled={i === value.length - 1} onClick={() => move(i, 1)}><Icon name="chevron" size={14} className="down" /></button>
                <button type="button" title="빼기" onClick={() => remove(id)}><Icon name="x" size={14} /></button>
              </span>
            </li>
          );
        })}
      </ol>
      {approveCount < max ? (
        <select value={adding} onChange={e => { const id = e.target.value; if (id) { onChange([...value, id]); if (isCoop(id)) onCoop?.(coop!.filter(x => x !== id)); } setAdding(''); }}>
          <option value="">+ 결재자 추가</option>
          {candidates.map(p => <option key={p.id} value={p.id}>{p.name} ({p.position || '직위 없음'})</option>)}
        </select>
      ) : <p className="muted small">양식의 결재칸({max + 1}칸)이 모두 찼습니다.</p>}
      {onCoop && !forTemplate && (
        <div className="coop-add">
          <select value={coopWho} onChange={e => setCoopWho(e.target.value)} aria-label="협조자">
            <option value="">+ 협조자 추가</option>
            {candidates.map(p => <option key={p.id} value={p.id}>{p.name} ({p.position || '직위 없음'})</option>)}
          </select>
          {coopWho && (
            <>
              <select value={coopAfter} onChange={e => setCoopAfter(Number(e.target.value))} aria-label="협조 받을 차례">
                <option value={-1}>최종 결재자 바로 앞 (기본)</option>
                <option value={0}>{me.name} (기안자) 다음</option>
                {value.map((id, i) => <option key={id} value={i + 1}>{byId.get(id)?.name} 다음</option>)}
              </select>
              <button type="button" className="btn small primary" onClick={addCoop}>넣기</button>
            </>
          )}
          <p className="muted small">협조자도 승인해야 다음 사람에게 넘어갑니다. 협조자는 양식 결재칸을 쓰지 않고 결재 기록에 남습니다 (양식에 '협조' 칸이 있으면 거기에 도장이 찍힙니다).</p>
        </div>
      )}
      {presets && onSavePreset && value.length > 0 && (naming === null ? (
        <button type="button" className="btn small ghost save-line" onClick={() => setNaming(presets.find(p => p.approvers.join() === value.join())?.name ?? '')}>
          <Icon name="download" size={14} />이 결재선 저장
        </button>
      ) : (
        <form className="name-line" onSubmit={e => { e.preventDefault(); if (naming.trim()) { onSavePreset(naming.trim()); setNaming(null); } }}>
          <input autoFocus value={naming} onChange={e => setNaming(e.target.value)} placeholder="이름 (예: 사례관리팀 기본 결재라인, TFT 결재라인)" list="preset-names" />
          <datalist id="preset-names">{presets.map(p => <option key={p.id} value={p.name} />)}</datalist>
          <button className="btn small primary" disabled={!naming.trim()}>{presets.some(p => p.name === naming.trim()) ? '덮어쓰기' : '저장'}</button>
          <button type="button" className="btn small ghost" onClick={() => setNaming(null)}>취소</button>
        </form>
      ))}
    </div>
  );
}
