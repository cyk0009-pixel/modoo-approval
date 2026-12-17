// rhwp core(WASM) 로 편집기 없이 문서 파일을 다루는 함수들: 누름틀 채우기, 결재 서명, 인쇄용 렌더
import initCore, { HwpDocument } from '@rhwp/core';

// 운영에서는 29MB 짜리 wasm 을 Cloudflare Pages(파일당 25MiB 제한) 밖에 두고 주소로 불러온다.
// VITE_RHWP_WASM_URL 을 비워 두면 공개 CDN(jsDelivr)의 같은 판을 쓴다. @rhwp/core 판을 올리면 아래 번호도 같이 바꾼다.
const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@rhwp/core@0.9.2/rhwp_bg.wasm';
const WASM_URL = (import.meta.env.VITE_RHWP_WASM_URL as string | undefined) || (import.meta.env.PROD ? CDN_WASM : undefined);
let ready: Promise<unknown> | null = null;
export const coreReady = () => (ready ??= initCore(WASM_URL ? { module_or_path: WASM_URL } : undefined));

export async function openHwp(bytes: Uint8Array) {
  await coreReady();
  return new HwpDocument(bytes);
}

export function fieldNames(doc: HwpDocument): Set<string> {
  return new Set((JSON.parse(doc.getFieldList()) as { name: string }[]).map(f => f.name));
}

/** 결재란 칸 수 (서명1, 서명2 … 누름틀 개수) */
export function approvalColumns(names: Set<string>) {
  let n = 0;
  while (names.has(`서명${n + 1}`)) n++;
  return n;
}

/** 이름이 있는 누름틀만 채운다 */
export function setFields(doc: HwpDocument, values: Record<string, string>) {
  const names = fieldNames(doc);
  for (const [k, v] of Object.entries(values)) if (names.has(k)) doc.setFieldValueByName(k, v);
}

/** 공문 대장용 본문 글자: 쪽 글자(표는 빠짐)에서 기관명·발신명의 같은 줄을 지운다 */
export function bodyText(doc: HwpDocument, dropLines: string[] = []): string {
  const parts: string[] = [];
  for (let i = 0; i < doc.pageCount(); i++) {
    let t: unknown = doc.getPageText(i);
    try { t = JSON.parse(String(t)); } catch { /* 이미 글자 */ }
    parts.push(String(t));
  }
  const drop = new Set(dropLines.map(l => l.replace(/\s/g, '')).filter(Boolean));
  const lines = parts.join('\n').replace(/\r/g, '').split('\n').map(l => l.trimEnd())
    .filter(l => {
      const k = l.replace(/\s/g, '');
      if (drop.has(k)) return false;
      if (/^우.*전화/.test(k) || k === '우' || k === '전화') return false;   // 양식 아래 주소·전화 줄
      return true;
    });
  while (lines.length && /^(끝\.?)?$/.test(lines[lines.length - 1].trim())) lines.pop();  // 양식에 붙은 '끝.' 줄
  if (lines.length) lines[lines.length - 1] = lines[lines.length - 1].replace(/\s*끝\.\s*$/, '');  // 본문 끝에 붙은 '  끝.'
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 휴가 기간 표시: 2026. 12. 24.(목) ~ 12. 26.(토) */
const WEEK = '일월화수목금토';
export function fmtLeaveRange(start: string, end: string) {
  const a = new Date(start + 'T00:00:00'), b = new Date(end + 'T00:00:00');
  const one = (d: Date) => `${fmtDate(d)}(${WEEK[d.getDay()]})`;
  return start === end ? one(a) : `${one(a)} ~ ${one(b)}`;
}
/** 주말을 뺀 날수 (공휴일은 직접 고쳐 주세요) */
export function weekdaysBetween(start: string, end: string) {
  let n = 0;
  for (let d = new Date(start + 'T00:00:00'); d <= new Date(end + 'T00:00:00'); d.setDate(d.getDate() + 1)) {
    if (d.getDay() !== 0 && d.getDay() !== 6) n++;
  }
  return n;
}

/** 2026년 10월 26일 (월) ~ 10월 27일 (화) — 기관 휴가신청서 모양 */
export function fmtLeaveRangeKo(start: string, end: string) {
  const a = new Date(start + 'T00:00:00'), b = new Date(end + 'T00:00:00');
  const md = (d: Date) => `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
  return start === end ? `${a.getFullYear()}년 ${md(a)}` : `${a.getFullYear()}년 ${md(a)} ~ ${a.getFullYear() === b.getFullYear() ? '' : `${b.getFullYear()}년 `}${md(b)}`;
}
/** 휴가종류 칸: ■ 연가   ☐ 병가 … (고른 것만 검게) */
const LEAVE_BOXES: [string, string[]][] = [['연가', ['연차']], ['병가', ['병가']], ['공가', ['공가']], ['반차', ['오전반차', '오후반차']],
  ['특별휴가', ['특별휴가', '경조사']], ['대체휴가(1일)', ['대체휴가']], ['기타', ['기타']]];
export const leaveBoxes = (type: string) =>
  LEAVE_BOXES.map(([label, types]) => `${types.includes(type) ? '■' : '☐'} ${label}${label === '반차' && types.includes(type) ? `(${type.slice(0, 2)})` : ''}`).join('   ');
export const fmtKoDate = (d = new Date()) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;

export const fmtDate = (d = new Date()) => `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
export const fmtShort = (d = new Date()) => `${d.getMonth() + 1}. ${d.getDate()}.`;
/** 공문 시행일자: 2026.12.03. */
export const fmtDocDate = (d = new Date()) =>
  `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}.`;

/** 이름으로 빨간 원형 도장 PNG 를 만든다 (직원이 도장 이미지를 올리지 않았을 때) */
export async function makeNameStamp(name: string): Promise<Uint8Array> {
  const n = 200;
  const c = new OffscreenCanvas(n, n);
  const g = c.getContext('2d')!;
  g.strokeStyle = g.fillStyle = '#d42020';
  g.lineWidth = 9;
  g.beginPath(); g.arc(n / 2, n / 2, n / 2 - 8, 0, Math.PI * 2); g.stroke();
  const chars = [...name];
  const half = Math.ceil(chars.length / 2);
  const rows = chars.length <= 2 ? [chars.join('')] : [chars.slice(0, half).join(''), chars.slice(half).join('')];
  const size = rows.length === 1 ? 66 : 58;
  g.font = `bold ${size}px "Batang", "Noto Serif KR", serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  rows.forEach((r, i) => g.fillText(r, n / 2, n / 2 + (i - (rows.length - 1) / 2) * size * 1.05));
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

async function pngSize(png: Uint8Array) {
  const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
  const s = { w: bmp.width, h: bmp.height };
  bmp.close();
  return s;
}

type FieldInfo = {
  name: string; startCharIdx: number; endCharIdx: number;
  location: { sectionIndex: number; paraIndex: number; path?: { controlIndex: number; cellIndex: number; paraIndex: number }[] };
};
const findField = (doc: HwpDocument, name: string) =>
  (JSON.parse(doc.getFieldList()) as FieldInfo[]).find(x => x.name === name);
const cellPath = (f: FieldInfo) => {
  const p = f.location.path![0];
  return JSON.stringify([{ controlIndex: p.controlIndex, cellIndex: p.cellIndex, cellParaIndex: p.paraIndex }]);
};
/** 누름틀 글자를 굵게 (결재란 이름) */
function boldField(doc: HwpDocument, name: string) {
  const f = findField(doc, name);
  if (!f || f.endCharIdx <= f.startCharIdx) return;
  try {
    const { sectionIndex: sec, paraIndex: para, path } = f.location;
    if (path?.length) doc.applyCharFormatInCellByPath(sec, para, cellPath(f), f.startCharIdx, f.endCharIdx, '{"bold":true}');
    else doc.applyCharFormat(sec, para, f.startCharIdx, f.endCharIdx, '{"bold":true}');
  } catch { /* 굵게 못 해도 결재는 그대로 */ }
}
const samePlace = (a?: FieldInfo, b?: FieldInfo) =>
  !!a && !!b && a.location.paraIndex === b.location.paraIndex && JSON.stringify(a.location.path) === JSON.stringify(b.location.path);

/**
 * 결재선 stepNo 번째 자리에 결재를 기록한다.
 *  - 기관 공문(하단 결재자 줄 '직위 이름'): 이름을 쓰고, 도장이 있으면 이름 뒤에 작게 붙인다.
 *  - 별도서식(결재란 칸): 도장 그림, 없으면 이름 글자.
 * 이름은 굵게 쓰고, 결재일은 적지 않는다 (기관 요청).
 */
export async function signStep(doc: HwpDocument, stepNo: number, who: { name: string }, stamp: Uint8Array | null, coop = false) {
  // coop: 협조 차례. 양식에 '협조1'… 칸이 있으면 거기에, 없으면 전자결재 기록에만 남긴다
  const field = coop ? `협조${stepNo}` : `서명${stepNo}`;
  const f = findField(doc, field);
  if (!f && coop) return;
  if (!f) {
    // 결재칸이 없는 양식(업무연락 등): 결재 기록은 전자결재에만 남긴다
    if (approvalColumns(fieldNames(doc)) === 0) return;
    throw new Error(`양식에 결재칸 '${field}' 이 없습니다`);
  }
  const inline = samePlace(f, findField(doc, coop ? `협조직위${stepNo}` : `직위${stepNo}`));
  if (inline) {
    doc.setFieldValueByName(field, who.name);
    boldField(doc, field);
    if (stamp && f.location.path?.length) {
      const g = findField(doc, field)!;
      const { w, h } = await pngSize(stamp);
      const size = 1700; // 약 6mm
      const path = cellPath(g);
      const r = JSON.parse(doc.insertPictureInCell(g.location.sectionIndex, g.location.paraIndex, g.endCharIdx, path, stamp,
        size, Math.round(size * h / w), w, h, 'png', `${who.name} 결재`));
      doc.setCellPicturePropertiesByPath(g.location.sectionIndex, g.location.paraIndex, path, r.controlIdx, JSON.stringify({ treatAsChar: true }));
    }
  } else if (stamp && f.location.path?.length) {
    const path = cellPath(f);
    const { w, h } = await pngSize(stamp);
    const size = 2800; // 약 10mm
    const r = JSON.parse(doc.insertPictureInCell(f.location.sectionIndex, f.location.paraIndex, 0, path, stamp,
      size, Math.round(size * h / w), w, h, 'png', `${who.name} 결재`));
    doc.setCellPicturePropertiesByPath(f.location.sectionIndex, f.location.paraIndex, path, r.controlIdx, JSON.stringify({ treatAsChar: true }));
  } else {
    doc.setFieldValueByName(field, who.name);
    boldField(doc, field);
  }
}

/**
 * 외부공문 발신명의 끝 '직인' 자리에 기관 직인을 찍는다.
 * 발신명의 마지막 글자가 직인 가운데 오도록 글 앞에 띄운다 (약 24mm).
 */
export async function stampSeal(doc: HwpDocument, seal: Uint8Array) {
  const f = findField(doc, '직인');
  if (!f?.location.path?.length) return false;
  const path = cellPath(f);
  const { sectionIndex: sec, paraIndex: para } = f.location;
  const rect = (off: number) => JSON.parse(doc.getCursorRectByPath(sec, para, path, off)) as { x: number; y: number; height: number };
  const a = rect(0), e = rect(f.startCharIdx), l = rect(Math.max(f.startCharIdx - 1, 0));
  const PX = 75, size = 6800;                       // 화면 1px = 75 HWPUNIT
  const ox = Math.round(((l.x + e.x) / 2 - a.x) * PX - size / 2);
  const oy = Math.round((e.y + e.height / 2 - a.y) * PX - size / 2);
  const { w, h } = await pngSize(seal);
  const r = JSON.parse(doc.insertPictureInCell(sec, para, f.startCharIdx, path, seal, size, Math.round(size * h / w), w, h, 'png', '직인', ox, oy));
  doc.setCellPicturePropertiesByPath(sec, para, path, r.controlIdx, JSON.stringify({ textWrap: 'InFrontOfText' }));
  return true;
}

/** 문서 → 인쇄용 SVG 페이지들. 문서번호가 파일에 아직 없으면 화면에서만 채워 보여준다 */
export async function renderPages(bytes: Uint8Array, docNo?: string | null): Promise<string[]> {
  const doc = await openHwp(bytes);
  if (docNo) {
    if (fieldNames(doc).has('문서번호') && !JSON.parse(doc.getFieldValueByName('문서번호')).value) {
      doc.setFieldValueByName('문서번호', docNo);
    }
  }
  const pages: string[] = [];
  for (let i = 0; i < doc.pageCount(); i++) pages.push(doc.renderPageSvgWithProfile(i, 'print'));
  doc.free();
  return pages;
}

/** 여러 문서를 한 번에 인쇄 (숨은 iframe) */
export function printPages(pages: string[]) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.append(frame);
  frame.srcdoc = `<!DOCTYPE html><html><head><title>인쇄</title><style>
    @page { size: A4; margin: 0; } html, body { margin: 0; }
    .page { width: 210mm; height: 297mm; page-break-after: always; overflow: hidden; }
    .page:last-child { page-break-after: auto; }
    .page svg { width: 100%; height: 100%; display: block; }
  </style></head><body>${pages.map(s => `<div class="page">${s}</div>`).join('')}</body></html>`;
  frame.onload = () => {
    if ((window as { __noPrint?: boolean }).__noPrint) { frame.id = 'print-frame'; return; } // 자동 점검용
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 60_000);
  };
}

export function downloadBytes(bytes: Uint8Array, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * 복사 후 편집용: 결재칸(서명1…)·직인 자리에 찍힌 도장 그림을 지우고 서명·번호 칸을 비운다.
 * 서명 전 원본이 없는 옛 문서를 복사할 때 쓴다.
 */
export function stripSigns(doc: HwpDocument, fromStep = 1) {
  const names = fieldNames(doc);
  const later = (n: string) => { const m = /^(서명|일자)(\d+)$/.exec(n); return !!m && Number(m[2]) >= fromStep; };
  const coop = (n: string) => /^협조\d+$/.test(n);   // 협조칸 도장도 지운다
  const targets = [...names].filter(n => (later(n) && n.startsWith('서명')) || n === '직인' || coop(n));
  for (const name of targets) {
    const f = findField(doc, name);
    if (!f?.location.path?.length) continue;
    const path = cellPath(f);
    for (let i = 20; i >= 0; i--) {
      try { doc.deleteCellPictureControlByPath(f.location.sectionIndex, f.location.paraIndex, path, i); } catch { /* 그림이 아님 */ }
    }
  }
  const clear: Record<string, string> = {};
  for (const n of names) if (later(n) || n === '문서번호' || n === '시행일자') clear[n] = '';
  setFields(doc, clear);
}
