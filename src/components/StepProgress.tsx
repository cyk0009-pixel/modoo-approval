import type { Step } from '../lib/types';

/** 결재 진행 막대: 칸마다 이름과 상태를 크게 보여 준다 (스마트폰용) */
export function StepProgress({ steps, current }: { steps: Step[] | null; current?: number | null }) {
  if (!steps?.length) return null;
  const label = (s: Step) => s.step_no === 1 ? '기안' : s.delegated ? '전결' : s.status === 'approved' ? '승인'
    : s.status === 'rejected' ? '반려' : s.status === 'skipped' ? '생략' : s.status === 'pending' || s.step_no === current ? '결재 차례' : '대기';
  return (
    <ol className="sp">
      {steps.map(s => (
        <li key={s.step_no} className={`sp-step sp-${s.step_no === 1 ? 'approved' : s.status}`}>
          <span className="sp-dot" aria-hidden />
          <span className="sp-name">{s.name}</span>
          <span className="sp-pos">{s.kind === 'coop' ? `협조 · ${s.position}` : s.position}</span>
          <span className="sp-state">{label(s)}</span>
        </li>
      ))}
    </ol>
  );
}

/** 한 줄 요약: '3명 중 2명 승인 · 다음 원장 홍길동' */
export function stepSummary(steps: Step[] | null, status: string) {
  if (!steps?.length) return '';
  const rest = steps.filter(s => s.step_no > 1);
  const done = rest.filter(s => s.status === 'approved').length;
  if (status === 'approved') return `결재 완료 (${rest.length}명 모두 승인)`;
  if (status === 'rejected') { const r = rest.find(s => s.status === 'rejected'); return `반려됨${r ? ` · ${r.position} ${r.name}` : ''}`; }
  const next = rest.find(s => s.status === 'pending') ?? rest.find(s => s.status === 'waiting');
  return `${rest.length}명 중 ${done}명 승인${next ? ` · 지금 ${next.position} ${next.name} 차례` : ''}`;
}
