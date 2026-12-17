// Cloudflare Pages Function: 제목(과 요점)만으로 공문 본문 초안을 만든다.
//   POST /api/ai/draft  { title, kind, recipient, org, notes, attachments }  →  { body }
// 환경 변수: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY(비밀), ANTHROPIC_API_KEY(비밀, 선택)
// 키 종류는 모양으로 구분한다: sk-ant-… → Anthropic(Claude), AIza… · AQ.… → Google Gemini(무료 키 가능)
// 쓰는 AI 키 순서: ① 직원 개인 키(우측 상단 'AI 키') ② 관리자가 넣은 기관 공용 키(기관 설정) ③ Cloudflare 의 ANTHROPIC_API_KEY
//   개발 서버에서 ANTHROPIC_API_KEY 가 없으면 DEV_AI_MOCK 으로 예시 글을 돌려준다.
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';

const SYSTEM = `당신은 한국 사회복지 기관의 공문서 작성을 돕는 담당자입니다.
사용자가 준 제목과 요점으로 공문 "본문"만 씁니다.

형식 규칙 (행정업무운영 편람의 공문서 작성 방식):
- 첫 항목은 "1. 관련: …"으로 근거를 적고, 근거를 모르면 "1. 관련: ○○○○"처럼 비워 둡니다.
- 다음 항목에서 목적과 요청·보고 내용을 씁니다. "…하고자 합니다", "…하여 주시기 바랍니다"처럼 공문 어투를 씁니다.
- 세부 사항은 항목 아래 "가. 나. 다." 로 나누고, 일시·장소·대상·내용·예산 등 해당하는 것만 넣습니다.
- 정해지지 않은 날짜·금액·이름·장소는 지어내지 말고 ○○로 비워 둡니다.
- 첨부파일 목록을 받으면 마지막에 "붙임  1. 파일 내용 이름 1부." 처럼 번호를 매겨 적습니다(확장자는 빼고, 한 개면 번호 없이). 목록이 없고 붙임이 필요해 보이면 "붙임  ○○○ 1부." 로 둡니다.
- "끝." 표시는 양식에 이미 있으므로 쓰지 않습니다.
- 제목, 수신, 발신명의, 인사말, 설명, 마크다운 기호(#, *, **)는 쓰지 않습니다. 본문 글자만 출력합니다.
- 내부결재 문서는 기관 안에서 보고·계획을 결재받는 글로, 외부발송 공문은 다른 기관에 보내는 글로 씁니다.`;

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export async function onRequestPost({ request, env }) {
  // 로그인한 직원만 쓸 수 있다 (API 비용 보호)
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json(401, { message: '로그인이 필요합니다' });
  const sb = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY), { auth: { persistSession: false } });
  const { data: who, error: authErr } = await sb.auth.getUser(token);
  if (authErr || !who?.user) return json(401, { message: '로그인이 필요합니다' });

  const { title = '', kind = 'internal', recipient = '', org = '', notes = '', attachments = [] } = await request.json().catch(() => ({}));
  const files = (Array.isArray(attachments) ? attachments : []).slice(0, 20).map(x => String(x).slice(0, 200));
  if (!String(title).trim()) return json(400, { message: '제목을 먼저 입력하세요' });
  if (String(title).length > 200 || String(notes).length > 2000) return json(400, { message: '제목·요점이 너무 깁니다' });

  const { key: apiKey, from } = await pickKey(env, token);
  if (!apiKey) {
    if (env.DEV_AI_MOCK) return json(200, { body: mockBody(title, kind, files), mock: true });
    return json(503, { message: 'AI 키가 없습니다. 오른쪽 위 \'AI 키\'에서 내 키를 넣거나, 관리자에게 기관 공용 키를 요청하세요.' });
  }

  const prompt = [
    `기관: ${org || '○○기관'}`,
    `문서 종류: ${kind === 'external' ? '외부발송 공문' : kind === 'internal' ? '내부결재 공문' : '별도서식 문서'}`,
    recipient ? `수신: ${recipient}` : '',
    `제목: ${title}`,
    notes ? `요점:\n${notes}` : '요점: (없음 — 제목에 맞게 일반적인 내용으로 쓰고 모르는 값은 ○○로)',
    files.length ? `첨부파일:\n${files.map(f => `- ${f}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');

  if (isGemini(apiKey)) return gemini(apiKey, prompt, from);

  const client = new Anthropic({ apiKey });
  try {
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',                    // 안전 분류기가 거절하면 서버가 다른 모델로 다시 시도
      output_config: { effort: 'medium' },
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    });
    if (res.stop_reason === 'refusal') return json(422, { message: 'AI가 이 제목으로는 글을 쓰지 않았습니다. 제목을 바꿔 보세요.' });
    const body = res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    if (!body) return json(502, { message: 'AI 응답이 비어 있습니다. 다시 시도하세요.' });
    return json(200, { body });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json(429, { message: 'AI 요청이 많습니다. 잠시 뒤 다시 시도하세요.' });
    if (e instanceof Anthropic.AuthenticationError) return json(503, { message: from === 'user' ? '내 AI 키가 올바르지 않습니다. 오른쪽 위 \'AI 키\'에서 확인하세요.' : 'AI 키가 올바르지 않습니다 (관리자 확인 필요)' });
    if (e instanceof Anthropic.PermissionDeniedError || (e instanceof Anthropic.APIError && e.status === 402)) return json(503, { message: 'AI 키의 사용 한도나 결제 상태를 확인하세요.' });
    if (e instanceof Anthropic.APIError) return json(502, { message: `AI 오류 (${e.status})` });
    return json(502, { message: 'AI 서버에 연결하지 못했습니다' });
  }
}

export const isGemini = k => /^(AIza|AQ\.)/.test(k);
export const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
// 무료 키로 가장 잘 되는 순서 (2026-12 Google 문서 기준). 최신 Flash 는 붐벼서 503 이 잦아 Flash-Lite 를 먼저 쓴다.
// 목록에 없는 모델(404)이면 키로 쓸 수 있는 모델 목록에서 Flash 계열을 찾아 이어서 시도한다.
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-flash-latest'];

// 생각(thinking)을 짧게: Gemini 3 계열은 thinkingLevel. 안 맞으면(400) 빼고 다시 보낸다
const THINK = [{ thinkingLevel: 'low' }, null];

async function geminiCall(key, model, prompt) {
  let r;
  for (const think of THINK) {
    const t0 = Date.now();
    r = await fetch(`${GEMINI}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 8192, ...(think ? { thinkingConfig: think } : {}) },
      }),
    });
    const peek = r.ok ? '' : await r.clone().text().catch(() => '');
    console.log(JSON.stringify({ ai: 'gemini', model, think: think ? Object.keys(think)[0] : 'none', status: r.status, ms: Date.now() - t0, err: peek.slice(0, 200) }));
    if (!(r.status === 400 && /thinking/i.test(peek))) break;
  }
  return r;
}

export async function geminiModelList(key) {
  const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  if (!r.ok) return [];
  const { models = [] } = await r.json();
  return models
    .filter(m => (m.supportedGenerationMethods ?? []).includes('generateContent') && /flash/.test(m.name) && !/image|tts|audio|live|embedding/.test(m.name))
    .map(m => m.name.replace(/^models\//, ''))
    .sort().reverse();   // 숫자가 큰(새) 모델 먼저
}

async function gemini(key, prompt, from) {
  const badKey = from === 'user' ? '내 Gemini 키가 올바르지 않습니다. 오른쪽 위 \'AI 키\'에서 확인하세요.' : 'Gemini 키가 올바르지 않습니다 (관리자 확인 필요)';
  try {
    // 404(이 계정에서 못 쓰는 모델)·503(혼잡)·429(그 모델 무료 한도 초과)·500 이면 잠깐 쉬고 다른 Flash 모델로 넘어간다
    let tried = [...GEMINI_MODELS], list = null, r;
    const t0 = Date.now();
    for (let i = 0; i < tried.length && i < 8 && Date.now() - t0 < 70_000; i++) {
      try { r = await geminiCall(key, tried[i], prompt); }
      catch (e) { if (e?.name === 'TimeoutError') continue; throw e; }   // 이 모델이 오래 걸리면 다음 모델로
      if (r.status === 503 || r.status === 500) {             // 혼잡: 1초 쉬고 같은 모델로 한 번 더 (Google 권장 재시도)
        await new Promise(res => setTimeout(res, 1000 + Math.random() * 500));
        try { r = await geminiCall(key, tried[i], prompt); } catch (e) { if (e?.name === 'TimeoutError') continue; throw e; }
      }
      if (![404, 429, 500, 503].includes(r.status)) break;
      if (!list) { list = await geminiModelList(key); tried = [...tried, ...list.filter(m => !tried.includes(m))]; }
    }
    if (!r) return json(504, { message: 'Gemini가 제때 답하지 않았습니다. 1~2분 뒤 다시 눌러 주세요.' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const why = `${data?.error?.status ?? ''} ${data?.error?.message ?? ''}`;
      if (r.status === 429) return json(429, { message: 'Gemini 무료 사용 한도(분당·하루 요청 수)를 넘었습니다. 잠시 뒤 다시 시도하세요.' });
      if (r.status === 401 || r.status === 403 || /API_KEY|PERMISSION|UNAUTHENTICATED/i.test(why)) return json(503, { message: badKey });
      if (r.status === 404) return json(502, { message: '이 Gemini 키로 쓸 수 있는 모델을 찾지 못했습니다.' });
      if (r.status === 503 || r.status === 500) return json(503, { message: 'Google Gemini 서버가 지금 붐빕니다(무료 키는 혼잡할 때 거절될 수 있습니다). 1~2분 뒤 다시 눌러 주세요.' });
      return json(502, { message: `Gemini 오류 (${r.status})` });
    }
    const c = data.candidates?.[0];
    console.log(JSON.stringify({ ai: 'gemini', finish: c?.finishReason, block: data.promptFeedback?.blockReason, parts: c?.content?.parts?.length ?? 0 }));
    if (!c || data.promptFeedback?.blockReason || c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT') {
      return json(422, { message: 'AI가 이 제목으로는 글을 쓰지 않았습니다. 제목을 바꿔 보세요.' });
    }
    const body = (c.content?.parts ?? []).filter(p => p.text && !p.thought).map(p => p.text).join('').trim()
      .replace(/^```[a-z]*\n?|```$/g, '').replace(/\*\*/g, '').trim();
    if (!body) return json(502, { message: 'AI 응답이 비어 있습니다. 다시 시도하세요.' });
    return json(200, { body, provider: 'gemini' });
  } catch (e) {
    console.log(JSON.stringify({ ai: 'gemini', error: String(e?.name ?? e) }));
    if (e?.name === 'TimeoutError') return json(504, { message: 'Gemini가 80초 안에 답하지 않았습니다. 잠시 뒤 다시 시도하세요.' });
    return json(502, { message: 'Gemini 서버에 연결하지 못했습니다' });
  }
}

/** 직원 개인 키 → 기관 공용 키 → 환경 변수 키 */
export async function pickKey(env, token) {
  try {
    const mine = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY), {
      auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data } = await mine.from('user_ai_keys').select('api_key').maybeSingle();
    if (data?.api_key) return { key: data.api_key, from: 'user' };
  } catch { /* 표가 없거나 오류면 다음 순서 */ }
  if (env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const admin = createClient((env.SUPABASE_URL || env.VITE_SUPABASE_URL), env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
      const { data } = await admin.from('org_ai_key').select('api_key').maybeSingle();
      if (data?.api_key) return { key: data.api_key, from: 'org' };
    } catch { /* 다음 순서 */ }
  }
  return { key: env.ANTHROPIC_API_KEY || '', from: 'env' };
}

function mockBody(title, kind, files = []) {
  const names = files.map(f => f.replace(/\.[^.]+$/, ''));
  const att = names.length === 0 ? null : names.length === 1 ? `붙임  ${names[0]} 1부.` : '붙임  ' + names.map((n, i) => `${i + 1}. ${n} 1부.`).join('\n      ');
  const body = kind === 'external'
    ? `1. 관련: ○○○○\n2. 귀 기관의 무궁한 발전을 기원합니다.\n3. 우리 회에서는 「${title}」과 관련하여 아래와 같이 협조를 요청하오니 적극 협조하여 주시기 바랍니다.\n  가. 일시: 20○○. ○○. ○○.(○)\n  나. 장소: ○○○○\n  다. 내용: ○○○○\n\n붙임  ○○○ 1부.`
    : `1. 관련: ○○○○\n2. 「${title}」을 아래와 같이 추진하고자 합니다.\n  가. 목적: ○○○○\n  나. 일시: 20○○. ○○. ○○.(○)\n  다. 장소: ○○○○\n  라. 대상: ○○○○\n  마. 소요 예산: 금○○○원\n\n붙임  세부 계획 1부.\n\n(개발용 예시 글입니다. 운영에서는 AI가 씁니다.)`;
  return att ? body.replace(/붙임  [^\n]*1부\./, att) : body;
}
