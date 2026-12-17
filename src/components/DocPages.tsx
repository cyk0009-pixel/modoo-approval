import { useEffect, useState } from 'react';
import { renderPages } from '../lib/hwp';

/** 문서 파일을 쪽별 이미지(SVG)로 보여준다 (읽기 전용) */
export default function DocPages({ bytes, docNo }: { bytes: Uint8Array | null; docNo?: string | null }) {
  const [pages, setPages] = useState<string[] | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setPages(null); setErr('');
    if (bytes) renderPages(bytes, docNo).then(setPages).catch(e => setErr(String(e?.message ?? e)));
  }, [bytes, docNo]);

  if (err) return <div className="error">문서를 표시할 수 없습니다: {err}</div>;
  if (!pages) return <div className="empty">문서를 불러오는 중…</div>;
  return (
    <div className="doc-pages">
      {pages.map((svg, i) => <div key={i} className="doc-page" dangerouslySetInnerHTML={{ __html: svg }} />)}
    </div>
  );
}
