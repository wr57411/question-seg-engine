/**
 * scripts/option-middle.ts —— 选项组「中线像素判据」纯逻辑（T01）
 *
 * 用户反馈 fb-20261125T134859-uf4y 的算法（2026-12-10 明确）：
 *   取选项组自身宽度的中点（A 与 B 之间那条线），在它周围取一段像素。
 *   若这一段是空的 ⇒ 说明排版是「左边 A、右边 B，左边 C、右边 D」的左右分列；
 *   若有墨迹 ⇒ 真竖排，不动。
 *
 * 注意：这里的「中线」是**选项组自身宽度的中点**，不是页面分栏的中线。
 * 2026-12-10 实测：19页题2 真竖排中线墨迹率 10.235%，19页题3 2×2 为 0.000%。
 *
 * 判据与实现不同源（项目红线）：本模块只读灰度页图像素，不读 layout/bbox 的
 * ratio，也不改任何数据。纯函数、零运行时依赖。
 */

export interface GrayImageLike {
  width: number;
  height: number;
  /** 行优先灰度字节，长度 = width × height（0=黑，255=白） */
  data: Uint8Array;
}

export interface BBoxLike {
  /** PDF 点坐标系 */
  bbox: [number, number, number, number];
}

export interface InkRateResult {
  /** 墨迹率 = 暗像素数 / 总像素数，0~1 */
  rate: number;
  dark: number;
  total: number;
}

export type ColumnDecision = "cols4" | "cols2" | "keep";

/**
 * 4 列判据阈值（与 stages/option-columns.js 的 COLS4_RATIO 同源）。
 *
 * 用户 2026-12-10 补充：**ratio ≥ 5 的组一律先判 4 列，不受中线像素影响**。
 * 反例已实测：4 列组的中线也可能是空白（p9 i=8 ratio=6.97 墨迹率 0、p21 i=56 ratio=7.17 为 0、
 * p25 i=9 ratio=12.3 为 0）——只用像素会把它们全误拉成 2 列。
 */
export const COLS4_RATIO = 5.0;

/** 中线取样带半宽（pt）。T01 实测校准：±6pt 空组全为 0，有字组最低 0.066；±14pt 会混进 0.023 的边界值。 */
export const MIDLINE_BAND_PT = 6;
/** 墨迹率低于此值判「空」⇒ 左右分列。T01 实测：空组 0、有字组 ≥0.066，取 0.02 居中偏保守。 */
export const MIDLINE_INK_EMPTY = 0.02;
/** 二值化阈值，与 scripts/export-stages.ts 的 INK_THRESHOLD 同口径 */
export const MIDLINE_INK_THRESHOLD = 160;

/**
 * 计算选项组中线附近一段的墨迹率。
 *
 * @param image 灰度页图（如 renderGrayPages(150dpi) 的结果）
 * @param groupBBox 选项组整体 bbox（PDF 点），四个选项块 bbox 的并集
 * @param pageWidth / pageHeight PDF 页尺寸（点），用于 pt→px 换算
 * @param bandPt 中线两侧各取多少 pt（默认 MIDLINE_BAND_PT）
 * @returns 墨迹率统计
 */
export function inkRateAtMidline(
  image: GrayImageLike,
  groupBBox: readonly [number, number, number, number],
  pageWidth: number,
  pageHeight: number,
  bandPt: number = MIDLINE_BAND_PT,
): InkRateResult {
  const [x0, y0, x1, y1] = groupBBox;
  if (!(x1 > x0) || !(y1 > y0) || !(pageWidth > 0) || !(pageHeight > 0) || !(bandPt > 0)) {
    return { rate: 0, dark: 0, total: 0 };
  }
  const sx = image.width / pageWidth;
  const sy = image.height / pageHeight;
  // 组自身宽度的中点（A 与 B 之间），不是页面分栏中线
  const midX = ((x0 + x1) / 2) * sx;
  const halfBand = bandPt * sx;
  const px0 = Math.max(0, Math.floor(midX - halfBand));
  const px1 = Math.min(image.width, Math.ceil(midX + halfBand));
  const py0 = Math.max(0, Math.floor(y0 * sy));
  const py1 = Math.min(image.height, Math.ceil(y1 * sy));

  let dark = 0;
  let total = 0;
  for (let y = py0; y < py1; y++) {
    for (let x = px0; x < px1; x++) {
      total++;
      if (image.data[y * image.width + x]! < MIDLINE_INK_THRESHOLD) dark++;
    }
  }
  return { rate: total > 0 ? dark / total : 0, dark, total };
}

/**
 * 按「ratio 优先 + 中线像素」判列数（用户 2026-12-10 算法）：
 *
 * 1. `ratio ≥ 5` ⇒ **4 列**（一行四个），优先确认；因为 4 列的中线也空白，
 *    不能只靠像素把它降成 2 列；
 * 2. 否则看中线墨迹率：空 ⇒ **2 列**（左A右B、左C右D）；有字 ⇒ **保持竖排**。
 *
 * @param ratio 块宽 / (4 × 行间距)
 * @param rate 中线墨迹率（inkRateAtMidline 的结果）
 */
export function classifyOptionColumns(
  ratio: number,
  rate: number,
  emptyThreshold: number = MIDLINE_INK_EMPTY,
  cols4Ratio: number = COLS4_RATIO,
): ColumnDecision {
  if (ratio >= cols4Ratio) return "cols4";
  return rate < emptyThreshold ? "cols2" : "keep";
}

/**
 * 判定选项组是否「四行 x 相同、行距均匀」——与 stages/option-columns.js 的
 * detectOptionGroups 分组判据同源，但这里只取几何，不做 ratio 判断。
 */
export function isUniformOptionGroup(
  blocks: readonly BBoxLike[],
  xTolerance = 1,
  stepTolerance = 0.2,
): boolean {
  if (blocks.length !== 4) return false;
  const x0 = blocks[0]!.bbox[0];
  if (blocks.some((b) => Math.abs(b.bbox[0] - x0) > xTolerance)) return false;
  const steps = [1, 2, 3].map((k) => blocks[k]!.bbox[1] - blocks[k - 1]!.bbox[1]);
  if (steps.some((s) => s <= 0)) return false;
  const sorted = [...steps].sort((a, b) => a - b);
  const med = sorted[1]! + (sorted[2]! - sorted[1]!) / 2;
  return steps.every((s) => Math.abs(s - med) <= med * stepTolerance);
}
