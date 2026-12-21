// scripts/lib/trim-image-margins.ts —— 「图片裁白边」原子步骤（fb #34，2026-12-21）。
//
// 用户定案（fb #34）：「块框图一般都会大一点，你可以主动把它缩小，缩小之后把空白的像素剔除掉。」
// OXR / 各类裁图产物四周都带白边（重点书实测：单侧留白 p50 4.7% / p90 8.4% / 个别 33–51%），
// 配图块框按整张图定尺寸 ⇒ 白边既占版面又让图看着偏小。这里在快照落盘前把每张图片裁到墨迹框
// （墨迹外留 1px 抗锯齿安全带），**同时**把图片块的 bbox 按同一比例收到墨迹区域 ——
// 框与图一起变小，长宽比不变（渲染层 `object-fit: contain` 不再出现内嵌留白）。
//
// 幂等：裁过的图写成 `<原名>-t.png`；名已带 `-t` 的块下次导出直接跳过（原图保留不覆盖）。
// 失败不静默：解不了的 PNG（非 8-bit / 隔行 / 调色板）计入 failed 并保留原块（G1）。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

/** 判墨阈值（0–255，255-lum）：实测与 scripts/lib/inline-image-place.ts 的 decodePngInk 同量级。 */
export const INK_THRESHOLD = 40;
/** 墨迹外保留的像素带（抗锯齿边不切）。 */
export const PAD_PX = 1;
/** 至少能裁掉这么多像素（四边合计）才裁 —— 免得 1px 级噪声导致全库抖动。 */
export const MIN_CUT_PX = 3;

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

export interface PngRaw {
  width: number;
  height: number;
  colorType: number;
  channels: number;
  /** 解滤波后的原始像素（每行 width*channels 字节，无 filter 字节） */
  pixels: Uint8Array;
}

/** 解码 8-bit 非隔行 PNG（色彩类型 0/2/4/6）。不支持的一律抛错（调用方计入 failed，不静默）。 */
export function decodePng(buf: Buffer): PngRaw {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) throw new Error("不是 PNG");
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] ?? 0;
      colorType = data[9] ?? 0;
      interlace = data[12] ?? 0;
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (!width || !height) throw new Error("PNG 缺 IHDR");
  if (bitDepth !== 8) throw new Error(`PNG 位深 ${bitDepth} 不支持`);
  if (interlace !== 0) throw new Error("PNG 隔行模式不支持");
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new Error(`PNG 色彩类型 ${colorType} 不支持`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error("PNG 数据长度不符");
  const pixels = new Uint8Array(height * stride);
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const f = raw[rp++] ?? 0;
    for (let x = 0; x < stride; x++) {
      const v = raw[rp++] ?? 0;
      const a = x >= channels ? cur[x - channels]! : 0;
      const b = prev[x]!;
      const c = x >= channels ? prev[x - channels]! : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) throw new Error(`PNG 滤波类型 ${f} 不支持`);
      cur[x] = (v + pred) & 0xff;
    }
    pixels.set(cur, y * stride);
    prev.set(cur);
  }
  return { width, height, colorType, channels, pixels };
}

/** 墨迹包围盒（闭区间）；无墨迹返回 null。 */
export function inkBBox(img: PngRaw, threshold: number = INK_THRESHOLD): [number, number, number, number] | null {
  const { width, height, channels, pixels } = img;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * channels;
    for (let x = 0; x < width; x++) {
      const p = row + x * channels;
      let lum: number;
      if (channels <= 2) lum = pixels[p]!;
      else lum = (pixels[p]! * 299 + pixels[p + 1]! * 587 + pixels[p + 2]! * 114) / 1000;
      if (channels === 2 || channels === 4) {
        const al = channels === 4 ? pixels[p + 3]! : pixels[p + 1]!;
        lum = (lum * al + 255 * (255 - al)) / 255;
      }
      if (255 - lum > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

/** 决策：给定墨迹框，算出要裁的闭区间矩形（含抗锯齿带）；不值得裁返回 null。 */
export function cropRectFor(inkBox: [number, number, number, number], width: number, height: number, padPx: number = PAD_PX, minCutPx: number = MIN_CUT_PX): [number, number, number, number] | null {
  const cx0 = Math.max(0, inkBox[0] - padPx);
  const cy0 = Math.max(0, inkBox[1] - padPx);
  const cx1 = Math.min(width - 1, inkBox[2] + padPx);
  const cy1 = Math.min(height - 1, inkBox[3] + padPx);
  const cut = cx0 + cy0 + (width - 1 - cx1) + (height - 1 - cy1);
  if (cut < minCutPx) return null;
  if (cx1 - cx0 + 1 >= width && cy1 - cy0 + 1 >= height) return null;
  return [cx0, cy0, cx1, cy1];
}

/** 把解码后的图裁到 crop（闭区间）并编码成 PNG（与源同色彩类型，filter 0）。 */
export function encodeCroppedPng(img: PngRaw, crop: [number, number, number, number]): Buffer {
  const [cx0, cy0, cx1, cy1] = crop;
  const w = cx1 - cx0 + 1;
  const h = cy1 - cy0 + 1;
  const ch = img.channels;
  const stride = img.width * ch;
  const out = Buffer.alloc(h * (w * ch + 1));
  let op = 0;
  for (let y = 0; y < h; y++) {
    out[op++] = 0; // filter: None
    const src = (cy0 + y) * stride + cx0 * ch;
    out.set(img.pixels.subarray(src, src + w * ch), op);
    op += w * ch;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = img.colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(out, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 截断误差内认为框与图同长宽比（相对偏差 1%）。 */
export const ASPECT_EPS = 0.01;

export interface ImageTrimReport {
  /** 本次裁白边的图片块数 */
  trimmed: number;
  /** 未裁白边、但把块框长宽比校正到与图片一致（像素取整/上游误差 2–11%）的块数 */
  aspectFixed: number;
  /** 已裁过（img 名带 -t.png）或无需裁的块数 */
  unchanged: number;
  /** 读取/解码失败保留原块的块数（不静默：明细见 failedItems） */
  failed: number;
  /** failed 前若干条证据（文件 + 原因） */
  failedItems: string[];
  /** 裁掉的白边像素总面积与节省的字节（日志/审板用） */
  savedPx: number;
  savedBytes: number;
}

interface TrimBlockLike {
  kind?: string;
  img?: string;
  bbox?: number[];
}

interface SnapshotLike {
  pages?: Array<{ blocks?: TrimBlockLike[] }>;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * 快照级入口：把所有 image 块（未裁过的）裁到墨迹框，写 `<原名>-t.png`，并同步改块 bbox。
 * 必须在 placeInlineImages 之后调用（内嵌图的估算 bbox 已由原卷页图校准）。
 */
export function trimSnapshotImageMargins(snapshot: SnapshotLike, imagesDir: string): ImageTrimReport {
  const rep: ImageTrimReport = { trimmed: 0, aspectFixed: 0, unchanged: 0, failed: 0, failedItems: [], savedPx: 0, savedBytes: 0 };
  /** 同一源文件只解码/裁一次（OXR 图按内容哈希命名，同图多块共用） */
  const cache = new Map<string, { file: string; crop: [number, number, number, number] | null; width: number; height: number } | { error: string }>();
  for (const pg of snapshot.pages ?? []) {
    for (const b of pg.blocks ?? []) {
      if (b.kind !== "image" || !b.img || !Array.isArray(b.bbox) || b.bbox.length < 4) continue;
      const img = b.img;
      if (/\.png$/i.test(img) === false) {
        rep.unchanged++;
        continue;
      }
      const trimmedName = img.replace(/\.png$/i, "-t.png");
      if (/-t\.png$/i.test(img)) {
        rep.unchanged++;
        continue;
      }
      let hit = cache.get(img);
      if (!hit) {
        const src = join(imagesDir, img);
        if (!existsSync(src)) {
          hit = { error: "文件不存在" };
        } else {
          try {
            const buf = readFileSync(src);
            const png = decodePng(buf);
            const ink = inkBBox(png);
            const crop = ink ? cropRectFor(ink, png.width, png.height) : null;
            if (crop) {
              const outBuf = encodeCroppedPng(png, crop);
              const dst = join(imagesDir, trimmedName);
              if (!existsSync(dst)) writeFileSync(dst, outBuf);
              rep.savedBytes += buf.length - outBuf.length;
              rep.savedPx += png.width * png.height - (crop[2] - crop[0] + 1) * (crop[3] - crop[1] + 1);
            }
            hit = { file: trimmedName, crop, width: png.width, height: png.height };
          } catch (e) {
            hit = { error: e instanceof Error ? e.message : String(e) };
          }
        }
        cache.set(img, hit);
      }
      if ("error" in hit) {
        rep.failed++;
        if (rep.failedItems.length < 8) rep.failedItems.push(`${img}: ${hit.error}`);
        continue;
      }
      const [x0, y0, x1, y1] = b.bbox as [number, number, number, number];
      const bw = x1 - x0;
      const bh = y1 - y0;
      const kx = bw / hit.width;
      const ky = bh / hit.height;
      if (!hit.crop) {
        // 未裁白边：若块框长宽比与图片像素长宽比偏差 >1%（上游 bbox 误差/像素取整），
        // 把偏长的一边收到等比（只缩不涨，不会新增重叠/溢出），保持左上角不动。
        const natA = hit.width / hit.height;
        const boxA = bw / bh;
        if (Math.abs(boxA / natA - 1) > ASPECT_EPS) {
          if (boxA > natA) b.bbox = [x0, y0, r2(x0 + bh * natA), y1];
          else b.bbox = [x0, y0, x1, r2(y0 + bw / natA)];
          rep.aspectFixed++;
        } else rep.unchanged++;
        continue;
      }
      const [cx0, cy0, cx1, cy1] = hit.crop;
      const cw = cx1 - cx0 + 1;
      const ch = cy1 - cy0 + 1;
      // 等比缩放系数取 kx、ky 的几何平均 ⇒ 新框长宽比 === 裁后图像素长宽比（contain 不再内嵌留白）；
      // 锚点是墨迹左上角在页上的原位置（不改图的版面位置，只把白边收掉）。
      const k = Math.sqrt(kx * ky);
      const nb: [number, number, number, number] = [
        r2(x0 + cx0 * kx),
        r2(y0 + cy0 * ky),
        r2(x0 + cx0 * kx + cw * k),
        r2(y0 + cy0 * ky + ch * k),
      ];
      if (nb[2] - nb[0] < 2 || nb[3] - nb[1] < 2) {
        rep.unchanged++;
        continue;
      }
      b.img = hit.file;
      b.bbox = nb;
      rep.trimmed++;
    }
  }
  return rep;
}