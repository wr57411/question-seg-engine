// @ts-check
/**
 * picked/paper-flow.js — A4 纸面分页**纯逻辑**（无 DOM，可被 tsc 检查）。
 *
 * 2026-12-14 拍板「内部保真拼版」：题内空间按原书绝对坐标保真渲染（picked.js 的
 * fidelityQuestionNode），本模块只决定**整题图幅**进哪一栏——左栏→右栏→下一页，
 * 整题不可拆；当前栏剩余不足放整题时整题移下一栏。估高由调用方按快照 bbox
 * 并集高 × scaleContract 倍数传入，本模块不碰渲染、不猜高度。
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
 * 把整题按估高依次排进 A4 双栏（左满进右、右满翻页），返回每页左右栏的题序。
 * 单题估高超过整栏容量时独占一栏（不拆题；真实渲染高度由 DOM 决定，超高由 CSS 兜底）。
 * @param {{ questionId: string, heightPt: number }[]} items 已按组卷序排列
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
