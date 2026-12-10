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

/* ── T02 共享导出：主链 / OXR profile 两个导出器共用同一份判定清单逻辑 ─────────
 * 判据本体仍是本文件上面的 `classifyOptionColumns` / 常量，下面只把「几何分组 +
 * ratio + 给定 rate → decision」和「灰度页 → 全卷汇总」封成可复用纯函数。
 * 两个 export-stages 都必须 import 这里，禁止各自复制业务规则。
 */

/** 判定清单里的 bbox（PDF pt） */
export type OptionBBox = [number, number, number, number];

export interface OptionMiddleGroup {
  /** 1-based 人类页码（第19页 = 19） */
  page: number;
  /** 该组 A 块在页内 blocks 中的下标 */
  groupStart: number;
  /** 组自身宽度中点（PDF pt） */
  midX: number;
  bbox: OptionBBox;
  /** 块宽 / (4 × 行间距中位数) */
  ratio: number;
  rate: number;
  decision: ColumnDecision;
}

export interface OptionMiddlePage {
  page: number;
  groups: OptionMiddleGroup[];
  error?: string;
}

export interface OptionMiddleSummary {
  dpi: number;
  bandPt: number;
  inkEmpty: number;
  cols4Ratio: number;
  pages: OptionMiddlePage[];
  error?: string;
}

/** 导出器页的最小结构（结构性类型，避免本纯逻辑模块依赖 StagePage/SRC） */
export interface OptionMiddlePageInput {
  index: number;
  width: number;
  height: number;
  blocks: readonly { text?: string; bbox: readonly [number, number, number, number] }[];
}

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

function startsWithOptionLetter(text: string | undefined, k: number): boolean {
  return String(text ?? "").trim().startsWith(`${OPTION_LETTERS[k]}.`);
}

function medianStepOf3(steps: readonly number[]): number {
  return [...steps].sort((a, b) => a - b)[1]!;
}

function roundTo(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * 纯函数：页块 → 该页判定清单。几何分组 + ratio + 注入 rate → decision。
 * `rateAt` 可注入固定 rate，测试无需 pdftoppm / 原卷 PDF。
 *
 * 几何判据与 stages/option-columns.js 的 detectOptionGroups 同源：
 * A/B/C/D 连续四行、x 相同（±1pt）、行距均匀（±20%）；但这里不按 ratio 过滤
 * （ratio 只参与最终两段式判定，且 ratio≥5 先判 4 列）。
 */
export function collectOptionMiddleGroups(
  page: OptionMiddlePageInput,
  rateAt: (bbox: OptionBBox) => number,
): OptionMiddlePage {
  const groups: OptionMiddleGroup[] = [];
  const blocks = page.blocks ?? [];
  for (let i = 0; i + 3 < blocks.length; i++) {
    const g = [blocks[i]!, blocks[i + 1]!, blocks[i + 2]!, blocks[i + 3]!];
    if (!g.every((b, k) => startsWithOptionLetter(b.text, k))) continue;

    const firstX = g[0]!.bbox[0];
    if (g.some((b) => Math.abs(b.bbox[0] - firstX) > 1)) continue;

    const steps = [1, 2, 3].map((k) => g[k]!.bbox[1] - g[k - 1]!.bbox[1]);
    if (steps.some((s) => !(s > 0))) continue;
    const stepMed = medianStepOf3(steps);
    if (steps.some((s) => Math.abs(s - stepMed) > stepMed * 0.2)) continue;

    const x0 = Math.min(...g.map((b) => b.bbox[0]));
    const y0 = Math.min(...g.map((b) => b.bbox[1]));
    const x1 = Math.max(...g.map((b) => b.bbox[2]));
    const y1 = Math.max(...g.map((b) => b.bbox[3]));
    const width = x1 - x0;
    if (!(width > 0)) continue;

    const ratio = width / (4 * stepMed);
    const bbox: OptionBBox = [x0, y0, x1, y1];
    const rate = rateAt(bbox);
    groups.push({
      page: page.index + 1,
      groupStart: i,
      midX: roundTo((x0 + x1) / 2, 2),
      bbox: bbox.map((v) => roundTo(v, 2)) as OptionBBox,
      ratio: roundTo(ratio, 2),
      rate: roundTo(rate, 6),
      decision: classifyOptionColumns(ratio, rate),
    });
  }
  return { page: page.index + 1, groups };
}

/** 灰度页 → 全卷判定汇总；页数/尺寸不符视为非 ENOENT 异常，由导出器记错并 fail（G1）。 */
export function computeOptionMiddleSummary(
  pages: readonly OptionMiddlePageInput[],
  images: readonly GrayImageLike[],
  dpi: number,
): OptionMiddleSummary {
  if (images.length !== pages.length) {
    throw new Error(`选项中线判定：灰度页数 ${images.length} 与快照页数 ${pages.length} 不符`);
  }
  return {
    dpi,
    bandPt: MIDLINE_BAND_PT,
    inkEmpty: MIDLINE_INK_EMPTY,
    cols4Ratio: COLS4_RATIO,
    pages: pages.map((p, i) => {
      const img = images[i];
      if (!img || !(img.width > 0) || !(img.height > 0)) {
        throw new Error(`选项中线判定：第 ${p.index + 1} 页灰度图缺失或尺寸非法`);
      }
      return collectOptionMiddleGroups(p, (bbox) =>
        inkRateAtMidline(img, bbox, p.width, p.height, MIDLINE_BAND_PT).rate,
      );
    }),
  };
}
