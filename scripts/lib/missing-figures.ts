// scripts/lib/missing-figures.ts —— 原卷页图上「未被任何图块认领的成块墨迹簇」检测（漏图回归的独立 oracle）。
//
// 背景（2026-12-18，反馈 fb-20261218T023939-rx70，2023 合订本 p31 第4/5题配图缺失）：
// OXR 上游对某些页干脆没有返回 figure 块 / 图 URL（既不在 blocks，也不在 raw；上游漏识）。
// 既有门禁全部看不见这类问题，因为它们都只在「快照 JSON 自身」上做自洽检查：
//   - missing-image 只查「被引用的图片文件是否存在」，不认识「根本没被引用」的图；
//   - audit:geometry 查 DOM 显示几何，数据里没有图块就没有 DOM，自然无违规；
//   - inkCoverage 用「全部 bbox 并集」当遮挡掩码，而 OXR 的 choice 原始块 bbox 会把整片
//     选项+配图区域包住（raw 块），图块缺失时墨迹仍被算作「已覆盖」（盲区）。
//
// 本模块直接从原卷页栅格出发，用与快照数据无关的独立信号找「像配图的大块墨迹」：
//   1. 墨迹二值化（ink >= 阈值）→ 小半径膨胀把同一张图的线条/斑点连成一个连通域；
//   2. 8 邻域连通域 → bbox 换算成 pt；
//   3. 按尺寸/长宽比筛「成块图形」（正文行高 ~15pt，单行文字连通域高度远小于 30pt；
//      跨行公式会被 4 的宿主公式过滤排除）；
//   4. 与页面已存在的 image 块 bbox 求交，重叠 >= 20% 视为已被认领；
//   5. 落在页眉/页脚/页边（家具带）的簇跳过。
// 剩下的就是「原卷页图上明显有图、快照里没有图块」的候选 = 疑似漏图。
import type { Raster } from "./inline-image-place.js";

export interface FigCluster {
  /** pt 坐标 [x0,y0,x1,y1] */
  bbox: [number, number, number, number];
  /** 像素宽高（膨胀后连通域） */
  pxW: number;
  pxH: number;
  /** 连通域内真实墨迹像素占其 bbox 面积的比例（线图 ~0.02-0.08；实心照片/二维码 ~0.3-0.6） */
  inkDensity: number;
}

export interface MissingFigurePage {
  width: number;
  height: number;
  blocks?: Array<{ kind?: string; bbox?: number[]; text?: string }>;
}

export interface MissingFigureOpts {
  /** 墨迹阈值（ink = 255 - 亮度；>= 140 约等于灰度 <= 115） */
  inkThreshold: number;
  /** 膨胀半径（像素，按页宽 1000px 标定；实际按 raster.width/1000 缩放） */
  dilatePx: number;
  minWidthPt: number;
  maxWidthPt: number;
  minHeightPt: number;
  maxHeightPt: number;
  minAspect: number;
  maxAspect: number;
  /** 与既有 image 块 bbox 的最大重叠占比（面积比）；>= 该值算已认领 */
  imageOverlapMax: number;
  /** 页眉/页脚/页边跳过带（pt） */
  marginTopPt: number;
  marginBottomPt: number;
  marginSidePt: number;
}

export const MISSING_FIGURE_DEFAULTS: MissingFigureOpts = {
  inkThreshold: 140,
  dilatePx: 4,
  minWidthPt: 35,
  maxWidthPt: 160,
  minHeightPt: 30,
  maxHeightPt: 120,
  minAspect: 0.55,
  maxAspect: 2.8,
  imageOverlapMax: 0.2,
  marginTopPt: 60,
  marginBottomPt: 50,
  marginSidePt: 12,
};

/** 二维公式 LaTeX 特征（用于排除「宿主文本块本身是公式」的跨行根号/分式簇）。 */
const TWO_D_MATH_RE = /\\(frac|sqrt|overline|vec|bar|begin|left|right|sum|int|lim)\b/;

function overlapArea(a: number[], b: number[]): number {
  const w = Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!);
  const h = Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * 纯函数：在页栅格上找「成块墨迹簇」（不判断是否已被图块认领）。
 * 返回 pt 坐标，已按 missing-figures 的尺寸/长宽比/页边带过滤。
 */
export function findInkClusters(
  raster: Raster,
  pageSize: { width: number; height: number },
  opts: MissingFigureOpts = MISSING_FIGURE_DEFAULTS,
): FigCluster[] {
  const { width: W, height: H, ink } = raster;
  const N = W * H;
  const sx = pageSize.width / W;
  const sy = pageSize.height / H;
  const inkMask = new Uint8Array(N);
  for (let k = 0; k < N; k++) if ((ink[k] ?? 0) >= opts.inkThreshold) inkMask[k] = 1;

  // 膨胀：盒式窗口 prefix-sum（矩形近似膨胀，速度远快于逐点扩散，实测检测效果一致）
  const rad = Math.max(1, Math.round((opts.dilatePx * W) / 1000));
  const pre = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      pre[(y + 1) * (W + 1) + x + 1] =
        (inkMask[y * W + x] ?? 0) +
        (pre[y * (W + 1) + x + 1] ?? 0) +
        (pre[(y + 1) * (W + 1) + x] ?? 0) -
        (pre[y * (W + 1) + x] ?? 0);
    }
  }
  const boxSum = (x0: number, y0: number, x1: number, y1: number): number => {
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(W, x1);
    y1 = Math.min(H, y1);
    return (
      (pre[y1 * (W + 1) + x1] ?? 0) -
      (pre[y0 * (W + 1) + x1] ?? 0) -
      (pre[y1 * (W + 1) + x0] ?? 0) +
      (pre[y0 * (W + 1) + x0] ?? 0)
    );
  };
  const dil = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (boxSum(x - rad, y - rad, x + rad + 1, y + rad + 1) > 0) dil[y * W + x] = 1;
    }
  }

  // 8 邻域连通域
  const seen = new Uint8Array(N);
  const stack = new Int32Array(N);
  const out: FigCluster[] = [];
  for (let s = 0; s < N; s++) {
    if (!dil[s] || seen[s]) continue;
    let sp = 0;
    stack[sp++] = s;
    seen[s] = 1;
    let minX = W;
    let maxX = 0;
    let minY = H;
    let maxY = 0;
    let inkCnt = 0;
    while (sp > 0) {
      const c = stack[--sp]!;
      const cy = (c / W) | 0;
      const cx = c - cy * W;
      inkCnt += inkMask[c] ?? 0;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= W) continue;
          if (dx === 0 && dy === 0) continue;
          const ns = ny * W + nx;
          if (dil[ns] && !seen[ns]) {
            seen[ns] = 1;
            stack[sp++] = ns;
          }
        }
      }
    }
    const pxW = maxX - minX + 1;
    const pxH = maxY - minY + 1;
    const bbox: [number, number, number, number] = [minX * sx, minY * sy, (maxX + 1) * sx, (maxY + 1) * sy];
    const w = bbox[2] - bbox[0];
    const h = bbox[3] - bbox[1];
    if (w < opts.minWidthPt || w > opts.maxWidthPt) continue;
    if (h < opts.minHeightPt || h > opts.maxHeightPt) continue;
    const aspect = w / h;
    if (aspect < opts.minAspect || aspect > opts.maxAspect) continue;
    if (bbox[3] < opts.marginTopPt || bbox[1] > pageSize.height - opts.marginBottomPt) continue;
    if (bbox[0] < opts.marginSidePt || bbox[2] > pageSize.width - opts.marginSidePt) continue;
    out.push({ bbox, pxW, pxH, inkDensity: inkCnt / (pxW * pxH) });
  }
  return out;
}

export interface MissingFigure extends FigCluster {
  /** 宿主文本块是否含二维公式（被过滤的候选不返回） */
  hostMath?: boolean;
}

/**
 * 纯函数：找页面「疑似漏图」——成块墨迹簇，未被任何 image 块认领，且不是公式宿主块里的跨行公式墨迹。
 * image 块重叠 >= opts.imageOverlapMax 视为已认领。
 */
export function findMissingFigures(
  raster: Raster,
  page: MissingFigurePage,
  opts: MissingFigureOpts = MISSING_FIGURE_DEFAULTS,
): MissingFigure[] {
  const blocks = page.blocks ?? [];
  const imageBoxes = blocks.filter((b) => b.kind === "image" && Array.isArray(b.bbox) && b.bbox.length >= 4).map((b) => b.bbox as number[]);
  const textBlocks = blocks.filter((b) => b.kind === "text" && Array.isArray(b.bbox) && b.bbox.length >= 4 && typeof b.text === "string");
  const out: MissingFigure[] = [];
  for (const c of findInkClusters(raster, { width: page.width, height: page.height }, opts)) {
    const area = (c.bbox[2] - c.bbox[0]) * (c.bbox[3] - c.bbox[1]);
    if (area <= 0) continue;
    let claimed = false;
    for (const ib of imageBoxes) {
      if (overlapArea(c.bbox, ib) / area >= opts.imageOverlapMax) {
        claimed = true;
        break;
      }
    }
    if (claimed) continue;
    // 跨行二维公式（根号/分式）墨迹簇：候选必须**基本落在**含 \frac/\sqrt 的宿主文本块内（覆盖 >= 60%）。
    // 不能放宽到 15%：反馈 #32（2023 合订本 p36 第5题 四圆柱图）图块被选项行 bbox 带 \sqrt{3} 的
    // 块各覆盖 ~21% 就被误判成公式而漏报（真图被宿主公式过滤吃掉）。
    let hostMath = false;
    const cw = c.bbox[2] - c.bbox[0];
    const ch = c.bbox[3] - c.bbox[1];
    const cy = (c.bbox[1] + c.bbox[3]) / 2;
    for (const tb of textBlocks) {
      const tx = tb.bbox as number[];
      const sm = tb.text ?? "";
      const cov = overlapArea(c.bbox, tx) / area;
      if (cov >= 0.6 && TWO_D_MATH_RE.test(sm)) {
        hostMath = true;
        break;
      }
      // 行内二维公式被免费 OXR 误当 Picture 的小碎片（2026-12-18：27版主书 p64 C/D 选项公式、p76 A 选项根式，
      // 补图会叠在已有公式文字上）：小簇（≤80×40pt）、横向落在含 \frac/\sqrt 的行文本块内、
      // 纵向穿过该行（中心 ±12pt）且与该行重叠 ≥40% 候选面积 ⇒ 视为公式碎片排除。
      // 与 p36 Q5 配图（101×61pt 横向部分压过选项行 21%）和 p244 真小图（86×32pt 重叠 34%）区分。
      if (
        cw <= 80 &&
        ch <= 40 &&
        TWO_D_MATH_RE.test(sm) &&
        c.bbox[0] >= tx[0]! - 3 &&
        c.bbox[2] <= tx[2]! + 3 &&
        cy >= tx[1]! - 12 &&
        cy <= tx[3]! + 12 &&
        cov >= 0.4
      ) {
        hostMath = true;
        break;
      }
    }
    if (hostMath) continue;
    out.push(c);
  }
  return out;
}


export type MissingFigureClass = "figure" | "formula" | "decoration";

/**
 * B-124 余量三分类（只用于逐页核对排序，不改变候选是否入基线）：
 *   - `decoration`：页眉/页脚带内（marginTop/Bottom 再内缩 40/30pt）或小尺寸高密度方块（二维码/头像/图标）；
 *   - `formula`：与含二维公式（\frac/\sqrt/...）的文本块重叠 ≥20%，或小簇落在公式行内/紧邻（≤110×55pt）；
 *   - `figure`：其余更像真配图的候选（优先人工核对）。
 */
export function classifyMissingFigure(
  c: FigCluster,
  page: MissingFigurePage,
  opts: MissingFigureOpts = MISSING_FIGURE_DEFAULTS,
): MissingFigureClass {
  const [x0, y0, x1, y1] = c.bbox;
  const w = x1 - x0;
  const h = y1 - y0;
  if (y0 < opts.marginTopPt + 40 || y1 > page.height - opts.marginBottomPt - 30) return "decoration";
  if (w <= 70 && h <= 70 && c.inkDensity >= 0.25) return "decoration";
  const area = Math.max(1, w * h);
  const cy = (y0 + y1) / 2;
  for (const b of page.blocks ?? []) {
    if (b.kind !== "text" || !Array.isArray(b.bbox) || b.bbox.length < 4 || typeof b.text !== "string") continue;
    if (!TWO_D_MATH_RE.test(b.text)) continue;
    const [tx0, ty0, tx1, ty1] = b.bbox as number[];
    const ow = Math.max(0, Math.min(x1, tx1!) - Math.max(x0, tx0!));
    const oh = Math.max(0, Math.min(y1, ty1!) - Math.max(y0, ty0!));
    const cov = (ow * oh) / area;
    if (cov >= 0.2) return "formula";
    if (w <= 110 && h <= 55 && x0 >= tx0! - 4 && x1 <= tx1! + 4 && cy >= ty0! - 14 && cy <= ty1! + 14) return "formula";
  }
  return "figure";
}

/** 候选的稳定基线键：`p{页号}|{x0},{y0},{x1},{y1}`（pt 四舍五入到整数）。 */
export function missingFigureKey(pageIndex: number, bbox: number[]): string {
  return `p${pageIndex}|${Math.round(bbox[0] ?? 0)},${Math.round(bbox[1] ?? 0)},${Math.round(bbox[2] ?? 0)},${Math.round(bbox[3] ?? 0)}`;
}
