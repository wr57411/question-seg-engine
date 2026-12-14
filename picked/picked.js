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
 * 渲染：`paper-flow.js` 纯逻辑做块序列与 A4 分页，本文件用统一字号/行距生成 DOM；
 *       **不再用 renderPaper 的绝对定位**（那是成品页/对比页的保真纸面，职责不同）。
 * 状态：组卷序/筛选/分组存 localStorage，不影响 teach 归属。
 *
 * 解耦红线：只消费快照 JSON + picked/* 纯逻辑 + stages/latex-display.js，不 import src/。
 */

import { el, enc } from "../stages/reconstruct.js";
import { prettifyLatex } from "../stages/latex-display.js";
import { parseTableHtml } from "../stages/table-html.js";
import {
  addToOrder,
  applyFilters,
  groupPool,
  orderItems,
  parseState,
  poolFromIndex,
  removeFromOrder,
  reorder,
  serializeState,
} from "./picked-store.js";
import { A4, flowBlocks, paginate } from "./paper-flow.js";

const LS_KEY = "qseg.picked.v1";
const LONG_PRESS_MS = 380;

/** @typedef {{ pages: { index: number, questions: { id: string, blocks: number[] }[], blocks: any[] }[] }} Snap */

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
 * 块 → DOM（统一字号/行距；公式走 prettifyLatex 的 HTML 片段）。
 * @param {import("./paper-flow.js").FlowBlock} b
 * @param {string} doc
 * @returns {HTMLElement}
 */
function blockNode(b, doc) {
  if (b.kind === "image") {
    const wrap = el("div", "pf-fig");
    if (b.img) {
      const img = el("img", "pf-img");
      const safe = String(b.img).split("/").map(encodeURIComponent).join("/");
      img.src = `/data/out/${enc(doc)}/images/${safe}`;
      img.alt = "题目插图";
      img.loading = "lazy";
      wrap.append(img);
    } else {
      wrap.append(el("span", "pf-missing", "（原图缺失）"));
    }
    return wrap;
  }
  if (b.kind === "table") {
    const wrap = el("div", "pf-fig");
    // 与 reconstruct.js tableNode 同口径：crop 优先（整表裁图）；crop 是相对 doc
    // 目录的路径（table-crops/…），不是 images/ 下的裸文件名。
    if (b.crop) {
      const img = el("img", "pf-img");
      const rel = String(b.crop).replace(/^\/+/, "");
      img.src = `/data/out/${enc(doc)}/${rel.split("/").map(enc).join("/")}`;
      img.alt = "题目表格";
      img.loading = "lazy";
      wrap.append(img);
    } else if (b.html) {
      // 不直接 innerHTML：parseTableHtml 只取 rowspan/colspan/单元格文本重建网格，
      // 单元格里的图单独按 doc 根拼路径（与 reconstruct.js tableNode 同源）。
      const parsed = parseTableHtml(b.html);
      const table = document.createElement("table");
      for (const row of parsed.rows) {
        const tr = document.createElement("tr");
        for (const cell of row.cells) {
          const td = document.createElement("td");
          // 与 reconstruct.js tableNode 同口径：单元格文本里的 $...$ 走 prettifyLatex
          // （cellText 已把 <eq> 转成 $...$，直接 textContent 会显示裸源码）
          td.innerHTML = prettifyLatex(cell.text);
          if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
          if (cell.colspan > 1) td.colSpan = cell.colspan;
          for (const src of cell.images ?? []) {
            const img = el("img", "pf-img");
            // cell.images 是 images/ 下的裸文件名（与整表 crop 的 table-crops/… 不同）
            img.src = `/data/out/${enc(doc)}/images/${String(src).split("/").map(enc).join("/")}`;
            img.alt = "表格插图";
            img.loading = "lazy";
            td.append(img);
          }
          tr.append(td);
        }
        table.append(tr);
      }
      const t = el("div", "pf-table");
      t.append(table);
      wrap.append(t);
    } else {
      wrap.append(el("span", "pf-missing", "（表格缺失）"));
    }
    return wrap;
  }
  const p = el("p", "pf-line");
  p.innerHTML = prettifyLatex(b.text ?? "");
  return p;
}

/**
 * 段 → 题节点。题号由层外给；续段标「（续）」。
 * 移出/原页按钮做 hover 浮层，不进打印区（@media print 隐藏）。
 * @param {import("./paper-flow.js").FlowSegment} seg
 * @param {import("./picked-store.js").PoolItem} item
 * @param {number} ordinal
 * @returns {HTMLElement}
 */
function questionNode(seg, item, ordinal) {
  const box = el("article", "pf-q");
  box.dataset.questionId = seg.questionId;
  if (seg.continuedFrom) box.classList.add("pf-cont");
  box.append(el("span", "pf-num", seg.continuedFrom ? "（续）" : `${ordinal}.`));
  for (const b of seg.blocks) box.append(blockNode(b, item.doc));
  const acts = el("span", "pf-acts");
  const rm = el("button", "pf-act", "移出");
  rm.type = "button";
  rm.title = "仅移出组卷，不影响成品页归类（纸外操作）";
  rm.addEventListener("click", () => {
    state.order = removeFromOrder(state.order, seg.questionId);
    if (!state.removed.includes(seg.questionId)) state.removed.push(seg.questionId);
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
 * 一组题 → 一叠 A4 纸（纸面源完全来自快照块，来源信息不进纸）。
 * @param {import("./picked-store.js").PoolItem[]} items
 * @param {Map<string, number>} ordinals
 * @param {number} pageStart 本组首页的全局页码（多组连续）
 */
function renderPaperStack(items, ordinals, pageStart) {
  const stack = el("div", "pf-stack");
  /** @type {{questionId: string, blocks: import("./paper-flow.js").FlowBlock[]}[]} */
  const flows = [];
  for (const item of items) {
    const snap = snaps.get(item.doc);
    let blocks = snap ? flowBlocks(snap, item.questionId) : [];
    if (!blocks.length) {
      // 快照未到/定位失败：明示并给题干文本兜底，绝不画邻题（零静默丢失）。
      // 来源（册名/原题号）不进纸面——首屏快照未到时也不能泄进卷面。
      blocks = [
        { kind: "text", text: "【快照未就绪，题干文本兜底】", heightPt: A4.bodyPt * A4.lineHeight },
        { kind: "text", text: item.stem || "", heightPt: A4.bodyPt * A4.lineHeight },
      ];
    }
    flows.push({ questionId: item.questionId, blocks });
  }
  const result = paginate(flows);
  for (const page of result.pages) {
    const sheet = el("section", "pf-sheet");
    const cols = el("div", "pf-cols");
    for (const side of /** @type {const} */ (["left", "right"])) {
      const col = el("div", `pf-col pf-col-${side}`);
      for (const seg of page[side]) {
        const item = byId.get(seg.questionId);
        if (!item) continue;
        col.append(questionNode(seg, item, ordinals.get(seg.questionId) ?? 0));
      }
      cols.append(col);
    }
    sheet.append(cols);
    sheet.append(el("div", "pf-foot", `— ${pageStart + page.pageNo - 1} —`));
    stack.append(sheet);
  }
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
    const stack = renderPaperStack(groupItems, ordinals, pageCursor);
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
  render();
}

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
