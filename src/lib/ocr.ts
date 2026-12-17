// 영수증 읽기 (BETA): 사진을 줄여 AI(Gemini 무료 키 등)에게 보내 품목·수량·금액·합계만 받아 온다.
// 키는 공문 AI 초안과 같은 것을 쓴다 (오른쪽 위 'AI 키' 또는 기관 공용 키). 사진은 서버에 저장하지 않는다.
import { shrinkReceipt } from './image';
import { supabase } from './supabase';

export interface ReceiptItem { name: string; qty: number | null; price: number | null; amount: number | null }

/**
 * 사진에서 품목 줄과 합계를 읽어 글로.
 * 흐름: ① 증빙 규칙(컬러, 약 100만 화소, 150KB 안팎)으로 한 번만 줄인다 → ② 줄인 사진을 AI가 읽는다.
 * 줄인 사진(photo)은 그대로 증빙으로 붙인다. 큰 원본을 보내지 않아 빠르고, 두 번 줄이지 않는다.
 */
export async function readReceipt(file: File, onStage?: (label: string) => void) {
  onStage?.('사진 줄이는 중…');
  const img = await shrinkReceipt(file);
  const image = await new Promise<string>((ok, bad) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(',')[1] ?? '');
    fr.onerror = () => bad(new Error('사진을 읽지 못했습니다'));
    fr.readAsDataURL(img);
  });
  onStage?.('AI가 영수증을 읽는 중… 몇 초 걸립니다');
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const r = await fetch('/api/ai/receipt', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ image, mime: img.type || 'image/jpeg' }), signal: AbortSignal.timeout(60_000),
  }).catch(e => { throw new Error(e?.name === 'TimeoutError' ? 'AI가 제때 답하지 않았습니다. 잠시 뒤 다시 눌러 주세요.' : 'AI 서버에 연결하지 못했습니다'); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.message ?? `영수증 읽기 실패 (${r.status})`);
  return { text: String(data.text ?? ''), photo: img };
}
