// 영수증 읽기 (BETA): 사진을 줄여 AI(Gemini 무료 키 등)에게 보내 품목·수량·금액·합계만 받아 온다.
// 키는 공문 AI 초안과 같은 것을 쓴다 (오른쪽 위 'AI 키' 또는 기관 공용 키). 사진은 서버에 저장하지 않는다.
import { shrinkImage } from './image';
import { supabase } from './supabase';

export interface ReceiptItem { name: string; qty: number | null; price: number | null; amount: number | null }

/** 사진에서 품목 줄과 합계를 읽어 글로. onProgress: 진행 안내 */
export async function readReceipt(file: File, onProgress?: (p: number, label: string) => void) {
  onProgress?.(0, '사진 줄이는 중');
  // 색은 두고(도장·형광펜 구분) 긴 변 1600px, 600KB 안쪽: 글자는 충분히 읽히고 전송이 빠르다
  const img = await shrinkImage(file, { maxKb: 600, gray: false, maxSide: 1600 });
  const image = await new Promise<string>((ok, bad) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(',')[1] ?? '');
    fr.onerror = () => bad(new Error('사진을 읽지 못했습니다'));
    fr.readAsDataURL(img);
  });
  onProgress?.(0, 'AI가 영수증 읽는 중');
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const r = await fetch('/api/ai/receipt', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ image, mime: img.type || 'image/jpeg' }), signal: AbortSignal.timeout(90_000),
  }).catch(e => { throw new Error(e?.name === 'TimeoutError' ? 'AI가 제때 답하지 않았습니다. 잠시 뒤 다시 눌러 주세요.' : 'AI 서버에 연결하지 못했습니다'); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.message ?? `영수증 읽기 실패 (${r.status})`);
  return String(data.text ?? '');
}
