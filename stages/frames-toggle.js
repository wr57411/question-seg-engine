// @ts-check
/**
 * frames-toggle.js —— 块边框总开关的纯解析与画布 class 应用（无 DOM 查询之外的副作用）。
 *
 * 反馈 fb-20261126T022118-4c03：图片蓝色虚线框与文本长条框默认关闭，勾选才显示。
 * stages 全部阶段与 final 纸面模式共用同一开关状态，避免两页各写一份解析漂移。
 *
 * 本模块只接收已取出的参数值（URL 参数值、storage getter、开关布尔值），
 * 浏览器入口读取仍留在 stages.js / final.js；这样本模块保持纯逻辑，
 * 可被 node:test 直接钉死，也不触发展示层 DOM 纪律。
 */

/** 块边框开关的 URL 参数名与 localStorage 键（两页共用同一份记忆）。 */
export const FRAMES_PARAM = "frames";
export const FRAMES_KEY = "stages.frames";
/** 画布容器上表示「显示边框」的 class（CSS 作用域见 stages.css）。 */
export const FRAMES_ON_CLASS = "frames-on";

/**
 * 按 URL > storage > 默认 false 解析块边框开关。
 *
 * @param {string | null | undefined} param URL `?frames=` 的值（"1" 开、"0" 关，其余忽略）
 * @param {() => string | null} getStored 读取 localStorage 的回调（抛错时视为无记忆）
 * @returns {boolean}
 */
export function resolveFrames(param, getStored) {
  if (param === "1") return true;
  if (param === "0") return false;
  try {
    return getStored() === "1";
  } catch {
    return false;
  }
}

/**
 * 把开关状态落到一组画布元素上（只切换 class，不重渲染）。
 *
 * @param {Iterable<{ classList: { toggle: (name: string, force?: boolean) => unknown } }>} canvases
 * @param {boolean} on
 * @returns {void}
 */
export function applyFramesToCanvases(canvases, on) {
  for (const c of canvases) c.classList.toggle(FRAMES_ON_CLASS, on);
}
