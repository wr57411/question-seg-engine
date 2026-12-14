// @ts-check
/**
 * picked/paper-flow.js — A4 纸面分页**纯逻辑**（无 DOM，可被 tsc 检查）。
 *
 * 2026-12-14 拍板「内部保真拼版」：题内空间按原书绝对坐标保真渲染（picked.js 的
 * fidelityQuestionNode），本模块只决定**片段图幅**进哪一栏——左栏→右栏→下一页
 * （2026-12-14 片段分页补正：跨页题按段估高、每段可独立进栏/翻页，不再整题推走）。
 * 估高由调用方按每段快照 bbox 并集高 × 该段 scaleContract 倍数 + 余量传入，
 * 本模块不碰渲染、不猜高度。同一 questionId 允许重复出现（每段一条、保持顺序）。
 *
 * 解耦红线：不 import src/，不碰 DOM。块级流式分页（已废弃）不在此留死代码。
 */

/** @typedef {{ pageNo: number, left: string[], right: string[] }} PagedPage */
/** @typedef {{ pages: PagedPage[] }} PagedResult */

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

/** 题间距（pt）：整题图幅之间的留白，计入栏占用。 */
export const QUESTION_GAP_PT = 10;

/** @param {unknown} v @returns {number} */
function pos(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * 把片段条目按估高依次排进 A4 双栏（左满进右、右满翻页），返回每页左右栏的片段题序。
 * 同一 questionId 可重复出现（跨页题的每一段各一条、保持顺序），每段独立进栏/翻页；
 * 单段估高超过整栏容量时独占一栏（真实渲染高度由 DOM 决定，超高由 CSS 兜底）。
 * @param {{ questionId: string, heightPt: number }[]} items 已按组卷序排列（可含重复 questionId）
 * @param {number} columnCapPt 单栏可用高（pt）= 842 − 2×上下边距 − 页脚预留
 * @returns {PagedResult}
 */
export function paginateQuestions(items, columnCapPt) {
  const cap = pos(columnCapPt) || A4.heightPt - 2 * A4.marginY;
  /** @type {PagedPage[]} */
  const pages = [];
  /** @type {PagedPage} */
  let page = { pageNo: 1, left: [], right: [] };
  /** @type {"left" | "right"} */
  let col = "left";
  let used = 0;
  const advance = () => {
    if (col === "left") {
      col = "right";
      used = 0;
    } else {
      pages.push(page);
      page = { pageNo: pages.length + 1, left: [], right: [] };
      col = "left";
      used = 0;
    }
  };
  for (const item of items) {
    if (!item || !item.questionId) continue;
    const h = pos(item.heightPt) || 1;
    const need = used > 0 ? h + QUESTION_GAP_PT : h;
    if (used > 0 && used + need > cap) advance();
    page[col].push(item.questionId);
    used += (used > 0 ? QUESTION_GAP_PT : 0) + h;
  }
  pages.push(page);
  return { pages };
}
