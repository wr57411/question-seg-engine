// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。
/**
 * stages/doc-layout-rules.js —— 按卷启用的特殊排版规则（命名规则，可复用）
 *
 * 用户 2026-11-26 定案：「这是这本书的特殊的处理，然后把这个处理方法抽象一下命名为
 * 题目标注小图标排版，可能别的书会调用这种处理方式」。
 *
 * - `question-marker-icon`（题目标注小图标排版）：
 *   题号旁的小徽标（如「较难」小图）不是正文插图，而是题目难度标注。渲染时把它挪到
 *   所属题目文本框的最左边（x = 文本块左缘），文本相应右移让位（必要时自适应换行），
 *   并且不让它参与「文字绕图」判据（否则会把小图当障碍物压成 3px 宽、同时把题干框裁窄）。
 *   只对「与题号开头的文本块重叠」的小图生效，避免误伤普通插图/选项内小图。
 *
 * - `body-font-unify`（题内正文字号统一，2026-12-17）：
 *   OXR 只有块框没有行高，同一题各行 bbox 高度时紧时松导致逐行定字号不一致（fb #24）。
 *   题内正文字号极差 >1.22× 时统一到 min(页基准字号, 各行宽度拟合中位数)，放不下的行自适应换行，
 *   并把页内后续块整体顺延（`planOverflowShifts`）。先只在 2023 合订本开启，逐页审板后再逐本启用。
 *
 * 新增规则时：在下方按卷登记规则名，并在 `stages/reconstruct.js` 消费处实现；
 * 规则名用英文短横线串（可被多本书引用）。
 */

/** @type {Record<string, string[]>} */
export const DOC_LAYOUT_RULES = {
  "2026《高考必刷题•》新高考版": ["question-marker-icon"],
  "【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR": ["body-font-unify"],
};

/**
 * @param {string} doc
 * @param {string} rule
 * @returns {boolean}
 */
export function hasLayoutRule(doc, rule) {
  if (!doc) return false;
  const rules = DOC_LAYOUT_RULES[doc];
  return Array.isArray(rules) && rules.includes(rule);
}
