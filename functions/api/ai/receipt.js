// Cloudflare Pages Function: 영수증 사진에서 품목·수량·단가·금액과 합계만 읽는다.
//   POST /api/ai/receipt  { image: base64, mime }  →  { text, items, total }
// 키는 공문 AI 초안과 같다: ① 직원 개인 키(우측 상단 'AI 키') ② 기관 공용 키 ③ ANTHROPIC_API_KEY
// Gemini 무료 키로 충분하다. 사진은 저장하지 않고 이번 요청에만 쓴다.
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';
import { GEMINI, GEMINI_MODELS, geminiModelList, isGemini, pickKey } from './draft.js';

const PROMPT = `한국 영수증 사진입니다. 가게 이름·주소·사업자번호·전화·날짜·카드 승인·부가세 정보는 빼고,
산 물건(품목) 줄과 합계만 읽어 JSON 으로 답하세요.
{"items":[{"name":"품명","qty":수량,"price":단가,"amount":금액}],"total":합계금액}
- 숫자는 쉼표 없는 정수. 읽을 수 없는 값은 null.
- 손글씨 메모는 무시합니다. 영수증이 아니면 {"items":[],"total":null}.`;

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const won = n => (typeof n === 'number' && isFinite(n) ? n.toLocaleString('ko-KR') : '');

/** 품목 줄 + 합계 줄 (결의서 '내용'에 넣을 글) */
function toText(items, total) {
  const lines = items.map(it => {
    const q = it.qty != null && it.qty !== 1 ? ` ${it.qty}개` : it.qty === 1 ? ' 1개' : '';
    const unit = it.price != null && it.qty > 1 ? ` × ${won(it.price)}` : '';
    const amt = it.amount != null ? ` ${won(it.amount)}원` : '';
    return `${String(it.name ?? '').trim()}${q}${unit}${amt}`.trim();
  }).filter(Boolean);
  if (total != null) lines.push(`합계 ${won(total)}원`);
  return lines.join('\n');
}

function parse(raw) {
  const t = String(raw ?? '').replace(/^```[a-z]*\n?|```$/g, '').trim();
  const m = t.match(/\{[\s\S]*\}/);
  const d = JSON.parse(m ? m[0] : t);
  const num = v => (v == null || v === '' ? null : Number(String(v).replace(/[^\d.-]/g, '')) || null);
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 40)
    .map(x => ({ name: String(x.name ?? '').slice(0, 80), qty: num(x.qty), price: num(x.price), amount: num(x.amount) }))
    .filter(x => x.name);
  return { items, total: num(d.total) };
}

export async function onRequestPost({ request, env }) {
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json(401, { message: '로그인이 필요합니다' });
  const sb = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY), { auth: { persistSession: false } });
  const { data: who, error: authErr } = await sb.auth.getUser(token);
  if (authErr || !who?.user) return json(401, { message: '로그인이 필요합니다' });

  const { image = '', mime = 'image/jpeg' } = await request.json().catch(() => ({}));
  if (!image || typeof image !== 'string') return json(400, { message: '사진이 없습니다' });
  if (image.length > 4_000_000) return json(400, { message: '사진이 너무 큽니다' });
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return json(400, { message: '사진(JPG·PNG)만 읽을 수 있습니다' });

  const { key, from } = await pickKey(env, token);
  if (!key) {
    if (env.DEV_AI_MOCK) {
      const items = [{ name: '포스트잇', qty: 3, price: 1500, amount: 4500 }, { name: 'A4용지', qty: 1, price: 25000, amount: 25000 }];
      return json(200, { items, total: 29500, text: toText(items, 29500) + '\n(개발용 예시)', mock: true });
    }
    return json(503, { message: 'AI 키가 없습니다. 오른쪽 위 \'AI 키\'에서 Gemini 무료 키를 넣거나, 관리자에게 기관 공용 키를 요청하세요.' });
  }
  const badKey = from === 'user' ? '내 AI 키가 올바르지 않습니다. 오른쪽 위 \'AI 키\'에서 확인하세요.' : 'AI 키가 올바르지 않습니다 (관리자 확인 필요)';

  try {
    let raw;
    if (isGemini(key)) {
      let models = [...GEMINI_MODELS], list = null, r;
      for (let i = 0; i < models.length && i < 8; i++) {
        r = await fetch(`${GEMINI}/models/${models[i]}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data: image } }, { text: PROMPT }] }],
            generationConfig: { maxOutputTokens: 4096, responseMimeType: 'application/json' },
          }),
        }).catch(e => { if (e?.name === 'TimeoutError') return null; throw e; });
        console.log(JSON.stringify({ ai: 'gemini-receipt', model: models[i], status: r?.status ?? 'timeout' }));
        if (r && ![404, 429, 500, 503].includes(r.status)) break;
        if (!list) { list = await geminiModelList(key); models = [...models, ...list.filter(m => !models.includes(m))]; }
        await new Promise(res => setTimeout(res, 600));
      }
      if (!r) return json(504, { message: 'Gemini가 제때 답하지 않았습니다. 잠시 뒤 다시 눌러 주세요.' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        const why = `${data?.error?.status ?? ''} ${data?.error?.message ?? ''}`;
        if (r.status === 429) return json(429, { message: 'Gemini 무료 사용 한도(분당·하루 요청 수)를 넘었습니다. 잠시 뒤 다시 시도하세요.' });
        if (r.status === 401 || r.status === 403 || /API_KEY|PERMISSION|UNAUTHENTICATED/i.test(why)) return json(503, { message: badKey });
        if (r.status === 503 || r.status === 500) return json(503, { message: 'Google Gemini 서버가 지금 붐빕니다. 1~2분 뒤 다시 눌러 주세요.' });
        return json(502, { message: `Gemini 오류 (${r.status})` });
      }
      raw = (data.candidates?.[0]?.content?.parts ?? []).filter(p => p.text && !p.thought).map(p => p.text).join('');
    } else {
      const client = new Anthropic({ apiKey: key });
      const res = await client.messages.create({
        model: 'claude-opus-5-5', max_tokens: 4096, output_config: { effort: 'low' },
        messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: image } }, { type: 'text', text: PROMPT }] }],
      });
      if (res.stop_reason === 'refusal') return json(422, { message: 'AI가 이 사진을 읽지 않았습니다.' });
      raw = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
    }
    let out;
    try { out = parse(raw); } catch { return json(502, { message: 'AI 답을 읽지 못했습니다. 다시 눌러 주세요.' }); }
    if (!out.items.length && out.total == null) return json(422, { message: '영수증 품목을 찾지 못했습니다. 영수증이 화면에 꽉 차게, 밝은 곳에서 다시 찍어 보세요.' });
    return json(200, { ...out, text: toText(out.items, out.total) });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json(503, { message: badKey });
    if (e instanceof Anthropic.RateLimitError) return json(429, { message: 'AI 요청이 많습니다. 잠시 뒤 다시 시도하세요.' });
    if (e instanceof Anthropic.APIError) return json(502, { message: `AI 오류 (${e.status})` });
    return json(502, { message: 'AI 서버에 연결하지 못했습니다' });
  }
}
