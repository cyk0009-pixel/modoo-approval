// 결재 중 결의서 고치기 (기안자·결재선 사람, 최종 결재 뒤에는 관리자)
// 회계 권한이 없는 결재자도 쓸 수 있게 결재 문서 화면 안에서 고친다: 적요(건명)·내용·비고, 세목줄의 세목적요·금액, 품의서 물품명세.
import { useState } from 'react';
import type { Sheet } from './sheets';
import { parseWon, won } from '../../lib/acct';
import Icon from '../../components/Icon';

interface ItemRow { name: string; qty: string; price: string }

export default function AcctEdit({ sheet, busy, onClose, onSave }: {
  sheet: Sheet; busy: boolean; onClose: () => void;
  onSave: (voucher: Record<string, unknown>, lines: { summary: string; amount: number }[]) => void;
}) {
  const v = sheet.voucher;
  const [summary, setSummary] = useState(v.summary);
  const [detail, setDetail] = useState(v.detail);
  const [remark, setRemark] = useState(v.remark);
  const [lines, setLines] = useState(sheet.lines.map(l => ({ account: l.account, summary: l.summary, amount: won(l.amount) })));
  const [items, setItems] = useState<ItemRow[]>((v.pumui?.items ?? []).map(i => ({ name: i.name, qty: String(i.qty), price: won(i.price) })));
  const total = lines.reduce((n, l) => n + parseWon(l.amount), 0);
  const setLine = (i: number, p: Partial<(typeof lines)[number]>) => setLines(ls => ls.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const setItem = (i: number, p: Partial<ItemRow>) => setItems(xs => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));

  function save() {
    // 적요를 고치면 같았던 세목적요도 따라 바꾼다 (결의서 화면과 같은 규칙)
    const old = v.summary.trim();
    const ls = lines.map(l => ({ summary: (!l.summary.trim() || l.summary.trim() === old ? summary : l.summary).trim(), amount: parseWon(l.amount) }));
    const voucher: Record<string, unknown> = { summary: summary.trim(), detail, remark: remark.trim() };
    if (v.pumui) voucher.pumui = {
      ...v.pumui,
      items: items.filter(i => i.name.trim()).map(i => ({ name: i.name.trim(), qty: Number(i.qty) || 0, price: parseWon(i.price) })),
    };
    onSave(voucher, ls);
  }

  return (
    <div className="modal-back" onClick={() => !busy && onClose()}>
      <div className="modal wide acct-edit" role="dialog" aria-modal onClick={e => e.stopPropagation()}>
        <div className="panel-head"><h2><Icon name="pen" size={18} />결의서 고치기 <small className="muted">{v.voucher_no}</small></h2></div>
        <p className="muted small">결재가 끝나기 전까지 기안자와 결재선 사람이 고칠 수 있습니다. 고친 내용은 결재 기록에 남습니다. 날짜·계정·통장은 회계 화면에서 고칩니다.</p>
        <label>적요 (건명) <small className="muted">품의서 건명·적요에도 들어갑니다</small>
          <input value={summary} maxLength={200} onChange={e => setSummary(e.target.value)} /></label>
        <label>내용<textarea rows={3} value={detail} onChange={e => setDetail(e.target.value)} /></label>
        <label>비고<input value={remark} onChange={e => setRemark(e.target.value)} /></label>

        <h3>세목</h3>
        <div className="ae-lines">
          {lines.map((l, i) => (
            <div key={i} className="ae-line">
              <span className="ae-acc">{l.account}</span>
              <input aria-label="세목적요" placeholder="세목적요 (비우면 적요)" value={l.summary} onChange={e => setLine(i, { summary: e.target.value })} />
              <input aria-label="금액" className="num" inputMode="numeric" value={l.amount} onChange={e => setLine(i, { amount: e.target.value })}
                onBlur={() => setLine(i, { amount: won(parseWon(l.amount)) })} />
            </div>
          ))}
          <div className="ae-total">합계 <b>{won(total)}원</b></div>
        </div>

        {v.pumui && <>
          <h3>품의서 물품명세</h3>
          <div className="ae-lines">
            {items.map((it, i) => (
              <div key={i} className="ae-item">
                <input aria-label="품명" placeholder="품명" value={it.name} onChange={e => setItem(i, { name: e.target.value })} />
                <input aria-label="수량" className="num" inputMode="numeric" value={it.qty} onChange={e => setItem(i, { qty: e.target.value.replace(/[^\d]/g, '') })} />
                <input aria-label="단가" className="num" inputMode="numeric" value={it.price} onChange={e => setItem(i, { price: e.target.value })}
                  onBlur={() => setItem(i, { price: won(parseWon(it.price)) })} />
                <button type="button" className="btn small ghost" aria-label="품목 빼기" onClick={() => setItems(xs => xs.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
              </div>
            ))}
            {items.length < 10 && <button type="button" className="btn small" onClick={() => setItems(xs => [...xs, { name: '', qty: '1', price: '' }])}><Icon name="plus" size={14} />품목 추가</button>}
          </div>
        </>}

        <div className="side-actions">
          <button className="btn" disabled={busy} onClick={onClose}>취소</button>
          <button className="btn primary" disabled={busy || !summary.trim()} onClick={save}>{busy ? '저장 중…' : '고친 내용 저장'}</button>
        </div>
      </div>
    </div>
  );
}
