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
 * 判据来源（2026-12-10，SPEC-20261210-OPTION-MIDDLE-INK T03）：导出期 T02 已按
 * 「选项组自身中线 ±6pt 像素墨迹率 + ratio≥5 先判 4 列」的两段式判据算好
 * `decision`（cols4|cols2|keep）并注入快照 `page.optionMiddle`。展示层只消费
 * 这份清单：`decision === "cols2"|"cols4"` 才还原，`keep`（真竖排）不动。
 * cols4 优先已由 T02 编码（ratio≥5 的组中线空白也判 cols4），展示层不再二次裁决。
 *
 * 旧快照（无 `optionMiddle`、或该字段/条目畸形）⇒ 回退本文件原有判据（向后兼容）：
 *   ratio = 块宽 / (4 × 行间距中位数)，ratio ≥ 5.0 ⇒ 只认 4 列。
 * ratio 分不出 2 列与真竖排（区间重叠，2026-11-26 定案），故回退路径绝不猜 2 列。
 *
 * 红线：**检测不改写** —— 只算「应该摆在哪」，数据与快照一个字不动。
 */

/** @typedef {{ i?: number, text?: string, bbox: number[] }} OCBlock */
/** @typedef {{ start: number, cols: 2 | 4, ratio: number, blocks: OCBlock[] }} OCGroup */
/** @typedef {{ page?: number, groupStart?: unknown, midX?: number, bbox?: number[], ratio?: number, rate?: number, hgap?: number, decision?: "cols4" | "cols2" | "keep" }} OCMiddleGroup */
/** @typedef {{ page?: number, groups?: OCMiddleGroup[] | unknown }} OCMiddlePage */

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
 * 「这一组是不是」共有的几何校验（清单对齐与旧 ratio 路径复用同一份）：
 * A/B/C/D 连续四行、x 相同（±1pt）、行距均匀（±20%）。
 * @param {OCBlock[]} g
 * @returns {boolean}
 */
function isUniformABCD(g) {
  if (!g.every((b, k) => startsWithLetter(b, k))) return false;
  // x 必须一致（这几个块是被同一个「块左缘」压出来的，差 >1pt 说明不是同组）
  const x0 = g[0].bbox[0];
  if (g.some((b) => Math.abs(b.bbox[0] - x0) > 1)) return false;
  const steps = [1, 2, 3].map((k) => g[k].bbox[1] - g[k - 1].bbox[1]);
  if (steps.some((s) => s <= 0)) return false;
  const stepMed = median(steps);
  return steps.every((s) => Math.abs(s - stepMed) <= stepMed * 0.2);
}

/**
 * 本组宽高比（旧快照回退判据用；清单路径只取展示值，不拿来裁决列数）：
 * 块宽 / (4 × 行间距中位数)。几何不合法 ⇒ null。
 * @param {OCBlock[]} g
 * @returns {number | null}
 */
function groupRatio(g) {
  const steps = [1, 2, 3].map((k) => g[k].bbox[1] - g[k - 1].bbox[1]);
  const width = g[0].bbox[2] - g[0].bbox[0];
  const blockH = 4 * median(steps); // 反推原始块高（4 行 × 行间距）
  if (!(width > 0) || !(blockH > 0)) return null;
  return width / blockH;
}

const MIDDLE_DECISIONS = new Set(["cols4", "cols2", "keep"]);

/**
 * 消费 T02 注入的每页判定清单 `p.optionMiddle`（{ page, groups: [{ groupStart, decision, ratio, … }] }）。
 * 返回 null ⇒ 清单缺失/畸形，调用方回退旧判据；返回数组（可为空）⇒ 清单有效、存在但无可还原组。
 * 不在清单里或 decision 未识别的组一律不还原，宁漏勿误。
 * 畸形清单的边界（Round 1 加固）：groups 非空却没有任何一条可识别 decision
 * （cols4/cols2/keep 任一，对象条目上）⇒ 视为畸形回退旧判据，而不是静默返回 []
 * 压制回退；合法的全 keep 仍返回 []。条目 `page`（1-based）与页面
 * `index`（0-based，见 scripts/export-stages.ts 的 StagePage）都为数字且不等
 * （page !== index + 1）⇒ 该条不是本页的，跳过（index 缺失则不拒绝）。
 * 同一 groupStart 重复出现时第一个通过校验的为准，后续重复跳过。
 * @param {OCBlock[]} blocks
 * @param {unknown} middle `p.optionMiddle`
 * @param {number} [pageIndex] 页面 0-based 下标（`p.index`），缺失则不做页码校验
 * @returns {OCGroup[] | null}
 */
function groupsFromMiddle(blocks, middle, pageIndex) {
  if (!middle || typeof middle !== "object") return null;
  const groups = /** @type {OCMiddlePage} */ (middle).groups;
  if (!Array.isArray(groups)) return null;
  const recognized = groups.some(
    (e) => !!e && typeof e === "object" && MIDDLE_DECISIONS.has(/** @type {OCMiddleGroup} */ (e).decision ?? ""),
  );
  if (groups.length > 0 && !recognized) return null;
  /** @type {OCGroup[]} */
  const out = [];
  /** @type {Set<number>} */
  const seenStarts = new Set();
  for (const entry of groups) {
    if (!entry || typeof entry !== "object") continue;
    const { groupStart: start, decision, page } = /** @type {OCMiddleGroup} */ (entry);
    // keep（真竖排）与无法识别的判定一律放过；groupStart 必须整数且在界内
    if (decision !== "cols2" && decision !== "cols4") continue;
    if (typeof start !== "number" || !Number.isInteger(start) || start < 0 || start + 3 >= blocks.length) continue;
    if (seenStarts.has(start)) continue;
    if (typeof page === "number" && typeof pageIndex === "number" && page !== pageIndex + 1) continue;
    const g = blocks.slice(start, start + 4);
    if (!isUniformABCD(g)) continue;
    const ratio = groupRatio(g);
    if (ratio === null) continue;
    seenStarts.add(start);
    out.push({
      start,
      cols: decision === "cols4" ? 4 : 2,
      ratio: Math.round(ratio * 100) / 100,
      blocks: g,
    });
  }
  return out;
}

/**
 * 找出本页可还原的「选项组被压成一列」组。
 * 优先吃每页清单 `p.optionMiddle`（T02 像素中线两段式判定）：decision 为
 * cols2/cols4 才返回组、keep 跳过；清单缺失/畸形时回退 ratio≥5 只认 4 列（旧快照兼容）。
 * @param {{ width: number, height: number, index?: number, blocks?: OCBlock[], optionMiddle?: unknown }} p
 * @returns {OCGroup[]}
 */
export function detectOptionGroups(p) {
  const blocks = p.blocks ?? [];
  const fromMiddle = groupsFromMiddle(blocks, p.optionMiddle, p.index);
  if (fromMiddle !== null) return fromMiddle;

  /** @type {OCGroup[]} */
  const out = [];
  for (let i = 0; i + 3 < blocks.length; i++) {
    const g = blocks.slice(i, i + 4);
    if (!isUniformABCD(g)) continue;
    const ratio = groupRatio(g);
    if (ratio === null) continue;
    // 无清单时 2 列与真竖排不可分（见头注释），只能按原判据只认 4 列
    if (ratio < COLS4_RATIO) continue;
    out.push({ start: i, cols: 4, ratio: Math.round(ratio * 100) / 100, blocks: g });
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
    // 行距用首组相对步长（块1.y − 块0.y），锚定第一行，不能拿「块1.y − 当前行 y」：
    // cols2 的 C/D 行当前 y = C.y，块1.y − C.y 为负，会被钳成 1 ⇒ rowH 掉回墨迹高，
    // C/D 的分式被裁成空白条。cols4 时当前行 y 即首块 y，结果与旧式等价。
    const firstY = group.blocks[0]?.bbox[1] ?? y;
    const step = Math.max(1, (group.blocks[1]?.bbox[1] ?? firstY + h) - firstY);
    const rowH = Math.max(h, step * 2);
    return { i: group.start + k, bbox: [x, y, Math.max(x + 1, x + slotW - gap), y + rowH] };
  });
}
