// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。本文件是 DOM 代码，
// **不要**加 `// @ts-check` —— 主 `tsconfig.json` 的 lib 没有 DOM（DECISIONS §95）。
/**
 * stages/ratio-review.js —— 对比页上的「人工核查」浮动按钮（自挂载 ES module）。
 *
 * 用户 2026-11-26 定案：核查入口就放**对比页**，做成一个小浮动按钮；点开是小面板，
 * 集成「判对/错 + 错误类型」的反馈能力。**对比图用对比页自己的**——本模块不另渲染纸面，
 * 只负责「跳到待核页 + 记录判定」，所以看到的画面与对比页逐像素一致（同一条 renderCompare 链）。
 *
 * 数据：
 *   data/out/<docId>/ratio-review.json        核查清单（按页分组，仅 ratio>=5 的待核项）
 *   data/out/feedback/ratio-verdicts.json     判定记录（独立于正式反馈库）
 *
 * 跳页：复用对比页自己的 `#page-jump`（它的 change 已绑 goPage，保滚动位置），
 * 不自己改 state、不自己渲染 —— 单一实现，避免两套逻辑漂移。
 */
import { applyResize, clampPanelRect, parsePanelRect, passedSlop, serializePanelRect } from "./floating-panel.js";

const REVIEW_API = "/api/ratio-review";
const TYPES_KEY = "qseg.review.wrongTypes";
const DEFAULT_TYPES = ["列数判断错", "选项叠字/重叠", "公式/Latex 错", "漏读/多读"];

/** @typedef {{ page:number, qnums:string[], items:Array<{blockIdx:number,ratio:number,w_pt:number,h_pt:number,preview:string,qid:string|null,qnum:string|null}> }} ReviewPage */
/** @type {{ doc:string, pages:ReviewPage[], store:any, idx:number, types:string[] }} */
const state = { doc: "", kind: "ratio", pages: [], store: {}, idx: 0, types: [] };

const h = (/** @type {string} */ tag, /** @type {string} */ cls, /** @type {string} */ text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const btn = (/** @type {string} */ cls, /** @type {string} */ text) => {
  const b = document.createElement("button");
  b.className = cls;
  b.type = "button";
  b.textContent = text;
  return b;
};

/* ── 样式自注入：小型浮动按钮 + 小面板（不遮挡对比视图）── */
const STYLE = `
.rv-fab{position:fixed;right:14px;bottom:calc(128px + env(safe-area-inset-bottom));z-index:54;
 min-height:44px;padding:0 18px;border:1px solid var(--line);border-radius:999px;
 background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:13.5px;cursor:pointer;
 box-shadow:0 8px 22px rgba(43,42,38,.18)}
.rv-panel{position:fixed;right:14px;bottom:calc(180px + env(safe-area-inset-bottom));z-index:56;
 width:min(460px,calc(100vw - 28px));max-height:min(70vh,560px);overflow:auto;padding:12px 14px;
 background:var(--paper);border:1.5px solid var(--line);border-radius:10px;
 box-shadow:0 18px 44px rgba(43,42,38,.26);font-family:var(--sans);color:var(--ink)}
.rv-panel[hidden]{display:none}
.rv-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rv-head b{font-family:var(--serif);font-size:15px}
.rv-head select{min-height:36px;padding:0 8px;border:1px solid var(--line);border-radius:3px;background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:13px}
.rv-prog{margin-left:auto;font-variant-numeric:tabular-nums;color:var(--ink-soft);font-size:12px}
.rv-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
.rv-info{margin-top:8px;font-size:12.5px;line-height:1.65;color:var(--ink-soft)}
.rv-info .ratio{font-family:ui-monospace,Menlo,monospace;color:var(--cinnabar);font-weight:500}
.rv-panel button{min-height:40px;padding:0 14px;border:1px solid var(--line);border-radius:4px;
 background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:13px;cursor:pointer}
.rv-ok{background:var(--azurite)!important;color:#fff!important}
.rv-bad{background:var(--cinnabar)!important;color:#fff!important}
.rv-types{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px}
.rv-types label{display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:0 8px;
 border:1px solid var(--line);border-radius:3px;font-size:12px;cursor:pointer}
.rv-types input{width:16px;height:16px;accent-color:var(--cinnabar)}
.rv-types button{min-height:36px;padding:0 8px;font-size:12px}
.rv-other{width:100%;min-height:36px;padding:6px 8px;border:1px solid var(--line);border-radius:3px;
 background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:13px}
.rv-done{font-size:12px;color:var(--azurite);margin-top:6px}
.rv-msg{font-size:12px;color:var(--cinnabar);margin-left:8px}
.rv-warn{padding:12px;font-size:13px;color:var(--ink-soft)}
/* 拖动/缩放（2026-12-10）：标题行与浮标是把手；缩放命中条为 body 级固定定位层（不进面板滚动区） */
.rv-fab{cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.rv-head{cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.rv-panel.is-dragging{user-select:none;-webkit-user-select:none}
.rv-panel.is-dragging .rv-head{cursor:grabbing}
.rv-panel.is-resizing{user-select:none;-webkit-user-select:none;outline:2px solid color-mix(in srgb,var(--azurite) 45%,transparent);outline-offset:-2px}
.rv-rz{position:fixed;z-index:57;touch-action:none;background:transparent}
.rv-rz:hover{background:color-mix(in srgb,var(--azurite) 14%,transparent)}
.rv-rz-e,.rv-rz-w{cursor:ew-resize}
.rv-rz-n,.rv-rz-s{cursor:ns-resize}
.rv-rz-se,.rv-rz-nw{cursor:nwse-resize}
.rv-rz-sw,.rv-rz-ne{cursor:nesw-resize}
`;
document.head.appendChild(Object.assign(document.createElement("style"), { textContent: STYLE }));

/* ── 挂载 ── */
const fab = btn("rv-fab", "人工核查");
const panel = h("div", "rv-panel");
panel.hidden = true;
document.body.append(fab, panel);

const enc = (/** @type {string} */ s) => encodeURIComponent(s);
const pageKey = (/** @type {ReviewPage} */ pg) => `${state.doc}|${state.kind}|p${pg.page}`;
const cur = () => /** @type {ReviewPage} */ (state.pages[state.idx]);

/** 当前卷：对比页的 doc 在 state 里，页面上以 #page-label / URL 体现；优先 URL。 */
function currentDoc() {
  const q = new URLSearchParams(location.search).get("doc");
  if (q) return q;
  const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("doc-pick"));
  return sel && sel.value ? sel.value : "";
}

async function loadList(/** @type {string} */ doc, /** @type {string} */ kind) {
  const file = kind === "table" ? "table-review.json" : "ratio-review.json";
  const j = await fetch(`/data/out/${enc(doc)}/${file}`).then((r) => (r.ok ? r.json() : null));
  return j ?? { pages: [] };
}
async function loadStore() {
  const j = await fetch(REVIEW_API).then((r) => (r.ok ? r.json() : { ok: false }));
  return j?.ok ? j.store : { verdicts: {} };
}
function loadTypes() {
  try {
    const raw = localStorage.getItem(TYPES_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) return arr.map(String);
    }
  } catch { /* 隐私模式：用默认 */ }
  return [...DEFAULT_TYPES];
}
function saveTypes() {
  try { localStorage.setItem(TYPES_KEY, JSON.stringify(state.types)); } catch { /* 忽略 */ }
}

/**
 * 跳到对比页的某一页：直接驱动它的 #page-jump（change 已绑 goPage，保滚动位置）。
 * 不自己改 state / 不自己渲染 —— 单一实现。
 * @param {number} page1based
 * @returns {boolean} 是否成功
 */
function gotoPage(page1based) {
  const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("page-jump"));
  if (!sel || !sel.options.length) return false;
  const v = String(page1based - 1);
  if (![...sel.options].some((o) => o.value === v)) return false;
  sel.value = v;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/** 对比页当前页（1-based）；读 #page-jump 的选中值 */
function currentPage() {
  const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("page-jump"));
  if (sel && sel.value !== "") return Number(sel.value) + 1;
  const label = document.getElementById("page-label")?.textContent ?? "";
  const m = /第\s*(\d+)/.exec(label);
  return m && m[1] ? Number(m[1]) : 0;
}

/** 找到「包含当前对比页」的待核下标；找不到则取第一个未判的，否则 0 */
function alignToCurrentPage() {
  const now = currentPage();
  const at = state.pages.findIndex((p) => p.page === now);
  if (at >= 0) return at;
  const pending = state.pages.findIndex((p) => !state.store?.verdicts?.[pageKey(p)]);
  return pending >= 0 ? pending : 0;
}

function render() {
  /** @type {HTMLElement | null} */
  let msgEl = null;
  panel.replaceChildren();
  const head = h("div", "rv-head");
  head.append(h("b", "", "人工核查"));
  const sel = document.createElement("select");
  const opt = document.createElement("option");
  opt.value = "ratio"; opt.textContent = "宽高比";
  const optT = document.createElement("option");
  optT.value = "table"; optT.textContent = "表格";
  sel.append(opt, optT); sel.value = state.kind;
  sel.addEventListener("change", async () => {
    state.kind = sel.value === "table" ? "table" : "ratio";
    try {
      const list = await loadList(state.doc, state.kind);
      state.pages = Array.isArray(list.pages) ? list.pages : [];
    } catch { state.pages = []; }
    state.idx = alignToCurrentPage();
    render();
    if (state.pages.length) gotoPage(cur().page);
  });
  head.append(sel);
  head.append(h("span", "rv-prog", state.pages.length ? `${state.idx + 1} / ${state.pages.length}` : "0 / 0"));
  const close = btn("rv-close", "收起");
  close.addEventListener("click", () => closePanel());
  head.append(close);
  panel.append(head);

  if (!state.pages.length) {
    panel.append(h("div", "rv-warn", state.kind === "table" ? `当前卷《${state.doc}》没有表格核查清单（需先生成 table-review.json）。` : `当前卷《${state.doc}》没有宽高比核查清单（需先生成 ratio-review.json）。`));
    syncPanelChrome();
    return;
  }
  const pg = cur();

  // 命中信息
  const info = h("div", "rv-info");
  info.append(h("b", "", `第 ${pg.page} 页 · 题 ${pg.qnums.join("、") || "?"}`));
  panel.append(info);
  for (const it of pg.items) {
    const line = h("div", "rv-info");
    if (state.kind === "table") line.append(document.createTextNode(`块#${it.blockIdx} · `));
    else line.append(h("span", "ratio", String(it.ratio)), document.createTextNode(` · 块#${it.blockIdx} · `));
    line.append(document.createTextNode((it.preview || "").split("\n").join(" ｜ ").slice(0, 120)));
    panel.append(line);
  }

  // 导航：上一待核 / 下一待核（顺带把对比页跳到该页）
  const nav = h("div", "rv-row");
  const prev = btn("rv-prev", "← 上一处");
  prev.disabled = state.idx === 0;
  prev.addEventListener("click", () => {
    state.idx == 0 || state.idx--;
    render();
    gotoPage(cur().page);
  });
  const next = btn("rv-next", "下一处 →");
  next.disabled = state.idx >= state.pages.length - 1;
  next.addEventListener("click", () => {
    if (state.idx < state.pages.length - 1) state.idx++;
    render();
    gotoPage(cur().page);
  });
  const here = btn("rv-here", "定位本页");
  here.addEventListener("click", () => {
    if (!gotoPage(cur().page) && msgEl) msgEl.textContent = "对比页还没加载完，稍等一下";
  });
  nav.append(prev, here, next);
  panel.append(nav);

  // 判定
  const row = h("div", "rv-row");
  const ok = btn("rv-ok", "判：对");
  const bad = btn("rv-bad", "判：错");
  const msg = h("span", "rv-msg", "");
  msgEl = msg;
  row.append(ok, bad, msg);
  panel.append(row);

  const typesBox = h("div", "rv-types");
  panel.append(typesBox);

  const doneBox = h("div", "rv-done");
  panel.append(doneBox);

  /** @type {HTMLInputElement[]} */
  let checks = [];
  /** @param {string[]} [selected] */
  function drawTypes(selected = []) {
    typesBox.replaceChildren();
    checks = [];
    for (const t of state.types) {
      const lab = h("label", "", "");
      const c = document.createElement("input");
      c.type = "checkbox"; c.value = t;
      if (selected.includes(t)) c.checked = true;
      lab.append(c, document.createTextNode(t));
      typesBox.append(lab);
      checks.push(c);
      const del = btn("rv-del", "×");
      del.title = `删除「${t}」`;
      del.addEventListener("click", () => {
        state.types = state.types.filter((x) => x !== t);
        saveTypes();
        drawTypes(checks.filter((x) => x.checked).map((x) => x.value));
      });
      typesBox.append(del);
    }
    const other = document.createElement("input");
    other.className = "rv-other";
    other.placeholder = "其他（填了算一项）";
    const add = btn("rv-add", "＋ 加类型");
    add.addEventListener("click", () => {
      const el2 = /** @type {HTMLInputElement | null} */ (typesBox.querySelector(".rv-other"));
      const name = (el2?.value || "").trim();
      if (!name) { msg.textContent = "先填类型名"; return; }
      if (!state.types.includes(name)) { state.types.push(name); saveTypes(); }
      drawTypes([...checks.filter((x) => x.checked).map((x) => x.value), name]);
    });
    typesBox.append(other, add);
    // 加/删类型重建内容后面板可能变高：同步把手到底部（否则停在旧底边够不着）。
    syncRzHandles();
  }

  const verdict = state.store?.verdicts?.[pageKey(pg)];
  if (verdict) {
    doneBox.textContent = `已判：${verdict.verdict === "wrong" ? "错" : "对"}${(verdict.wrongTypes || []).length ? ` · ${verdict.wrongTypes.join("、")}` : ""}`;
    drawTypes(verdict.wrongTypes || []);
    const o = /** @type {HTMLInputElement | null} */ (typesBox.querySelector(".rv-other"));
    if (o && verdict.note) o.value = verdict.note;
  } else {
    doneBox.textContent = "";
    drawTypes();
  }

  /** @param {"correct"|"wrong"} vd */
  async function submit(vd) {
    const wrongTypes = vd === "wrong" ? checks.filter((c) => c.checked).map((c) => c.value) : [];
    const o = /** @type {HTMLInputElement | null} */ (typesBox.querySelector(".rv-other"));
    const note = vd === "wrong" ? (o?.value || "").trim() : "";
    msg.textContent = "保存中…";
    try {
      const res = await fetch(REVIEW_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: pageKey(pg), verdict: vd, wrongTypes, note }),
      });
      const j = await res.json();
      if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
      state.store = await loadStore();
      msg.textContent = "已保存";
      if (state.idx < state.pages.length - 1) {
        state.idx++;
        render();
        gotoPage(cur().page);
      } else {
        render();
      }
    } catch (e) {
      msg.textContent = `保存失败：${String(e).replace(/^Error:\s*/, "").slice(0, 100)}`;
    }
  }
  ok.addEventListener("click", () => void submit("correct"));
  bad.addEventListener("click", () => void submit("wrong"));
  syncPanelChrome();
}

async function open() {
  panel.hidden = false;
  if (panelRect) applyPanelRect();
  state.doc = currentDoc();
  panel.replaceChildren();
  panel.append(h("div", "rv-warn", "正在读取核查清单…"));
  syncRzHandles();
  try {
    const [list, store] = await Promise.all([loadList(state.doc, state.kind), loadStore()]);
    state.pages = Array.isArray(list.pages) ? list.pages : [];
    state.store = store;
    state.types = loadTypes();
    state.idx = alignToCurrentPage();
    render();
    // 首次打开顺带跳到当前待核页（已经在就不动）
    if (state.pages.length) gotoPage(cur().page);
  } catch (e) {
    panel.replaceChildren();
    panel.append(h("div", "rv-warn", `读取失败：${String(e).slice(0, 160)}`));
    syncPanelChrome();
  }
}

fab.addEventListener("click", () => {
  if (suppressFabClick) { suppressFabClick = false; return; } // 刚拖完浮标：这次 click 是拖动的尾巴，不是开合
  if (panel.hidden) void open(); else closePanel();
});

/* ── 拖动 / 边框缩放 / 尺寸位置持久化（2026-12-10 用户需求；几何数学共用 stages/floating-panel.js）──
   面板把手：标题行；浮标把手：整钮（slop 区分点击开合与拖动）。
   缩放命中条是 body 级固定层（坐标每帧跟面板 rect 同步）：面板本身 overflow:auto，
   把手做成面板子元素会被滚动内容带走（贴边角会被滚到屏外），故独立成层。
   拖过一次即从 right/bottom 锚点转为显式 left/top/width/height，缩放数学才有确定锚边。 */
const RV_PANEL_KEY = "qseg.rvPanelRect";
const RV_FAB_KEY = "qseg.rvFabPos";
const RV_MARGIN = 8;
/** 缩放下限（标题行 + 一行内容能看清的最小面）；上限走视口。 */
const RV_MIN = { minW: 320, minH: 200 };
/** @type {import("./floating-panel.js").PanelRect | null} */
let panelRect = readRect(RV_PANEL_KEY);
/** 浮标只存坐标（尺寸由钮自身决定、不参与落位）；旧存档可能带 w/h，读时剥掉。 @type {import("./floating-panel.js").PanelRect | null} */
let fabRect = (() => { const r = readRect(RV_FAB_KEY); return r ? { x: r.x, y: r.y } : null; })();
/** 刚拖完浮标时吞掉紧随的 click（拖动尾巴不该把面板开/关掉）。 */
let suppressFabClick = false;

/** @param {string} key @returns {import("./floating-panel.js").PanelRect | null} */
function readRect(key) {
  try { return parsePanelRect(localStorage.getItem(key)); } catch { return null; }
}
/** @param {string} key @param {import("./floating-panel.js").PanelRect} rect */
function saveRect(key, rect) {
  try { localStorage.setItem(key, serializePanelRect(rect)); } catch { /* 隐私模式：本次会话内仍生效 */ }
}
/** @param {string} key */
function removeRect(key) {
  try { localStorage.removeItem(key); } catch { /* 同上 */ }
}
/** 视口尺寸（不用 innerWidth：含经典滚动条）。 */
function rvViewport() {
  return { w: document.documentElement.clientWidth || window.innerWidth, h: document.documentElement.clientHeight || window.innerHeight };
}

/* 缩放命中条（body 级固定层）：8 方向，位置由 syncRzHandles 按面板 rect 写。 */
const rzHandles = [];
for (const edge of ["e", "w", "n", "s", "se", "sw", "ne", "nw"]) {
  const hd = h("div", `rv-rz rv-rz-${edge}`);
  hd.dataset.edge = edge;
  const isCorner = edge.length === 2;
  hd.style.width = `${isCorner ? 20 : 14}px`;
  hd.style.height = `${isCorner ? 20 : 14}px`;
  hd.hidden = true;
  document.body.append(hd);
  rzHandles.push(hd);
}
/** 把命中条贴到面板四边/四角（面板隐藏时整层藏起）。 */
function syncRzHandles() {
  const show = !panel.hidden;
  const r = panel.getBoundingClientRect();
  for (const hd of rzHandles) {
    hd.hidden = !show;
    if (!show) continue;
    const edge = hd.dataset.edge ?? "se";
    const cs = getComputedStyle(hd);
    const w = hd.offsetWidth || parseFloat(cs.width) || 14;
    const hh = hd.offsetHeight || parseFloat(cs.height) || 14;
    let x = r.left, y = r.top;
    if (edge.includes("e")) x = r.right - w / 2;
    if (edge.includes("w")) x = r.left - w / 2;
    if (edge.includes("n")) y = r.top - hh / 2;
    if (edge.includes("s")) y = r.bottom - hh / 2;
    // 四角（se/sw/ne/nw）不得吃边条的 span 拉满修正：以尾字判边会误中四角把南角顶到顶部。
    if (edge.length === 1 && (edge === "e" || edge === "w")) { /* 横边条已定横向，纵向拉满 */ y = r.top + 18; }
    if (edge.length === 1 && (edge === "n" || edge === "s")) { /* 纵边条已定纵向，横向拉满 */ x = r.left + 18; }
    hd.style.left = `${x}px`;
    hd.style.top = `${y}px`;
    if (edge === "e" || edge === "w") { hd.style.width = `${w}px`; hd.style.height = `${Math.max(0, r.height - 36)}px`; }
    else if (edge === "n" || edge === "s") { hd.style.width = `${Math.max(0, r.width - 36)}px`; hd.style.height = `${hh}px`; }
    else { hd.style.width = `${w}px`; hd.style.height = `${hh}px`; }
  }
}

/** 应用面板 rect（只在可见时调用）：null = 清内联回样式表默认停靠。无尺寸的老形状不写 width/height。 */
function applyPanelRect() {
  if (!panelRect) {
    panel.style.left = panel.style.top = panel.style.right = panel.style.bottom = "";
    panel.style.width = panel.style.height = panel.style.maxHeight = "";
    syncRzHandles();
    return;
  }
  const clamped = clampPanelRect(
    { ...panelRect, w: panelRect.w ?? panel.offsetWidth, h: panelRect.h ?? panel.offsetHeight },
    rvViewport(), RV_MIN, RV_MARGIN,
  );
  panelRect = {
    x: clamped.x, y: clamped.y,
    ...(panelRect.w === undefined ? {} : { w: clamped.w }),
    ...(panelRect.h === undefined ? {} : { h: clamped.h }),
  };
  panel.style.left = `${panelRect.x}px`;
  panel.style.top = `${panelRect.y}px`;
  panel.style.right = "auto";
  panel.style.bottom = "auto";
  panel.style.width = panelRect.w === undefined ? "" : `${panelRect.w}px`;
  panel.style.height = panelRect.h === undefined ? "" : `${panelRect.h}px`;
  panel.style.maxHeight = panelRect.h === undefined ? "" : "none";
  syncRzHandles();
}
function closePanel() {
  panel.hidden = true;
  syncRzHandles();
}
/** 面板内容每次重建后调用：重新量尺寸定位命中条（标题把手的指针绑定在常驻 head 元素上，不随 render 变）。 */
function syncPanelChrome() {
  attachHeadDrag();
  if (!panel.hidden) applyPanelRect();
  else syncRzHandles();
}

/* 标题行拖动：排除行内按钮/下拉（它们照常点），其余区域是把手。
   head 元素每次 render 都重建 ⇒ 由 syncPanelChrome 在每次重建后重绑（dataset 防重复绑）。 */
/** @type {{ id: number, startX: number, startY: number, origX: number, origY: number, moved: boolean } | null} */
let rvDrag = null;
/** @param {PointerEvent} e */
function endRvDrag(e) {
  if (!rvDrag || e.pointerId !== rvDrag.id) return;
  const moved = rvDrag.moved;
  rvDrag = null;
  panel.classList.remove("is-dragging");
  if (moved && panelRect) saveRect(RV_PANEL_KEY, panelRect);
  syncRzHandles();
}
function attachHeadDrag() {
  const headEl = panel.querySelector(".rv-head");
  if (!headEl || headEl.dataset.rvDragBound === "1") return;
  headEl.dataset.rvDragBound = "1";
  headEl.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest("button,select,input,label")) return;
    const r = panel.getBoundingClientRect();
    rvDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: r.left, origY: r.top, moved: false };
    try { headEl.setPointerCapture(e.pointerId); } catch { /* 指针已不在：退回不捕获 */ }
  });
  headEl.addEventListener("pointermove", (e) => {
    if (!rvDrag || e.pointerId !== rvDrag.id) return;
    const dx = e.clientX - rvDrag.startX;
    const dy = e.clientY - rvDrag.startY;
    if (!rvDrag.moved) {
      if (!passedSlop(dx, dy)) return;
      rvDrag.moved = true;
      panel.classList.add("is-dragging");
      const r = panel.getBoundingClientRect();
      // 第一次真拖到：钉住当前真实 rect（锚点转 left/top，尺寸显式写出），之后缩放数学有确定起点
      panelRect = { x: r.left, y: r.top, w: panelRect?.w ?? r.width, h: panelRect?.h ?? r.height };
    }
    const clamped = clampPanelRect(
      { x: rvDrag.origX + dx, y: rvDrag.origY + dy, w: panelRect?.w ?? panel.offsetWidth, h: panelRect?.h ?? panel.offsetHeight },
      rvViewport(), RV_MIN, RV_MARGIN,
    );
    panelRect = { ...panelRect, x: clamped.x, y: clamped.y };
    applyPanelRect();
  });
  headEl.addEventListener("pointerup", endRvDrag);
  headEl.addEventListener("pointercancel", endRvDrag);
  headEl.addEventListener("lostpointercapture", endRvDrag);
}

/* 边框/四角缩放（命中条层） */
for (const hd of rzHandles) {
  /** @type {{ id: number, edge: import("./floating-panel.js").ResizeEdge, startX: number, startY: number, orig: import("./floating-panel.js").PanelRect, moved: boolean } | null} */
  let rz = null;
  hd.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const edge = /** @type {import("./floating-panel.js").ResizeEdge} */ (hd.dataset.edge ?? "se");
    const r = panel.getBoundingClientRect();
    rz = { id: e.pointerId, edge, startX: e.clientX, startY: e.clientY, orig: { x: r.left, y: r.top, w: r.width, h: r.height }, moved: false };
    try { hd.setPointerCapture(e.pointerId); } catch { /* 指针已不在：退回不捕获 */ }
  });
  hd.addEventListener("pointermove", (e) => {
    if (!rz || e.pointerId !== rz.id) return;
    const dx = e.clientX - rz.startX;
    const dy = e.clientY - rz.startY;
    if (!rz.moved) {
      if (!passedSlop(dx, dy)) return;
      rz.moved = true;
      panel.classList.add("is-resizing");
    }
    panelRect = applyResize(rz.orig, rz.edge, dx, dy, rvViewport(), RV_MIN, RV_MARGIN);
    applyPanelRect();
  });
  const endRz = (/** @type {PointerEvent} */ e) => {
    if (!rz || e.pointerId !== rz.id) return;
    const moved = rz.moved;
    rz = null;
    panel.classList.remove("is-resizing");
    if (moved && panelRect) saveRect(RV_PANEL_KEY, panelRect);
    syncRzHandles();
  };
  hd.addEventListener("pointerup", endRz);
  hd.addEventListener("pointercancel", endRz);
  hd.addEventListener("lostpointercapture", endRz);
}

/* 浮标拖动：整钮是把手，点击（未过 slop）仍开合面板；位置持久化，回来用存的坐标。 */
function applyFabRect() {
  if (!fabRect) return;
  // 只存 x/y：夹取时 w/h 取钮当前实测尺寸仅供边界计算，不回写 fabRect。
  const r = fab.getBoundingClientRect();
  const clamped = clampPanelRect(
    { x: fabRect.x, y: fabRect.y, w: r.width, h: r.height },
    rvViewport(), { minW: 1, minH: 1 }, RV_MARGIN,
  );
  fab.style.left = `${clamped.x}px`;
  fab.style.top = `${clamped.y}px`;
  fab.style.right = "auto";
  fab.style.bottom = "auto";
}
/** @type {{ id: number, startX: number, startY: number, origX: number, origY: number, moved: boolean } | null} */
let fabDrag = null;
fab.addEventListener("pointerdown", (e) => {
  if (!e.isPrimary) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  const r = fab.getBoundingClientRect();
  fabDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: r.left, origY: r.top, moved: false };
  try { fab.setPointerCapture(e.pointerId); } catch { /* 指针已不在：退回不捕获，click 仍可达 */ }
});
fab.addEventListener("pointermove", (e) => {
  if (!fabDrag || e.pointerId !== fabDrag.id) return;
  const dx = e.clientX - fabDrag.startX;
  const dy = e.clientY - fabDrag.startY;
  if (!fabDrag.moved) {
    if (!passedSlop(dx, dy)) return;
    fabDrag.moved = true;
    const r = fab.getBoundingClientRect();
    fabRect = { x: r.left, y: r.top };
  }
  const clamped = clampPanelRect(
    { x: fabDrag.origX + dx, y: fabDrag.origY + dy, w: fab.offsetWidth, h: fab.offsetHeight },
    rvViewport(), { minW: 1, minH: 1 }, RV_MARGIN,
  );
  fabRect = { ...fabRect, x: clamped.x, y: clamped.y };
  applyFabRect();
});
/** @param {PointerEvent} e */
function endFabDrag(e) {
  if (!fabDrag || e.pointerId !== fabDrag.id) return;
  const moved = fabDrag.moved;
  fabDrag = null;
  // 只有正常抬手（pointerup）后才会跟一个 click，需吞掉；pointercancel/lostpointercapture 无 click 跟随，
  // 此时若置 true 会把下一次真点击吞掉，故只在 pointerup 置位，其余路径清残留。
  suppressFabClick = e.type === "pointerup" && moved;
  if (moved && fabRect) saveRect(RV_FAB_KEY, fabRect);
}
fab.addEventListener("pointerup", endFabDrag);
fab.addEventListener("pointercancel", endFabDrag);
fab.addEventListener("lostpointercapture", endFabDrag);

/** 视口变化：面板与浮标分别回夹（浮标隐藏不可见时也要夹：下次打开在屏内）。 */
function rvReclamp() {
  if (!panel.hidden && panelRect) applyPanelRect();
  else syncRzHandles();
  if (fabRect) applyFabRect();
}
window.addEventListener("resize", rvReclamp);
window.addEventListener("orientationchange", () => { rvReclamp(); setTimeout(rvReclamp, 300); });
const rvVv = window.visualViewport;
if (rvVv) rvVv.addEventListener("resize", rvReclamp);
if (typeof ResizeObserver !== "undefined") {
  // panelRect 为 null（未拖过、走样式表停靠）时手动同步把手：面板长高后底边把手不跟丢。
  new ResizeObserver(() => { if (!panel.hidden) { if (panelRect) applyPanelRect(); else syncRzHandles(); } }).observe(panel);
}
// 初次落位（在 fab/panel 已挂 body 后执行）：恢复上次拖过的浮标位置
applyFabRect();
