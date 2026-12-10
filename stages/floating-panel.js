// @ts-check —— 纯逻辑浮动面板几何（拖动/缩放/持久化形状），无 DOM。
// 本文件纳入主 tsconfig（纯逻辑文件须带 @ts-check）；调用方在浏览器侧量视口/元素尺寸后传入。
/**
 * floating-panel.js —— 浮动面板（人工核查 / 反馈）的共享几何与持久化形状。
 *
 * 定位：两个面板的拖动/缩放数学只应有一份实现（此前反馈面板的拖动数学只活在
 * final/feedback.js 里，人工核查面板没有）。本模块只做纯函数：夹取、缩放增量、
 * 存储值解析/序列化；量视口、绑指针事件、写内联样式留给调用方（DOM 代码）。
 *
 * 存储形状（向后兼容）：老「反馈」位置存 `{x, y}`（仅坐标）。新形状是
 * `{x, y, w?, h?}` —— w/h 缺失表示「用样式表默认尺寸」，有值表示用户缩放过的尺寸。
 * parsePanelRect 对 `{x,y}`、完整 rect、损坏值（非 JSON / 缺字段 / 非有限数 /
 * 非正尺寸）分别给出「坐标-only rect」/「完整 rect」/ null，损坏一律 null
 * （调用方退回默认停靠位，绝不抛错、绝不静默猜位置）。
 */

/**
 * @typedef {{ x: number, y: number, w?: number, h?: number }} PanelRect
 * @typedef {{ w: number, h: number }} ViewportSize
 * @typedef {{ minW: number, minH: number, maxW?: number, maxH?: number }} SizeLimits
 * @typedef {"e" | "w" | "n" | "s" | "ne" | "nw" | "se" | "sw"} ResizeEdge
 */

/**
 * 把面板位置夹回视口内：整块面板都留在屏幕里（边缘留 margin）。
 * 面板比视口还大时（缩放过的大号面板在小视口上）先把尺寸夹到视口内再夹位置——
 * 只夹位置会让面板右/下边永久留在屏外且夹不回来。
 * @param {PanelRect} rect @param {ViewportSize} vp @param {SizeLimits} limits @param {number} [margin]
 * @returns {PanelRect}
 */
export function clampPanelRect(rect, vp, limits, margin = 8) {
  const availW = Math.max(1, vp.w - margin * 2);
  const availH = Math.max(1, vp.h - margin * 2);
  const maxW = Math.min(limits.maxW ?? availW, availW);
  const maxH = Math.min(limits.maxH ?? availH, availH);
  const w = rect.w === undefined ? undefined : Math.min(Math.max(rect.w, Math.min(limits.minW, maxW)), maxW);
  const h = rect.h === undefined ? undefined : Math.min(Math.max(rect.h, Math.min(limits.minH, maxH)), maxH);
  const effW = w ?? 0;
  const effH = h ?? 0;
  const maxX = Math.max(margin, vp.w - effW - margin);
  const maxY = Math.max(margin, vp.h - effH - margin);
  return {
    x: Math.min(Math.max(margin, rect.x), maxX),
    y: Math.min(Math.max(margin, rect.y), maxY),
    ...(w === undefined ? {} : { w }),
    ...(h === undefined ? {} : { h }),
  };
}

/**
 * 按边缘缩放：从 orig 出发应用指针增量，锚住对边不动，夹 min/max 与视口可用区。
 * 左/上边缩放时 x/y 随宽高反向移动（对边不动）；右/下边缩放时 x/y 不动。
 * 尺寸先按 limits 夹、再按「锚边不越过视口」夹，最后回夹位置（复用 clampPanelRect）。
 * @param {PanelRect} orig @param {ResizeEdge} edge @param {number} dx @param {number} dy
 * @param {ViewportSize} vp @param {SizeLimits} limits @param {number} [margin]
 * @returns {PanelRect}
 */
export function applyResize(orig, edge, dx, dy, vp, limits, margin = 8) {
  const availW = Math.max(1, vp.w - margin * 2);
  const availH = Math.max(1, vp.h - margin * 2);
  const maxW = Math.min(limits.maxW ?? availW, availW);
  const maxH = Math.min(limits.maxH ?? availH, availH);
  const curW = orig.w ?? 0;
  const curH = orig.h ?? 0;
  const right = orig.x + curW;
  const bottom = orig.y + curH;
  let x = orig.x;
  let y = orig.y;
  let w = curW;
  let h = curH;
  if (edge.includes("e")) w = curW + dx;
  if (edge.includes("w")) w = curW - dx;
  if (edge.includes("s")) h = curH + dy;
  if (edge.includes("n")) h = curH - dy;
  w = Math.min(Math.max(w, limits.minW), maxW);
  h = Math.min(Math.max(h, limits.minH), maxH);
  // 锚边不得越过视口：左/上缩放时新左/上边至少 margin；右/下缩放时右/下边至多 vp-margin。
  if (edge.includes("w")) x = Math.max(margin, right - w);
  if (edge.includes("e")) w = Math.min(w, Math.max(limits.minW, vp.w - margin - x));
  if (edge.includes("n")) y = Math.max(margin, bottom - h);
  if (edge.includes("s")) h = Math.min(h, Math.max(limits.minH, vp.h - margin - y));
  if (edge.includes("w")) x = right - w;
  if (edge.includes("n")) y = bottom - h;
  return clampPanelRect({ x, y, w, h }, vp, limits, margin);
}

/**
 * 解析持久化值：`{x,y}` → 坐标-only rect；`{x,y,w,h}`（w/h 须为正有限数）→ 完整 rect；
 * 其余（非 JSON、缺字段、非有限数、尺寸非正）→ null（当没存过）。
 * @param {string | null} raw @returns {PanelRect | null}
 */
export function parsePanelRect(raw) {
  if (raw === null) return null;
  /** @type {unknown} */
  let j;
  try {
    j = JSON.parse(raw);
  } catch {
    return null;
  }
  // JSON.parse 的结果一律先过对象守卫，字段逐个断言（不信任存档形状）
  if (typeof j !== "object" || j === null) return null;
  const o = /** @type {Record<string, unknown>} */ (j);
  if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
  const x = /** @type {number} */ (o.x);
  const y = /** @type {number} */ (o.y);
  const hasW = o.w !== undefined;
  const hasH = o.h !== undefined;
  if (hasW !== hasH) return null; // 只存了一半尺寸 = 损坏，不猜
  if (!hasW) return { x, y };
  if (!Number.isFinite(o.w) || !Number.isFinite(o.h)) return null;
  const w = /** @type {number} */ (o.w);
  const h = /** @type {number} */ (o.h);
  if (w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

/**
 * 序列化 rect（只写有限字段；尺寸缺失就不写，读回仍是坐标-only）。
 * @param {PanelRect} rect @returns {string}
 */
export function serializePanelRect(rect) {
  /** @type {PanelRect} */
  const out = { x: rect.x, y: rect.y };
  if (rect.w !== undefined) out.w = rect.w;
  if (rect.h !== undefined) out.h = rect.h;
  return JSON.stringify(out);
}

/** 拖动 slop：位移小于此值不算拖（手指微动不该把一次点按当成拖）。 */
export const DRAG_SLOP = 4;

/** @param {number} dx @param {number} dy @returns {boolean} */
export function passedSlop(dx, dy) {
  return Math.hypot(dx, dy) >= DRAG_SLOP;
}
