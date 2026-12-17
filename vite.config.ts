import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Cloudflare Pages 는 파일 하나가 25MiB 를 넘으면 배포를 거부한다.
 * rhwp wasm(약 29MB)은 VITE_RHWP_WASM_URL 로 외부(R2·Supabase Storage 등)에서 불러오고 빌드 결과에서는 뺀다.
 */
function dropBigWasm(external: boolean): Plugin {
  return {
    name: 'drop-big-wasm',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const [name, file] of Object.entries(bundle)) {
        if (!name.endsWith('.wasm') || file.type !== 'asset') continue;
        const size = typeof file.source === 'string' ? file.source.length : file.source.byteLength;
        if (size < 25 * 1024 * 1024) continue;
        if (!external) {
          this.warn(`${name} 가 ${(size / 1048576).toFixed(1)}MB 라 Cloudflare Pages 에 올릴 수 없습니다. VITE_RHWP_WASM_URL 을 설정하세요 (README 참고).`);
          continue;
        }
        delete bundle[name];
      }
    },
  };
}

/** public/debug (개발 중 시험 파일)는 배포물에 넣지 않는다 */
const dropDebug: Plugin = {
  name: 'drop-debug',
  apply: 'build',
  closeBundle() { rmSync(resolve(__dirname, 'dist/debug'), { recursive: true, force: true }); },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [react(), dropBigWasm(!!env.VITE_RHWP_WASM_URL), dropDebug],
    // @rhwp/core 는 import.meta.url 로 wasm 을 찾으므로 사전 번들링에서 뺀다
    optimizeDeps: { exclude: ['@rhwp/core'] },
    server: {
      port: Number(process.env.PORT ?? 5180),
      strictPort: true,
      // 개발 중 /api 는 가짜 Supabase 서버가 Pages Functions 를 대신 실행한다
      proxy: { '/api': `http://localhost:${process.env.DEV_SUPABASE_PORT ?? 54321}` },
    },
  };
});
