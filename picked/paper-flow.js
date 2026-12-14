// @ts-check
/**
 * picked/paper-flow.js — A4 流式纸面的**纯逻辑**（无 DOM，可被 tsc 检查）。
 *
 * 用户 2026-12-14 确认的 UI 方案：组卷预览不是「卡片列表」，是一张 A4 练习册纸。
 * 本模块只管两件事，不碰渲染：
 *   1. `flowBlocks(snap, questionId)`：从快照取本题全部块（跨页片段按页序拼），
 *      统一成流块序列（文本/公式/图/表），高度按栏宽 245pt 折算；
 *   2. `paginate(items)`：把题目按阅读顺序排进 A4 双栏（左→右→下一页），
 *      单题超一栏时在**块边界**续栏并标 `continuedFrom`，不切断行。
 *
 * 解耦红线：不 import src/，不 import stages/reconstruct.js（那是绝对定位纸面），
 * 不碰 DOM。展示层 picked.js 消费本模块的输出，用统一字号/行距重排。
 */

/** @typedef {{ kind: "text" | "image" | "table" | "formula", text?: string, img?: string, crop?: string, html?: string, heightPt: number }} FlowBlock */
/** @typedef {{ questionId: string, blocks: FlowBlock[], heightPt: number, continuedFrom?: string }} FlowSegment */
/** @typedef {{ pageNo: number, left: FlowSegment[], right: FlowSegment[] }} FlowPage */
/** @typedef {{ pages: FlowPage[] }} FlowResult */

/** A4 版式常量（pt；实测快照页宽 596pt ≈ A4 210mm） */
export const A4 = Object.freeze({
  widthPt: 596,
  heightPt: 842,
  marginX: 45,
  marginY: 42,
  columnWidth: 245,
  columnGap: 16,
  questionGap: 10,
  bodyPt: 10.5,
  lineHeight: 1.4,
});

/** @returns {number} 单栏可用高（pt） */
export function columnHeightPt() {
  return A4.heightPt - 2 * A4.marginY;
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRec = (v) => !!v && typeof v === "object" && !Array.isArray(v);
/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === "string" ? v : "");

/**
 * 文本块高度：按栏宽与字号估每行字数（中文按 1em、ASCII 按 0.5em），
 * 行数 × 行高。只用于分页决策，真实排版由 DOM 决定（误差不影响内容完整）。
 * @param {string} text
 * @returns {number}
 */
function textHeightPt(text) {
  const plain = text.replace(/\$[^$]*\$/g, "$$$$").trim();
  if (!plain) return A4.bodyPt * A4.lineHeight;
  let em = 0;
  for (const ch of plain) em += /[\u0000-\u00ff]/.test(ch) ? 0.5 : 1;
  // 每行字数估上界要保守：浏览器里中文 1em、ASCII 约 0.55em，且公式片段
  // （$...$）经 prettifyLatex 后会变成更宽的 HTML（分式/根号占两行高）。
  // 实测 15 行题干按 23 字/行估 220pt，DOM 实际 558pt ⇒ 用 0.72 的等效宽度
  // 并给公式块额外 1.8× 余量，宁可早续栏，也不让内容撑破 A4 纸。
  const perLine = Math.max(8, (A4.columnWidth / A4.bodyPt) * 0.66);
  const lines = Math.max(1, Math.ceil(em / perLine));
  const latexLines = (plain.match(/\$[^$]+\$/g) ?? []).length;
  return lines * A4.bodyPt * A4.lineHeight + latexLines * A4.bodyPt * A4.lineHeight * 0.8;
}

/**
 * 从 stages.json 快照取一道题的全部块（跨页片段按页序拼），转成流块。
 * 只消费 `pages[].questions[].blocks` 页内下标 + `pages[].blocks[]`，不改数据。
 * @param {unknown} snap
 * @param {string} questionId
 * @returns {FlowBlock[]}
 */
export function flowBlocks(snap, questionId) {
  if (!isRec(snap) || !Array.isArray(snap.pages) || !questionId) return [];
  /** @type {FlowBlock[]} */
  const out = [];
  for (const page of snap.pages) {
    if (!isRec(page) || !Array.isArray(page.questions) || !Array.isArray(page.blocks)) continue;
    for (const q of page.questions) {
      if (!isRec(q) || str(q.id) !== questionId) continue;
      // 不再按 pageIndex:id 去重：同一页若真有该题两段（startsHere:false 的续段
      // 语义预留），去重会静默丢块。宁可重复显示也不静默丢——这是项目红线。
      const idxs = Array.isArray(q.blocks) ? q.blocks.filter((n) => typeof n === "number" && Number.isInteger(n)) : [];
      for (const i of idxs) {
        const b = /** @type {Record<string, unknown> | undefined} */ (page.blocks[i]);
        if (!isRec(b)) continue;
        const kind = str(b.kind) || "text";
        /** @type {FlowBlock} */
        const fb = { kind: /** @type {FlowBlock["kind"]} */ (["image", "table", "formula"].includes(kind) ? kind : "text"), heightPt: 0 };
        const bb = Array.isArray(b.bbox) && b.bbox.length >= 4 ? b.bbox : null;
        if (fb.kind === "image") {
          fb.img = str(b.img) || str(b.crop);
          const w = bb ? Math.max(1, Number(bb[2]) - Number(bb[0])) : A4.columnWidth;
          const h = bb ? Math.max(1, Number(bb[3]) - Number(bb[1])) : 60;
          // 图按原比例放缩到栏宽内（只缩小不放大，与已确认契约一致）。
          // 实测评判：CSS 的 .pf-img 是 max-width:100% 且保持原宽高比，而快照 bbox
          // 的图框常只包住墨迹、不含图注/留白；DOM 实际高度普遍比 bbox 换算高
          // 1.3–1.5×。乘 1.4 上界，宁可早续栏，也不让图把 A4 纸撑破。
          const scale = Math.min(1, A4.columnWidth / w);
          fb.heightPt = Math.max(20, h * scale * 1.4 + A4.bodyPt * A4.lineHeight);
        } else if (fb.kind === "table") {
          fb.html = str(b.html);
          fb.crop = str(b.crop);
          fb.heightPt = textHeightPt(str(b.text) || "[表格]");
        } else {
          fb.text = str(b.text);
          // 原题号随块文本上纸会与新题号双重编号（如块首 "1. [北京…]" 与卷面 "1."）。
          // 只在本题首块剥行首题号——后续行是续行，不含题号；剥掉不改数据，仅显示。
          if (out.length === 0) fb.text = fb.text.replace(/^\s*\d+\s*[.．、]\s*/, "");
          fb.heightPt = textHeightPt(fb.text);
        }
        out.push(fb);
      }
    }
  }
  return out;
}

/**
 * 把一道题的块按栏容量切成若干段（块边界切，绝不切块）。
 * @param {string} questionId
 * @param {FlowBlock[]} blocks
 * @returns {FlowSegment[]}
 */
function splitQuestion(questionId, blocks) {
  const cap = columnHeightPt();
  /** @type {FlowSegment[]} */
  const segs = [];
  let cur = /** @type {FlowBlock[]} */ ([]);
  let curH = 0;
  const flush = () => {
    if (!cur.length) return;
    const seg = /** @type {FlowSegment} */ ({ questionId, blocks: cur, heightPt: curH });
    if (segs.length) seg.continuedFrom = questionId;
    segs.push(seg);
    cur = [];
    curH = 0;
  };
  for (const b of blocks) {
    const bh = Number.isFinite(b.heightPt) && b.heightPt > 0 ? b.heightPt : A4.bodyPt * A4.lineHeight;
    if (cur.length && curH + bh > cap) flush();
    cur.push(b);
    curH += bh;
  }
  flush();
  if (!segs.length) {
    segs.push({ questionId, blocks: [{ kind: "text", text: "", heightPt: A4.bodyPt * A4.lineHeight }], heightPt: A4.bodyPt * A4.lineHeight });
  }
  return segs;
}

/**
 * 按阅读顺序排进 A4 双栏：左栏填满进右栏，两栏满翻页。
 * 单题超栏时在块边界续栏（`continuedFrom` 标记，展示层画「（续）」）。
 * @param {{ questionId: string, blocks: FlowBlock[] }[]} items
 * @returns {FlowResult}
 */
export function paginate(items) {
  /** @type {FlowPage[]} */
  const pages = [];
  /** @type {FlowPage} */
  let page = { pageNo: 1, left: [], right: [] };
  /** @type {"left" | "right"} */
  let col = "left";
  let used = 0;
  const cap = columnHeightPt();
  const push = (/** @type {FlowSegment} */ seg) => {
    if (used > 0 && used + seg.heightPt + A4.questionGap > cap) {
      if (col === "left") {
        col = "right";
        used = 0;
      } else {
        pages.push(page);
        page = { pageNo: pages.length + 1, left: [], right: [] };
        col = "left";
        used = 0;
      }
    }
    // 段本身超栏（单块就超高）：独占一栏，下一块续到下一栏
    if (seg.heightPt > cap && seg.blocks.length > 1) {
      const parts = splitQuestion(seg.questionId, seg.blocks);
      for (const part of parts) push(part);
      return;
    }
    page[col].push(seg);
    used += seg.heightPt + A4.questionGap;
  };
  for (const item of items) {
    if (!item || !item.questionId || !Array.isArray(item.blocks)) continue;
    for (const seg of splitQuestion(item.questionId, item.blocks)) push(seg);
  }
  pages.push(page);
  return { pages };
}
