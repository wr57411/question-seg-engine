// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。本文件是 DOM 代码，
// **不要**加 `// @ts-check` —— 主 `tsconfig.json` 的 lib 没有 DOM，一旦本文件被 TS 测试 import
// 进主程序，`HTMLElement` / `document` 会被判成未知名字（DECISIONS §95）。
/**
 * picked/picked.js —— 组卷预览页（B-103 渲染链路：母版裁窗 + 整体等比缩放）。
 *
 * 核心思路（B-103，2026-12-14）：**成品页怎么画，组卷页就从画好的整页上裁下这道题，
 * 再整体等比缩小。** 不再对「单题子集页」调整渲染参数重画（那会改变整页统计量，
 * 实测 78% 的块字号跑偏，见 docs/issues/B-103 §2），也不再改写任何块的字号/位置：
 *
 * - 母版（规格一）：每个 (册, 页, paneW) 用与成品页逐项相同的参数整页画一次
 *   （共享渲染器，只此一处调用），挂进常驻测量壳等引擎挂载后逻辑（表格实测收字号、
 *   绕排顺延）跑完并几何签名稳定后冻结，缓存 detached 整页克隆 + 逐块几何（k=1）。
 * - 段节点（规格二）：每题每个片段从母版按块克隆组装（性能硬要求：按块组装，
 *   整页克隆+删块 100 段要 362ms、按块组装 1.5ms），窗口 = 本段块内容盒并集 + 留白，
 *   DOM 契约 article.pf-q[data-question-id][data-doc][data-page][data-band][data-k]
 *   > .pf-head + .pf-win（overflow:hidden，内联宽高=缩放后像素）
 *   > .pf-scale（transform:scale(k)，负 left/top）> .canvas 克隆 > .blk[data-bi]。
 *   验收探针 scripts/picked-verify.mjs 按此契约逐块量测，类名与 data 属性一字不能差。
 * - 纸面几何（规格三）：栏可用宽在测量壳里用同宽骨架**实测**；每段只缩不放的单一
 *   倍数 k（fitScale），行式分页（paginateFlow，跨栏行 .pf-row-wide）。
 * - 不静默失败（规格五）：母版未就绪/渲染失败/零节点都有显式兜底 article，
 *   出处清单对 k<0.9、孤儿块、借入、兜底逐行标记。
 *
 * 数据：`topics/index.json` + 按 doc 懒加载 `stages.json`。
 * 状态：组卷序/筛选/分组存 localStorage，不影响 teach 归属。
 * 解耦红线：只消费快照 JSON + picked/* 纯逻辑 + stages/reconstruct.js，不 import src/。
 */

import { el, enc, renderPaper } from "../stages/reconstruct.js";
import { prettifyLatex, prettifyLatexForDisplay } from "../stages/latex-display.js";
import {
  addToOrder,
  applyFilters,
  clampMarginYPt,
  estimateAnswerHeightPt,
  groupPool,
  hasAnswerOfItem,
  orderItems,
  parseState,
  poolFromIndex,
  removeFromOrder,
  reorder,
  segmentsOf,
  serializeState,
  stepMargin,
  stepSlotWidth,
  bandsOf,
  fitScale,
  needsWide,
  paneWidthOf,
  stripQuestionNumber,
  SCALE_FLOOR,
  SLOT_MAX,
  SLOT_MIN,
  MARGIN_MAX,
  MARGIN_MIN,
} from "./picked-store.js";
import { BAND_GAP_PT, paginateFlow } from "./paper-flow.js";

const LS_KEY = "qseg.picked.v1";
const LONG_PRESS_MS = 380;

/** pt → CSS px（96dpi 口径，与纸面 CSS 同式）。 */
const PX_PER_PT = 4 / 3;
/** 段窗口留白（规格二）：左右各 4pt、上下各 6pt。 */
const WIN_PAD_X_PT = 4;
const WIN_PAD_Y_PT = 6;
/** .pf-head 固定高（px，规格二/三）。 */
const HEAD_PX = 20;
/** 页脚预留（pt，规格三）。 */
const FOOT_PT = 24;
/** 打印纸宽：A4 210mm @96dpi（规格四 beforeprint 判据）。 */
const PRINT_W_PX = 793.7;
/** 纸面最大宽（px）：A4 596pt × 4/3。 */
const SHEET_MAX_W_PX = 794.67;
/** 母版冻结帧数下限 / 上限（规格一：引擎顺延最多重试 30 帧）。 */
const FREEZE_MIN_FRAMES = 3;
const FREEZE_MAX_FRAMES = 45;
/** 母版/段未就绪时的占位估高（pt）。 */
const SEG_PENDING_H_PT = 120;

/** @typedef {{ pages: { index: number, questions: { id: string, blocks: number[], startsHere?: boolean, number?: string }[], blocks: any[], width: number, height: number, columns?: number }[] }} Snap */
/** @typedef {Snap["pages"][number]} SnapPage */
/**
 * 母版：与成品页同参整页画好并冻结后的快照（detached）。
 * @typedef {{
 *   canvas: HTMLElement,
 *   nodeOf: Map<string, HTMLElement>,
 *   geo: Map<string, { x: number, y: number, w: number, h: number, cw: number, ch: number }>,
 *   originX: number,
 *   originY: number,
 *   canvasW: number,
 *   canvasH: number,
 * }} Master
 */
/**
 * 段产物：从母版按块组装的窗口裁剪（k=1 几何 + 待缩放克隆）。
 * @typedef {{
 *   canvas?: HTMLElement,
 *   win?: { x: number, y: number, w: number, h: number },
 *   orphan: number,
 *   borrowedCount: number,
 *   borrowedTable?: boolean,
 *   zero?: boolean,
 * }} Bundle
 */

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
  ansToggle: /** @type {HTMLButtonElement} */ ($("pk-answers")),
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
/** @type {Map<string, Promise<Snap>>} 进行中的快照加载（按 doc 去重）。 */
const snapJobs = new Map();
/** @type {Set<string>} 快照加载失败的册：不再自动重试（「刷新数据」清除）。 */
const snapFailed = new Set();
/** 母版缓存：null = 渲染失败（规格一）。缺条目 = 未就绪。 */
/** @type {Map<string, Master | null>} */
const masters = new Map();
/** @type {Map<string, Promise<Master | null>>} 进行中的母版渲染（按 key 去重）。 */
const masterJobs = new Map();
/** 段克隆缓存：key=(doc, page, 片段块下标串, paneW, 剥号标志)（规格二）。 */
/** @type {Map<string, Bundle>} */
const segCache = new Map();
/** 当前 paneW（成品页纸面宽口径）；变化 ⇒ 清母版与段克隆。 */
let curPaneW = paneWidthOf(window.innerWidth);
/** 打印重排时的纸宽覆盖（>0 = 打印几何）；afterprint 清零。 */
let paperWidthOverride = 0;
/** 出处清单标记：qid → { kMin, orphan, borrowed, borrowedTable, wide, reason }。 */
/** @type {Map<string, { kMin: number, orphan: number, borrowed: boolean, borrowedTable: boolean, wide: boolean, reason: string }>} */
const qMeta = new Map();
/** @type {Map<string, string>} */
const catNames = new Map();
/** @type {Map<string, import("./picked-store.js").PoolItem>} */
const byId = new Map();
let exportNote = "";
let renderGen = 0;
let renderQueued = false;
let dragBusy = false;
let renderDirty = false;
/**
 * 段實測高快取（px→pt）：`paneW|questionId#band` → pt。分頁估高與實際渲染高偏差
 * 可達 90pt（答案文本折行/分式行高估不准），只靠估算會溢出叠印；
 * 渲染後實測校正一輪（見 calibrateHeights），後續 render 直接用實測值。
 * @type {Map<string, number>}
 */
const measuredHeights = new Map();
let heightsCalibrated = false;
/** 最近一次 render 的全局組卷序與題號（卷末答案節點用）。 */
/** @type {import("./picked-store.js").PoolItem[]} */
let lastAllMembers = [];
/** @type {Map<string, number>} */
let lastOrdinals = new Map();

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

/* ── 渲染生命周期（规格四：rAF 合批，一帧最多一次） ────────────── */

function scheduleRender() {
  if (dragBusy) {
    // 拖动排序进行中不重排：只置 dirty，pointerup 后统一再排。
    renderDirty = true;
    return;
  }
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

/** @param {string} doc */
async function loadSnap(doc) {
  const hit = snaps.get(doc);
  if (hit) return hit;
  const job = snapJobs.get(doc);
  if (job) return job;
  const p = (async () => {
    const res = await fetch(`/data/out/${enc(doc)}/stages.json`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const snap = /** @type {Snap} */ (await res.json());
    snaps.set(doc, snap);
    snapJobs.delete(doc);
    return snap;
  })();
  snapJobs.set(doc, p);
  p.catch(() => {
    snapJobs.delete(doc);
    snapFailed.add(doc);
    scheduleRender();
  });
  return p;
}

/** 清空三个缓存：快照、母版、段克隆（「刷新数据」与 paneW 变化共用）。 */
function clearRenderCaches() {
  snapJobs.clear();
  masters.clear();
  masterJobs.clear();
  segCache.clear();
}

/* ── 规格一：测量壳与母版 ──────────────────────────────────────── */

/**
 * 常驻测量壳：position:fixed + width/height 0 + overflow:hidden（不用 visibility:hidden
 * ——那会撑出横向滚动；也不用 display:none——那让 clientHeight=0，引擎挂载后逻辑
 * 永不执行）。内层 2400px、字体与 .pf-sheet 同值，保证折行/实测口径与纸面一致。
 * @returns {HTMLElement} 内层容器（母版挂这里）
 */
function ensureMeasureShell() {
  let shell = document.getElementById("pk-measure");
  if (!shell) {
    shell = document.createElement("div");
    shell.id = "pk-measure";
    shell.className = "pk-measure";
    const inner = document.createElement("div");
    inner.style.width = "2400px";
    inner.style.fontFamily = '"Songti SC","SimSun","Noto Serif CJK SC",serif';
    shell.append(inner);
    document.body.append(shell);
  }
  return /** @type {HTMLElement} */ (shell.firstElementChild);
}

/** @param {string} doc @param {number} pageIndex @param {number} paneW */
function masterKeyOf(doc, pageIndex, paneW) {
  return `${doc}|${pageIndex}|${paneW}`;
}

/**
 * 母版就绪（带去重）。完成/失败都会 scheduleRender 让占位段换成真段。
 * @param {string} doc @param {number} pageIndex @param {number} paneW
 * @returns {Promise<Master | null>}
 */
function ensureMaster(doc, pageIndex, paneW) {
  const key = masterKeyOf(doc, pageIndex, paneW);
  if (masters.has(key)) return Promise.resolve(masters.get(key) ?? null);
  let job = masterJobs.get(key);
  if (!job) {
    job = buildMaster(doc, pageIndex, paneW)
      .then((m) => {
        // resize 换 paneW 会清空缓存；此间完成的旧 paneW 母版不得写回（竞态防护）。
        if (paneW === curPaneW) masters.set(key, m);
        masterJobs.delete(key);
        return /** @type {Master | null} */ (m);
      })
      .catch((e) => {
        console.error(`[picked] 母版渲染失败：${doc} p${pageIndex}`, e);
        if (paneW === curPaneW) masters.set(key, null);
        masterJobs.delete(key);
        return null;
      })
      .then((m) => {
        scheduleRender();
        return m;
      });
    masterJobs.set(key, job);
  }
  return job;
}

/**
 * 冻结等待（规格一）：只数 requestAnimationFrame——至少 3 帧，且相邻两帧的几何签名
 * 相等（所有 .blk 的 offsetTop/offsetHeight + 表格内联字号）才冻结；上限 45 帧
 * （引擎 applyReflowShift 最多重试 30 帧）。禁止 setTimeout 兜底提前冻结。
 * @param {HTMLElement} canvas
 * @returns {Promise<void>}
 */
function freezeMaster(canvas) {
  return new Promise((resolve) => {
    const sigOf = () => {
      const parts = [];
      for (const node of canvas.querySelectorAll(".blk")) {
        const e = /** @type {HTMLElement} */ (node);
        parts.push(e.offsetTop, e.offsetHeight);
        // 表格字号（引擎挂载后实测收缩）变化会反映在 table 的内联 style 里。
        const tb = e.querySelector("table");
        if (tb) parts.push(tb.style.cssText);
      }
      return parts.join("|");
    };
    let frames = 0;
    let prev = /** @type {string | null} */ (null);
    const step = () => {
      frames += 1;
      const sig = sigOf();
      if (frames >= FREEZE_MIN_FRAMES && sig === prev) {
        resolve();
        return;
      }
      prev = sig;
      if (frames >= FREEZE_MAX_FRAMES) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/**
 * 画一份母版：与成品页逐项相同的参数整页调共享渲染器（本文件唯一调用点），
 * 挂测量壳（挂 wrap——引擎的表格实测收字号以 wrap 为根，必须 isConnected 才跑），
 * 冻结后读逐块几何（k=1，相对 canvas padding edge）并克隆整页存档。
 * @param {string} doc @param {number} pageIndex @param {number} paneW
 * @returns {Promise<Master>}
 */
async function buildMaster(doc, pageIndex, paneW) {
  const snap = snaps.get(doc);
  const page = snap?.pages[pageIndex];
  if (!snap || !page) throw new Error(`快照未就绪：${doc} 第${pageIndex}页`);
  const host = ensureMeasureShell();
  const paper = renderPaper(page, {
    doc,
    paneW,
    optionLayout: true,
    candidateStyle: false,
    ocrFill: false,
    diagnostics: false,
  });
  const canvas = paper.canvas;
  host.append(paper.wrap);
  await freezeMaster(canvas);
  /** @type {Master["geo"]} */
  const geo = new Map();
  /** @type {Master["nodeOf"]} */
  const nodeOf = new Map();
  for (const node of canvas.querySelectorAll(".blk[data-bi]")) {
    const bi = node.getAttribute("data-bi") || "";
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    // 内容盒：文本块取 .txt 实测溢出宽/高的最大值；无 .txt（图片/表格）= 块框本身。
    const txt = node.querySelector(".txt");
    const cw = txt ? Math.max(w, txt.scrollWidth) : w;
    const ch = txt ? Math.max(h, txt.offsetTop + txt.scrollHeight) : h;
    geo.set(bi, { x: node.offsetLeft, y: node.offsetTop, w, h, cw, ch });
    nodeOf.set(bi, node);
  }
  /** @type {Master} */
  const m = {
    canvas: /** @type {HTMLElement} */ (canvas.cloneNode(true)),
    nodeOf,
    geo,
    originX: canvas.clientLeft,
    originY: canvas.clientTop,
    canvasW: canvas.offsetWidth,
    canvasH: canvas.offsetHeight,
  };
  paper.wrap.remove(); // 原节点移出测量壳（克隆已存档）
  return m;
}

/* ── 规格二：段组装（按块克隆 + 窗口 + 孤儿 + 借入 + 剥号） ───────── */

/**
 * 被抑制块的借入查找：在母版里找「块框包含被抑制块快照 bbox 中心」的节点
 * （快照 bbox pt→px 乘 innerW/page.width，即母版 canvas 实宽/页逻辑宽）。
 * 同时回报借入节点里是否含表格块（.blk-table）——上游把图/表误识别成表时借入的
 * 是噪声表，与真内容叠在窗口里，须在出处清单标 needs_review 让用户对原卷页图核对
 * （不静默丢：p117/p254 的借入表是题面答案表，必须保留）。
 * @param {Master} m @param {SnapPage} page @param {number[]} suppressed @param {Set<number>} visSet
 * @returns {{ bi: Set<number>, hasTable: boolean }}
 */
function findBorrowed(m, page, suppressed, visSet) {
  /** @type {Set<number>} */
  const out = new Set();
  let hasTable = false;
  if (!suppressed.length) return { bi: out, hasTable };
  const kx = m.canvasW / (page.width || 1);
  const ky = m.canvasH / (page.height || 1);
  for (const bi of suppressed) {
    const b = page.blocks[bi];
    if (!b || !Array.isArray(b.bbox) || b.bbox.length < 4) continue;
    const cx = ((b.bbox[0] + b.bbox[2]) / 2) * kx;
    const cy = ((b.bbox[1] + b.bbox[3]) / 2) * ky;
    for (const [key, g] of m.geo) {
      const n = Number(key);
      if (visSet.has(n) || out.has(n)) continue;
      if (cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h) {
        out.add(n);
        const node = m.nodeOf.get(key);
        if (node && (node.classList.contains("blk-table") || node.querySelector("table"))) hasTable = true;
        break;
      }
    }
  }
  return { bi: out, hasTable };
}

/**
 * 段窗口（px，k=1，相对 canvas padding edge）：可见集各块内容盒并集
 * 外加留白（左右 4pt、上下 6pt ×4/3），w≥40px、h≥12px。
 * @param {Master} m @param {number[]} visList
 */
function windowOf(m, visList) {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const bi of visList) {
    const g = m.geo.get(String(bi));
    if (!g) continue;
    x0 = Math.min(x0, g.x);
    y0 = Math.min(y0, g.y);
    x1 = Math.max(x1, g.x + g.cw);
    y1 = Math.max(y1, g.y + g.ch);
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 40, h: 12 };
  const padX = WIN_PAD_X_PT * PX_PER_PT;
  const padY = WIN_PAD_Y_PT * PX_PER_PT;
  const x = Math.max(0, x0 - padX);
  const y = Math.max(0, y0 - padY);
  return {
    x,
    y,
    w: Math.max(40, x1 + padX - x),
    h: Math.max(12, y1 + padY - y),
  };
}

/**
 * 孤儿检测（只计数、不并入）：母版中不属于本题也非借入、与窗口相交面积 ≥ 自身
 * 面积 50%，且是图片块或文本去空白后长度 ≥ 14 的块数。
 * @param {Master} m @param {{ x: number, y: number, w: number, h: number }} win @param {Set<number>} mine
 */
function countOrphans(m, win, mine) {
  let n = 0;
  for (const [key, g] of m.geo) {
    if (mine.has(Number(key))) continue;
    const ix = Math.min(g.x + g.cw, win.x + win.w) - Math.max(g.x, win.x);
    const iy = Math.min(g.y + g.ch, win.y + win.h) - Math.max(g.y, win.y);
    if (ix <= 0 || iy <= 0) continue;
    const self = g.cw * g.ch;
    if (self > 0 && ix * iy < self * 0.5) continue;
    const node = m.nodeOf.get(key);
    if (!node) continue;
    const isImg = node.querySelector("img") != null;
    const textLen = (node.textContent || "").replace(/\s+/g, "").length;
    if (isImg || textLen >= 14) n += 1;
  }
  return n;
}

/**
 * 按块组装段画布：母版壳（cloneNode false，保留内联宽/纵横比样式）+ 可见集逐块克隆
 * （按 data-bi 升序）。**整页克隆+删块已被实测否决**（100 段 362ms vs 按块 1.5ms）。
 * 借入块（被成品页表格覆盖/合并抑制而从邻块借入的节点）加 `blk-borrowed` 标记——
 * 验收探针 scripts/picked-verify.mjs 凭此把 V4「多块」豁免计数，其余块集差异仍判红。
 * @param {Master} m @param {number[]} visList @param {Set<number>} [borrowedBi]
 */
function assembleCanvas(m, visList, borrowedBi) {
  const cv = /** @type {HTMLElement} */ (m.canvas.cloneNode(false));
  for (const bi of visList) {
    const src = m.nodeOf.get(String(bi));
    if (!src) continue;
    const c = /** @type {HTMLElement} */ (src.cloneNode(true));
    if (borrowedBi && borrowedBi.has(bi)) c.classList.add("blk-borrowed");
    cv.append(c);
  }
  return cv;
}

/**
 * 剥行首原题号（只对该题第一个片段调用）。**探针契约（逐字）**：在可见集里按块顺序
 * 找第一个含 .txt 的已渲染块，只对它尝试；其 .txt 的第一个子节点必须是文本节点，
 * 才对该文本节点剥（stripQuestionNumber，stripped 为真才写回该文本节点）；
 * 首子节点是元素或正则没命中 ⇒ 不剥、也不继续找下一个块（禁止对 .txt 整体赋
 * textContent——那会压平公式 HTML）。
 * @param {HTMLElement} canvas @param {number[]} visList @param {string} number
 */
function stripLeadingNumber(canvas, visList, number) {
  if (!number) return;
  for (const bi of visList) {
    const node = canvas.querySelector(`.blk[data-bi="${bi}"]`);
    if (!node) continue;
    const txt = node.querySelector(".txt");
    if (!txt) continue; // 还没到第一个含 .txt 的块，继续找
    const first = txt.firstChild;
    if (!first || first.nodeType !== Node.TEXT_NODE) return;
    const r = stripQuestionNumber(first.textContent || "", number);
    if (r.stripped) first.textContent = r.text;
    return;
  }
}

/** @param {string} doc @param {number} pageIndex @param {number[]} visList @param {boolean} strip */
function bundleKeyOf(doc, pageIndex, visList, strip) {
  return `${doc}|${pageIndex}|${curPaneW}|${strip ? "s" : "n"}|${visList.join(",")}`;
}

/**
 * 一个片段 → 段产物（带缓存）。可见集 = 本段块中母版实际有节点的；有块被成品页
 * 抑制（表格覆盖/去重合并）时按 bbox 中心借入覆盖节点并扩窗，否则题会缺内容；
 * 一个自己的节点都没有且无借入 ⇒ zero（走规格五兜底）。
 * @param {import("./picked-store.js").PoolItem} item @param {SnapPage} page @param {number} pageIndex @param {number[]} bandBlocks @param {boolean} strip
 * @returns {Bundle & { visList: number[], pending?: boolean, failed?: boolean }}
 */
function segmentBundle(item, page, pageIndex, bandBlocks, strip) {
  const mk = masterKeyOf(item.doc, pageIndex, curPaneW);
  const m = masters.get(mk);
  /** @type {Bundle & { visList: number[] }} */
  const miss = { orphan: 0, borrowedCount: 0, visList: [] };
  if (m === undefined) return { ...miss, zero: false, pending: true };
  if (m === null) return { ...miss, zero: false, failed: true };
  const visSet = new Set();
  for (const bi of bandBlocks) if (m.geo.has(String(bi))) visSet.add(bi);
  const suppressed = bandBlocks.filter((bi) => !m.geo.has(String(bi)));
  const borrowed = findBorrowed(m, page, suppressed, visSet);
  const visList = [...visSet, ...borrowed.bi].sort((a, b) => a - b);
  const bk = bundleKeyOf(item.doc, pageIndex, visList, strip);
  let b = segCache.get(bk);
  if (!b) {
    if (!visList.length) {
      b = { orphan: 0, borrowedCount: 0, zero: true };
    } else {
      const win = windowOf(m, visList);
      const canvas = assembleCanvas(m, visList, borrowed.bi);
      if (strip) stripLeadingNumber(canvas, visList, item.number);
      b = { canvas, win, orphan: countOrphans(m, win, new Set(visList)), borrowedCount: borrowed.bi.size, borrowedTable: borrowed.hasTable };
    }
    segCache.set(bk, b);
  }
  return { ...b, visList };
}

/** 段画布进 DOM：缓存原型空闲就移动复用，被占用（同题多专题的另一个组）就克隆。 */
/** @param {Bundle} b */
function takeBundleCanvas(b) {
  if (!b.canvas) return null;
  if (!b.canvas.isConnected) return b.canvas;
  return /** @type {HTMLElement} */ (b.canvas.cloneNode(true));
}

/* ── 规格三：纸面几何（骨架实测）与单一倍数 ─────────────────────── */

/** 屏幕纸宽：容器可用宽与 A4 上限取小（与 CSS min(100%, 794.7px) 同式）。 */
function paperWidthOf() {
  if (paperWidthOverride > 0) return paperWidthOverride;
  const avail = els.groups.clientWidth - 24; // #pk-groups 左右 padding 各 12px
  return Math.min(SHEET_MAX_W_PX, Math.max(320, avail));
}

/**
 * 纸面几何**实测**（规格三硬要求）：测量壳里放与真实纸面同宽的骨架
 * （.pf-sheet > .pf-rows > .pf-row > .pf-col ×2，带当前四向边距），读栏宽与内边距。
 * 分页用的 pageHeightPt 与 fitScale 的 availH 必须出自同一次度量。
 * print 媒体下 fixed 壳会被打印布局排除（clientHeight=0 ⇒ capPx 崩到 60 ⇒ k 全错），
 * 故 beforeprint 的打印几何改挂 body 流内（host 参数），屏幕几何仍走 #pk-measure。
 * @param {number} paperW @param {{ marginTopPt: number, marginBottomPt: number, marginLeftPt: number, marginRightPt: number }} margins
 * @param {HTMLElement} [host] 骨架挂载点（缺省 = #pk-measure 内层）
 */
function measurePaperGeometry(paperW, margins, host) {
  const attach = host || ensureMeasureShell();
  const skel = el("section", "pf-sheet");
  skel.style.width = `${paperW}px`;
  setSheetVars(skel, margins);
  const rows = el("div", "pf-rows");
  const row = el("div", "pf-row");
  const colL = el("div", "pf-col pf-col-left");
  const colR = el("div", "pf-col pf-col-right");
  row.append(colL, colR);
  rows.append(row);
  skel.append(rows);
  attach.append(skel);
  const colW = Math.max(80, colL.clientWidth);
  const gapPx = parseFloat(getComputedStyle(row).columnGap || "") || 16 * PX_PER_PT;
  const cs = getComputedStyle(skel);
  const padT = parseFloat(cs.paddingTop) || 0;
  const padB = parseFloat(cs.paddingBottom) || 0;
  const capPx = Math.max(60, skel.clientHeight - padT - padB - FOOT_PT * PX_PER_PT);
  skel.remove();
  return {
    paperW,
    colW,
    gapPx,
    capPx,
    wideW: 2 * colW + gapPx,
    pageHeightPt: (capPx * 3) / 4,
  };
}

/**
 * 单段的 k 与分页高度（规格三）：只缩不放的单一倍数；跨栏与否由 needsWide 判。
 * @param {{ x: number, y: number, w: number, h: number }} win
 * @param {number} colW @param {number} wideW @param {number} capPx @param {number} slotPx
 */
function scaleFor(win, colW, wideW, capPx, slotPx) {
  const availH = Math.max(60, capPx - HEAD_PX);
  const kNarrow = fitScale(Math.min(slotPx, colW), win.w, availH, win.h);
  const kWide = fitScale(wideW, win.w, availH, win.h);
  const wide = needsWide(kNarrow, kWide);
  // k 统一取 4 位小数：data-k、transform、窗口尺寸、分页高度全部同值（探针 ±0.001 对齐）。
  const k = parseFloat((wide ? kWide : kNarrow).toFixed(4));
  return { k, wide, heightPt: ((HEAD_PX + win.h * k) * 3) / 4 };
}

/** @param {HTMLElement} node @param {{ marginTopPt: number, marginBottomPt: number, marginLeftPt: number, marginRightPt: number }} margins */
function setSheetVars(node, margins) {
  node.style.setProperty("--pf-margin-top", `${margins.marginTopPt}pt`);
  node.style.setProperty("--pf-margin-bottom", `${margins.marginBottomPt}pt`);
  node.style.setProperty("--pf-margin-left", `${margins.marginLeftPt}pt`);
  node.style.setProperty("--pf-margin-right", `${margins.marginRightPt}pt`);
}

/**
 * 出处清单标记的归并（同题多专题/多段取并）。
 * @param {string} qid
 * @param {{ k?: number, orphan?: number, borrowed?: boolean, borrowedTable?: boolean, wide?: boolean, reason?: string }} patch
 */
function noteMeta(
  qid,
  patch,
) {
  const cur = qMeta.get(qid) || { kMin: 1, orphan: 0, borrowed: false, borrowedTable: false, wide: false, reason: "" };
  if (typeof patch.k === "number") cur.kMin = Math.min(cur.kMin, patch.k);
  if (patch.orphan) cur.orphan += patch.orphan;
  if (patch.borrowed) cur.borrowed = true;
  if (patch.borrowedTable) cur.borrowedTable = true;
  if (patch.wide) cur.wide = true;
  if (patch.reason && !cur.reason) cur.reason = patch.reason;
  qMeta.set(qid, cur);
}

/* ── 规格二/四：段描述 → article.pf-q ───────────────────────────── */

/**
 * 一道题 → 段描述列表（data-band 从 0 起按出现顺序连续编号：跨页题的每页片段、
 * 以及同页拆出的左右段统一编号；同题多专题时每组各渲染一次完整序列）。
 * @param {import("./picked-store.js").PoolItem} item @param {number} ordinal
 */
function segmentDescriptors(item, ordinal) {
  /** @type {any[]} */
  const out = [];
  const snap = snaps.get(item.doc);
  if (!snap) {
    out.push({
      item,
      ordinal,
      segIdx: 0,
      bandIdx: 0,
      bandGlobal: 0,
      pageIndex: null,
      page: null,
      kind: snapFailed.has(item.doc) ? "failed" : "pending",
      reason: snapFailed.has(item.doc) ? "快照加载失败" : "排版中",
    });
    return out;
  }
  const segs = segmentsOf(snap, item.questionId);
  if (!segs.length) {
    out.push({
      item,
      ordinal,
      segIdx: 0,
      bandIdx: 0,
      bandGlobal: 0,
      pageIndex: null,
      page: null,
      kind: "failed",
      reason: "快照中未找到本题片段",
    });
    return out;
  }
  let g = 0;
  for (let si = 0; si < segs.length; si++) {
    const sg = segs[si];
    const page = /** @type {SnapPage} */ (snap.pages[sg.pageIndex]);
    if (!page) {
      out.push({ item, ordinal, segIdx: si, bandIdx: 0, bandGlobal: g, pageIndex: sg.pageIndex, page: null, kind: "failed", reason: "快照缺这一页" });
      g += 1;
      continue;
    }
    const bands = bandsOf(page, sg.blocks);
    if (!bands.length) {
      out.push({ item, ordinal, segIdx: si, bandIdx: 0, bandGlobal: g, pageIndex: sg.pageIndex, page, kind: "failed", reason: "片段无块" });
      g += 1;
      continue;
    }
    for (let bi = 0; bi < bands.length; bi++) {
      out.push({
        item,
        ordinal,
        segIdx: si,
        bandIdx: bi,
        bandGlobal: g,
        pageIndex: sg.pageIndex,
        page,
        bandBlocks: bands[bi],
        kind: "ok",
      });
      g += 1;
    }
  }
  return out;
}

/** 纸外操作钮（移出 / 原页）：沿用现状行为，只挂该题第一个片段。 */
/** @param {import("./picked-store.js").PoolItem} item */
function buildActs(item) {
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
  jump.title = "在成品页定位到这道题（画面中央）核对";
  jump.addEventListener("click", () => {
    window.open(`/final/?doc=${enc(item.doc)}&qid=${enc(item.questionId)}&page=${item.page || 1}`, "_blank", "noopener");
  });
  acts.append(rm, jump);
  return acts;
}

/**
 * 答案区节点（B-105 打印带答案）：每道题的段窗口下方附答案字母/解析/答案图。
 * 无答案（旧 index 未连答案导出）→ null（不渲染；这类题已在 render 排除出卷面）。
 * 答案文本含 LaTeX 源码（$...$），必须经 prettifyLatex 转 HTML（与题面同源），
 * 禁止 textContent 直写（会显示源码、压平分式）。
 * @param {import("./picked-store.js").PoolItem} item
 * @returns {HTMLElement | null}
 */
function answerNode(item) {
  if (!hasAnswerOfItem(item)) return null;
  const box = el("div", "pf-answer");
  box.append(el("span", "pf-answer-label", "答案"));
  box.append(answerBodyOf(item));
  return box;
}

/**
 * 答案正文（解析文本 + 答案图），屏幕每题后与卷末集中答案共用同一实现。
 * @param {import("./picked-store.js").PoolItem} item
 * @returns {HTMLElement}
 */
function answerBodyOf(item) {
  const box = el("div", "pf-answer-body");
  if (item.answerText) {
    const p = el("p", "pf-answer-text");
    p.innerHTML = prettifyLatexForDisplay(item.answerText);
    box.append(p);
  } else if (item.answerKey) {
    box.append(el("p", "pf-answer-text", item.answerKey));
  }
  for (const im of item.answerImages ?? []) {
    const img = el("img", "pf-answer-img");
    img.src = `/data/out/${enc(im.doc)}/images/${enc(im.path)}`;
    img.alt = "答案图";
    img.loading = "lazy";
    box.append(img);
  }
  return box;
}

/**
 * 卷末集中答案节点（B-105 grill 定案）：打印带答案时追加在所有题目之后，
 * 按全局组卷序逐题（完整版：字母+解析+图）。beforeprint 插入、afterprint 移除。
 * @returns {HTMLElement}
 */
function buildAnswerKeyNode() {
  const sec = el("section", "pf-answer-key");
  sec.setAttribute("aria-label", "参考答案");
  sec.append(el("h2", "pf-answer-key-title", "参考答案"));
  for (const item of lastAllMembers) {
    if (!hasAnswerOfItem(item)) continue;
    const row = el("div", "pf-answer-row");
    row.append(el("span", "pf-answer-num", `${lastOrdinals.get(item.questionId) ?? ""}.`));
    row.append(answerBodyOf(item));
    sec.append(row);
  }
  return sec;
}

/**
 * 段描述 → article.pf-q（探针 DOM 契约，类名与 data 属性一字不能差）：
 * article.pf-q[data-question-id][data-doc][data-page][data-band][data-k]
 *   > .pf-head(.pf-num + .pf-shrink?) + .pf-win > .pf-scale > .canvas 克隆
 *   续段（band>0）在成品页原样续接、卷面不标「续」（用户定案 2026-12-14）：
 *   不渲染题号段头（分页高度仍按含段头 20px 估算 ⇒ 实际更矮、不会溢出）
 * @param {any} d 段描述（segmentDescriptors 产物，renderPaperStack 里补全 kind/bundle/k）
 */
function segmentArticle(d) {
  const box = el("article", "pf-q");
  box.dataset.questionId = d.item.questionId;
  box.dataset.doc = d.item.doc;
  box.dataset.band = String(d.bandGlobal);
  if (d.pageIndex != null && d.pageIndex >= 0) box.dataset.page = String(d.pageIndex);
  const head = el("div", "pf-head");
  if (d.bandGlobal === 0) {
    head.append(el("span", "pf-num", `${d.ordinal}.`));
    box.append(head);
  }
  // 续段不显示题号也不显示「续」字（用户定案 2026-12-14：成品页原样续接，卷面不标续；
  // 分页高度仍按含段头 20px 估算 ⇒ 实际更矮、不会溢出，只是估算偏保守）。
  // 缩放标记（k<0.9）须显示，故续段在需要标记时仍渲染 head（只含 shrink）。
  if (d.kind === "ok" && d.bundle && d.bundle.win && d.bundle.canvas) {
    box.dataset.k = String(d.k);
    if (d.k < SCALE_FLOOR) {
      // 用户口径：缩到 90% 以下须显式标明（屏幕与打印都可见，见 CSS）。
      const shrink = el("span", "pf-shrink", `缩 ${Math.round(d.k * 100)}%`);
      shrink.title = `为放进栏宽已整体等比缩小：成品页排版 ×${d.k.toFixed(4)}`;
      head.append(shrink);
      if (!box.contains(head)) box.append(head); // 续段未渲染题号段头时，只有缩放标记才挂段头（在 win 之前）
    }
    const win = el("div", "pf-win");
    win.style.width = `${(d.win.w * d.k).toFixed(2)}px`;
    win.style.height = `${(d.win.h * d.k).toFixed(2)}px`;
    const scale = el("div", "pf-scale");
    // 负偏移含 originX/Y（canvas 1px border 占位保留，border-color 由 CSS 透明化）。
    scale.style.left = `${(-((d.originX || 0) + d.win.x) * d.k).toFixed(2)}px`;
    scale.style.top = `${(-((d.originY || 0) + d.win.y) * d.k).toFixed(2)}px`;
    scale.style.transform = `scale(${d.k})`;
    const cvs = takeBundleCanvas(d.bundle);
    if (cvs) scale.append(cvs);
    win.append(scale);
    box.append(win);
    // B-105 打印带答案：每题窗口下方附答案区（高度已计入 d.heightPt 分页估高）；
    // 只渲染在首段，续段不重复整段答案。
    const ans = state.showAnswers && d.bandGlobal === 0 ? answerNode(d.item) : null;
    if (ans) box.append(ans);
  } else if (d.kind === "pending") {
    box.classList.add("pf-pending");
    box.append(el("p", "pf-fallback", "【排版中…】"));
  } else {
    box.classList.add("pf-fallback");
    const text =
      d.kind === "zero"
        ? "【本题内容在成品页里位于表格/合并块内，无法单独裁出】"
        : `【版式渲染失败】${d.reason || ""}`;
    box.append(el("p", "pf-fallback", text));
    if (d.kind !== "zero" && d.item.stem) box.append(el("p", "pf-fallback", d.item.stem));
    const jump = el("button", "pf-act", "原页");
    jump.type = "button";
    jump.title = "在成品页定位到这道题（画面中央）核对";
    jump.addEventListener("click", () => {
      window.open(`/final/?doc=${enc(d.item.doc)}&qid=${enc(d.item.questionId)}&page=${d.item.page || 1}`, "_blank", "noopener");
    });
    box.append(jump);
  }
  if (d.segIdx === 0 && d.bandIdx === 0) box.append(buildActs(d.item));
  return box;
}

/* ── 规格三/四：一叠 A4 纸（行式分页） ─────────────────────────── */

/**
 * 一组题 → 一叠 A4 纸。母版未就绪的题先排占位（【排版中…】），就绪回调统一
 * scheduleRender 重排。页码全局连续（多专题组接续）。
 * @param {import("./picked-store.js").PoolItem[]} items
 * @param {Map<string, number>} ordinals
 * @param {number} pageStart 本组首页的全局页码
 * @param {number} slotPt 当前双栏槽宽（pt，用户可调）
 * @param {{ marginTopPt: number, marginBottomPt: number, marginLeftPt: number, marginRightPt: number }} margins
 */
/**
 * @param {import("./picked-store.js").PoolItem[]} items
 * @param {Map<string, number>} ordinals
 * @param {number} pageStart
 * @param {number} slotPt
 * @param {{ marginTopPt: number, marginBottomPt: number, marginLeftPt: number, marginRightPt: number }} margins
 * @param {HTMLElement} [geomHost] 纸面几何骨架挂载点（打印重排时传 document.body）
 */
function renderPaperStack(items, ordinals, pageStart, slotPt, margins, geomHost) {
  const stack = el("div", "pf-stack");
  setSheetVars(stack, margins);
  const geom = measurePaperGeometry(paperWidthOf(), margins, geomHost);
  const slotPx = slotPt * PX_PER_PT;
  /** @type {any[]} */
  const descs = [];
  for (const item of items) {
    descs.push(...segmentDescriptors(item, ordinals.get(item.questionId) ?? 0));
  }
  const byKey = new Map();
  /** @type {{ key: string, questionId: string, heightPt: number, wide: boolean }[]} */
  const flowItems = [];
  for (const d of descs) {
    const key = `${d.item.questionId}#${d.bandGlobal}`;
    if (d.kind === "ok") {
      const mk = masterKeyOf(d.item.doc, d.pageIndex, curPaneW);
      const m = masters.get(mk);
      if (m === undefined) {
        void ensureMaster(d.item.doc, d.pageIndex, curPaneW);
        d.kind = "pending";
        d.reason = "排版中";
      } else if (m === null) {
        d.kind = "failed";
        d.reason = "母版渲染失败";
      } else {
        const b = segmentBundle(d.item, d.page, d.pageIndex, d.bandBlocks, d.bandGlobal === 0);
        if (b.pending) {
          d.kind = "pending";
          d.reason = "排版中";
        } else if (b.failed) {
          d.kind = "failed";
          d.reason = "母版渲染失败";
        } else if (b.zero) {
          d.kind = "zero";
        } else if (!b.win || !b.canvas) {
          d.kind = "failed";
          d.reason = "段窗口计算失败";
        } else {
          d.bundle = b;
          d.win = b.win;
          d.originX = m.originX;
          d.originY = m.originY;
          const sc = scaleFor(b.win, geom.colW, geom.wideW, geom.capPx, slotPx);
          d.k = sc.k;
          d.wide = sc.wide;
          // B-105 打印带答案：段高含答案区估高（按落位栏宽的 pt），避免答案溢出栏底被裁。
          // 答案只渲染在该题首段（续段不重复整段答案）。
          const ansColPt = (sc.wide ? geom.wideW : geom.colW) * (3 / 4);
          d.heightPt = sc.heightPt + (state.showAnswers && d.bandGlobal === 0 ? estimateAnswerHeightPt(d.item, ansColPt) : 0);
          noteMeta(d.item.questionId, { k: sc.k, orphan: b.orphan, borrowed: b.borrowedCount > 0, borrowedTable: !!b.borrowedTable, wide: sc.wide });
        }
      }
    }
    if (d.kind !== "ok") {
      noteMeta(d.item.questionId, { reason: d.reason || d.kind });
    }
    byKey.set(key, d);
    flowItems.push({
      key,
      questionId: d.item.questionId,
      heightPt: typeof d.heightPt === "number" ? d.heightPt : SEG_PENDING_H_PT,
      wide: d.kind === "ok" && !!d.wide,
    });
  }
  const flow = paginateFlow(flowItems, { pageHeightPt: geom.pageHeightPt, gapPt: BAND_GAP_PT });
  flow.pages.forEach((page, pi) => {
    const sheet = el("section", "pf-sheet");
    setSheetVars(sheet, margins);
    const rowsBox = el("div", "pf-rows");
    /** @type {HTMLElement | null} */
    let lastNormalRow = null;
    for (const row of page.rows) {
      const wideKeys = row.wide || [];
      const rowEl = el("div", wideKeys.length ? "pf-row pf-row-wide" : "pf-row");
      if (wideKeys.length) {
        const col = el("div", "pf-col pf-col-full");
        for (const key of wideKeys) {
          const d = byKey.get(key);
          if (d) col.append(segmentArticle(d));
        }
        rowEl.append(col);
      } else {
        const colL = el("div", "pf-col pf-col-left");
        const colR = el("div", "pf-col pf-col-right");
        for (const key of row.left || []) {
          const d = byKey.get(key);
          if (d) colL.append(segmentArticle(d));
        }
        for (const key of row.right || []) {
          const d = byKey.get(key);
          if (d) colR.append(segmentArticle(d));
        }
        rowEl.append(colL, colR);
        lastNormalRow = rowEl;
      }
      rowsBox.append(rowEl);
    }
    // 每页最后一个双栏行撑满剩余高度，让中线画到底（规格三）。
    if (lastNormalRow) lastNormalRow.classList.add("pf-row-fill");
    sheet.append(rowsBox);
    sheet.append(el("div", "pf-foot", `— ${pageStart + pi} —`));
    stack.append(sheet);
  });
  return stack;
}

/* ── 纸外出处清单（规格五：逐行标记） ──────────────────────────── */

/**
 * 纸外出处清单（来源完全移出纸面）。长按行拖动改组卷序。
 * 标记（屏幕可见即可）：k<0.9 ⇒ 前缀 ⚠ + title「缩放至 NN%」；orphan>0 ⇒ 前缀
 * Needs review + title 写明数量；借入 ⇒ title 说明；兜底 ⇒ 行内写明原因。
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
    const meta = qMeta.get(item.questionId);
    if (meta) {
      if (meta.kMin < SCALE_FLOOR) {
        const warn = el("span", "pf-src-flag", "⚠");
        warn.title = `缩放至 ${Math.round(meta.kMin * 100)}%`;
        row.append(warn);
      }
      if (meta.orphan > 0) {
        const flag = el("span", "pf-src-flag", "Needs review");
        flag.title = `题窗内有 ${meta.orphan} 个未归属的文本/图片块，请对照成品页核对`;
        row.append(flag);
      }
      if (meta.borrowed) row.title = "本题部分内容取自表格/合并块";
      // 宽块题（成品页块越线造成的宽题）在组卷页走跨栏整行、不缩放；用户口径：
      // 等成品页排版解决后它自然表现为跨栏，此处只如实说明，不改数据。
      if (meta.wide) row.title = (row.title ? row.title + "；" : "") + "本题在成品页排版异常（块越线），组卷页按跨栏整行显示";
      if (meta.borrowedTable) {
        // 借入块里含表格：p117/p254 是题面答案表（必须保留），p102 是上游把图注
        // 误识别成的噪声表（与真图重叠）。一律标 needs_review 让用户对原卷页图核对。
        const flag = el("span", "pf-src-flag", "Needs review");
        flag.title = "本题窗口内含借入的表格块（可能是题面答案表，也可能是上游误识别的噪声表），请对照原卷页图核对";
        row.append(flag);
      }
      if (meta.reason) row.append(el("span", "pf-src-flag", `【${meta.reason}】`));
    }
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
      dragBusy = true;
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
  const endDrag = () => {
    dragBusy = false;
    if (renderDirty) {
      renderDirty = false;
      render();
    }
  };
  row.addEventListener("pointerup", (ev) => {
    window.clearTimeout(timer);
    if (!dragging) {
      endDrag();
      return;
    }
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
    }
    endDrag();
    row.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); }, { once: true, capture: true });
  });
  row.addEventListener("pointercancel", () => {
    window.clearTimeout(timer);
    dragging = false;
    row.classList.remove("dragging");
    endDrag();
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

/**
 * @param {HTMLElement} [geomHost] 纸面几何骨架挂载点（打印重排时传 document.body，
 *   否则缺省走 #pk-measure 测量壳）
 */
function render(geomHost) {
  if (!pool) return;
  const gen = ++renderGen;
  const t0 = performance.now();
  const filters = state.filters;
  const visiblePool = applyFilters(pool.items, filters);
  const removedSet = new Set(state.removed);
  const memberIds = pool.items.map((x) => x.questionId).filter((id) => !removedSet.has(id));
  const effectiveOrder = state.order.filter((id) => memberIds.includes(id));
  for (const id of memberIds) if (!effectiveOrder.includes(id)) effectiveOrder.push(id);
  state.order = effectiveOrder;

  // 无答案题不进组卷（B-105，用户定案）：即使旧 index 已把它放进 order，
  // render 也排除——它会出现在下方题池并标「⚠ 无答案」（不静默消失）。
  const members = pool.items.filter((x) => !removedSet.has(x.questionId) && hasAnswerOfItem(x));
  const visible = applyFilters(members, filters);
  const grouped = groupPool(visible, effectiveOrder, state.groupBy);
  byId.clear();
  for (const item of members) byId.set(item.questionId, item);

  // 按需加载快照（Map 缓存去重）；完成/失败都会 scheduleRender 重排。
  for (const item of visible) {
    if (!snaps.has(item.doc) && !snapFailed.has(item.doc)) {
      void loadSnap(item.doc)
        .then(() => scheduleRender())
        .catch(() => {
          showToast(`快照加载失败：${item.doc}`);
        });
    }
  }

  // 题号按**全局组卷序**分配一次（跨组/跨页不重置）。同题挂多专题时两个组里
  // 显示同一个题号——若按组内序号分配，后者会覆盖前者、两页题号不一致。
  const allMembers = orderItems(members, effectiveOrder);
  /** @type {Map<string, number>} */
  const ordinals = new Map(allMembers.map((x, i) => [x.questionId, i + 1]));
  lastAllMembers = allMembers;
  lastOrdinals = ordinals;

  qMeta.clear();
  els.groups.replaceChildren();
  if (!members.length) {
    els.groups.append(el("p", "pk-empty", "题池是空的：去成品页挑题归类，点托盘里的「导出题池」，再回这里点「刷新数据」。"));
  } else if (!visible.length) {
    els.groups.append(el("p", "pk-empty", "当前筛选下没有题。换书/专题/类别或清空筛选看看。"));
  }
  let pageCursor = 1;
  let segTotal = 0;
  let sheetTotal = 0;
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
    }, geomHost);
    els.groups.append(stack);
    segTotal += stack.querySelectorAll("article.pf-q").length;
    const sheets = stack.querySelectorAll(".pf-sheet").length;
    sheetTotal += sheets;
    pageCursor += sheets;
  }

  renderSources(allMembers, ordinals);

  // 题池：被移出或被筛选藏住的题（不静默丢，逐条列出可加回）
  // B-105：无答案题始终留在题池并标「⚠ 无答案」（不能加入组卷），不静默消失。
  const inPool = pool.items.filter((x) => removedSet.has(x.questionId) || !visiblePool.includes(x) || !hasAnswerOfItem(x));
  els.poolCount.textContent = inPool.length ? `（${inPool.length} 道）` : "";
  els.poolList.replaceChildren();
  for (const item of inPool) {
    const row = el("div", "pk-pool-item");
    row.append(el("span", "pk-src", `${item.doc} · p${item.page || "?"} · 第${item.number || "?"}题`));
    if (item.status === "needs_review") row.append(el("span", "pk-badge badge-review", "待复核"));
    const noAns = !hasAnswerOfItem(item);
    if (noAns) row.append(el("span", "pk-badge badge-review", "⚠ 无答案"));
    row.append(el("span", "", item.stem.split("\n")[0]?.slice(0, 60) || ""));
    const add = el("button", "", "加入组卷");
    add.type = "button";
    if (noAns) {
      add.disabled = true;
      add.title = "无答案的题不能加入组卷（导出时未连答案或答案册未配对）";
    }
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
  if (segTotal > 0) {
    console.info(`[picked] render#${gen}: ${segTotal} 段 ${sheetTotal} 页，耗时 ${Math.round(performance.now() - t0)}ms`);
  }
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
      showAnswers: !!state.showAnswers,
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
  els.ansToggle?.setAttribute("aria-pressed", String(!!state.showAnswers));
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
    if (typeof j.showAnswers === "boolean") state.showAnswers = j.showAnswers;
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
/** 本次打印是否带答案（B-105）：弹框勾选决定，默认带；beforeprint 时据此切 .no-answers。 */
let printWithAnswers = true;

/**
 * 打印前命名（异步）：弹框提醒命名并问是否连答案打印（默认勾选）；
 * 确认后把名字写进卷面顶部标题并设为文档标题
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
      // B-105：本次是否连答案打印（弹框勾选，默认勾选；缺省勾选框时按默认带）
      const ansChk = /** @type {HTMLInputElement | null} */ ($("paper-include-answers"));
      printWithAnswers = !ansChk || ansChk.checked;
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
// 答案开关（B-105 grill 定案）：只管屏幕显示，默认关；打印由弹框勾选定（卷末集中）。
els.ansToggle?.addEventListener("click", () => {
  state.showAnswers = !state.showAnswers;
  save(); refreshPrefControls(); schedulePrefSync(); scheduleRender();
});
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
refreshBtn?.addEventListener("click", () => {
  snaps.clear();
  snapFailed.clear();
  clearRenderCaches();
  void load();
});

/* ── 规格四：resize 与打印生命周期 ─────────────────────────────── */

let resizeTimer = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    const pw = paneWidthOf(window.innerWidth);
    if (pw !== curPaneW) {
      // 成品页纸面宽口径变了 ⇒ 旧母版整体作废（字号/折行全是旧 paneW 的）。
      curPaneW = pw;
      masters.clear();
      masterJobs.clear();
      segCache.clear();
    }
    scheduleRender();
  }, 160);
});

window.addEventListener("beforeprint", () => {
  // B-105 grill 定案：打印带答案时在全部题目后追加卷末集中答案（每题后答案由 CSS 打印规则隐藏）。
  document.querySelector(".pf-answer-key")?.remove();
  if (printWithAnswers) els.groups.append(buildAnswerKeyNode());
  // 屏幕纸宽与打印纸宽（A4 210mm @96dpi）相差 > 1px 时，用打印几何同步重排一次
  // （只改 k/窗口尺寸/分页——母版与 paneW 无关，不重建）。
  // 打印媒体下 #pk-measure（fixed）会被打印布局排除 ⇒ 骨架挂 body 流内量测。
  const screenW = Math.min(SHEET_MAX_W_PX, Math.max(320, els.groups.clientWidth - 24));
  if (Math.abs(screenW - PRINT_W_PX) > 1) {
    paperWidthOverride = PRINT_W_PX;
    render(document.body);
  }
});
window.addEventListener("afterprint", () => {
  document.querySelector(".pf-answer-key")?.remove();
  // Chrome 在 afterprint 时媒体查询仍是 print（切回 screen 是异步的），此时立即
  // 重排会再次量到打印几何 ⇒ 等 print 媒体退出（rAF 轮询，上限 2s）再排回屏幕几何。
  paperWidthOverride = 0;
  const waitScreen = (/** @type {number} */ tries = 0) => {
    if (!window.matchMedia("(media: print)").matches && !window.matchMedia("print").matches) {
      scheduleRender();
      return;
    }
    if (tries > 40) {
      // 超时兜底：媒体仍是 print 时禁止用 #pk-measure（fixed 壳打印下量不到高 ⇒ capPx 崩 ⇒ k 全错）；
      // 改用 body 流内骨架量打印几何（与 beforeprint 同路），等媒体切回 screen 后下一次 render 自愈。
      render(document.body);
      return;
    }
    requestAnimationFrame(() => waitScreen(tries + 1));
  };
  waitScreen();
});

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
