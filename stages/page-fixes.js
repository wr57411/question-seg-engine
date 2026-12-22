/**
 * page-fixes.js —— 成品页保真「四个小修」的纯函数判据（无 DOM，展示层专用）。
 *
 * 对应体检报告 #2/#5/#6（docs/dev/bgx/reports/20261221T221120+0800-REPORT-成品页保真体检与行级坐标方案验证.md）：
 *  1. 填空横线：同一横线常被 OXR 识成上下错开的两块 `\_\_\_…`（p269 块 5/6、7/8、9/10），
 *     正文块里又另带一个 ` ___ `；计划：空白块被「带内联横线的正文块」覆盖则丢弃，
 *     否则上下叠块合并成一条横线（`planBlankFixes`）。
 *  2. 提示条归 discarded：页顶「刷提分 / 计划用时【 】分钟 · 答案 D143 / 必刷知识 T3…」
 *     是版式标签不是题目内容（`isChromeBanner`），展示层跳过（不改数据，免重导）。
 *  3. 行首标点悬挂：OXR 把行尾标点切到了下一行开头（p211 块 24「、电感对…」、块 39「，而…」），
 *     把该标点挂到上一行行尾（`lineStartPunctFix`，只影响显示）。
 *
 * 长句不放大守卫在 font-metrics.js（`LONG_LINE_GUARD_*`，与字号口径同源）。
 */
import { hasInlineBlank, isBlankOnlyText } from "./latex-display.js";

/**
 * @typedef {{ i: number, kind?: string, text?: string, bbox: number[], __hangPunct?: string }} FixBlock
 * @typedef {{ drop: Set<number>, rule: Map<number, number[]> }} BlankFixPlan
 */

/** @param {number[]} a @param {number[]} b */
function xOverlap(a, b) {
  return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
}
/** @param {number[]} a @param {number[]} b */
function yOverlap(a, b) {
  return Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
}

/**
 * 填空横线块的计划：
 * - `drop`：不渲染的空白块（被带内联横线的正文块覆盖；或被同组叠块合并掉的下块）；
 * - `rule`：保留的空白块下标 → 合并后的 bbox（上下叠块取并集，按一条横线画）。
 * @param {FixBlock[]} blocks
 * @returns {BlankFixPlan}
 */
export function planBlankFixes(blocks) {
  /** @type {Set<number>} */
  const drop = new Set();
  /** @type {Map<number, number[]>} */
  const rule = new Map();
  const list = (blocks ?? []).filter((b) => b && b.kind === "text" && Array.isArray(b.bbox) && isBlankOnlyText(b.text ?? ""));
  if (!list.length) return { drop, rule };
  const parents = (blocks ?? []).filter(
    (b) => b && b.kind === "text" && Array.isArray(b.bbox) && !isBlankOnlyText(b.text ?? "") && hasInlineBlank(b.text ?? ""),
  );
  const rest = [];
  for (const b of list) {
    const bw = b.bbox[2] - b.bbox[0];
    const bh = b.bbox[3] - b.bbox[1];
    // 已被正文块内联横线覆盖：删掉独立块，否则同一条横线画两遍/叠成锯齿
    const covered = parents.some((t) => {
      const ox = xOverlap(t.bbox, b.bbox);
      const oy = yOverlap(t.bbox, b.bbox);
      const cy = (b.bbox[1] + b.bbox[3]) / 2;
      return ox >= 0.5 * bw && (oy >= 0.5 * bh || (cy >= t.bbox[1] - 2 && cy <= t.bbox[3] + 2));
    });
    if (covered) drop.add(b.i);
    else rest.push(b);
  }
  // 上下叠块合并（同一横线被切成两条：y 差 ~2.7pt）
  rest.sort((a, b) => a.bbox[1] - b.bbox[1] || a.bbox[0] - b.bbox[0]);
  /** @type {{ head: FixBlock, bbox: number[], items: FixBlock[] }[]} */
  const groups = [];
  for (const b of rest) {
    let hit = null;
    for (const g of groups) {
      const bw = b.bbox[2] - b.bbox[0];
      const gw = g.bbox[2] - g.bbox[0];
      const ox = xOverlap(g.bbox, b.bbox);
      if (ox < 0.5 * Math.min(bw, gw)) continue;
      const gap = Math.max(b.bbox[1] - g.bbox[3], 0);
      if (gap <= 8) {
        hit = g;
        break;
      }
    }
    if (hit) {
      hit.items.push(b);
      hit.bbox = [
        Math.min(hit.bbox[0], b.bbox[0]),
        Math.min(hit.bbox[1], b.bbox[1]),
        Math.max(hit.bbox[2], b.bbox[2]),
        Math.max(hit.bbox[3], b.bbox[3]),
      ];
      drop.add(b.i);
    } else {
      groups.push({ head: b, bbox: [...b.bbox], items: [b] });
    }
  }
  for (const g of groups) if (g.items.length > 1) rule.set(g.head.i, g.bbox);
  return { drop, rule };
}

/** 页顶提示条/版式标签（不是题目内容）的判据。
 *
 * 实测（全库页顶 10% 区域扫描）：命中「计划用时 / 建议用时 / 必刷知识|模型|考点|方法 /
 * 答案 D143 / 刷提分|易错|难关|基础|真题 / 2026 版图例 `1 刷基础`」共 ~550 块。
 * 风险控制：只在页顶区域（bbox.top < 10% 页高）、只认文本块、块高 ≤ 26pt（横幅条），
 * 且**排除题号开头**（`1.`/`(1)`/`A.`）的块，避免误伤正文。 */
const BANNER_PATTERNS = [
  /计划用时|建议用时\s*[:：]/,
  /必刷(?:知识|模型|考点|方法)/,
  /答案\s*[A-Z]?\s*\d{1,4}/,
  /^[\s☑☐□✓✔]*(?:刷(?:提分|易错|难关|基础|真题|综合|速提|关版?|速度?)|[1-8]\s*刷(?:基础|提分|难关|易错|实验|情境|真题|综合))[\s☑☐□✓✔]*$/,
  /^(?:\d\s*刷[^\s]{1,4}\s*)+$/,
];
const QUESTION_START = /^\s*(?:\d+\s*[.．、]|[（(]\s*\d+\s*[)）]|[A-D]\s*[.．、])/;

/**
 * @param {FixBlock} b
 * @param {number} pageHeight
 * @returns {boolean}
 */
export function isChromeBanner(b, pageHeight) {
  if (!b || b.kind !== "text" || !b.text || !Array.isArray(b.bbox)) return false;
  const h = b.bbox[3] - b.bbox[1];
  if (!(pageHeight > 0) || b.bbox[1] > pageHeight * 0.1 || h > 26) return false;
  const t = String(b.text).trim();
  if (!t || QUESTION_START.test(t)) return false;
  return BANNER_PATTERNS.some((re) => re.test(t));
}

/** 行首标点集合：句读/右括号/右引号等（原卷不会出现在行首的收尾标点）。 */
const LINE_START_PUNCT = /^([\s\u2003\u3000]*)([、。，；：？！）】》」』”’…,.;:?!)\]}]+)/;

/**
 * 本块是否「上一行的续行」：同栏（横向重叠 ≥ 0.5 × 较窄块宽）、列左缘对齐（|Δx0| ≤ 15pt）、
 * 紧接在上一块下方（间隙 ≤ max(8, 1.6 × 行高)）。返回最近的上一块，找不到返回 null。
 * @param {FixBlock} b
 * @param {FixBlock[]} blocks
 * @returns {FixBlock | null}
 */
export function findPrevLine(b, blocks) {
  if (!b || !Array.isArray(b.bbox)) return null;
  const [x0, y0, x1] = b.bbox;
  const bw = x1 - x0;
  const lh = Math.min(b.bbox[3] - b.bbox[1], 16) || 12;
  const maxGap = Math.max(8, 1.6 * lh);
  let best = null;
  let bestGap = Infinity;
  for (const a of blocks ?? []) {
    if (!a || a === b || a.i === b.i || a.kind !== "text" || !a.text || !Array.isArray(a.bbox)) continue;
    if (isBlankOnlyText(a.text)) continue;
    if (a.bbox[1] >= y0) continue;
    const gap = y0 - a.bbox[3];
    if (gap < -3 || gap > maxGap) continue;
    const aw = a.bbox[2] - a.bbox[0];
    if (xOverlap(a.bbox, b.bbox) < 0.5 * Math.min(bw, aw)) continue;
    if (Math.abs(a.bbox[0] - x0) > 15) continue;
    const g = Math.max(0, gap);
    if (g < bestGap) {
      bestGap = g;
      best = a;
    }
  }
  return best;
}

/**
 * 行首标点悬挂（展示层修正，不改数据）：
 * - `strip`：本块开头需要摘掉的标点（摘掉后挂到上一行行尾）；空串/无标点/摘后无正文时为 undefined；
 * - `hang`：紧随本块之后的行首标点串（渲染时绝对定位在本块 100% 处）。
 * @param {FixBlock} b
 * @param {FixBlock[]} blocks
 * @returns {{ strip?: string, hang?: string }}
 */
export function lineStartPunctFix(b, blocks) {
  /** @type {{ strip?: string, hang?: string }} */
  const out = {};
  if (!b || b.kind !== "text" || !b.text || !Array.isArray(b.bbox)) return out;
  if (isBlankOnlyText(b.text)) return out;
  const m = LINE_START_PUNCT.exec(b.text);
  if (m && m[2]) {
    const rest = b.text.slice(m[0].length);
    if (rest.trim().length > 0 && findPrevLine(b, blocks)) out.strip = rest;
  }
  let hang = "";
  for (const c of blocks ?? []) {
    if (!c || c === b || c.i === b.i || c.kind !== "text" || !c.text || !Array.isArray(c.bbox)) continue;
    if (isBlankOnlyText(c.text)) continue;
    const cm = LINE_START_PUNCT.exec(c.text);
    if (!cm || !cm[2]) continue;
    if (c.text.slice(cm[0].length).trim().length === 0) continue;
    const prev = findPrevLine(c, blocks);
    if (prev && prev.i === b.i) hang += cm[2];
  }
  if (hang) out.hang = hang;
  return out;
}

/**
 * 被 OXR 拉平成「行内以 ` | ` 分隔单元格」的数据表（成品页保真 #4）：
 * 原卷是带框网格，快照里变成若干普通文本块（如 物理_教材基础练 p38 (10)：`$F/N$ | 0.89 | …`）。
 * 规划：把同栏、紧邻、列数一致的连续行合成一个网格（`tables`：首行下标 → 行×单元格 + 并集 bbox），
 * 其余行进 `drop`（内容已进网格，不丢）。
 *
 * 严格条件（宁可漏认，不可把正文里的竖线当表格）：
 * - 每行按竖线（两侧空白可省）切分后 ≥3 格（至少 2 个分隔符）；
 * - 行首/行尾不能是 `|`（排除续行碎片）；
 * - 相邻行同栏（横向重叠 ≥60%）、列左缘差 ≤ 15pt、竖向间隙 ≤ 1.6×行高；列数完全相同；≥2 行成表。
 * @param {FixBlock[]} blocks
 * @returns {{ drop: Set<number>, tables: Map<number, { rows: string[][], bbox: number[] }> }}
 */
export function planPipeTables(blocks) {
  /** @type {Set<number>} */
  const drop = new Set();
  /** @type {Map<number, { rows: string[][], bbox: number[] }>} */
  const tables = new Map();
  /** @type {{ b: FixBlock, cells: string[] }[]} */
  const cand = [];
  for (const b of blocks ?? []) {
    if (!b || b.kind !== "text" || typeof b.text !== "string" || !Array.isArray(b.bbox)) continue;
    const t = b.text.trim();
    if (!t.includes("|") || t.startsWith("|") || t.endsWith("|")) continue;
    const cells = t.split(/\s*\|\s*/).map((x) => x.trim());
    if (cells.length < 3) continue;
    cand.push({ b, cells });
  }
  cand.sort((a, b) => a.b.bbox[1] - b.b.bbox[1] || a.b.bbox[0] - b.b.bbox[0]);
  /** @type {{ head: FixBlock, cells: string[], rows: string[][], bbox: number[], lastBbox: number[] }[]} */
  const groups = [];
  for (const c of cand) {
    const [x0, y0, x1] = c.b.bbox;
    let g = null;
    for (const gr of groups) {
      if (gr.cells.length !== c.cells.length) continue;
      const last = gr.rows.length ? gr.rows[gr.rows.length - 1] : null;
      if (!last) continue;
      const lastBbox = gr.lastBbox;
      const gap = y0 - lastBbox[3];
      if (gap < -2 || gap > 1.6 * Math.max(10, lastBbox[3] - lastBbox[1], c.b.bbox[3] - c.b.bbox[1])) continue;
      const ox = xOverlap(gr.bbox, c.b.bbox);
      const minW = Math.min(gr.bbox[2] - gr.bbox[0], x1 - x0);
      if (ox < 0.6 * minW) continue;
      if (Math.abs(gr.bbox[0] - x0) > 15) continue;
      g = gr;
      break;
    }
    if (g) {
      g.rows.push(c.cells);
      g.lastBbox = c.b.bbox;
      g.bbox = [Math.min(g.bbox[0], x0), Math.min(g.bbox[1], y0), Math.max(g.bbox[2], x1), Math.max(g.bbox[3], c.b.bbox[3])];
      drop.add(c.b.i);
    } else {
      groups.push({ head: c.b, cells: c.cells, rows: [c.cells], bbox: [...c.b.bbox], lastBbox: c.b.bbox });
    }
  }
  for (const g of groups) if (g.rows.length >= 2) tables.set(g.head.i, { rows: g.rows, bbox: g.bbox });
  // 只有一行成不了表：把它可能 drop 的（不会有，因为单行不进组）——无需回滚
  return { drop, tables };
}