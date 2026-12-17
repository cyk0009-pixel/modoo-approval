import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { errMsg } from '../../lib/supabase';
import { getBanks, getBooks, getChart, getVoucher, type BankAccount, type Book, type Chart, type Line, type Voucher } from '../../lib/acct';
import Icon from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { PumuiSheet, VoucherSheet, makeSheet } from './sheets';

type Loaded = { voucher: Voucher; lines: (Line & { line_no: number })[] };

/** 결의서(·품의서) 인쇄 미리보기: /acct/print?book=…&ids=a,b,c */
export default function Print() {
  const { main } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [book, setBook] = useState<Book | null>(null);
  const [chart, setChart] = useState<Chart | null>(null);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [list, setList] = useState<Loaded[] | null>(null);
  const [withPumui, setWithPumui] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    const bookId = sp.get('book') ?? '';
    const ids = (sp.get('ids') ?? '').split(',').filter(Boolean);
    Promise.all([getBooks(), getChart(bookId), getBanks(bookId), Promise.all(ids.map(getVoucher))])
      .then(([bs, c, b, l]) => { setBook(bs.find(x => x.id === bookId) ?? null); setChart(c); setBanks(b); setList(l); })
      .catch(e => setErr(errMsg(e)));
  }, [sp]);

  if (err) return <div className="page"><div className="error">{err}</div></div>;
  if (!list || !chart || !book) return <div className="page"><p className="empty">불러오는 중…</p></div>;
  const pumuiCount = list.filter(x => x.voucher.pumui).length;

  return (
    <div className="page print-page">
      <div className="page-head no-print">
        <div><h1>결의서 인쇄</h1><p className="muted">{list.length}장{pumuiCount ? ` · 품의서 ${pumuiCount}장` : ''} · A4 세로. 인쇄 창에서 'PDF로 저장'을 고르면 PDF 파일이 됩니다.</p></div>
        <div className="page-actions">
          {pumuiCount > 0 && <label className="inline check"><input type="checkbox" checked={withPumui} onChange={e => setWithPumui(e.target.checked)} />품의서 함께</label>}
          <button className="btn" onClick={() => nav(-1)}>돌아가기</button>
          <button className="btn primary" onClick={() => window.print()}><Icon name="print" size={16} />인쇄</button>
        </div>
      </div>
      <div className="a4-stack">
        {list.map(({ voucher, lines }) => {
          const sh = makeSheet(book, chart, banks, voucher, lines, main?.name ?? '');
          return (
            <div key={voucher.id}>
              {withPumui && voucher.pumui && <PumuiSheet s={sh} />}
              <VoucherSheet s={sh} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
