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
  close.addEventListener("click", () => { panel.hidden = true; });
  head.append(close);
  panel.append(head);

  if (!state.pages.length) {
    panel.append(h("div", "rv-warn", state.kind === "table" ? `当前卷《${state.doc}》没有表格核查清单（需先生成 table-review.json）。` : `当前卷《${state.doc}》没有宽高比核查清单（需先生成 ratio-review.json）。`));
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
}

async function open() {
  panel.hidden = false;
  state.doc = currentDoc();
  panel.replaceChildren();
  panel.append(h("div", "rv-warn", "正在读取核查清单…"));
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
  }
}

fab.addEventListener("click", () => { if (panel.hidden) void open(); else panel.hidden = true; });
