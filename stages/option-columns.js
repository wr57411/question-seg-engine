// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。
/**
 * stages/option-columns.js —— 「选项组被压成一列」的识别与列布局还原（纯逻辑，不改数据）
 *
 * 背景（2026-11-25 用户反馈 fb-20261125T134859-uf4y）：原卷是 2×2（A/B 同行、C/D 同行）
 * 或一行四列的选项，被 OXR 当一个文本块读回、只给整块 bbox；下游 oxr-convert 按「块内每行
 * 都竖排」拆成四个独立块 —— 四行 x 全取块左缘 ⇒ 成品里四个选项叠在左列、公式互相压住。
 *
 * 为什么能从 stages.json 反推出原始块高：
 *   oxr-convert 拆行时 `lineH = 块高 / 行数`，且这些块恰好 4 行 ⇒ **块高 = 4 × 行间距**。
 *   实测校验（四样本全部吻合）：9页题7 218.8/(4×7.8)=7.02（4列）、19页题1 177.7/(4×9.9)=4.49、
 *   19页题3 185.7/(4×17.2)=2.70、21页题1 198.2/(4×18.3)=2.71（均 2列）。
 *
 * 判据取「宁漏勿误」，**只还原 4 列（一行四个）**：
 *   ratio = 块宽 / (4 × 行间距)
 *   ratio ≥ 5.0  ⇒ 4 列（一行四个）
 *   ratio < 5.0  ⇒ 不动
 *
 * **2 列不做**（用户 2026-11-26 定案「两列的撤回，两列的就不区分了」）：
 * 2×2 与真竖排在 bbox 上不可分 —— 实测真竖排 19页题2 = 2.09、2列 19页题3 = 2.70，
 * 区间重叠，任何 2 列阈值都会把一部分真竖排拉横（把对的改错）。故一律保持原样。
 *
 * 红线：**检测不改写** —— 只算「应该摆在哪」，数据与快照一个字不动。
 */

/** @typedef {{ i?: number, text?: string, bbox: number[] }} OCBlock */
/** @typedef {{ start: number, cols: 4, ratio: number, blocks: OCBlock[] }} OCGroup */

/** 4列阈值：宽高比 ≥ 此值判一行四个 */
export const COLS4_RATIO = 5.0;

const LETTERS = ["A", "B", "C", "D"];

/** @param {OCBlock} b @param {number} k @returns {boolean} */
function startsWithLetter(b, k) {
  return String(b.text ?? "").trim().startsWith(`${LETTERS[k]}.`);
}

/** @param {number[]} a @returns {number} 中位数（越小越稳，避免单行异常带偏） */
function median(a) {
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

/**
 * 「这一栏」的左右边界：用同页其它块（题干/正文行框）的 x 推断，而不是写死。
 * 用户 2026-11-26 的算法：右栏题目的左缘当中线、左栏题目的左缘当左边界。
 * @param {{ width: number, blocks?: OCBlock[] }} p
 * @returns {{ leftEdge: number, midEdge: number, rightEdge: number }}
 */
export function columnBounds(p) {
  const blocks = (p.blocks ?? []).filter((b) => Array.isArray(b.bbox) && b.bbox.length >= 4);
  const pageW = p.width || 596;
  const xs = blocks.map((b) => b.bbox[0]).filter((x) => Number.isFinite(x));
  const rights = blocks.map((b) => b.bbox[2]).filter((x) => Number.isFinite(x));
  const lefts = xs.filter((x) => x < pageW * 0.5);
  const rightsStart = xs.filter((x) => x >= pageW * 0.5);
  return {
    leftEdge: lefts.length ? Math.min(...lefts) : 0,
    midEdge: rightsStart.length ? Math.min(...rightsStart) : pageW / 2,
    rightEdge: rights.length ? Math.max(...rights) : pageW,
  };
}

/**
 * 找出本页「A/B/C/D 连续四行、x 相同、行距均匀」的选项组，并按宽高比判列数。
 * @param {{ width: number, height: number, blocks?: OCBlock[] }} p
 * @returns {OCGroup[]}
 */
export function detectOptionGroups(p) {
  const blocks = p.blocks ?? [];
  /** @type {OCGroup[]} */
  const out = [];
  for (let i = 0; i + 3 < blocks.length; i++) {
    const g = blocks.slice(i, i + 4);
    if (!g.every((b, k) => startsWithLetter(b, k))) continue;

    // x 必须一致（这几个块是被同一个「块左缘」压出来的，差 >1pt 说明不是同组）
    const x0 = g[0].bbox[0];
    if (g.some((b) => Math.abs(b.bbox[0] - x0) > 1)) continue;

    const steps = [1, 2, 3].map((k) => g[k].bbox[1] - g[k - 1].bbox[1]);
    if (steps.some((s) => s <= 0)) continue;
    const stepMed = median(steps);
    // 行距必须均匀（±20%）：真排版的四行可能间距不等，那种不碰
    if (steps.some((s) => Math.abs(s - stepMed) > stepMed * 0.2)) continue;

    const width = g[0].bbox[2] - g[0].bbox[0];
    const blockH = 4 * stepMed; // 反推原始块高
    if (!(width > 0) || !(blockH > 0)) continue;
    const ratio = width / blockH;

    // 只认 4 列；2 列与真竖排不可分，一律不动（见头注释）。
    if (ratio < COLS4_RATIO) continue;
    /** @type {4} */
    const cols = 4;

    out.push({ start: i, cols, ratio: Math.round(ratio * 100) / 100, blocks: g });
  }
  return out;
}

/**
 * 算一组选项「重排后」每块的 bbox（pt，同快照坐标系）。
 * 2 列：A/C 左列、B/D 右列，A/B 同行、C/D 同行；4 列：四个同一行。
 * @param {OCGroup} group
 * @param {{ leftEdge: number, midEdge: number, rightEdge: number }} bounds
 * @param {number} pageW 页宽（pt）
 * @returns {Array<{ i: number, bbox: number[] }>} 按 A/B/C/D 顺序；i 为 blocks 下标
 */
export function layoutOptionGroup(group, bounds, pageW) {
  const first = group.blocks[0];
  const inRightColumn = first.bbox[0] >= bounds.midEdge;
  const colStart = inRightColumn ? bounds.midEdge : bounds.leftEdge;
  const colEnd = inRightColumn ? bounds.rightEdge : bounds.midEdge;
  const span = Math.max(colEnd - colStart, 1);
  const slotW = span / group.cols;
  const gap = 2; // 相邻选项留一点缝，避免贴死

  return group.blocks.map((b, k) => {
    const row = Math.floor(k / group.cols);
    const col = k % group.cols;
    const x = colStart + col * slotW;
    // 同一行的 y 取该行第一个原块的 y（A/B 本就是同一行，C/D 同理）
    const rowAnchor = group.blocks[row * group.cols] ?? b;
    const y = rowAnchor.bbox[1];
    const h = Math.max(1, b.bbox[3] - b.bbox[1]);
    // 高度按**行距**给足，不能用单行墨迹高：选项常含分式（.frac 上下两行），
    // 墨迹高只有 5.4pt 而分式要 ~2 倍行距，沿用会溢出被裁成空白条（2026-11-26 实测踩到）。
    const step = Math.max(1, (group.blocks[1]?.bbox[1] ?? y + h) - y);
    const rowH = Math.max(h, step * 2);
    return { i: group.start + k, bbox: [x, y, Math.max(x + 1, x + slotW - gap), y + rowH] };
  });
}
