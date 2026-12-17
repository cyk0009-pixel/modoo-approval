// 목록 내보내기: 엑셀(.xlsx) · 텍스트(.txt) · 웹문서(.html) · PDF(인쇄 → PDF로 저장)
import { downloadBytes } from './hwp';

export interface ExportCol { key: string; label: string; num?: boolean; width?: number }
export type ExportRow = Record<string, string | number | null | undefined> & { _style?: 'group' | 'total' | 'sub' };
export interface ExportTable { title: string; subtitle?: string; columns: ExportCol[]; rows: ExportRow[] }

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_');
const cellText = (v: unknown, num?: boolean) =>
  v === null || v === undefined ? '' : num && typeof v === 'number' ? v.toLocaleString('ko-KR') : String(v);

// ── xlsx (외부 라이브러리 없이: 압축 없는 zip + 최소 OOXML) ────────
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function zip(files: [string, string][]) {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = enc.encode(text), fn = enc.encode(name), crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
    head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true);
    head.setUint16(26, fn.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, fn.length, true); cen.setUint32(42, offset, true);
    parts.push(new Uint8Array(head.buffer), fn, data);
    central.push(new Uint8Array(cen.buffer), fn);
    offset += 30 + fn.length + data.length;
  }
  const cenSize = central.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0; for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

export function toXlsx(t: ExportTable) {
  // 스타일: 0 기본, 1 제목(굵게 14pt), 2 머리(굵게·회색), 3 숫자(#,##0), 4 합계 글자(굵게), 5 합계 숫자(굵게 #,##0)
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>
<fonts count="3"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="14"/><name val="맑은 고딕"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F3F7"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFDADBDF"/></left><right style="thin"><color rgb="FFDADBDF"/></right><top style="thin"><color rgb="FFDADBDF"/></top><bottom style="thin"><color rgb="FFDADBDF"/></bottom></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="6"><xf borderId="1" applyBorder="1"/><xf fontId="2" applyFont="1"/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center"/></xf>
<xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1"/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="1" fillId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/></cellXfs>
</styleSheet>`;
  const rows: string[] = [];
  let r = 1;
  const str = (c: string, v: string, s = 0) => `<c r="${c}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  rows.push(`<row r="${r}">${str('A1', t.title, 1)}</row>`); r++;
  if (t.subtitle) { rows.push(`<row r="${r}">${str(`A${r}`, t.subtitle)}</row>`); r++; }
  r++;
  rows.push(`<row r="${r}">${t.columns.map((c, i) => str(`${colName(i)}${r}`, c.label, 2)).join('')}</row>`); r++;
  for (const row of t.rows) {
    const bold = row._style === 'total' || row._style === 'group' || row._style === 'sub';
    rows.push(`<row r="${r}">${t.columns.map((c, i) => {
      const v = row[c.key], ref = `${colName(i)}${r}`;
      if (typeof v === 'number' && c.num) return `<c r="${ref}" s="${bold ? 5 : 3}"><v>${v}</v></c>`;
      return str(ref, cellText(v), bold ? 4 : 0);
    }).join('')}</row>`);
    r++;
  }
  const cols = `<cols>${t.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? (c.num ? 15 : 18)}" customWidth="1"/>`).join('')}</cols>`;
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${rows.join('')}</sheetData></worksheet>`;
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(t.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', sheet],
    ['xl/styles.xml', styles],
  ]);
}

export function toText(t: ExportTable) {
  const lines = [t.title, ...(t.subtitle ? [t.subtitle] : []), '', t.columns.map(c => c.label).join('\t'),
    ...t.rows.map(r => t.columns.map(c => cellText(r[c.key], c.num).replace(/[\t\r\n]+/g, ' ')).join('\t'))];
  return new TextEncoder().encode('﻿' + lines.join('\r\n'));
}

export function toHtml(t: ExportTable) {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = t.rows.map(r => `<tr class="${r._style ?? ''}">${t.columns.map(c => `<td${c.num ? ' class="n"' : ''}>${esc(cellText(r[c.key], c.num))}</td>`).join('')}</tr>`).join('\n');
  return new TextEncoder().encode(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(t.title)}</title>
<style>body{font-family:'Malgun Gothic',sans-serif;font-size:12px;margin:24px}h1{font-size:18px;margin:0 0 4px}p{color:#6e6f73;margin:0 0 12px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #dadbdf;padding:4px 6px}th{background:#f2f3f7}.n{text-align:right}
tr.group td,tr.total td,tr.sub td{font-weight:bold;background:#f7f8fb}</style></head><body>
<h1>${esc(t.title)}</h1>${t.subtitle ? `<p>${esc(t.subtitle)}</p>` : ''}
<table><thead><tr>${t.columns.map(c => `<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
${body}
</tbody></table></body></html>`);
}

export type ExportKind = 'xlsx' | 'txt' | 'html' | 'pdf';
export const EXPORT_LABEL: Record<ExportKind, string> = { xlsx: '엑셀 (.xlsx)', txt: '텍스트 (.txt)', html: '웹문서 (.html)', pdf: 'PDF (인쇄 → PDF로 저장)' };

export function exportTable(t: ExportTable, kind: ExportKind) {
  const name = safe(`${t.title}${t.subtitle ? ' ' + t.subtitle : ''}`).slice(0, 120);
  if (kind === 'pdf') { window.print(); return; }
  const bytes = kind === 'xlsx' ? toXlsx(t) : kind === 'txt' ? toText(t) : toHtml(t);
  downloadBytes(bytes, `${name}.${kind}`);
}
