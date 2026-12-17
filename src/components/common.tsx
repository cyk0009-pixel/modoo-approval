import type { DocStatus, Step } from '../lib/types';
import { STATUS_LABEL } from '../lib/types';

export function StatusBadge({ status }: { status: DocStatus }) {
  return <span className={`badge st-${status}`}>{STATUS_LABEL[status]}</span>;
}

/** 결재선 요약: 담당 → 팀장 ● → 원장 */
export function StepChips({ steps }: { steps: Step[] | null }) {
  if (!steps?.length) return <span className="muted">-</span>;
  return (
    <span className="chips">
      {steps.map(s => (
        <span key={s.step_no} className={`chip chip-${s.status}`} title={`${s.kind === 'coop' ? '협조 ' : ''}${s.position} ${s.name}${s.delegated ? ' (전결)' : s.status === 'skipped' ? ' (전결로 생략)' : ''}`}>{s.name}{s.kind === 'coop' && <small> 협조</small>}{s.delegated && ' 전결'}</span>
      ))}
    </span>
  );
}

export const fmtDateTime = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const fmtDay = (iso: string | null) => (iso ? fmtDateTime(iso).slice(0, 10) : '');

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      <div className="page-actions">{children}</div>
    </div>
  );
}
