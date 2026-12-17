// 양식이 rhwp 로 열리고 누름틀이 다 있는지, 인쇄용 SVG 를 만들어 확인
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { initSync, HwpDocument } from '@rhwp/core';
initSync({ module: readFileSync(new URL('../node_modules/@rhwp/core/rhwp_bg.wasm', import.meta.url)) });
mkdirSync('public/debug', { recursive: true });
for (const k of ['leave', 'notice', 'form', 'main-external', 'main-internal', 'sub-external', 'sub-internal']) {
  const d = new HwpDocument(new Uint8Array(readFileSync(`public/templates/${k}.hwpx`)));
  const names = JSON.parse(d.getFieldList()).map(f => f.name);
  console.log(k, 'pages', d.pageCount(), names.join(' '));
  writeFileSync(`public/debug/${k}.svg`, d.renderPageSvgWithProfile(0, 'screen'));
}
