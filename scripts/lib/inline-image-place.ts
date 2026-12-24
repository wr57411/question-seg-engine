/**
 * 内嵌图落位修正（2026-12-17，反馈 fb-20261217T053153-8cju）。
 *
 * ## 问题
 * OXR 把「选项/正文块里内嵌的插图」直接写进 `content` 的 markdown `![](url)`，
 * **没有给图块任何坐标**（`oxr-convert.ts` 只能按「块左上角 + 30% 块宽」估算）。
 * 2023 合订本 p26 第 7 题（纸槽/滚轮/白纸示意图）因此被缩到 ~72×36pt 并压住
 * A 选项文字（用户反馈 #29：「图片太小」「遮挡了问题」）。
 *
 * ## 为什么能精确还原（第一性原理）
 * 内嵌图文件本身就是**原卷页栅格的裁图**（同一 150dpi 栅格：页宽 1243px ⇒ 276px 宽的
 * 图在 1000px 的 `pages/page-NNN.png` 上是 222px 宽，实测吻合）。所以：
 *   1. 显示尺寸 = 图片像素 × 72/150（pt），比例天然等于原图（不压扁、不缩小）；
 *   2. 位置 = 把图缩放到页栅格尺度后，在页图上做归一化互相关（NCC）模板匹配，
 *      峰值处就是它在原卷上的真实位置（像素级，误差 ≤1px ≈ 0.6pt）。
 * 不用其它 OCR 源的坐标「参考」：PaddleOCR-VL 的 `img_in_image_box_*` 实测中心偏差
 * ~5–10pt（含图外留白），只适合当**粗搜索窗**缩小搜索范围；位置仍由原卷页图判决。
 *
 * 零依赖：PNG 解码只用 node:zlib + 手写反滤波；匹配是纯 JS 数组运算。
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

/** 灰度栅格：ink = 255 - 亮度（墨迹越深越大） */
export interface Raster {
  width: number;
  height: number;
  ink: Float32Array;
}

/** OXR 取图的页栅格密度（`oxr-convert.ts` 注释：150dpi 光栅 1243px ⇒ 596pt）。 */
export const OXR_RASTER_DPI = 150;

/** 图片像素 → pt 显示尺寸（与原卷同一 150dpi 栅格） */
export function imagePxToPt(px: number): number {
  return (px * 72) / OXR_RASTER_DPI;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * 解码 8-bit 非隔行 PNG（色彩类型 0/2/4/6）为灰度 ink 栅格。
 * 只覆盖本仓库实际产物（pdftoppm 页图 / OXR 裁图均为 8-bit RGB 非隔行）；
 * 其它格式抛出错误，绝不静默返回空图（G1）。
 */
export function decodePngInk(buf: Buffer): Raster {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error("不是 PNG 文件");
  }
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
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }
  if (!width || !height) throw new Error("PNG 缺 IHDR");
  if (bitDepth !== 8) throw new Error(`PNG 位深 ${bitDepth} 不支持（仅 8-bit）`);
  if (interlace !== 0) throw new Error("PNG 隔行模式不支持");
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new Error(`PNG 色彩类型 ${colorType} 不支持`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error("PNG 数据长度不符");
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const ink = new Float32Array(width * height);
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
      } else if (f !== 0) {
        throw new Error(`PNG 滤波类型 ${f} 不支持`);
      }
      cur[x] = (v + pred) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const p = x * channels;
      let lum: number;
      if (channels === 1 || channels === 2) {
        lum = cur[p]!;
      } else {
        const r = cur[p]!;
        const g = cur[p + 1]!;
        const bl = cur[p + 2]!;
        lum = (r * 299 + g * 587 + bl * 114) / 1000;
      }
      if (channels === 4 || channels === 2) {
        const al = channels === 4 ? cur[p + 3]! : cur[p + 1]!;
        lum = (lum * al + 255 * (255 - al)) / 255;
      }
      ink[y * width + x] = 255 - lum;
    }
    prev.set(cur);
  }
  return { width, height, ink };
}

/** 双线性缩放 ink 栅格 */
export function resizeInk(src: Raster, width: number, height: number): Raster {
  if (width === src.width && height === src.height) return src;
  const out = new Float32Array(width * height);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const wx = fx - x0;
      const a = src.ink[y0 * src.width + x0]!;
      const b = src.ink[y0 * src.width + x1]!;
      const c = src.ink[y1 * src.width + x0]!;
      const d = src.ink[y1 * src.width + x1]!;
      out[y * width + x] = a * (1 - wx) * (1 - wy) + b * wx * (1 - wy) + c * (1 - wx) * wy + d * wx * wy;
    }
  }
  return { width, height, ink: out };
}

export interface MatchPoint {
  /** 模板左上角在页栅格中的坐标（px） */
  x: number;
  y: number;
  /** 归一化互相关得分（越接近 1 越好） */
  score: number;
}

/**
 * 在页栅格 `win` 窗口内找模板最佳位置（NCC，零均值归一化，对亮度/对比度不敏感）。
 * 纯 JS、确定性；粗步长扫描 + 邻域细化。
 */
export function matchTemplateInWindow(page: Raster, tpl: Raster, win: [number, number, number, number], depth = 0, allowCoarse = true): MatchPoint | null {
  const x0 = Math.max(0, Math.floor(win[0]));
  const y0 = Math.max(0, Math.floor(win[1]));
  const x1 = Math.min(page.width - tpl.width, Math.floor(win[2]));
  const y1 = Math.min(page.height - tpl.height, Math.floor(win[3]));
  if (x1 < x0 || y1 < y0) return null;
  const step = Math.max(1, Math.min(4, Math.round(Math.max(tpl.width, tpl.height) / 80)));
  // 采样模板（步长 step），预计算其零均值统计
  const samples: Array<{ tx: number; ty: number; v: number }> = [];
  let tsum = 0;
  for (let ty = 0; ty < tpl.height; ty += step) {
    for (let tx = 0; tx < tpl.width; tx += step) {
      const v = tpl.ink[ty * tpl.width + tx]!;
      samples.push({ tx, ty, v });
      tsum += v;
    }
  }
  const n = samples.length;
  if (n < 8) return null;
  const tmean = tsum / n;
  let tnorm = 0;
  for (const s of samples) tnorm += (s.v - tmean) * (s.v - tmean);
  tnorm = Math.sqrt(tnorm);
  if (!(tnorm > 1e-6)) return null;
  const scoreAt = (x: number, y: number): number => {
    let s = 0;
    let sp = 0;
    let spp = 0;
    let spt = 0;
    for (const t of samples) {
      const p = page.ink[(y + t.ty) * page.width + (x + t.tx)]!;
      s += p;
      spp += p * p;
      spt += p * t.v;
    }
    const varp = spp - (s * s) / n;
    if (!(varp > 1e-3)) return -1;
    // Σ(p-p̄)(t-t̄) = Σpt - n·p̄·t̄ = spt - s·tsum/n
    const cov = spt - (s * tsum) / n;
    return cov / (Math.sqrt(varp) * tnorm);
  };
  let best: MatchPoint = { x: x0, y: y0, score: -1 };
  // 粗到细（性能）：整页搜索大模板时逐位置代价 = 位置数 × 采样数，教材册（138 张内嵌图、
  // 页图 1000×1431）实测单图数分钟、整册 30min+。代价超阈值时先 1/4 栅格粗搜，
  // 再回全分辨率在粗命中 ±(4×step) 邻域精搜（同口径 NCC，位置误差 ≤ 粗步长）。
  const positions = Math.ceil((x1 - x0) / step + 1) * Math.ceil((y1 - y0) / step + 1);
  // 小模板（如 28px 粉色题号）在粗搜 1/4 降采样后特征会消失：给了 hint 窗（窗小、位置可信）时直接全分辨率搜；
  // 整页兜底仍允许粗搜保速度（原本整册 138 张内嵌图靠它才不超时）。
  if (allowCoarse && depth < 1 && positions * samples.length > 4e7 && page.width >= 64 && page.height >= 64 && Math.max(tpl.width, tpl.height) >= 16) {
    const f = 4;
    const cp = resizeInk(page, Math.max(8, Math.round(page.width / f)), Math.max(8, Math.round(page.height / f)));
    const ctW = Math.max(4, Math.round(tpl.width / f));
    const ctH = Math.max(4, Math.round(tpl.height / f));
    if (ctW < cp.width && ctH < cp.height) {
      const ct = resizeInk(tpl, ctW, ctH);
      const cwin: [number, number, number, number] = [
        Math.max(0, Math.floor((x0 * cp.width) / page.width)),
        Math.max(0, Math.floor((y0 * cp.height) / page.height)),
        Math.min(cp.width - ct.width, Math.ceil((x1 * cp.width) / page.width)),
        Math.min(cp.height - ct.height, Math.ceil((y1 * cp.height) / page.height)),
      ];
      const cm = matchTemplateInWindow(cp, ct, cwin, depth + 1);
      if (cm) {
        const bx = Math.round((cm.x * page.width) / cp.width);
        const by = Math.round((cm.y * page.height) / cp.height);
        const pad = f * step + 4;
        const sub: [number, number, number, number] = [
          Math.max(x0, bx - pad),
          Math.max(y0, by - pad),
          Math.min(x1, bx + pad),
          Math.min(y1, by + pad),
        ];
        return matchTemplateInWindow(page, tpl, sub, depth + 1);
      }
    }
  }
  for (let y = y0; y <= y1; y += step) {
    for (let x = x0; x <= x1; x += step) {
      const sc = scoreAt(x, y);
      if (sc > best.score) best = { x, y, score: sc };
    }
  }
  if (best.score < 0) return null;
  // 邻域细化（步长 1）
  const rx0 = Math.max(x0, best.x - step + 1);
  const rx1 = Math.min(x1, best.x + step - 1);
  const ry0 = Math.max(y0, best.y - step + 1);
  const ry1 = Math.min(y1, best.y + step - 1);
  best = { x: best.x, y: best.y, score: -1 };
  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      const sc = scoreAt(x, y);
      if (sc > best.score) best = { x, y, score: sc };
    }
  }
  return best.score >= 0 ? best : null;
}

export interface InlinePlaceInput {
  /** 页栅格（`pages/page-NNN.png`） */
  page: Raster;
  /** 页面 pt 尺寸（stages.json 的 p.width / p.height） */
  pagePtW: number;
  pagePtH: number;
  /** 提取出的内嵌图像素栅格（`images/<name>`） */
  img: Raster;
  /**
   * 粗搜索窗（pt，[x0,y0,x1,y1]）：宿主块 bbox 或其它 OCR 源给的图片框（外扩后的搜索范围）。
   * 不给则在整页范围搜索。
   */
  hintPt?: [number, number, number, number];
  /** 允许的尺寸倍率搜索（相对 150dpi 预期） */
  scales?: number[];
}

export interface InlinePlaceResult {
  /** 修正后的显示 bbox（pt，stages 坐标系） */
  bbox: [number, number, number, number];
  score: number;
  /** 命中的尺寸倍率（1 = 150dpi 预期尺寸） */
  scale: number;
}

/**
 * 模板匹配定位内嵌图在原卷页图上的真实位置与尺寸。
 * 返回 null = 匹配失败（调用方保留原估算，不静默丢图）。
 */
export function locateInlineImage(input: InlinePlaceInput): InlinePlaceResult | null {
  const { page, img, pagePtW, pagePtH } = input;
  const pxPerPtX = page.width / pagePtW;
  const pxPerPtY = page.height / pagePtH;
  const scales = input.scales ?? [1, 0.98, 1.02, 0.96, 1.04, 0.94, 1.06];
  let best: { x: number; y: number; score: number; scale: number; tw: number; th: number } | null = null;
  for (const scale of scales) {
    const wPt = imagePxToPt(img.width) * scale;
    const hPt = imagePxToPt(img.height) * scale;
    const tw = Math.max(8, Math.round(wPt * pxPerPtX));
    const th = Math.max(8, Math.round(hPt * pxPerPtY));
    if (tw > page.width || th > page.height) continue;
    const tpl = resizeInk(img, tw, th);
    let win: [number, number, number, number];
    if (input.hintPt) {
      const [hx0, hy0, hx1, hy1] = input.hintPt;
      win = [
        Math.floor(hx0 * pxPerPtX),
        Math.floor(hy0 * pxPerPtY),
        Math.ceil(hx1 * pxPerPtX - tw),
        Math.ceil(hy1 * pxPerPtY - th),
      ];
      // 窗口比模板还小时以粗框左上为起点
      if (win[2] < win[0]) win[2] = win[0];
      if (win[3] < win[1]) win[3] = win[1];
    } else {
      win = [0, 0, page.width - tw, page.height - th];
    }
    const smallTplInHint = !!input.hintPt && Math.max(tpl.width, tpl.height) < 64;
    const m = matchTemplateInWindow(page, tpl, win, 0, !smallTplInHint);
    if (!m) continue;
    if (!best || m.score > best.score) best = { x: m.x, y: m.y, score: m.score, scale, tw, th };
    // 预期尺度命中高分即接受，省掉后续倍率全扫
    if (best.score >= 0.82) break;
  }
  if (!best || best.score < 0.45) return null;
  const sx = pagePtW / page.width;
  const sy = pagePtH / page.height;
  const wPt = imagePxToPt(img.width) * best.scale;
  const hPt = imagePxToPt(img.height) * best.scale;
  // 位置取匹配中心（避免整数像素取整误差）
  const cx = (best.x + best.tw / 2) * sx;
  const cy = (best.y + best.th / 2) * sy;
  return {
    bbox: [cx - wPt / 2, cy - hPt / 2, cx + wPt / 2, cy + hPt / 2],
    score: best.score,
    scale: best.scale,
  };
}

/** 页栅格路径解析：`pages/page-016.png`（pdftoppm 按页序号补零；历史产物有 3 位/2 位/1 位）。 */
export function pageRasterPath(pagesDir: string, pageNo: number): string {
  return `${pagesDir}/page-${String(pageNo).padStart(3, "0")}.png`;
}

/** 找实际存在的页栅格文件：兼容 page-016.png / page-16.png / page-16 等历史命名。 */
export function resolvePageRaster(pagesDir: string, pageNo: number): string | null {
  for (const pad of [3, 2, 0]) {
    const p = join(pagesDir, `page-${pad ? String(pageNo).padStart(pad, "0") : String(pageNo)}.png`);
    if (existsSync(p)) return p;
  }
  return null;
}

// 保留 CRC 工具供测试（PNG 解码不做校验和强校验，避免因上游写入异常整页失败）
export const _pngCrc32 = crc32;


/* ── 导出期批量校准（stages 快照 block 就地修正） ───────────────────────── */

export interface PlaceableBlock {
  i?: number;
  kind?: string;
  bbox: number[];
  img?: string;
  /** 内嵌图标记（oxr-convert → normalize → export-stages 携带） */
  inline?: boolean;
  /** 宿主块 bbox（搜索窗，pt） */
  inlineHost?: number[];
  /** 已按原卷页图校准（展示层 reflow 据此不缩图、改文字绕排） */
  imgPlaced?: boolean;
  /** 匹配得分（0–1，>0.6 才接受） */
  inlineScore?: number;
}

export interface PlaceablePage {
  index: number;
  width: number;
  height: number;
  blocks: PlaceableBlock[];
}

export interface InlinePlaceDetail {
  page: number;
  i?: number;
  img: string;
  reason: "placed" | "low-score" | "no-match" | "no-page-raster" | "no-image-file" | "decode-error";
  score?: number;
  bbox?: number[];
  /** 失败详情（解码异常文本等；便于排查不静默吞原因） */
  message?: string;
}

export interface InlinePlaceReport {
  placed: number;
  missed: number;
  details: InlinePlaceDetail[];
}

/** 接受匹配的最低 NCC 得分（同图重复出现/跨栏窗差时宁可不改，保留原估算并在报告里出现） */
export const INLINE_PLACE_MIN_SCORE = 0.6;

/**
 * 对快照里所有未校准的内嵌图做模板匹配定位（就地改 bbox，标 `imgPlaced`）。
 * 读 `outDir/pages/page-NNN.png` 与 `outDir/images/<img>`；任何缺文件/低分只记入报告，
 * 保留原估算 bbox（不静默丢图、不拿不可信坐标覆盖）。
 */
export function placeInlineImages(snapshot: { pages: PlaceablePage[] }, outDir: string): InlinePlaceReport {
  const report: InlinePlaceReport = { placed: 0, missed: 0, details: [] };
  const pagesDir = join(outDir, "pages");
  const imagesDir = join(outDir, "images");
  const pageCache = new Map<number, { r: Raster | null; err?: string }>();
  const imgCache = new Map<string, { r: Raster | null; err?: string }>();
  const loadPage = (index: number): { r: Raster | null; err?: string } => {
    const hit = pageCache.get(index);
    if (hit) return hit;
    const file = resolvePageRaster(pagesDir, index + 1);
    let out: { r: Raster | null; err?: string } = { r: null };
    if (file) {
      try {
        out = { r: decodePngInk(readFileSync(file)) };
      } catch (e) {
        out = { r: null, err: String((e as Error)?.message ?? e).slice(0, 120) };
      }
    }
    pageCache.set(index, out);
    return out;
  };
  const loadImg = (name: string): { r: Raster | null; err?: string } => {
    const hit = imgCache.get(name);
    if (hit) return hit;
    const file = join(imagesDir, name);
    let out: { r: Raster | null; err?: string } = { r: null };
    if (existsSync(file)) {
      try {
        out = { r: decodePngInk(readFileSync(file)) };
      } catch (e) {
        out = { r: null, err: String((e as Error)?.message ?? e).slice(0, 120) };
      }
    }
    imgCache.set(name, out);
    return out;
  };
  for (const pg of snapshot.pages) {
    for (const b of pg.blocks) {
      if (b.kind !== "image" || !b.inline || b.imgPlaced) continue;
      const name = b.img ?? "";
      if (!name) continue;
      const pageLoad = loadPage(pg.index);
      const page = pageLoad.r;
      if (!page) {
        report.missed++;
        report.details.push({
          page: pg.index + 1, i: b.i, img: name,
          reason: pageLoad.err ? "decode-error" : "no-page-raster",
          ...(pageLoad.err ? { message: pageLoad.err } : {}),
        });
        continue;
      }
      const imgLoad = loadImg(name);
      const img = imgLoad.r;
      if (!img) {
        report.missed++;
        report.details.push({
          page: pg.index + 1, i: b.i, img: name,
          reason: imgLoad.err ? "decode-error" : "no-image-file",
          ...(imgLoad.err ? { message: imgLoad.err } : {}),
        });
        continue;
      }
      const host = Array.isArray(b.inlineHost) && b.inlineHost.length === 4 ? b.inlineHost : null;
      const hintPt: [number, number, number, number] | undefined = host
        ? [host[0]! - 6, host[1]! - 6, host[2]! + 6, host[3]! + 6]
        : undefined;
      let res: InlinePlaceResult | null = null;
      try {
        res = locateInlineImage({
          page,
          pagePtW: pg.width,
          pagePtH: pg.height,
          img,
          ...(hintPt ? { hintPt } : {}),
        });
        // 宿主框只当「粗搜索窗」；窗内没把握时退回整页搜索（同页其它位置的同一张图/宿主框偏小）。
        if ((!res || res.score < INLINE_PLACE_MIN_SCORE) && hintPt) {
          const full = locateInlineImage({
            page,
            pagePtW: pg.width,
            pagePtH: pg.height,
            img,
            scales: [1, 0.96, 1.04, 0.92, 1.08, 0.9, 1.1],
          });
          if (full && (!res || full.score > res.score)) res = full;
        }
      } catch {
        res = null;
      }
      if (res && res.score >= INLINE_PLACE_MIN_SCORE) {
        b.bbox = res.bbox.map((v) => Math.round(v * 100) / 100) as [number, number, number, number];
        b.imgPlaced = true;
        b.inlineScore = Math.round(res.score * 1000) / 1000;
        report.placed++;
        report.details.push({ page: pg.index + 1, i: b.i, img: name, reason: "placed", score: b.inlineScore, bbox: b.bbox });
      } else {
        report.missed++;
        report.details.push({
          page: pg.index + 1,
          i: b.i,
          img: name,
          reason: res ? "low-score" : "no-match",
          ...(res ? { score: Math.round(res.score * 1000) / 1000 } : {}),
        });
      }
    }
  }
  return report;
}
