// 사진 줄이기: 폰으로 찍은 영수증(수 MB)을 결재에 붙이기 좋은 크기(100~300KB)로. 저장 공간(R2)을 아낀다.
// 모두 브라우저 안에서 한다(서버 부담 없음). 사진이 아니거나 줄일 수 없으면 원래 파일을 그대로 돌려준다.

const SHRINKABLE = /^image\/(jpeg|png|webp|heic|heif|bmp)$/i;

async function decode(file: File): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  if ('createImageBitmap' in window) {
    try {
      const b = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { img: b, w: b.width, h: b.height, done: () => b.close() };
    } catch { /* 아래 방식으로 */ }
  }
  const url = URL.createObjectURL(file);
  const el = new Image();
  el.src = url;
  await el.decode();
  return { img: el, w: el.naturalWidth, h: el.naturalHeight, done: () => URL.revokeObjectURL(url) };
}

/** 폰 카메라 사진은 모두 image.jpg 같은 이름이라, 찍은 시각을 붙여 구분한다 */
function niceName(name: string) {
  const base = name.replace(/\.[^.]+$/, '');
  if (!/^(image|img|photo|사진)?[_-]?\d*$/i.test(base)) return base + '.jpg';
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `사진_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${Math.random().toString(36).slice(2, 5)}.jpg`;
}

const toJpeg = (c: HTMLCanvasElement, q: number) =>
  new Promise<Blob>((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('사진을 바꾸지 못했습니다'))), 'image/jpeg', q));

/**
 * 사진을 maxKb 이하 JPEG 로 줄인다.
 * gray: 흑백으로. 글자가 또렷하도록 대비를 조금 올린다.
 * maxPixels: 전체 화소 수 한도. 긴 영수증도 가로 폭이 남도록 긴 변 대신 넓이로 줄인다.
 * 원래 파일이 이미 작고 흑백으로 바꿀 필요가 없으면 그대로 둔다.
 */
export async function shrinkImage(file: File, o: { maxKb: number; gray?: boolean; maxSide?: number; maxPixels?: number }): Promise<File> {
  if (!SHRINKABLE.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) return file;
  if (!o.gray && file.size <= o.maxKb * 1024) return file;
  let src;
  try { src = await decode(file); } catch { return file; }   // 이 브라우저가 못 여는 사진(예: PC 크롬의 HEIC)
  try {
    // 처음 배율: 긴 변 한도와 화소 수 한도 가운데 작은 쪽 (키우지는 않는다)
    let k = Math.min(1, (o.maxSide ?? 2000) / Math.max(src.w, src.h), o.maxPixels ? Math.sqrt(o.maxPixels / (src.w * src.h)) : 1);
    for (let round = 0; round < 6; round++, k *= 0.85) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(src.w * k));
      c.height = Math.max(1, Math.round(src.h * k));
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(src.img, 0, 0, c.width, c.height);
      if (o.gray) {
        const d = ctx.getImageData(0, 0, c.width, c.height), p = d.data;
        for (let i = 0; i < p.length; i += 4) {
          const y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
          const v = Math.max(0, Math.min(255, (y - 128) * 1.15 + 140));   // 종이는 더 희게, 글자는 더 진하게
          p[i] = p[i + 1] = p[i + 2] = v;
        }
        ctx.putImageData(d, 0, 0);
      }
      for (const q of [0.8, 0.7, 0.6, 0.5]) {
        const b = await toJpeg(c, q);
        if (b.size <= o.maxKb * 1024) return new File([b], niceName(file.name), { type: 'image/jpeg' });
      }
    }
    return file;
  } finally { src.done(); }
}

/** 영수증·증빙 사진: 컬러, 약 100만 화소(긴 영수증은 폭을 지킨다), 150KB 이하 */
export const shrinkReceipt = (f: File) => shrinkImage(f, { maxKb: 150, maxSide: 2000, maxPixels: 1_000_000 });
/** 공문 첨부 사진: 컬러, 긴 변 1600px, 300KB 이하 */
export const shrinkPhoto = (f: File) => shrinkImage(f, { maxKb: 300, maxSide: 1600 });
