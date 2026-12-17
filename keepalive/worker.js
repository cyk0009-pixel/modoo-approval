// 모두의 결재 · DB 깨우기
// Supabase 무료 프로젝트는 7일 동안 요청이 없으면 일시 중지(휴면)된다.
// 매일 새벽 4시(한국 시간)에 heartbeat() 를 한 번 불러 한 줄만 고친다. 부하는 거의 없다.
// 비밀 환경변수: SUPABASE_URL, SUPABASE_ANON_KEY (공개용 키)
async function ping(env) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/heartbeat`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, 'content-type': 'application/json' },
    body: '{}',
  });
  return { ok: r.ok, status: r.status, at: await r.text() };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      for (let i = 0; i < 3; i++) {          // 실패하면 1분 간격으로 두 번 더
        const r = await ping(env).catch(e => ({ ok: false, status: 0, at: String(e) }));
        console.log('heartbeat', JSON.stringify(r));
        if (r.ok) return;
        await new Promise(res => setTimeout(res, 60_000));
      }
    })());
  },
};
