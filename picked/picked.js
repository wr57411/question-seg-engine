// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。本文件是 DOM 代码，
// **不要**加 `// @ts-check` —— 主 `tsconfig.json` 的 lib 没有 DOM，一旦本文件被 TS 测试 import
// 进主程序，`HTMLElement` / `document` 会被判成未知名字（DECISIONS §95）。
/**
 * picked/picked.js —— 组卷预览页（跨册挑题 · A4 练习册纸面）。
 *
 * 2026-12-14 改版（用户确认的 UI 方案）：从「每题一张卡」改成「一张 A4 纸 +
 * 连续双栏流式排版」。纸面上只有题号、题干、选项、图、页脚页码；册名/页码/原题号
 * 等来源信息搬到纸外的「出处清单」。单栏装不下时在块边界续到下一栏并标「（续）」。
 *
 * 数据：`topics/index.json` + 按 doc 懒加载 `stages.json`。
 * 渲染（内部保真）：每题整体用 renderPaper 按原页绝对坐标画成保真图幅
 *       （图甲/乙并排、图注在图下、上下关系不重排，2026-12-14 拍板内部保真拼版）；
 *       A4 双栏纸面只是「放图幅的位置」——2026-12-14 片段分页补正：跨页题按段估高
 *       独立进栏（段内仍整体保真、绝不重排块），避免整题被推走留栏底大空白。
 *       分页纯逻辑在 paper-flow.js（paginateQuestions，重复 questionId 按段处理）。
 * 状态：组卷序/筛选/分组存 localStorage，不影响 teach 归属。
 *
 * 解耦红线：只消费快照 JSON + picked/* 纯逻辑 + stages/latex-display.js，不 import src/。
 */

import { CANVAS_W, el, enc, renderPaper } from "../stages/reconstruct.js";
import {
  addToOrder,
  applyFilters,
  clampMarginYPt,
  columnInfoOf,
  contentBoxPt,
  groupPool,
  orderItems,
  parseState,
  poolFromIndex,
  removeFromOrder,
  reorder,
  scaleContract,
  effectiveScaleForWindow,
  effectiveSlotPt,
  segmentsOf,
  serializeState,
  stepMargin,
  stepSlotWidth,
  SLOT_MAX,
  SLOT_MIN,
  MARGIN_MAX,
  MARGIN_MIN,
} from "./picked-store.js";
import { paginateQuestions } from "./paper-flow.js";

const LS_KEY = "qseg.picked.v1";
const LONG_PRESS_MS = 380;

/** @typedef {{ pages: { index: number, questions: { id: string, blocks: number[], startsHere?: boolean, number?: string }[], blocks: any[], width: number, height: number, columns?: number }[] }} Snap */
/** @typedef {Snap["pages"][number]} SnapPage */

/** @param {string} id */
const $ = (id) => document.getElementById(id);
const els = {
  groups: /** @type {HTMLElement} */ ($("pk-groups")),
  sources: /** @type {HTMLElement} */ ($("pk-source-list")),
  sourceCount: /** @type {HTMLElement} */ ($("pk-source-count")),
  poolList: /** @type {HTMLElement} */ ($("pool-list")),
  poolCount: /** @type {HTMLElement} */ ($("pool-count")),
  stats: /** @type {HTMLElement} */ ($("pk-stats")),
  notice: /** @type {HTMLElement} */ ($("notice")),
  toast: /** @type {HTMLElement} */ ($("toast")),
  fDoc: /** @type {HTMLSelectElement} */ ($("f-doc")),
  fTopic: /** @type {HTMLSelectElement} */ ($("f-topic")),
  fCat: /** @type {HTMLSelectElement} */ ($("f-cat")),
  gTopic: /** @type {HTMLButtonElement} */ ($("g-topic")),
  gDoc: /** @type {HTMLButtonElement} */ ($("g-doc")),
  slotMinus: /** @type {HTMLButtonElement} */ ($("slot-minus")),
  slotPlus: /** @type {HTMLButtonElement} */ ($("slot-plus")),
  slotVal: /** @type {HTMLElement} */ ($("slot-val")),
  mtMinus: /** @type {HTMLButtonElement} */ ($("mt-minus")),
  mtPlus: /** @type {HTMLButtonElement} */ ($("mt-plus")),
  mtVal: /** @type {HTMLElement} */ ($("mt-val")),
  mbMinus: /** @type {HTMLButtonElement} */ ($("mb-minus")),
  mbPlus: /** @type {HTMLButtonElement} */ ($("mb-plus")),
  mbVal: /** @type {HTMLElement} */ ($("mb-val")),
  mlMinus: /** @type {HTMLButtonElement} */ ($("ml-minus")),
  mlPlus: /** @type {HTMLButtonElement} */ ($("ml-plus")),
  mlVal: /** @type {HTMLElement} */ ($("ml-val")),
  mrMinus: /** @type {HTMLButtonElement} */ ($("mr-minus")),
  mrPlus: /** @type {HTMLButtonElement} */ ($("mr-plus")),
  mrVal: /** @type {HTMLElement} */ ($("mr-val")),
  printBtn: /** @type {HTMLButtonElement} */ ($("pk-print")),
  pdfBtn: /** @type {HTMLButtonElement} */ ($("pk-pdf")),
};

/** @type {import("./picked-store.js").Pool | null} */
let pool = null;
/** @type {import("./picked-store.js").PickedState} */
let state = parseState(null);
try {
  state = parseState(localStorage.getItem(LS_KEY));
} catch {
  state = parseState(null);
}
/** @type {Map<string, Snap>} */
const snaps = new Map();
/** @type {Map<string, string>} */
const catNames = new Map();
/** @type {Map<string, import("./picked-store.js").PoolItem>} */
const byId = new Map();
let exportNote = "";

function save() {
  try {
    localStorage.setItem(LS_KEY, serializeState(state));
  } catch {
    // 存不进也照常工作（会话内状态不丢）
  }
}

/** @param {string} text */
function showNotice(text) {
  els.notice.hidden = !text;
  els.notice.textContent = text;
}
let toastTimer = 0;
/** @param {string} text */
function showToast(text) {
  els.toast.hidden = false;
  els.toast.textContent = text;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

/** @param {string} doc */
async function loadSnap(doc) {
  const hit = snaps.get(doc);
  if (hit) return hit;
  const res = await fetch(`/data/out/${enc(doc)}/stages.json`, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const snap = /** @type {Snap} */ (await res.json());
  snaps.set(doc, snap);
  if (pool) render();
  return snap;
}

/**
 * 一题在原书里的版式：双栏题在左栏还是右栏、单栏整宽。
 * 判据用整页栏几何（`columnInfoOf`）+ 本题块中心 x；跨栏题（少数）按起始块算，
 * 并在卡上标「跨栏」——绝不把跨栏题的块劈成两半各画一栏（内容会断）。
 * @param {SnapPage} page
 * @param {number[]} blockIdx
 * @returns {{ kind: "single" | "double"; side: "left" | "right" | "full"; spansBoth: boolean; info: import("./picked-store.js").ColInfo }}
 */
function layoutOf(page, blockIdx) {
  const info = columnInfoOf(page);
  const keep = new Set(blockIdx);
  const mine = page.blocks.filter((b) => keep.has(b.i) && Array.isArray(b.bbox) && b.bbox.length >= 4);
  if (info.kind !== "double" || !mine.length) return { kind: "single", side: "full", spansBoth: false, info };
  const mid = info.midPt;
  let left = 0;
  let right = 0;
  for (const b of mine) {
    const cx = (/** @type {number[]} */ (b.bbox)[0] + /** @type {number[]} */ (b.bbox)[2]) / 2;
    if (cx < mid) left++;
    else right++;
  }
  const spansBoth = left > 0 && right > 0;
  const first = mine[0];
  const fc = first ? (/** @type {number[]} */ (first.bbox)[0] + /** @type {number[]} */ (first.bbox)[2]) / 2 : mid;
  return { kind: "double", side: fc < mid ? "left" : "right", spansBoth, info };
}

/**
 * 单题渲染：页对象浅拷贝 + 只保留本片段的块（重编号 i），`questions` 只留该题一条。
 * 这样 renderPaper 的去重/绕排/选项列逻辑在子集页上照常生效，且与成品页同源。
 * 双栏题只画它所在的那一栏：画布逻辑宽收紧到原栏宽、块 x 平移归零（仍用
 * renderPaper 的百分比坐标系，只是换了原点与栏宽）——不同书栏宽不同，各按原书画。
 * @param {SnapPage} page
 * @param {number[]} blockIdx 页内下标（快照 questions[].blocks）
 * @param {string} doc
 * @param {number} slotPt 当前双栏槽宽（pt，用户可调）
 * @param {number} [maxContentPt] 可用内容宽上限（左右边距决定；缺省不限）
 */
function paperForSegment(page, blockIdx, doc, slotPt, maxContentPt) {
  const lay = layoutOf(page, blockIdx);
  const keep = new Set(blockIdx);
  const remap = new Map();
  const blocks = [];
  for (const b of page.blocks) {
    if (!keep.has(b.i)) continue;
    remap.set(b.i, blocks.length);
    blocks.push({ ...b, i: blocks.length });
  }
  const q = page.questions.find((x) => x.blocks.some((bi) => keep.has(bi)));
  // 子集页保持整页逻辑宽/paneW=CANVAS_W（成品页同口径）：renderPaper 的字号按
  // (bboxH/pageW)×canvasW 算，改小 width 会把字号放大（实测左栏收窗 ×2.2，折行点全错位）。
  // 双栏收窗只做事后窗口裁剪（见 return 前），不碰坐标系与字号口径。
  const sub = {
    ...page,
    blocks,
    questions: q
      ? [
          {
            ...q,
            blocks: q.blocks.filter((bi) => keep.has(bi)).map((bi) => /** @type {number} */ (remap.get(bi))),
          },
        ]
      : [],
    uncovered: [],
    discarded: [],
    ocrFill: [],
  };
  // 收窗只做渲染后的窗口裁剪（见下方）：子集页 paneW=CANVAS_W 整页逻辑宽，字号/折行/
  // 选项还原与成品页逐块同源；等比只缩一次（effective，见缩放契约落地）。
  const paneW = CANVAS_W;
  const paper = renderPaper(/** @type {any} */ (sub), {
    doc,
    paneW,
    diagnostics: false,
    optionLayout: true,
    candidateStyle: true,
    ocrFill: false,
  });
  // 裁掉整页空白：按本片段块的 bbox 并集收紧画布高度（仍用 renderPaper 的坐标系，
  // 只是把画布裁到内容区；块定位的百分比不变）。否则一题一张「整页」卡，卷面全是空页。
  // 双栏收窗（横向）：本题只落一侧时，把画布逻辑宽收紧到本题块 bbox 并集窗并平移块 x。
  // 块是百分比定位，改 aspectRatio 不改相对位置；x 平移用同样的 calc 把百分比
  // 换算到新逻辑宽坐标系。收窗只换原点定画幅，不缩字号——缩放统一在下方 effective 一次完成。
  const wrap = paper.wrap;
  const canvas = /** @type {HTMLElement} */ (wrap.querySelector(".canvas"));
  // 收窗窗口 = 本题块实际横向并集（不是整栏）：原书里题块只占栏的一部分
  // （帆船题块宽 244pt vs 左栏 257pt，看似差不多；但选项/图块更窄时按并集收，
  // 否则窗口比题宽、卡面右侧空白看起来像「占了一半栏」是误读——根因是
  // .pk-colpaper 把 canvas 拉满卡宽。改为按块并集定窗，窗口外不拉伸。
  const blockX = (() => {
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = 0;
    for (const b of blocks) {
      const bb = /** @type {number[]} */ (b.bbox);
      if (Array.isArray(bb) && bb.length >= 4) {
        x0 = Math.min(x0, /** @type {number} */ (bb[0]));
        x1 = Math.max(x1, /** @type {number} */ (bb[2]));
      }
    }
    return Number.isFinite(x0) && x1 > x0 ? { x0, x1 } : null;
  })();
  // 缩放契约（picked-store）：窗 = 本题块 bbox 并集；有窗 effective=min(1,槽宽/并集宽)，
  // 只缩小不放大；无窗退化 contract.scale=min(1,槽宽/原栏宽)。画布像素宽与字号同乘
  // effective 只缩一次（见下），块百分比不变（等比）。
  const srcColW = lay.kind === "double" && !lay.spansBoth
    ? (lay.side === "left" ? lay.info.midPt - lay.info.leftPt : lay.info.rightPt - lay.info.midPt)
    : lay.info.widthPt;
  const contract = scaleContract(lay.kind === "double" && lay.spansBoth ? "single" : lay.kind, srcColW, slotPt, maxContentPt);
  const colWin = lay.kind === "double" && !lay.spansBoth && blockX
    ? { x0: Math.max(0, blockX.x0 - 4), x1: Math.min(page.width, blockX.x1 + 4) }
    : null;
  if (canvas && colWin) {
    const w = Math.max(40, colWin.x1 - colWin.x0);
    canvas.style.aspectRatio = `${w} / ${page.height}`;
    // 号牌留白同步：wrap 的 marginLeft 是整页口径（22px 号牌列）；收窗后画布窗口宽变了，
    // 留白原样保留会让「双栏左栏」标签相对错位（截图实测）。按窗口宽比同步缩放留白；
    // 号牌本身不缩（可点性优先）。画布像素宽不在此收——统一由下方 effective 一次落地。
    const ml = parseFloat(wrap.style.marginLeft || "");
    if (Number.isFinite(ml) && ml > 0) wrap.style.marginLeft = `${Math.max(0, Math.round(ml * (w / page.width)))}px`;
    const mr = parseFloat(wrap.style.marginRight || "");
    if (Number.isFinite(mr) && mr > 0) wrap.style.marginRight = `${Math.max(0, Math.round(mr * (w / page.width)))}px`;
    /** @param {NodeListOf<HTMLElement>} sel */
    const shiftNodes = (sel) => {
      for (const node of sel) {
        const l = parseFloat(node.style.left || "");
        if (Number.isFinite(l)) node.style.left = `calc(${l}% * ${page.width} / ${w} - ${(colWin.x0 / w) * 100}%)`;
        const wd = parseFloat(node.style.width || "");
        if (Number.isFinite(wd)) node.style.width = `calc(${wd}% * ${page.width} / ${w})`;
      }
    };
    shiftNodes(/** @type {NodeListOf<HTMLElement>} */ (canvas.querySelectorAll(".blk, [style*='left:']")));
  }
  // 缩放契约落地（picked-store effectiveScaleForWindow，单一倍数只缩一次）：
  // 与成品页同源渲染（paneW=CANVAS_W 整页口径）后，取画幅区域整体等比缩进槽宽——
  // 有窗（并集窗 w）：effective = min(1, slotPt / w)；无窗：effective = contract.scale
  // = min(1, slotPt / srcColW)。不变式：字号倍数 == 画布倍数 == effective，块百分比不变；
  // 禁止旧双口径「画布乘窗口比 (w/pageW)、字号只乘 contract.scale」——那把字压到约四成。
  // 这里画布像素宽设明确值 = 原像素宽 × (画幅逻辑宽比) × effective（有窗画幅比 = w/pageW，
  // 无窗 = 1），字号同乘 effective（不乘画幅比）——字相对新画布的占比由块百分比保持，
  // 与成品页逐块同源。纵向裁剪在下段只改 top/height 百分比换算，不碰字号/像素宽。
  const winW = colWin ? Math.max(40, colWin.x1 - colWin.x0) : null;
  const effective = effectiveScaleForWindow(winW, page.width, contract.scale, contract.slotPt);
  if (canvas && effective !== 1) {
    const curPx0 = parseFloat(canvas.style.width || "");
    if (Number.isFinite(curPx0) && curPx0 > 0) {
      const frameRatio = winW !== null ? winW / page.width : 1;
      canvas.style.width = `${Math.max(1, Math.round(curPx0 * frameRatio * effective))}px`;
    }
    for (const node of /** @type {NodeListOf<HTMLElement>} */ (wrap.querySelectorAll("[style*='font-size']"))) {
      const fs0 = parseFloat(node.style.fontSize || "");
      if (Number.isFinite(fs0) && fs0 > 0) node.style.fontSize = `${(fs0 * effective).toFixed(2)}px`;
    }
  } else if (canvas && winW !== null) {
    // effective=1（并集窄于槽、免缩放）：画布像素宽仍须按画幅比收紧到窗口宽，
    // 否则整页宽画布在组卷卡里右半全是空纸；字号不动（== 成品页 px）。
    const curPx0 = parseFloat(canvas.style.width || "");
    if (Number.isFinite(curPx0) && curPx0 > 0) canvas.style.width = `${Math.max(1, Math.round(curPx0 * (winW / page.width)))}px`;
  }
  if (canvas && blocks.length) {
    let y0 = Number.POSITIVE_INFINITY;
    let y1 = 0;
    for (const b of blocks) {
      const bb = /** @type {number[]} */ (b.bbox);
      if (Array.isArray(bb) && bb.length >= 4) {
        y0 = Math.min(y0, /** @type {number} */ (bb[1]));
        y1 = Math.max(y1, /** @type {number} */ (bb[3]));
      }
    }
    if (Number.isFinite(y0) && y1 > y0) {
      const pad = 6;
      const top = Math.max(0, y0 - pad);
      const h = Math.min(page.height, y1 + pad) - top;
      if (h > 0 && h < page.height) {
        // 块是按整页百分比定位的：把画布逻辑高度改为裁剪窗口高度并上移内容
        const logicalW = colWin ? Math.max(40, colWin.x1 - colWin.x0) : page.width;
        canvas.style.aspectRatio = `${logicalW} / ${h}`;
        for (const node of /** @type {NodeListOf<HTMLElement>} */ (canvas.querySelectorAll(".blk, .q-chip-wrap, [style*='top:']"))) {
          const t = parseFloat(node.style.top || "");
          if (Number.isFinite(t)) node.style.top = `calc(${t}% * ${page.height} / ${h} - ${(top / h) * 100}%)`;
          // 高度必须同步换算：只改 top 不改 height 时，图片块容器仍按整页 % 高，
          // 里面的 img(height:100%; object-fit:contain) 会被矮容器压扁变形。
          const hh = parseFloat(node.style.height || "");
          if (Number.isFinite(hh) && hh > 0) node.style.height = `calc(${hh}% * ${page.height} / ${h})`;
        }
        // 题号牌不在 canvas 内（挂在 wrap 留白里），top 需同步平移
        for (const node of /** @type {NodeListOf<HTMLElement>} */ (wrap.querySelectorAll("[style*='top:']"))) {
          if (canvas.contains(node)) continue;
          const t = parseFloat(node.style.top || "");
          if (Number.isFinite(t)) node.style.top = `calc(${t}% * ${page.height} / ${h} - ${(top / h) * 100}%)`;
        }
      }
    }
  }
  return wrap;
}

/**
 * 单片段的估高（pt）：该段块 bbox 并集高（+12pt 余量）× 该段 effective 单一倍数。
 * 与 paperForSegment 同口径：双栏单侧取并集宽定窗 effective=min(1,槽/并集宽)，
 * 无窗（跨栏/单栏）退化 contract.scale。供片段分页逐段估高（跨页题每段独立进栏，
 * 不再整题估高把整题推走造成栏底大空白）。
 * @param {string} doc
 * @param {import("./picked-store.js").Segment} sg
 * @param {number} slotPt
 * @returns {number}
 */
function estSegmentHeightPt(doc, sg, slotPt) {
  const snap = snaps.get(doc);
  const pg = snap?.pages[sg.pageIndex];
  if (snap && pg) {
    const keep = new Set(sg.blocks);
    let y0 = Number.POSITIVE_INFINITY;
    let y1 = 0;
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = 0;
    for (const b of pg.blocks) {
      if (!keep.has(b.i) || !Array.isArray(b.bbox) || b.bbox.length < 4) continue;
      y0 = Math.min(y0, b.bbox[1]); y1 = Math.max(y1, b.bbox[3]);
      x0 = Math.min(x0, b.bbox[0]); x1 = Math.max(x1, b.bbox[2]);
    }
    if (Number.isFinite(y0) && y1 > y0) {
      const lay = layoutOf(pg, sg.blocks);
      const srcColW = lay.kind === "double" && !lay.spansBoth
        ? (lay.side === "left" ? lay.info.midPt - lay.info.leftPt : lay.info.rightPt - lay.info.midPt)
        : lay.info.widthPt;
      const contract = scaleContract(lay.kind === "double" && lay.spansBoth ? "single" : lay.kind, srcColW, slotPt);
      const winW = lay.kind === "double" && !lay.spansBoth && Number.isFinite(x0) && x1 > x0
        ? Math.max(40, Math.min(pg.width, x1 + 4) - Math.max(0, x0 - 4))
        : null;
      const scale = effectiveScaleForWindow(winW, pg.width, contract.scale, contract.slotPt);
      return (y1 - y0 + 12) * scale;
    }
  }
  return 120;
}

/**
 * 一题拆成逐段分页条目（同 questionId 可多次出现、保持片段顺序）。
 * 快照未就绪/无片段时回退单条 120pt，DOM 由 fidelityQuestionNode 兜底文案。
 * @param {string} doc
 * @param {string} questionId
 * @param {number} slotPt
 * @returns {{ questionId: string, heightPt: number }[]}
 */
function segmentItemsOf(doc, questionId, slotPt) {
  const snap = snaps.get(doc);
  const segs = snap ? segmentsOf(snap, questionId) : [];
  if (!segs.length) return [{ questionId, heightPt: 120 }];
  return segs.map((sg) => ({ questionId, heightPt: estSegmentHeightPt(doc, sg, slotPt) }));
}

/**
 * 一个片段 → 保真图幅节点（题号在画幅外左上，来源不进纸；续段标「（续）」不重复题号）。
 * 片段分页后每段独立成节点进栏（renderPaperStack 按段渲染）；不传 segIndex 时
 * 渲染全部片段（旧口径兼容）。纯函数签名便于测试：fidelitySegmentsOf 给出段序。
 * @param {import("./picked-store.js").PoolItem} item
 * @param {number} ordinal 全局组卷序号
 * @param {number} slotPt 当前槽宽（pt）
 * @param {number} [maxContentPt] 可用内容宽上限（pt，左右边距决定）
 * @param {number} [segIndex] 只渲染第几段（缺省全部）；续段（>0）不挂 pf-acts
 * @returns {HTMLElement}
 */
function fidelityQuestionNode(item, ordinal, slotPt, maxContentPt, segIndex) {
  const box = el("article", "pf-q");
  box.dataset.questionId = item.questionId;
  const snap = snaps.get(item.doc);
  const segs = snap ? segmentsOf(snap, item.questionId) : [];
  const onlySeg = typeof segIndex === "number" && segIndex >= 0;
  if (!snap || !segs.length) {
    // 快照未就绪兜底：只给题干文本，绝不含册名/原题号（那是纸外出处清单的内容）。
    box.append(el("span", "pf-num", `${ordinal}.`));
    box.append(el("p", "pf-fallback", "【快照未就绪，题干文本兜底】"));
    if (item.stem) box.append(el("p", "pf-fallback", item.stem));
  } else {
    const renderSegs = onlySeg ? [{ sg: segs[segIndex], i: segIndex }] : segs.map((sg, i) => ({ sg, i }));
    for (const { sg, i } of renderSegs) {
      if (!sg) continue;
      const page = snap.pages[sg.pageIndex];
      if (!page) continue;
      const wrapBox = el("div", "pf-seg");
      const num = el("span", "pf-num", i === 0 ? `${ordinal}.` : "（续）");
      wrapBox.append(num);
      const wrap = paperForSegment(page, sg.blocks, item.doc, slotPt, maxContentPt);
      // 题面首行内嵌的原题号（如「1. [广东…]」）是来源信息：只剥本片段首块行首号，卷面题号已在画幅外。
      const firstBlk = wrap.querySelector(".blk .txt");
      if (firstBlk && i === 0 && firstBlk.textContent) {
        firstBlk.textContent = firstBlk.textContent.replace(/^\s*\d+\s*[.．、]\s*/, "");
      }
      // renderPaper 自带原题号牌（q-chip）会把来源题号画进纸面——必须剥掉，纸面只用全局题号。
      for (const chip of wrap.querySelectorAll(".q-chip, .q-chip-wrap, [class*='q-chip']")) chip.remove();
      wrapBox.append(wrap);
      box.append(wrapBox);
    }
  }
  if (onlySeg && (segIndex ?? 0) > 0) return box; // 续段独立节点不挂操作钮（首段才挂，避免重复操作区）
  const acts = el("span", "pf-acts");
  const rm = el("button", "pf-act", "移出");
  rm.type = "button";
  rm.title = "仅移出组卷，不影响成品页归类（纸外操作）";
  rm.addEventListener("click", () => {
    state.order = removeFromOrder(state.order, item.questionId);
    if (!state.removed.includes(item.questionId)) state.removed.push(item.questionId);
    save();
    showToast(`已移出组卷：${item.doc} 第${item.number}题`);
    render();
  });
  const jump = el("button", "pf-act", "原页");
  jump.type = "button";
  jump.title = "在成品页打开原册这一页核对";
  jump.addEventListener("click", () => {
    window.open(`/final/?doc=${enc(item.doc)}&page=${item.page || 1}`, "_blank", "noopener");
  });
  acts.append(rm, jump);
  box.append(acts);
  return box;
}

/**
 * 一组题 → 一叠 A4 纸（整题保真图幅按估高排进双栏；页码全局连续）。
 * @param {import("./picked-store.js").PoolItem[]} items
 * @param {Map<string, number>} ordinals
 * @param {number} pageStart 本组首页的全局页码（多专题组接续）
 * @param {number} slotPt 当前槽宽（pt）
   * @param {{ marginTopPt: number, marginBottomPt: number, marginLeftPt: number, marginRightPt: number }} margins 四向页边距（pt）
   */
  function renderPaperStack(items, ordinals, pageStart, slotPt, margins) {
    const stack = el("div", "pf-stack");
    const box = contentBoxPt(margins);
    const cap = box.contentHeightPt - 24; // 内容高 − 页脚预留
    const effSlot = effectiveSlotPt(slotPt, margins); // 左右边距变大 → 槽自动收窄
    stack.style.setProperty("--pf-margin-top", `${margins.marginTopPt}pt`);
    stack.style.setProperty("--pf-margin-bottom", `${margins.marginBottomPt}pt`);
    stack.style.setProperty("--pf-margin-left", `${margins.marginLeftPt}pt`);
    stack.style.setProperty("--pf-margin-right", `${margins.marginRightPt}pt`);
  // 片段分页：跨页题拆成逐段条目（同 questionId 多次、保持段序），每段估高独立进栏。
  const paged = paginateQuestions(
    items.flatMap((item) => segmentItemsOf(item.doc, item.questionId, effSlot)),
    cap,
  );
  const byQ = new Map(items.map((x) => [x.questionId, x]));
  // 段序游标：paginate 按全局顺序输出 left→right，逐条消费即为该题第几段。
  /** @type {Map<string, number>} */
  const segCursor = new Map();
  paged.pages.forEach((page, pi) => {
    const sheet = el("section", "pf-sheet");
    sheet.style.setProperty("--pf-margin-top", `${margins.marginTopPt}pt`);
    sheet.style.setProperty("--pf-margin-bottom", `${margins.marginBottomPt}pt`);
    sheet.style.setProperty("--pf-margin-left", `${margins.marginLeftPt}pt`);
    sheet.style.setProperty("--pf-margin-right", `${margins.marginRightPt}pt`);
    const cols = el("div", "pf-cols");
    for (const side of /** @type {const} */ (["left", "right"])) {
      const col = el("div", `pf-col pf-col-${side}`);
      for (const qid of page[side]) {
        const item = byQ.get(qid);
        if (!item) continue;
        const segIdx = segCursor.get(qid) ?? 0;
        segCursor.set(qid, segIdx + 1);
        const node = fidelityQuestionNode(item, ordinals.get(qid) ?? 0, effSlot, box.contentWidthPt, segIdx);
        node.style.setProperty("--pf-scale", "1");
        col.append(node);
      }
      cols.append(col);
    }
    sheet.append(cols);
    sheet.append(el("div", "pf-foot", `— ${pageStart + pi} —`));
    stack.append(sheet);
  });
  return stack;
}

/**
 * 纸外出处清单（用户确认：来源完全移出纸面）。长按行拖动改组卷序。
 * @param {import("./picked-store.js").PoolItem[]} items
 * @param {Map<string, number>} ordinals
 */
function renderSources(items, ordinals) {
  els.sourceCount.textContent = `（${items.length} 道）`;
  els.sources.replaceChildren();
  for (const item of items) {
    const row = el("div", "pf-src-row");
    row.dataset.questionId = item.questionId;
    row.append(el("span", "pf-src-num", String(ordinals.get(item.questionId) ?? 0)));
    row.append(el("span", "pf-src-text", `${item.doc} · p${item.page || "?"} · 原题第${item.number || "?"}题`));
    const rm = el("button", "pf-src-rm", "移出");
    rm.type = "button";
    rm.addEventListener("click", () => {
      state.order = removeFromOrder(state.order, item.questionId);
      if (!state.removed.includes(item.questionId)) state.removed.push(item.questionId);
      save();
      render();
    });
    row.append(rm);
    attachRowDrag(row);
    els.sources.append(row);
  }
}

/** @param {HTMLElement} row */
function attachRowDrag(row) {
  let timer = 0;
  let dragging = false;
  let startY = 0;
  row.addEventListener("pointerdown", (ev) => {
    startY = ev.clientY;
    timer = window.setTimeout(() => {
      dragging = true;
      row.classList.add("dragging");
      row.setPointerCapture(ev.pointerId);
    }, LONG_PRESS_MS);
  });
  row.addEventListener("pointermove", (ev) => {
    if (!dragging) {
      if (Math.abs(ev.clientY - startY) > 10) window.clearTimeout(timer);
      return;
    }
    for (const c of /** @type {NodeListOf<HTMLElement>} */ (els.sources.querySelectorAll(".pf-src-row"))) {
      const r = c.getBoundingClientRect();
      c.style.outline = ev.clientY > r.top && ev.clientY < r.bottom ? "2px dashed var(--border)" : "";
    }
  });
  row.addEventListener("pointerup", (ev) => {
    window.clearTimeout(timer);
    if (!dragging) return;
    dragging = false;
    row.classList.remove("dragging");
    const rows = [...els.sources.querySelectorAll(".pf-src-row")];
    let to = state.order.length;
    for (let i = 0; i < rows.length; i++) {
      const c = /** @type {HTMLElement} */ (rows[i]);
      const r = c.getBoundingClientRect();
      c.style.outline = "";
      if (ev.clientY < r.top + r.height / 2) {
        to = i;
        break;
      }
    }
    const id = row.dataset.questionId || "";
    if (id) {
      state.order = reorder(state.order, id, to);
      save();
      render();
    }
    row.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); }, { once: true, capture: true });
  });
  row.addEventListener("pointercancel", () => {
    window.clearTimeout(timer);
    dragging = false;
    row.classList.remove("dragging");
  });
}

/** @param {HTMLSelectElement} sel @param {{value: string, label: string}[]} opts @param {string} cur */
function fillSelect(sel, opts, cur) {
  sel.replaceChildren();
  for (const o of opts) {
    const opt = el("option", "", o.label);
    opt.value = o.value;
    sel.append(opt);
  }
  sel.value = cur || "";
}

function render() {
  if (!pool) return;
  const filters = state.filters;
  const visiblePool = applyFilters(pool.items, filters);
  const removedSet = new Set(state.removed);
  const memberIds = pool.items.map((x) => x.questionId).filter((id) => !removedSet.has(id));
  const effectiveOrder = state.order.filter((id) => memberIds.includes(id));
  for (const id of memberIds) if (!effectiveOrder.includes(id)) effectiveOrder.push(id);
  state.order = effectiveOrder;

  const members = pool.items.filter((x) => !removedSet.has(x.questionId));
  const visible = applyFilters(members, filters);
  const grouped = groupPool(visible, effectiveOrder, state.groupBy);
  byId.clear();
  for (const item of members) byId.set(item.questionId, item);

  // 按需加载快照：renderPaperStack 只读 snaps 缓存，必须在这里触发；
  // loadSnap 完成后会重调 render()（缓存命中则不重复请求）。
  for (const item of visible) {
    if (!snaps.has(item.doc)) {
      void loadSnap(item.doc).catch(() => {
        showToast(`快照加载失败：${item.doc}`);
      });
    }
  }

  // 题号按**全局组卷序**分配一次（跨组/跨页不重置）。同题挂多专题时两个组里
  // 显示同一个题号——若按组内序号分配，后者会覆盖前者、两页题号不一致。
  const allMembers = orderItems(members, effectiveOrder);
  /** @type {Map<string, number>} */
  const ordinals = new Map(allMembers.map((x, i) => [x.questionId, i + 1]));

  els.groups.replaceChildren();
  if (!members.length) {
    els.groups.append(el("p", "pk-empty", "题池是空的：去成品页挑题归类，点托盘里的「导出题池」，再回这里点「刷新数据」。"));
  } else if (!visible.length) {
    els.groups.append(el("p", "pk-empty", "当前筛选下没有题。换书/专题/类别或清空筛选看看。"));
  }
  let pageCursor = 1;
  for (const g of grouped) {
    els.groups.append(el("h2", "pk-group-title", `${g.label}（${g.items.length} 道）`));
    /** @type {import("./picked-store.js").PoolItem[]} */
    const groupItems = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const item of g.items) {
      if (seen.has(item.questionId)) continue;
      seen.add(item.questionId);
      groupItems.push(item);
    }
    const stack = renderPaperStack(groupItems, ordinals, pageCursor, state.slotWidthPt, {
      marginTopPt: state.marginTopPt, marginBottomPt: state.marginBottomPt,
      marginLeftPt: state.marginLeftPt, marginRightPt: state.marginRightPt,
    });
    els.groups.append(stack);
    pageCursor += stack.querySelectorAll(".pf-sheet").length;
  }

  renderSources(allMembers, ordinals);

  // 题池：被移出或被筛选藏住的题（不静默丢，逐条列出可加回）
  const inPool = pool.items.filter((x) => removedSet.has(x.questionId) || !visiblePool.includes(x));
  els.poolCount.textContent = inPool.length ? `（${inPool.length} 道）` : "";
  els.poolList.replaceChildren();
  for (const item of inPool) {
    const row = el("div", "pk-pool-item");
    row.append(el("span", "pk-src", `${item.doc} · p${item.page || "?"} · 第${item.number || "?"}题`));
    if (item.status === "needs_review") row.append(el("span", "pk-badge badge-review", "待复核"));
    row.append(el("span", "", item.stem.split("\n")[0]?.slice(0, 60) || ""));
    const add = el("button", "", "加入组卷");
    add.type = "button";
    add.addEventListener("click", () => {
      state.order = addToOrder(state.order, item.questionId);
      state.removed = state.removed.filter((x) => x !== item.questionId);
      save();
      render();
    });
    row.append(add);
    els.poolList.append(row);
  }

  const hidden = members.length - visible.length;
  els.stats.textContent =
    `组卷 ${members.length} 道 · 可见 ${visible.length}` +
    (hidden ? ` · 隐藏 ${hidden}` : "") +
    (state.removed.length ? ` · 已移出 ${state.removed.length}` : "") +
    (exportNote ? ` · ${exportNote}` : "");
  els.gTopic.setAttribute("aria-pressed", String(state.groupBy === "topic"));
  els.gDoc.setAttribute("aria-pressed", String(state.groupBy === "doc"));
}

async function load() {
  const stamp = Date.now();
  const [idxRes, stRes] = await Promise.all([
    fetch(`/data/out/topics/index.json?t=${stamp}`, { cache: "no-store" }),
    fetch(`/data/out/topics/export-status.json?t=${stamp}`, { cache: "no-store" }).catch(() => null),
  ]);
  if (!idxRes.ok) {
    showNotice(`专题数据打不开（HTTP ${idxRes.status}）：去成品页挑题托盘点「导出题池」生成题池，再回这里点刷新。`);
    els.groups.replaceChildren(el("p", "pk-empty", "没有可组卷的题目。"));
    return;
  }
  const raw = await idxRes.json();
  pool = poolFromIndex(raw);
  catNames.clear();
  for (const item of pool.items) for (const c of item.categories) catNames.set(c.id, c.name);
  exportNote = "";
  if (stRes && stRes.ok) {
    const st = await stRes.json().catch(() => null);
    if (st && st.ok === false) exportNote = `上次导出失败 ${st.at || ""}，显示的是旧数据`;
    else if (st && st.indexGeneratedAt && raw.generatedAt && st.indexGeneratedAt !== raw.generatedAt)
      exportNote = "索引与导出状态不一致，请回成品页托盘点「导出题池」";
  } else {
    exportNote = "无导出状态确认";
  }
  showNotice(exportNote ? `数据提示：${exportNote}` : "");
  if (!pool.items.length) {
    showNotice("题池是空的：去成品页挑题归类，点托盘里的「导出题池」，再回这里点「刷新数据」。");
  }
  const askedDoc = new URLSearchParams(location.search).get("doc") || "";
  if (askedDoc && pool.docs.includes(askedDoc) && !els.fDoc.value) state.filters.doc = askedDoc;

  fillSelect(els.fDoc, [{ value: "", label: "全部书" }, ...pool.docs.map((d) => ({ value: d, label: d }))], state.filters.doc);
  fillSelect(els.fTopic, [{ value: "", label: "全部专题" }, ...pool.topics.map((t) => ({ value: t.id, label: t.name }))], state.filters.topicId);
  fillSelect(els.fCat, [{ value: "", label: "全部类别" }, ...[...catNames.entries()].map(([id, name]) => ({ value: id, label: name }))], state.filters.categoryId);
  await loadCloudPrefs();
  refreshPrefControls();
  render();
}


/** 云端偏好同步：350ms 防抖 POST preferences；失败明说，不假装成功。 */
let prefTimer = 0;
function schedulePrefSync() {
  window.clearTimeout(prefTimer);
  prefTimer = window.setTimeout(() => {
    const body = {
      version: 1, slotWidthPt: state.slotWidthPt,
      marginTopPt: state.marginTopPt, marginBottomPt: state.marginBottomPt,
      marginLeftPt: state.marginLeftPt, marginRightPt: state.marginRightPt,
      updatedAt: new Date().toISOString(),
    };
    fetch("/api/teach?scope=preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (res) => {
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || j.ok !== true) throw new Error(`HTTP ${res.status}`);
    }).catch(() => {
      showToast("同步失败，本地已生效");
    });
  }, 350);
}

/** 槽宽/边距工具条状态刷新（数值 + 到限禁用）。 */
function refreshPrefControls() {
  els.slotVal.textContent = `${state.slotWidthPt}pt`;
  els.slotMinus.disabled = state.slotWidthPt <= SLOT_MIN;
  els.slotPlus.disabled = state.slotWidthPt >= SLOT_MAX;
  els.mtVal.textContent = `${state.marginTopPt}pt`;
  els.mtMinus.disabled = state.marginTopPt <= MARGIN_MIN;
  els.mtPlus.disabled = state.marginTopPt >= MARGIN_MAX;
  els.mbVal.textContent = `${state.marginBottomPt}pt`;
  els.mbMinus.disabled = state.marginBottomPt <= MARGIN_MIN;
  els.mbPlus.disabled = state.marginBottomPt >= MARGIN_MAX;
  els.mlVal.textContent = `${state.marginLeftPt}pt`;
  els.mlMinus.disabled = state.marginLeftPt <= MARGIN_MIN;
  els.mlPlus.disabled = state.marginLeftPt >= MARGIN_MAX;
  els.mrVal.textContent = `${state.marginRightPt}pt`;
  els.mrMinus.disabled = state.marginRightPt <= MARGIN_MIN;
  els.mrPlus.disabled = state.marginRightPt >= MARGIN_MAX;
}

/**
 * 加载云端 preferences 覆盖本地旧值；云端不可达沿用本地并提示一次。
 * @returns {Promise<boolean>} true=已读到云端值
 */
async function loadCloudPrefs() {
  try {
    const res = await fetch("/data/out/teach/preferences.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = /** @type {any} */ (await res.json());
    if (!j || typeof j !== "object") throw new Error("bad");
    if (typeof j.slotWidthPt === "number" && Number.isFinite(j.slotWidthPt))
      state.slotWidthPt = Math.min(SLOT_MAX, Math.max(SLOT_MIN, j.slotWidthPt));
    // 四向边距云端优先；旧云端文件只有 marginYPt（上下统一）时迁移为上下同值
    const migY = typeof j.marginYPt === "number" && Number.isFinite(j.marginYPt) ? clampMarginYPt(j.marginYPt) : null;
    if (typeof j.marginTopPt === "number" && Number.isFinite(j.marginTopPt)) state.marginTopPt = clampMarginYPt(j.marginTopPt);
    else if (migY !== null) state.marginTopPt = migY;
    if (typeof j.marginBottomPt === "number" && Number.isFinite(j.marginBottomPt)) state.marginBottomPt = clampMarginYPt(j.marginBottomPt);
    else if (migY !== null) state.marginBottomPt = migY;
    if (typeof j.marginLeftPt === "number" && Number.isFinite(j.marginLeftPt)) state.marginLeftPt = clampMarginYPt(j.marginLeftPt);
    if (typeof j.marginRightPt === "number" && Number.isFinite(j.marginRightPt)) state.marginRightPt = clampMarginYPt(j.marginRightPt);
    save();
    return true;
  } catch {
    showToast("云端偏好不可达，已沿用本地设置");
    return false;
  }
}

els.slotMinus.addEventListener("click", () => {
  state.slotWidthPt = stepSlotWidth(state.slotWidthPt, -1);
  save(); refreshPrefControls(); schedulePrefSync(); render();
});
els.slotPlus.addEventListener("click", () => {
  state.slotWidthPt = stepSlotWidth(state.slotWidthPt, 1);
  save(); refreshPrefControls(); schedulePrefSync(); render();
});
/**
 * 四向边距统一接线：key=状态字段，minus/plus 两个按钮。
 * @param {HTMLButtonElement} minusEl
 * @param {HTMLButtonElement} plusEl
 * @param {"marginTopPt" | "marginBottomPt" | "marginLeftPt" | "marginRightPt"} key
 */
function bindMarginButton(minusEl, plusEl, key) {
  minusEl?.addEventListener("click", () => {
    state[key] = stepMargin(state[key], -1);
    save(); refreshPrefControls(); schedulePrefSync(); render();
  });
  plusEl?.addEventListener("click", () => {
    state[key] = stepMargin(state[key], 1);
    save(); refreshPrefControls(); schedulePrefSync(); render();
  });
}
bindMarginButton(els.mtMinus, els.mtPlus, "marginTopPt");
bindMarginButton(els.mbMinus, els.mbPlus, "marginBottomPt");
bindMarginButton(els.mlMinus, els.mlPlus, "marginLeftPt");
bindMarginButton(els.mrMinus, els.mrPlus, "marginRightPt");
/**
 * 打印前命名（异步）：弹框提醒命名；确认后把名字写进卷面顶部标题并设为文档标题
 * （Chrome 打印另存 PDF 时默认以文档标题命名文件）；取消则不打印。
 * 必须在 `close` 回调里写标题：showModal 的同步返回在 Chrome 里早于 submit 处理。
 * @returns {Promise<boolean>}
 */
function askPaperName() {
  const dlg = /** @type {HTMLDialogElement | null} */ ($("paper-name-dialog"));
  const input = /** @type {HTMLInputElement | null} */ ($("paper-name-input"));
  if (!dlg || !input) return Promise.resolve(true);
  const prev = document.title;
  return new Promise((resolve) => {
    const onSubmit = (/** @type {SubmitEvent} */ e) => {
      e.preventDefault();
      dlg.close("ok");
    };
    const onClose = () => {
      dlg.removeEventListener("close", onClose);
      $("paper-name-form")?.removeEventListener("submit", onSubmit);
      if (dlg.returnValue !== "ok") {
        document.title = prev;
        resolve(false);
        return;
      }
      const name = input.value.trim() || "组卷试卷";
      document.title = name;
      // 标题只进第一页顶部（真实卷子只在首页有题名；多页重复注入是错的）
      const firstSheet = document.querySelector(".pf-sheet");
      if (firstSheet) {
        // 清理历史可能误注入到后续页的残留标题（兼容旧会话）
        for (const s of document.querySelectorAll(".pf-sheet .pf-paper-title")) s.remove();
        const existing = /** @type {HTMLElement | null} */ (firstSheet.querySelector(".pf-paper-title"));
        const t = existing ?? el("div", "pf-paper-title", "");
        if (!firstSheet.contains(t)) firstSheet.prepend(t);
        t.textContent = name;
      }
      showToast(`试卷「${name}」已命名，开始打印`);
      resolve(true);
    };
    dlg.addEventListener("close", onClose);
    $("paper-name-form")?.addEventListener("submit", onSubmit, { once: true });
    try {
      dlg.showModal();
    } catch {
      dlg.removeEventListener("close", onClose);
      resolve(true); // 弹框不可用时不阻断打印
    }
  });
}
els.printBtn.addEventListener("click", async () => {
  if (!(await askPaperName())) return;
  window.print();
});
els.pdfBtn.addEventListener("click", async () => {
  if (!(await askPaperName())) return;
  showToast("在打印对话框选择「另存为 PDF」即可得到可下载文件");
  window.print();
});

els.fDoc.addEventListener("change", () => { state.filters.doc = els.fDoc.value; save(); render(); });
els.fTopic.addEventListener("change", () => { state.filters.topicId = els.fTopic.value; save(); render(); });
els.fCat.addEventListener("change", () => { state.filters.categoryId = els.fCat.value; save(); render(); });
els.gTopic.addEventListener("click", () => { state.groupBy = "topic"; save(); render(); });
els.gDoc.addEventListener("click", () => { state.groupBy = "doc"; save(); render(); });
const refreshBtn = /** @type {HTMLButtonElement | null} */ ($("pk-refresh"));
refreshBtn?.addEventListener("click", () => { snaps.clear(); void load(); });

/** 「其他」菜单（与 stages 页同口径） */
function initOtherMenu() {
  const btn = /** @type {HTMLButtonElement | null} */ ($("other-btn"));
  const menu = $("other-menu");
  if (!btn || !menu) return;
  const close = () => { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (ev) => {
    if (!menu.hidden && !menu.contains(/** @type {Node} */ (ev.target))) close();
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") close(); });
  menu.addEventListener("click", () => close());
}
initOtherMenu();

void load();
