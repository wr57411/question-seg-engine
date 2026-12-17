// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。本文件是 DOM 代码，
// **不要**加 `// @ts-check` —— 主 `tsconfig.json` 的 lib 没有 DOM，一旦本文件被 TS 测试 import
// 进主程序，`HTMLElement` / `document` 会被判成未知名字（DECISIONS §95）。
/**
 * final/feedback.js —— 成品页右下角的「反馈」窗口（自挂载 ES module，不动 final.js）。
 *
 * 场景（用户 2026-11-22 需求）：iPad 真机验收成品页，看到错处随手「截图 + 一句话」报上来；
 * 报障格式是「阶段 + 页码 + 现象」。写通道是 `scripts/view-server.ts` 的第三条写路径
 * （POST /api/feedback，守卫见 scripts/feedback-write-guards.ts），本文件只做展示与提交：
 * - 截图（2026-12-17 多张）：粘贴（paste 事件，可一次多张）或文件选择（multiple），追加不覆盖；
 *   每张缩略图各自带「清除」按钮（可选定清除哪一张）；>6MB 的整屏 Retina 截图
 *   经 canvas 重编码为 JPEG（≤2000px），保证不过服务端 8MB 解码上限；最多 6 张；
 *   提交按 `shotDataUrls[]` 上传（同时带 `shotDataUrl=第一张` 兼容旧服务端进程）；
 *   悬停/点按截图缩略图（及「我的反馈」里的截图）浮出大图预览（2026-12-17：核对截图是否合适）；
 * - 评语必填（服务端同样校验，≤4000 字）；页码/题号可选，页码预填当前阅读页（`#page-now`）；
 * - doc 的取值跟 final.js 同口径但不碰它的状态：面板内手动选择（会话内最高）>
 *   卷切换按钮上的当前卷（`.fb-docs-label`，切卷不写 URL，它是唯一活信号）>
 *   URL `?doc=`（在清单里才认，与 final.js loadDocs 相同）> 清单第一卷；
 * - 「我的反馈」列表：GET /api/feedback?doc=…，每条可展开：全文 + 截图 + 补充，
 *   可追加补充（POST supplement）、可改评论（POST update，仅 open 态——服务端 409 拦截，
 *   UI 先对齐）；状态徽标 open=待处理 / working=处理中 / need-info=待澄清 / fixed=已修 / wontfix=不修；
 * - 类型（2026-11-23 泛化）：入口不再只收页面问题。page-issue 页面问题 / request 功能需求 /
 *   bug 缺陷 / idea 想法；**只有页面问题挂卷**（docId + 页码/题号），其余三类是全局诉求
 *   （提交时不带 docId），列表也不按卷过滤它们（否则提交完立刻从「我的反馈」消失）；
 * - 双向对话：item.questions 非空 = Agent 有追问。未答项让整行高亮 + 徽标「待澄清 N 项」，
 *   展开逐条作答（POST answer）；答完一条徽标变「已回答 N 项」，全部答完后端转 working；
 * - 失败一律面板内联红字说出原因（含 FEEDBACK_WRITE=0 的 403），不静默；
 * - 优先级与短编号（2026-12-07 用户需求）：每条有 `#N` 与三档优先级（高/中/低，**只由用户排**，
 *   缺省一律按「中」）。列表顺序「未解决在前 → 高→中→低 → 新的在前」的**唯一权威在服务端**
 *   （`sortFeedbackQueue`，GET 带 `order:"queue"`）；服务端还是旧进程时退回按时间排。列表上方两排
 *   筛选按钮（优先级 / 状态，localStorage 记忆）；展开体里点 高/中/低 即保存（POST set-priority）；
 * - 面板可拖动（同日需求：别挡住要看的页面）：按住标题栏拖（Pointer Events，iPad 手指可拖），
 *   整块面板始终留在视口内，位置记在 localStorage，「归位」回默认停靠位；
 * - 过渡期保护：本文件是静态文件（改完刷新即生效），服务端进程可能还是旧的——此时改优先级 /
 *   新反馈自动编号不可用，面板会明确提示「重启预览服务」，不静默、不假装成功。
 *
 * 截图 URL：item.shots[]（或旧条目 item.shot）是相对 `data/out/feedback/` 的路径（`shots/<id>.<ext>` / `shots/<id>-N.<ext>`）；
 * view-server 的静态白名单含 `/data/out` 前缀（view-server.ts 静态读段），故拼
 * `/data/out/feedback/<item.shot>`，已在验收时 curl 实测（见 tmp/feedback-frontend/report.md）。
 */
import { applyResize, clampPanelRect, parsePanelRect, passedSlop, serializePanelRect } from "../stages/floating-panel.js";

const API = "/api/feedback";
const SHOT_INLINE_MAX = 6 * 1024 * 1024; // 超过就重编码（服务端解码上限 8MB）
const SHRINK_MAX_SIDE = 2000; // 重编码的最长边（px）
const MAX_SHOTS = 6; // 与服务端 SHOT_MAX_COUNT 同口径

/** 类型徽标中文（后端 kind 原样存，UI 只做展示映射）。 */
const KIND_LABEL = {
  "page-issue": "页面问题",
  request: "功能需求",
  bug: "缺陷",
  idea: "想法",
};
/** 各类型的引导文案：占位符 / 面板副标题 / 空评语提示。 */
const KIND_HINT = {
  "page-issue": {
    head: "报障格式：阶段 + 页码 + 现象",
    placeholder: "现象描述（必填）——按「阶段 + 页码 + 现象」写，例：成品第 3 页第 5 题题号被吞",
    empty: "评语不能为空（按「阶段 + 页码 + 现象」写）",
  },
  request: {
    head: "功能需求：写清你希望它变成什么样",
    placeholder: "希望增加什么（必填）——例：希望成品页能按知识点筛选题目",
    empty: "需求描述不能为空",
  },
  bug: {
    head: "缺陷报告：哪里不对、期望是什么样",
    placeholder: "哪里不对（必填）——例：第 3 页第 5 题答案与解析错位",
    empty: "缺陷描述不能为空",
  },
  idea: {
    head: "其他想法：随便写，都行",
    placeholder: "你的想法（必填）——例：希望加一个打印友好的目录页",
    empty: "想法内容不能为空",
  },
};

/** 优先级中文（后端原样存 high/medium/low，这里只做展示映射）。 */
const PRIORITY_LABEL = {
  high: "高",
  medium: "中",
  low: "低",
};
/** @type {FeedbackPriority[]} 优先级从高到低：筛选按钮、展开体的分段按钮、徽标都按这个顺序。 */
const PRIORITY_ORDER = ["high", "medium", "low"];
/** @type {FeedbackPriority} 新反馈的默认档（与服务端 DEFAULT_FEEDBACK_PRIORITY 同值：缺省按「中」）。 */
const DEFAULT_PRIORITY = "medium";

/**
 * /api/docs 的一项只读 id/label（完整形状见 scripts/view-server.ts listDocs）。
 * @typedef {{ id: string, label: string, keyBook?: boolean, keyTitle?: string, keySeries?: string, keyRole?: string }} DocLite
 * @typedef {"open"|"working"|"need-info"|"fixed"|"wontfix"} FeedbackStatus
 * @typedef {"page-issue"|"request"|"bug"|"idea"} FeedbackKind
 * @typedef {"high"|"medium"|"low"} FeedbackPriority
 * 一条 Agent 追问（后端 ask 写入、answer 回填）。
 * @typedef {{ id: string, text: string, answer?: string | null, answeredAt?: string | null }} Question
 * @typedef {{ at?: string, text?: string }} Supplement
 * GET /api/feedback 的 item（服务端记录形状见 view-server.ts handleFeedbackWrite；
 * 只声明本文件读过的字段）。kind 缺失=旧条目，按 page-issue 处理；priority 缺失/null 一律按
 * 「中」；no 缺失=还没补号的旧条目（或服务端是旧进程时提交的）。
 * @typedef {{ id: string, no?: number | null, priority?: FeedbackPriority | null, docId: string, kind?: FeedbackKind, questions?: Question[], page?: number | null, questionNumber?: string, comment?: string, shot?: string | null, shots?: string[], supplements?: Supplement[], status?: FeedbackStatus, createdAt?: string, updatedAt?: string }} FeedbackItem
 */

/** @type {DocLite[] | null} 文档清单缓存（首次打开面板才拉，不给页面加载加请求） */
let docsCache = null;
/** 用户在反馈面板里手动选过的 doc（本会话最高优先） */
let docChoice = "";
/** @type {FeedbackItem[]} 最近一次列表数据（展开/收起用缓存重渲，不重复拉网络） */
let lastItems = [];
/** 服务端是否已按队列序返回（GET 带 order:"queue"）；false = 服务端还是旧进程 ⇒ 列表退回「新的在前」 */
let listOrdered = false;
/** 当前展开的反馈 id（""=全收起） */
let expandedId = "";
/** @type {{ dataUrl: string, name: string }[]} 待提交截图（2026-12-17 多张，追加不覆盖） */
let shots = [];

/* ── 小工具 ── */

/** 元素恒由本模块自己创建后 append，按下标取只为可读性；缺了就抛 TypeError（与 final.js $ 同口径）。
 * @param {string} id
 * @returns {HTMLElement}
 */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @param {string} tag @param {string} [cls] @param {string} [text] @returns {HTMLElement} */
function h(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 按钮：默认 type=button（防在表单里回车误提交），submit 按钮显式改回去。
 * @param {string} [cls] @param {string} [text] @returns {HTMLButtonElement}
 */
function btn(cls, text) {
  const b = document.createElement("button");
  if (cls) b.className = cls;
  if (text !== undefined) b.textContent = text;
  b.type = "button";
  return b;
}

/** @param {unknown} e @returns {string} 错误消息（去掉 Error: 前缀，截短） */
function msgOf(e) {
  return String(e).replace(/^Error:\s*/, "").slice(0, 160);
}

/** ISO 时间 → 本地时区的 Date；空串/坏串 → null。
 *  ⚠️ 不能直接切 ISO 字符串：那是 UTC——早上 07:43 写的补充会显示成前一天 23:43（2026-12-07 实测，顺手修）。
 * @param {string} [iso] @returns {Date | null} */
function toDate(iso) {
  const s = String(iso ?? "");
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** @param {number} n */
const p2 = (n) => String(n).padStart(2, "0");

/** @param {string} [iso] @returns {string} 2026-11-22 */
function fmtDate(iso) {
  const d = toDate(iso);
  return d ? `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` : "";
}

/** @param {string} [iso] @returns {string} 11-26（行头第二行的日期前缀，不带年份） */
function fmtDay(iso) {
  const d = toDate(iso);
  return d ? `${p2(d.getMonth() + 1)}-${p2(d.getDate())}` : "";
}

/** @param {string} [iso] @returns {string} 11-22 14:30 */
function fmtTime(iso) {
  const d = toDate(iso);
  return d ? `${fmtDay(iso)} ${p2(d.getHours())}:${p2(d.getMinutes())}` : "";
}

/** @param {File} f @returns {boolean} 服务端只收 png/jpeg */
function isImage(f) {
  return f.type === "image/png" || f.type === "image/jpeg";
}

/** item.shot（shots/<id>.<ext>）→ 可直接 <img> 的 URL（静态白名单含 /data/out，实测见报告）。
 * @param {string} rel
 * @returns {string}
 */
function shotUrl(rel) {
  return `/data/out/feedback/${rel}`;
}

/* ── 悬浮大图预览（2026-12-17 用户需求）──
   贴图后缩略图只有 88×60，看不清截得合不合适；悬停/点按缩略图浮出大图。 */
/** @type {{ box: HTMLElement, img: HTMLImageElement } | null} */
let shotPop = null;
/** 被点按「钉住」的预览源元素（触屏没有 hover：点一下看大图，再点/点别处收起）。 @type {HTMLElement | null} */
let shotPopPinned = null;
/** 浮层当前锚定的元素（图片加载完重定位用）。 @type {HTMLElement | null} */
let shotPopAnchor = null;

/** @returns {{ box: HTMLElement, img: HTMLImageElement }} */
function ensureShotPop() {
  if (shotPop) return shotPop;
  const box = h("div", "fbk-shot-pop");
  box.id = "fbk-shot-pop";
  box.hidden = true;
  box.setAttribute("aria-hidden", "true");
  const img = document.createElement("img");
  img.alt = "截图放大预览";
  box.append(img);
  document.body.append(box);
  shotPop = { box, img };
  return shotPop;
}

/** 浮层定位：优先在锚点上方，放不下放下方；横向居中并夹在视口内（不被边缘裁掉）。
 * @param {HTMLElement} anchor */
function placeShotPop(anchor) {
  if (!shotPop) return;
  const { box } = shotPop;
  const r = anchor.getBoundingClientRect();
  const w = box.offsetWidth;
  const hgt = box.offsetHeight;
  const gap = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top = r.top - hgt - gap;
  if (top < gap) top = r.bottom + gap;
  top = Math.max(gap, Math.min(top, vh - hgt - gap));
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(gap, Math.min(left, vw - w - gap));
  box.style.left = `${Math.round(left)}px`;
  box.style.top = `${Math.round(top)}px`;
}

/** @param {HTMLElement} anchor @param {string} src */
function showShotPop(anchor, src) {
  const { box, img } = ensureShotPop();
  if (img.getAttribute("src") !== src) {
    img.src = src;
    img.onload = () => {
      if (shotPop && shotPopAnchor === anchor && !box.hidden) placeShotPop(anchor);
    };
  }
  box.hidden = false;
  shotPopAnchor = anchor;
  placeShotPop(anchor);
}

function hideShotPop() {
  if (shotPop) shotPop.box.hidden = true;
  shotPopAnchor = null;
}

/** 给截图挂悬浮/点按大图预览。清除按钮与图片是兄弟节点，互不影响。
 * @param {HTMLImageElement} img @param {string} src */
function attachShotHover(img, src) {
  img.classList.add("fbk-shot-hoverable");
  img.addEventListener("mouseenter", () => {
    if (shotPopPinned && shotPopPinned !== img) return; // 已钉住别的图时不抢焦点
    showShotPop(img, src);
  });
  img.addEventListener("mouseleave", () => {
    if (shotPopPinned !== img) hideShotPop();
  });
  img.addEventListener("click", (e) => {
    e.stopPropagation();
    if (shotPopPinned === img) {
      shotPopPinned = null;
      hideShotPop();
    } else {
      shotPopPinned = img;
      showShotPop(img, src);
    }
  });
}
// 点别处 / 滚动 / 改窗口尺寸 / Esc 都收起（滚动后固定定位的浮层会错位）
document.addEventListener("click", () => {
  if (shotPopPinned) {
    shotPopPinned = null;
    hideShotPop();
  }
});
window.addEventListener("scroll", () => {
  shotPopPinned = null;
  hideShotPop();
}, true);
window.addEventListener("resize", () => {
  shotPopPinned = null;
  hideShotPop();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && shotPop && !shotPop.box.hidden) {
    shotPopPinned = null;
    hideShotPop();
  }
});

/** @param {string | undefined} [c] @returns {string} 折叠行第二行的摘要（超出部分交给 CSS 省略号） */
function summarize(c) {
  const one = String(c ?? "").replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 80)}…` : one;
}

/* ── localStorage：筛选/页签/面板位置的记忆。隐私模式或禁用存储时会抛——存不进去就只在
   本次会话内生效（功能照常，不因为记不住而报错）。── */
/** @param {string} key @returns {string | null} */
function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
/** @param {string} key @param {string} val */
function lsSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // 存不进去：本次会话内仍生效
  }
}
/** @param {string} key */
function lsRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // 同上
  }
}

/** JSON 取数（GET）。解析结果的形状在各个消费处断言钉住，不在这里伪造类型。
 * @param {string} url
 * @returns {Promise<any>}
 */
async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    // 服务端的错误体是 {ok:false,error}（例如「反馈库不是合法 JSON」）：读得出原因就带出来，
    // 别只给一个「HTTP 500」让人猜。读不出 JSON（外层兜底的纯文本 500）才退回状态码。
    const j = await res.json().catch(() => null);
    throw new Error(j && j.error ? String(j.error) : `HTTP ${res.status}`);
  }
  return res.json();
}

/** POST JSON。服务端错误一律 {ok:false,error}（含 403 FEEDBACK_WRITE=0），原样抛给调用方显示。
 * create 的响应带 no/priority（服务端分配的短编号与生效的优先级）；其它动作可带。
 * @param {string} url
 * @param {unknown} body
 * @returns {Promise<{ ok: boolean, id?: string, no?: number, priority?: string }>}
 */
async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || j.ok !== true) {
    throw new Error(j && j.error ? String(j.error) : `HTTP ${res.status}`);
  }
  return j;
}

/** @type {ReturnType<typeof setTimeout> | undefined} 定时器句柄（undefined 对 clearTimeout 是空句柄 no-op，同 final.js） */
let toastTimer = undefined;

/** 轻提示：复用页面已有的 #toast 元素（样式同源，不另造一个浮层）。
 * @param {string} text
 */
function flash(text) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.remove("on");
    t.hidden = true;
  }, 2400);
}

/* ── 样式自注入（跨页复用：final/stages 共用本模块，不依赖各自 css）──
   变量 --paper/--line/--ink/--ink-soft/--sans 两页 :root 同名同值，直接复用。 */
const STYLE = `
/* ── 反馈窗口（final/feedback.js 自挂载）────────────────────────────────────────
   按钮与面板沿用本文件的口径：纸面底/细线框/44px 触屏目标/阴影同 fb-menu。 */
.fbk-fab {
  position: fixed; right: 14px; bottom: calc(14px + env(safe-area-inset-bottom)); z-index: 55;
  min-height: 44px; padding: 0 18px;
  border: 1px solid var(--line); border-radius: 999px;
  background: var(--paper); color: var(--ink);
  font-family: var(--sans); font-size: 13.5px; cursor: pointer;
  box-shadow: 0 8px 22px rgba(43, 42, 38, .18);
}
/* 挑题托盘常驻时抬到托盘上方（同 #toast 的处理），别盖住托盘右侧按钮 */
body.pick-mode .fbk-fab { bottom: calc(112px + env(safe-area-inset-bottom)); }
.fbk-panel {
  position: fixed; right: 12px; bottom: calc(66px + env(safe-area-inset-bottom)); z-index: 56;
  width: min(430px, calc(100vw - 24px)); max-height: min(72vh, 620px);
  display: flex; flex-direction: column;
  background: var(--paper); border: 1.5px solid var(--line); border-radius: 8px;
  box-shadow: 0 14px 34px rgba(43, 42, 38, .22);
  font-family: var(--sans);
}
.fbk-panel[hidden] { display: none; }
/* 标题栏同时是拖动把手（2026-12-07）：touch-action:none 让手指按住它拖时不触发页面滚动；
   user-select:none 防拖动时选中标题文字 */
.fbk-head {
  display: flex; align-items: center; gap: 8px; flex: none;
  padding: 8px 12px; border-bottom: 1px solid var(--line);
  cursor: grab; touch-action: none;
  user-select: none; -webkit-user-select: none;
}
.fbk-panel.is-dragging .fbk-head { cursor: grabbing; }
.fbk-panel.is-dragging { user-select: none; -webkit-user-select: none; }
/* 边框缩放把手（2026-12-10）：命中条贴面板四边/四角，touch-action:none 防拖时滚动；
   视觉只在 hover / 调整中显形（is-resizing 时整圈描边），触屏靠 14px 命中条 + 角标 */
.fbk-panel.is-resizing { user-select: none; -webkit-user-select: none; }
.fbk-rz {
  position: absolute; z-index: 3; touch-action: none; box-sizing: border-box;
  background: transparent; border: 0; padding: 0;
}
.fbk-rz-e { right: -7px; top: 18px; bottom: 18px; width: 14px; cursor: ew-resize; }
.fbk-rz-w { left: -7px; top: 18px; bottom: 18px; width: 14px; cursor: ew-resize; }
.fbk-rz-s { bottom: -7px; left: 18px; right: 18px; height: 14px; cursor: ns-resize; }
.fbk-rz-n { top: -7px; left: 18px; right: 18px; height: 14px; cursor: ns-resize; }
.fbk-rz-se { right: -7px; bottom: -7px; width: 20px; height: 20px; cursor: nwse-resize; }
.fbk-rz-sw { left: -7px; bottom: -7px; width: 20px; height: 20px; cursor: nesw-resize; }
.fbk-rz-ne { right: -7px; top: -7px; width: 20px; height: 20px; cursor: nesw-resize; }
.fbk-rz-nw { left: -7px; top: -7px; width: 20px; height: 20px; cursor: nwse-resize; }
.fbk-panel:hover .fbk-rz, .fbk-panel.is-resizing .fbk-rz { background: color-mix(in srgb, var(--azurite) 14%, transparent); }
.fbk-panel.is-resizing { outline: 2px solid color-mix(in srgb, var(--azurite) 45%, transparent); outline-offset: -2px; }
.fbk-grip { flex: none; color: var(--ink-soft); font-size: 13px; line-height: 1; }
.fbk-head strong { font-size: 14px; color: var(--ink); }
.fbk-sub { flex: 1 1 auto; min-width: 0; color: var(--ink-soft); font-size: 11.5px; }
.fbk-ghost {
  flex: none; min-height: 36px; padding: 0 12px;
  border: 1px solid var(--line); border-radius: 3px;
  background: transparent; color: var(--ink-soft);
  font-family: var(--sans); font-size: 12.5px; cursor: pointer;
}
.fbk-ghost[hidden] { display: none; }
/* 「写反馈 / 我的反馈」两个页签：表单与列表各占整个面板——列表若排在表单下面，加上筛选按钮后
   在 iPad 上几乎看不见（实测只剩一行的高度） */
.fbk-tabs { display: flex; gap: 4px; flex: none; }
.fbk-tab {
  flex: 1 1 0; min-width: 0; min-height: 36px;
  border: 1px solid var(--line); border-radius: 3px;
  background: transparent; color: var(--ink-soft);
  font-family: var(--sans); font-size: 13px; cursor: pointer;
}
.fbk-tab[aria-selected="true"] { border-color: var(--ink); background: var(--ink); color: var(--paper); }
.fbk-tabpage { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr); }
.fbk-tabpage[hidden] { display: none; }
/* 列宽 minmax(0,1fr)：隐式 auto 列会被长 option/长占位文本的 max-content 撑破面板（实测） */
.fbk-body { overflow-y: auto; padding: 10px 12px; display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr); }
.fbk-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fbk-row label { flex: none; color: var(--ink-soft); font-size: 12px; }
.fbk-row input, .fbk-row select, .fbk-doc {
  min-width: 0; height: 38px; padding: 0 8px;
  border: 1px solid var(--line); border-radius: 3px;
  background: var(--paper-card); color: var(--ink);
  font-family: var(--sans); font-size: 13px;
}
.fbk-doc { flex: 1 1 auto; }
.fbk-page { flex: 0 1 90px; }
.fbk-qnum { flex: 0 1 120px; }
.fbk-zone {
  display: flex; align-items: center; justify-content: center; min-height: 44px; padding: 4px 10px;
  border: 1px dashed var(--line); border-radius: 4px;
  background: transparent; color: var(--ink-soft);
  font-family: var(--sans); font-size: 12.5px; cursor: pointer;
}
.fbk-zone:hover { color: var(--ink); border-color: var(--ink-soft); }
.fbk-preview { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
.fbk-preview[hidden] { display: none; }
.fbk-shot-tile { display: grid; gap: 3px; justify-items: center; width: 96px; }
.fbk-thumb {
  width: 88px; height: 60px; object-fit: cover;
  border: 1px solid var(--line); border-radius: 3px; background: #fff;
}
.fbk-shot-rm {
  min-height: 28px; padding: 0 8px;
  border: 1px solid var(--line); border-radius: 3px;
  background: transparent; color: var(--ink-soft);
  font-family: var(--sans); font-size: 11.5px; cursor: pointer;
}
.fbk-shot-rm:hover { color: var(--cinnabar); border-color: var(--cinnabar); }
.fbk-shots { display: grid; gap: 6px; }
.fbk-shot {
  display: block; max-width: 100%; max-height: 260px;
  border: 1px solid var(--line); border-radius: 4px; background: #fff;
}
/* 悬浮大图预览（2026-12-17）：悬停/点按截图缩略图时浮出，核对截图是否合适；不拦截指针事件 */
.fbk-shot-pop {
  position: fixed; z-index: 9999; pointer-events: none;
  padding: 4px; border: 1px solid var(--line); border-radius: 4px;
  background: var(--paper-card); box-shadow: 0 8px 28px rgba(0, 0, 0, .28);
}
.fbk-shot-hoverable { cursor: zoom-in; }
.fbk-shot-pop[hidden] { display: none; }
.fbk-shot-pop img {
  display: block; width: auto; height: auto;
  max-width: min(560px, 78vw); max-height: 68vh;
  object-fit: contain; background: #fff;
}
.fbk-comment {
  min-height: 72px; padding: 8px 10px; resize: vertical;
  border: 1px solid var(--line); border-radius: 3px;
  background: var(--paper-card); color: var(--ink);
  font-family: var(--sans); font-size: 13px; line-height: 1.5;
}
.fbk-actions { display: flex; align-items: center; gap: 10px; }
.fbk-send {
  flex: none; min-height: 44px; padding: 0 16px;
  border: 1px solid var(--ink); border-radius: 3px;
  background: var(--ink); color: var(--paper);
  font-family: var(--sans); font-size: 13.5px; cursor: pointer;
}
.fbk-send:disabled { opacity: .55; cursor: default; }
.fbk-msg { min-width: 0; font-size: 12px; }
.fbk-msg.err { color: var(--cinnabar); }
.fbk-msg.ok { color: var(--azurite); }
.fbk-list-head { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
.fbk-list-head strong { font-size: 13px; color: var(--ink); }
.fbk-count { flex: 1 1 auto; min-width: 0; color: var(--ink-soft); font-size: 11.5px; text-align: right; }
.fbk-list { display: grid; gap: 6px; }
.fbk-item { border: 1px solid var(--line); border-radius: 4px; background: var(--paper-card); overflow: hidden; }
/* 行头两行式（2026-12-07）：第一行 = 编号 + 徽标 + 右侧元信息；第二行 = 日期 + 摘要独占整行
   （flex-basis:100% 强制换行）——徽标变多后，摘要若还挤在第一行只剩几个字 */
.fbk-item-head {
  display: flex; align-items: center; flex-wrap: wrap; gap: 3px 8px; width: 100%; min-height: 44px; padding: 6px 8px;
  border: 0; background: transparent; cursor: pointer; text-align: left;
  font-family: var(--sans); font-size: 12.5px; color: var(--ink);
}
.fbk-item-head:hover { background: color-mix(in srgb, var(--azurite) 8%, transparent); }
.fbk-date { flex: none; color: var(--ink-soft); font-variant-numeric: tabular-nums; font-size: 11px; }
.fbk-sum { flex: 1 1 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fbk-sum .fbk-date { margin-right: 4px; }
.fbk-meta { flex: none; margin-left: auto; color: var(--ink-soft); font-size: 11px; }
/* 短编号：等宽 + 表格数字，竖着看列表时位数对齐 */
.fbk-no {
  flex: none; color: var(--ink); font-weight: 600;
  font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.fbk-no.none { color: var(--ink-soft); font-weight: 400; }
/* 优先级徽标：高 = 实底朱红（行里最强的信号，比「待处理」状态更醒目）；中 = 青蓝浅底；低 = 灰 */
.fbk-pr {
  flex: none; padding: 3px 6px; border-radius: 3px;
  font-family: var(--sans); font-size: 10.5px; line-height: 1; font-weight: 600;
}
.fbk-pr-high { background: var(--cinnabar); color: var(--paper); }
.fbk-pr-medium { background: color-mix(in srgb, var(--azurite) 16%, transparent); color: var(--azurite); }
.fbk-pr-low { background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink-soft); }
/* 筛选：两排单选小按钮，选中实底 */
.fbk-filters { display: grid; gap: 4px; }
.fbk-chips { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.fbk-chips > span { flex: none; margin-right: 2px; color: var(--ink-soft); font-size: 11.5px; }
.fbk-chip {
  flex: none; min-height: 32px; padding: 0 10px;
  border: 1px solid var(--line); border-radius: 999px;
  background: transparent; color: var(--ink-soft);
  font-family: var(--sans); font-size: 12px; cursor: pointer;
}
.fbk-chip:hover { border-color: var(--ink-soft); color: var(--ink); }
.fbk-chip[aria-pressed="true"] { border-color: var(--ink); background: var(--ink); color: var(--paper); }
/* 展开体里的「优先级」分段按钮：与筛选 chip / 页签同一套「选中实底」语言 */
.fbk-prio-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fbk-prio-row > span { flex: none; color: var(--ink-soft); font-size: 12px; }
.fbk-prio-row > .fbk-prio-err { flex: 1 1 100%; } /* 改优先级失败的红字：独占一行，紧贴在按钮下面 */
.fbk-seg { display: flex; gap: 4px; }
.fbk-seg-btn {
  min-width: 52px; min-height: 34px;
  border: 1px solid var(--line); border-radius: 3px;
  background: var(--paper); color: var(--ink);
  font-family: var(--sans); font-size: 12.5px; cursor: pointer;
}
.fbk-seg-btn:disabled { opacity: .55; cursor: default; }
.fbk-seg-btn[aria-pressed="true"] { border-color: var(--ink); background: var(--ink); color: var(--paper); }
.fbk-badge {
  flex: none; padding: 3px 5px; border-radius: 3px;
  font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 10px; line-height: 1;
}
.fbk-st-open { background: color-mix(in srgb, var(--cinnabar) 16%, transparent); color: var(--cinnabar); }
.fbk-st-working { background: color-mix(in srgb, var(--ink) 12%, transparent); color: var(--ink); }
.fbk-st-fixed { background: color-mix(in srgb, var(--azurite) 18%, transparent); color: var(--azurite); }
.fbk-st-wontfix { background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink-soft); }
.fbk-item-body { display: grid; gap: 6px; padding: 6px 8px 10px; border-top: 1px dashed var(--line); }
.fbk-full { margin: 0; white-space: pre-wrap; word-break: break-word; font-size: 12.5px; color: var(--ink); }
.fbk-loc { margin: 0; color: var(--ink-soft); font-size: 11.5px; }
.fbk-sup { margin: 0; color: var(--ink-soft); font-size: 12px; white-space: pre-wrap; word-break: break-word; }
.fbk-mini { display: flex; align-items: flex-start; gap: 6px; }
.fbk-mini input, .fbk-mini textarea {
  flex: 1 1 auto; min-width: 0; min-height: 36px; padding: 6px 8px;
  border: 1px solid var(--line); border-radius: 3px;
  background: var(--paper); color: var(--ink);
  font-family: var(--sans); font-size: 12.5px; line-height: 1.4;
}
.fbk-mini button {
  flex: none; min-height: 36px; padding: 0 10px;
  border: 1px solid var(--ink); border-radius: 3px;
  background: var(--paper); color: var(--ink);
  font-family: var(--sans); font-size: 12px; cursor: pointer;
}
.fbk-mini button:disabled { opacity: .55; cursor: default; }
.fbk-hint { margin: 0; color: var(--ink-soft); font-size: 11.5px; }
.fbk-err { margin: 0; color: var(--cinnabar); font-size: 12px; }
.fbk-empty { margin: 0; color: var(--ink-soft); font-size: 12.5px; }
/* 类型切换：非页面问题隐藏卷/页码行（[hidden] 必须显式声明——.fbk-row 的 display:flex 会盖掉 UA 的 none） */
.fbk-row[hidden] { display: none; }
.fbk-kind { flex: 1 1 110px; }
.fbk-prio { flex: 0 1 112px; }
/* 类型徽标：中文标签，用页面无衬线（等宽是给状态英文码用的） */
.fbk-kd {
  flex: none; padding: 3px 6px; border-radius: 3px;
  font-family: var(--sans); font-size: 10.5px; line-height: 1; font-weight: 600;
}
.fbk-kd-page-issue { background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--ink-soft); }
.fbk-kd-request { background: color-mix(in srgb, var(--azurite) 18%, transparent); color: var(--azurite); }
.fbk-kd-bug { background: color-mix(in srgb, var(--cinnabar) 18%, transparent); color: var(--cinnabar); }
.fbk-kd-idea { background: color-mix(in srgb, var(--ink) 18%, transparent); color: var(--ink); }
.fbk-st-need-info { background: color-mix(in srgb, var(--cinnabar) 16%, transparent); color: var(--cinnabar); }
/* 待澄清：整行描边 + 徽标，让「Agent 在等你回答」在一屏里能一眼看见 */
.fbk-qopen {
  flex: none; padding: 3px 6px; border-radius: 3px;
  background: color-mix(in srgb, var(--cinnabar) 20%, transparent); color: var(--cinnabar);
  font-family: var(--sans); font-size: 10.5px; line-height: 1; font-weight: 600;
}
.fbk-qdone {
  flex: none; padding: 3px 6px; border-radius: 3px;
  background: color-mix(in srgb, var(--azurite) 12%, transparent); color: var(--azurite);
  font-family: var(--sans); font-size: 10.5px; line-height: 1;
}
.fbk-item.needs-info { border-color: color-mix(in srgb, var(--cinnabar) 50%, var(--line)); box-shadow: inset 3px 0 0 var(--cinnabar); }
.fbk-questions { display: grid; gap: 6px; padding: 4px 0 2px; }
.fbk-q-title { margin: 0; color: var(--ink-soft); font-size: 11.5px; }
.fbk-q { display: grid; gap: 4px; padding: 5px 8px; border-left: 2px solid var(--line); }
.fbk-q.is-open { border-left-color: var(--cinnabar); }
.fbk-q-text { margin: 0; font-size: 12.5px; color: var(--ink); white-space: pre-wrap; word-break: break-word; }
.fbk-q-ans { margin: 0; font-size: 12px; color: var(--azurite); white-space: pre-wrap; word-break: break-word; }
/* 手工勾选「已修复」：与优先级分段同一行语言（复选框 + 说明 + 行内错误） */
.fbk-check-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fbk-check { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; font-family: var(--sans); font-size: 12.5px; color: var(--ink); cursor: pointer; }
.fbk-check input { width: 16px; height: 16px; margin: 0; accent-color: var(--azurite); }
.fbk-check-row > .fbk-err { flex: 1 1 100%; }
/* 反馈条目里的「第 N 页」跳转按钮：长得像链接，点击跳到对应页 */
.fbk-jump { border: 0; background: transparent; padding: 0; color: var(--azurite); font: inherit; cursor: pointer; text-decoration: underline; }
@media (pointer: coarse) {
  .fbk-ghost, .fbk-mini button, .fbk-tab, .fbk-chip, .fbk-seg-btn { min-height: 44px; }
}

`;
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: STYLE }));

/* ── doc 解析（与 final.js 同口径，不碰它的状态）── */

/**
 * @returns {string} 当前应归属的 docId；拿不到为 ""（提交前会被拦下并提示）。
 */
function currentDoc() {
  if (docChoice) return docChoice;
  const docs = docsCache ?? [];
  // 分支源码读卷按钮上的卷名；本分支（main）的卷切换是 <select id="doc-pick">，
  // 切卷同样不写 URL，故 select.value 是这里的唯一活信号。两种形态都认，互为回退。
  const live = document.querySelector("#doc-pick-label .fb-docs-label");
  const liveText = live && live.textContent ? live.textContent.trim() : "";
  if (liveText) {
    const hit = docs.find((d) => d.label === liveText || d.id === liveText);
    if (hit) return hit.id;
  }
  const pick = /** @type {HTMLSelectElement | null} */ (document.getElementById("doc-pick"));
  const picked = pick && "value" in pick ? String(pick.value || "").trim() : "";
  if (picked && (!docs.length || docs.some((d) => d.id === picked))) return picked;
  const asked = new URLSearchParams(location.search).get("doc") ?? "";
  if (asked && (!docs.length || docs.some((d) => d.id === asked))) return asked;
  return docs.length ? docs[0].id : "";
}

/** 拉文档清单（懒加载 + 缓存）。失败不缓存，下次打开再试。
 * @returns {Promise<DocLite[]>}
 */
async function ensureDocs() {
  if (docsCache) return docsCache;
  const j = await fetchJson("/api/docs");
  /** @type {DocLite[]} */
  const docs = Array.isArray(j.docs)
    ? j.docs.map((/** @type {any} */ d) => ({
        id: String(d && d.id ? d.id : ""),
        label: String(d && (d.label || d.id) ? d.label || d.id : ""),
        ...(d && d.keyBook
          ? {
              keyBook: true,
              keyTitle: typeof d.keyTitle === "string" ? d.keyTitle : "",
              keySeries: typeof d.keySeries === "string" ? d.keySeries : "",
              keyRole: typeof d.keyRole === "string" ? d.keyRole : "",
            }
          : {}),
      }))
    : [];
  docsCache = docs;
  return docs;
}

/* ── 截图：读入 / 压缩 / 预览 ── */

/**
 * 大图（iPad 整屏 Retina 截图可超 8MB 上限）经 canvas 重编码为 JPEG；
 * 小图原样透传（PNG 不失真，报障截图的字要看得清）。
 * @param {File} file
 * @returns {Promise<string>} dataURL
 */
function readImageDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!isImage(file)) {
      reject(new Error("截图只支持 PNG/JPEG"));
      return;
    }
    if (file.size > SHOT_INLINE_MAX) {
      shrinkImage(file).then(resolve, reject);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("截图读取失败"));
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      if (url) resolve(url);
      else reject(new Error("截图读取失败"));
    };
    reader.readAsDataURL(file);
  });
}

/**
 * @param {File} file
 * @returns {Promise<string>} 重编码后的 JPEG dataURL（≤2000px、质量 0.85）
 */
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("截图解码失败"));
    };
    img.onload = () => {
      URL.revokeObjectURL(url);
      const w = img.naturalWidth || SHRINK_MAX_SIDE;
      const hh = img.naturalHeight || SHRINK_MAX_SIDE;
      const scale = Math.min(1, SHRINK_MAX_SIDE / Math.max(w, hh));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(hh * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("截图压缩失败（拿不到 2D 上下文）"));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.src = url;
  });
}

/** @param {DataTransfer | null} dt @returns {File[]} 剪贴板里的图片（只认 png/jpeg） */
function imageFiles(dt) {
  if (!dt) return [];
  const out = [];
  for (const f of Array.from(dt.files)) {
    if (isImage(f)) out.push(f);
  }
  if (!out.length) {
    // files 空时再翻 items（部分安卓浏览器只给 items）
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (!item || item.kind !== "file") continue;
      const f = item.getAsFile();
      if (f && isImage(f)) out.push(f);
    }
  }
  return out;
}

/* ── UI（全部 DOM 构造，不用 innerHTML：doc/评语来自 URL 参数与服务端）── */

const fab = btn("fbk-fab", "反馈");
fab.id = "fbk-open";
fab.setAttribute("aria-controls", "fbk-panel");
fab.setAttribute("aria-expanded", "false");
fab.title = "报个错（截图 + 一句话）";

const panel = h("section", "fbk-panel");
panel.id = "fbk-panel";
panel.hidden = true;
panel.setAttribute("aria-label", "反馈");

const head = h("div", "fbk-head");
// ⠿ 是拖动把手的视觉提示（标题栏整条都能拖，见文件末尾「面板拖动」）
const grip = h("span", "fbk-grip", "⠿");
grip.setAttribute("aria-hidden", "true");
head.append(grip, h("strong", "", "反馈"));
const headSub = h("span", "fbk-sub", "报障格式：阶段 + 页码 + 现象");
// 「归位」只在面板被拖离默认停靠位后出现（applyPos 负责）
const resetBtn = btn("fbk-ghost", "归位");
resetBtn.title = "面板拖回默认位置（右下角）";
resetBtn.hidden = true;
const closeBtn = btn("fbk-ghost", "收起");
head.append(headSub, resetBtn, closeBtn);

const bodyEl = h("div", "fbk-body");

/* 页签（2026-12-07）：「写反馈」与「我的反馈」各占整个面板——列表若排在表单下面，加上筛选按钮后
   在 iPad 上几乎看不见（实测只剩一行的高度）。上次停在哪个页签会记住。 */
const TAB_KEY = "fbk.tab";
const tabWrite = btn("fbk-tab", "写反馈");
const tabList = btn("fbk-tab", "我的反馈");
const tabs = h("div", "fbk-tabs");
tabs.setAttribute("role", "tablist");
const formPage = h("div", "fbk-tabpage");
const listPage = h("div", "fbk-tabpage");
// tab ↔ tabpanel 配套（aria-controls / aria-labelledby）；方向键在页签间切换
formPage.id = "fbk-page-write";
listPage.id = "fbk-page-list";
tabWrite.id = "fbk-tab-write";
tabList.id = "fbk-tab-list";
for (const [tabEl, page] of [[tabWrite, formPage], [tabList, listPage]]) {
  tabEl.setAttribute("role", "tab");
  tabEl.setAttribute("aria-controls", page.id);
  page.setAttribute("role", "tabpanel");
  page.setAttribute("aria-labelledby", tabEl.id);
}
tabs.append(tabWrite, tabList);

/** @param {"write"|"list"} tab */
function showTab(tab) {
  const list = tab === "list";
  formPage.hidden = list;
  listPage.hidden = !list;
  tabWrite.setAttribute("aria-selected", list ? "false" : "true");
  tabList.setAttribute("aria-selected", list ? "true" : "false");
  tabWrite.tabIndex = list ? -1 : 0; // tablist 惯例：Tab 键只停在选中的页签上，其余靠方向键
  tabList.tabIndex = list ? 0 : -1;
  lsSet(TAB_KEY, tab);
}
tabWrite.addEventListener("click", () => {
  showTab("write");
  prefillPage(); // 切回「写反馈」时页码跟随当前阅读页（用户没手改过才覆盖）
});
tabList.addEventListener("click", () => showTab("list"));
tabs.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const toList = e.key === "ArrowRight"; // 书写顺序：左「写反馈」、右「我的反馈」
  showTab(toList ? "list" : "write");
  if (!toList) prefillPage();
  (toList ? tabList : tabWrite).focus();
  e.preventDefault();
});

/** @returns {"write"|"list"} 记住的页签（没存过 / 存坏了 = 「写反馈」，与加页签之前的行为一致） */
function readTab() {
  return lsGet(TAB_KEY) === "list" ? "list" : "write";
}
showTab(readTab());

const docSel = document.createElement("select");
docSel.id = "fbk-doc";
docSel.className = "fbk-doc";
docSel.setAttribute("aria-label", "所属卷");
const docLabel = document.createElement("label");
docLabel.textContent = "卷";
docLabel.htmlFor = "fbk-doc";
const rowDoc = h("div", "fbk-row");
rowDoc.append(docLabel, docSel);

/* 类型下拉：默认页面问题（老行为）；非页面问题隐藏卷/页码行（诉求不属于某一册）。 */
const kindSel = document.createElement("select");
kindSel.id = "fbk-kind";
kindSel.className = "fbk-kind";
kindSel.setAttribute("aria-label", "反馈类型");
for (const [value, label] of Object.entries(KIND_LABEL)) {
  const opt = document.createElement("option");
  opt.value = value;
  opt.textContent = label;
  kindSel.append(opt);
}
kindSel.value = "page-issue";
const kindLabel = document.createElement("label");
kindLabel.textContent = "类型";
kindLabel.htmlFor = "fbk-kind";

/* 优先级下拉（2026-12-07）：三档，默认「中」。只由用户排——Agent 不代排。 */
const prioSel = document.createElement("select");
prioSel.id = "fbk-priority";
prioSel.className = "fbk-prio";
prioSel.setAttribute("aria-label", "优先级");
for (const p of PRIORITY_ORDER) {
  const opt = document.createElement("option");
  opt.value = p;
  opt.textContent = p === DEFAULT_PRIORITY ? `${PRIORITY_LABEL[p]}（默认）` : PRIORITY_LABEL[p];
  prioSel.append(opt);
}
prioSel.value = DEFAULT_PRIORITY;
const prioLabel = document.createElement("label");
prioLabel.textContent = "优先级";
prioLabel.htmlFor = "fbk-priority";

const rowKind = h("div", "fbk-row");
rowKind.append(kindLabel, kindSel, prioLabel, prioSel);

const pageInput = document.createElement("input");
pageInput.id = "fbk-page";
pageInput.type = "number";
pageInput.min = "1";
pageInput.inputMode = "numeric";
pageInput.className = "fbk-page";
pageInput.placeholder = "页码";
const qnumInput = document.createElement("input");
qnumInput.id = "fbk-qnum";
qnumInput.type = "text";
qnumInput.maxLength = 40;
qnumInput.className = "fbk-qnum";
qnumInput.placeholder = "题号（可选）";
const rowLoc = h("div", "fbk-row");
{
  const pLabel = document.createElement("label");
  pLabel.textContent = "页";
  pLabel.htmlFor = "fbk-page";
  const qLabel = document.createElement("label");
  qLabel.textContent = "题";
  qLabel.htmlFor = "fbk-qnum";
  rowLoc.append(pLabel, pageInput, qLabel, qnumInput);
}

const zone = btn("fbk-zone", "添加截图（可多张，或直接 ⌘V 粘贴）");
zone.id = "fbk-zone";
const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.accept = "image/png,image/jpeg";
fileInput.multiple = true;
fileInput.hidden = true;

const preview = h("div", "fbk-preview");
preview.hidden = true;
preview.id = "fbk-preview";

const commentArea = document.createElement("textarea");
commentArea.id = "fbk-comment";
commentArea.className = "fbk-comment";
commentArea.rows = 3;
commentArea.maxLength = 4000;
commentArea.placeholder = "现象描述（必填）——按「阶段 + 页码 + 现象」写，例：成品第 3 页第 5 题题号被吞";

const msg = h("span", "fbk-msg", "");
msg.id = "fbk-msg";
const sendBtn = btn("fbk-send", "提交反馈");
sendBtn.id = "fbk-send";
const actions = h("div", "fbk-actions");
actions.append(sendBtn, msg);

const countEl = h("span", "fbk-count", "");
const refreshBtn = btn("fbk-ghost", "刷新");
const listHead = h("div", "fbk-list-head");
listHead.append(h("strong", "", "我的反馈"), countEl, refreshBtn);

/* 筛选（2026-12-07）：优先级 / 状态两排单选按钮，选择记在 localStorage。
   「未解决」= 待处理 + 处理中 + 待澄清（fixed / wontfix 才算解决）。 */
const FILTER_KEY = "fbk.filter";
const STATUS_FILTERS = [
  { value: "all", text: "全部" },
  { value: "open", text: "未解决" },
  { value: "fixed", text: "已修" },
  { value: "wontfix", text: "不修" },
];
/** @returns {{ priority: string, status: string }} 记忆值不合法（旧版本存的、手改的）一律回「全部」 */
function readFilter() {
  try {
    const j = JSON.parse(lsGet(FILTER_KEY) ?? "null");
    const p = j && PRIORITY_ORDER.includes(j.priority) ? j.priority : "all";
    const s = j && STATUS_FILTERS.some((o) => o.value === j.status) ? j.status : "all";
    return { priority: p, status: s };
  } catch {
    return { priority: "all", status: "all" };
  }
}
/** @type {string} "all" 或三档之一 */
let filterPriority = readFilter().priority;
/** @type {string} "all" / "open" / "fixed" / "wontfix" */
let filterStatus = readFilter().status;

function saveFilter() {
  lsSet(FILTER_KEY, JSON.stringify({ priority: filterPriority, status: filterStatus }));
}

/**
 * 一排单选筛选按钮（role=group + aria-pressed）。点选只改筛选状态并用缓存重渲列表（不拉网络）。
 * @param {string} label @param {{ value: string, text: string }[]} options
 * @param {() => string} get @param {(v: string) => void} set @returns {HTMLElement}
 */
function chipGroup(label, options, get, set) {
  const row = h("div", "fbk-chips");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", label);
  row.append(h("span", "", label));
  for (const o of options) {
    const c = btn("fbk-chip", o.text);
    c.setAttribute("aria-pressed", get() === o.value ? "true" : "false");
    c.addEventListener("click", () => {
      set(o.value);
      for (const x of Array.from(row.querySelectorAll(".fbk-chip"))) {
        x.setAttribute("aria-pressed", x === c ? "true" : "false");
      }
      renderList(lastItems); // 筛选用缓存重渲，不重复拉网络
    });
    row.append(c);
  }
  return row;
}

const filters = h("div", "fbk-filters");
filters.append(
  chipGroup(
    "优先级",
    [{ value: "all", text: "全部" }, ...PRIORITY_ORDER.map((p) => ({ value: p, text: PRIORITY_LABEL[p] }))],
    () => filterPriority,
    (v) => {
      filterPriority = v;
      saveFilter();
    },
  ),
  chipGroup(
    "状态",
    STATUS_FILTERS,
    () => filterStatus,
    (v) => {
      filterStatus = v;
      saveFilter();
    },
  ),
);

const listEl = h("div", "fbk-list");

formPage.append(rowKind, rowDoc, rowLoc, zone, fileInput, preview, commentArea, actions);
listPage.append(listHead, filters, listEl);
bodyEl.append(tabs, formPage, listPage);
panel.append(head, bodyEl);
/* 边框缩放把手：8 个方向的命中条统一挂到面板上（锚点转换与数学见文件末尾拖动区） */
const rzHandles = /** @type {HTMLElement[]} */ ([]);
for (const edge of ["e", "w", "n", "s", "se", "sw", "ne", "nw"]) {
  const hd = h("div", `fbk-rz fbk-rz-${edge}`);
  hd.dataset.edge = edge;
  hd.setAttribute("aria-hidden", "true");
  panel.append(hd);
  rzHandles.push(hd);
}

/** @param {string} text @param {boolean} [isErr] */
function setMsg(text, isErr) {
  msg.textContent = text;
  msg.className = isErr ? "fbk-msg err" : "fbk-msg ok";
}

/** 当前表单类型（下拉值兜底 page-issue，未知值当页面问题处理）。 @returns {FeedbackKind} */
function currentKind() {
  const v = kindSel.value;
  return /** @type {FeedbackKind} */ (v in KIND_HINT ? v : "page-issue");
}

/** 类型 → 表单形态：只有页面问题挂卷与页码；其余类型隐藏这两行并换引导文案。 */
function applyKind() {
  const kind = currentKind();
  const isPage = kind === "page-issue";
  rowDoc.hidden = !isPage;
  rowLoc.hidden = !isPage;
  headSub.textContent = KIND_HINT[kind].head;
  commentArea.placeholder = KIND_HINT[kind].placeholder;
}

/** 页码预填当前阅读页（#page-now 文本是「12 / 30」）。用户已填就不动。
 * @returns {void}
 */
/** 上次由本函数自动填入的页码；用来区分「用户手填」与「自动预填后翻了页」。 */
let autoPage = "";

/** 当前阅读页（成品页 #page-now「3 / 15」/ 对比页 #page-label「第 3 / 15 页」；拿不到为 ""）。 */
function currentViewPage() {
  const now = document.getElementById("page-now") || document.getElementById("page-label");
  const m = /(\d+)\s*\//.exec((now && now.textContent) || "");
  return m && m[1] ? m[1] : "";
}

function prefillPage() {
  // 新建反馈默认显示当前查看的页码（反馈通常针对当前页）；用户手填过（≠ 上次自动值）不覆盖。
  const page = currentViewPage();
  if (page && pageInput.value !== autoPage && pageInput.value !== "") return;
  pageInput.value = page;
  autoPage = page;
}

/** 填卷下拉：清单空（/api/docs 读不到）时兜底塞 URL doc，保证至少能提交这一卷。 */
function fillDocSelect() {
  const docs = docsCache ?? [];
  docSel.replaceChildren();
  /** @param {DocLite} d @returns {HTMLOptionElement} */
  const makeOpt = (d) => {
    const opt = document.createElement("option");
    opt.value = d.id;
    if (d.keyBook && d.keyTitle) {
      opt.textContent = `${d.keyTitle}（${d.keyRole === "answer" ? "答案册" : "题册"}）`;
    } else {
      // label 多半已含 id（meta.label = "题册 · <id>"），别拼成两截重复的长串撑爆下拉
      opt.textContent = d.label ? (d.label.includes(d.id) ? d.label : `${d.label}（${d.id}）`) : d.id;
    }
    return opt;
  };
  const keys = docs.filter((d) => d.keyBook);
  const others = docs.filter((d) => !d.keyBook);
  if (keys.length) {
    const g = document.createElement("optgroup");
    g.label = "重点维护书籍（最新版）";
    for (const d of keys) g.append(makeOpt(d));
    docSel.append(g);
  }
  if (others.length) {
    const g = document.createElement("optgroup");
    g.label = `其他（历史 / 实验，${others.length} 本）`;
    for (const d of others) g.append(makeOpt(d));
    docSel.append(g);
  }
  if (!docs.length) {
    const asked = new URLSearchParams(location.search).get("doc") ?? "";
    if (asked) {
      const opt = document.createElement("option");
      opt.value = asked;
      opt.textContent = `${asked}（清单读不到）`;
      docSel.append(opt);
    }
  }
  const cur = currentDoc();
  if (cur) docSel.value = cur;
}

/* ── 我的反馈：列表 / 展开 / 补充 / 修改 ── */

const STATUS_LABEL = { open: "待处理", working: "处理中", "need-info": "待澄清", fixed: "已修", wontfix: "不修" };

/** @param {FeedbackStatus} s @returns {HTMLElement} */
function badge(s) {
  return h("span", `fbk-badge fbk-st-${s}`, STATUS_LABEL[s] ?? s);
}

/** 类型徽标（旧条目无 kind ⇒ page-issue）。 @param {FeedbackItem} it @returns {HTMLElement} */
function kindBadge(it) {
  const kind = it.kind ?? "page-issue";
  return h("span", `fbk-kd fbk-kd-${kind}`, KIND_LABEL[kind] ?? kind);
}

/** @param {unknown} v @returns {FeedbackPriority} 非法/缺省一律按「中」（与服务端、收集器同一口径） */
function toPriority(v) {
  return v === "high" || v === "low" ? v : "medium";
}

/** @param {FeedbackItem} it @returns {FeedbackPriority} */
function priorityOf(it) {
  return toPriority(it.priority);
}

/** 优先级徽标。 @param {FeedbackItem} it @returns {HTMLElement} */
function priorityBadge(it) {
  const p = priorityOf(it);
  return h("span", `fbk-pr fbk-pr-${p}`, PRIORITY_LABEL[p]);
}

/** 缺编号时的说明：折叠行的悬停提示 + 展开体里一行看得见的字（iPad 手指点不出 title）。 */
const NO_MISSING_HINT =
  "这条还没有编号：重启预览服务后新提交的会自动编号；旧的可用 npm run feedback:collect -- --assign-numbers 补号";

/** @param {FeedbackItem} it @returns {boolean} 有没有合法的短编号 */
function hasNo(it) {
  return typeof it.no === "number" && Number.isInteger(it.no) && it.no > 0;
}

/** 短编号（#N）。旧条目、或「服务端还是旧进程」时提交的条目可能还没有：显示 #— 并说明怎么补。
 * @param {FeedbackItem} it @returns {HTMLElement} */
function noBadge(it) {
  const ok = hasNo(it);
  const el = h("span", ok ? "fbk-no" : "fbk-no none", ok ? `#${it.no}` : "#—");
  if (!ok) el.title = NO_MISSING_HINT;
  return el;
}

/** @param {FeedbackItem} it @returns {string} 展开体里给人看的编号 */
function noText(it) {
  return hasNo(it) ? `编号 #${it.no}` : "编号 待补";
}

/** @param {FeedbackStatus | undefined} [s] @returns {boolean} 已修 / 不修才算解决 */
function isResolved(s) {
  return s === "fixed" || s === "wontfix";
}

/** 一条反馈的全部截图相对路径（新 entries.shots[] 优先，旧条目回退单张 shot）。
 * @param {FeedbackItem} it
 * @returns {string[]}
 */
function shotsOf(it) {
  const out = [];
  if (Array.isArray(it.shots)) {
    for (const x of it.shots) if (typeof x === "string" && x) out.push(x);
  }
  if (out.length) return out;
  return typeof it.shot === "string" && it.shot ? [it.shot] : [];
}

/** @param {FeedbackItem} it @returns {string} 折叠行右侧元信息（补充条数 / 截图） */
function rowMeta(it) {
  const n = (it.supplements ?? []).length;
  const parts = [];
  if (n) parts.push(`补充×${n}`);
  const sc = shotsOf(it).length;
  if (sc === 1) parts.push("截图");
  else if (sc > 1) parts.push(`截图×${sc}`);
  return parts.join(" · ");
}

/** questions 的未答/已答计数（answer 为 null/空串都算未答）。 @param {Question[]} [qs] */
function countQuestions(qs) {
  const all = qs ?? [];
  const answered = all.filter((q) => String(q.answer ?? "").trim()).length;
  return { total: all.length, answered, pending: all.length - answered };
}

/** @type {string | null} 最近一次拉列表的失败原因；null = 上次成功。失败之后点筛选 / 展开还会走 renderList，
 *  红字必须留在那儿——被「还没有反馈」盖掉就等于把「读不了」说成「没数据」。 */
let listError = null;
/** 列表在本页是否已经渲染过一次：openPanel 用它决定「要不要先拉列表再显示面板」。 */
let listRendered = false;

/** 拉列表：现在取全量（需求/缺陷/想法不挂卷，按 doc 过滤会把它们从「我的反馈」里滤掉），
 *  页面问题仍只显示当前卷的（卷过滤在 renderList 里做，不退回旧口径）。
 *  失败在列表区红字说明原因（取自服务端错误体），不静默。 */
async function refreshList() {
  try {
    const j = /** @type {{ items?: FeedbackItem[], order?: string }} */ (await fetchJson(API));
    lastItems = Array.isArray(j.items) ? j.items : [];
    listOrdered = j.order === "queue";
    listError = null;
  } catch (e) {
    lastItems = [];
    listError = `反馈列表读取失败：${msgOf(e)}`;
  }
  renderList(lastItems);
}

/** 页面问题按当前卷过滤；其余类型（需求/缺陷/想法）是全局诉求，恒显示。
 * @param {FeedbackItem[]} items @returns {FeedbackItem[]} */
function visibleItems(items) {
  const doc = currentDoc();
  return items.filter((it) => {
    if ((it.kind ?? "page-issue") !== "page-issue") return true;
    return !doc || (it.docId ?? "") === doc;
  });
}

/** 再套优先级 / 状态筛选（「未解决」= 待处理 + 处理中 + 待澄清）。
 * @param {FeedbackItem[]} items @returns {FeedbackItem[]} */
function filteredItems(items) {
  return items.filter((it) => {
    if (filterPriority !== "all" && priorityOf(it) !== filterPriority) return false;
    if (filterStatus === "open") return !isResolved(it.status);
    if (filterStatus !== "all") return (it.status ?? "open") === filterStatus;
    return true;
  });
}

/** 展开行里「敲了还没提交」的输入（键 = 输入框的 aria-label）。
 *  列表是整表重建的（点筛选 / 改优先级 / 刷新 / 展开收起都会）——不记下来的话，用户敲了一半的
 *  补充或修改会凭空消失。提交成功的那一格不再记；展开的是别的条目就对不上号，自然作废。 */
let pendingDrafts = /** @type {{ id: string, values: Map<string, string> } | null} */ (null);

/** 重建之前调：把当前展开行里没提交的输入记下来（以它此刻的内容为准——用户清空的也不再冒出来）。 */
function stashDrafts() {
  const body = listEl.querySelector(".fbk-item-body");
  if (!body) return; // 眼前没有展开体（没展开 / 展开的那条不在当前列表里）：已有草稿原样留着
  const id = body.parentElement?.dataset.id ?? "";
  if (!id) return;
  const cur = lastItems.find((x) => x.id === id);
  const values = new Map();
  for (const el of Array.from(body.querySelectorAll("input, textarea"))) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
    const key = el.getAttribute("aria-label") ?? "";
    // 刚保存成功的那一格不算草稿；「修改评论」框天生带着原文，改过才算
    if (el.dataset.saved || (key === "修改评论" && cur && el.value === String(cur.comment ?? ""))) continue;
    if (key && el.value) values.set(key, el.value);
  }
  pendingDrafts = values.size ? { id, values } : null;
}

/** 重建之后调：展开的还是同一条，就把草稿放回去。 */
function restoreDrafts() {
  if (!pendingDrafts || pendingDrafts.id !== expandedId) return;
  for (const el of Array.from(listEl.querySelectorAll(".fbk-item-body input, .fbk-item-body textarea"))) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
    const v = pendingDrafts.values.get(el.getAttribute("aria-label") ?? "");
    if (v !== undefined) el.value = v;
  }
}

/** @param {FeedbackItem[]} items */
function renderList(items) {
  if (listError) {
    listEl.replaceChildren(h("p", "fbk-err", listError));
    countEl.textContent = "";
    return;
  }
  const scope = visibleItems(items); // 当前卷能看到的（页面问题按卷，其余类型恒显示）
  const sorted = filteredItems(scope);
  // 服务端已按队列序返回（order:"queue"）就照用——排序规则的唯一权威在服务端；旧服务端没有该标记 ⇒ 退回「新的在前」
  if (!listOrdered) {
    sorted.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  }
  stashDrafts(); // 整表要重建了：先把展开行里没提交的输入记下来
  listEl.replaceChildren();
  tabList.textContent = scope.length ? `我的反馈 ${scope.length}` : "我的反馈";
  if (!sorted.length) {
    countEl.textContent = "";
    listEl.append(
      h("p", "fbk-empty", scope.length ? "这个筛选下没有反馈。" : "还没有反馈。有错就报，有想法就说，都会有人看。"),
    );
    return;
  }
  const filtered = filterPriority !== "all" || filterStatus !== "all";
  countEl.textContent = filtered ? `显示 ${sorted.length} / ${scope.length} 条` : `${sorted.length} 条`;
  for (const it of sorted) listEl.append(buildRow(it));
  restoreDrafts();
  listRendered = true;
}

/**
 * 一条 Agent 追问：未答 → 输入框 + 「提交回答」；已答 → 「你答：…」。
 * 提交失败的红字写进本条的行内错误行（不静默），成功则刷新列表（展开态保留）。
 * @param {FeedbackItem} it
 * @param {Question} q
 * @param {HTMLElement} rowErr
 * @returns {HTMLElement}
 */
function buildQuestion(it, q, rowErr) {
  const text = String(q.text ?? "");
  const answer = String(q.answer ?? "").trim();
  const box = h("div", answer ? "fbk-q" : "fbk-q is-open");
  box.append(h("p", "fbk-q-text", text));
  if (answer) {
    box.append(h("p", "fbk-q-ans", `你答：${answer}`));
    return box;
  }
  const form = h("form", "fbk-mini");
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 4000;
  input.placeholder = "回答这条追问…";
  input.setAttribute("aria-label", `回答：${text.slice(0, 20)}`);
  const submit = btn("", "提交回答");
  submit.type = "submit";
  form.append(input, submit);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) {
      rowErr.textContent = "回答不能为空";
      rowErr.hidden = false;
      return;
    }
    submit.disabled = true;
    postJson(API, { action: "answer", id: it.id, questionId: q.id, answer: val })
      .then(() => {
        input.value = ""; // 已入库：接下来的列表重建别把它当草稿又放回去
        flash("已回答，谢谢");
        return refreshList();
      })
      .catch((err) => {
        rowErr.textContent = msgOf(err);
        rowErr.hidden = false;
      })
      .finally(() => {
        submit.disabled = false;
      });
  });
  box.append(form);
  return box;
}

/** 服务端进程比本文件旧（没重启）时不认识新动作：把它的报错翻译成「该重启了」，
 *  别让用户对着「action 必须是…」发呆。 @param {string} m @returns {string} */
function legacyHint(m) {
  return /^action 必须是/.test(m)
    ? "服务端还是旧版本，改不了优先级：在跑预览服务的终端按 Ctrl+C，再重新 npm run view"
    : m;
}

/**
 * 展开体里的「优先级」分段按钮：点哪档就立即保存（POST set-priority）。任何状态都可改——
 * 优先级是用户的判断，不随处理进度锁定。失败的红字就写在**按钮正下方**（展开体带截图时很长，
 * 写在最底下用户根本看不到），并同时弹提示条；成功后刷新列表（展开态保留），行会挪到新位置，
 * 所以把这一行滚回可视区。服务端还是旧进程时（listOrdered=false）直接给提示，不放一排必败的按钮。
 * @param {FeedbackItem} it
 * @returns {HTMLElement}
 */
function buildPriorityEditor(it) {
  const row = h("div", "fbk-prio-row");
  row.append(h("span", "", "优先级"));
  if (!listOrdered) {
    row.append(h("span", "fbk-hint", `现为「${PRIORITY_LABEL[priorityOf(it)]}」。改优先级需要重启预览服务后可用（服务端还是旧版本）`));
    return row;
  }
  const group = h("div", "fbk-seg");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "优先级");
  const prioErr = h("p", "fbk-err fbk-prio-err", "");
  prioErr.hidden = true;
  const cur = priorityOf(it);
  for (const p of PRIORITY_ORDER) {
    const b = btn("fbk-seg-btn", PRIORITY_LABEL[p]);
    b.setAttribute("aria-pressed", p === cur ? "true" : "false");
    b.addEventListener("click", () => {
      if (p === cur) return; // 已经是这档：不发请求
      prioErr.hidden = true;
      for (const x of Array.from(group.children)) {
        if (x instanceof HTMLButtonElement) x.disabled = true;
      }
      postJson(API, { action: "set-priority", id: it.id, priority: p })
        .then(async () => {
          flash(`优先级已改为「${PRIORITY_LABEL[p]}」`);
          await refreshList(); // 整表重渲（新徽标、新顺序），展开态由 expandedId 保留
          // refreshList 会替换整棵列表；旧 row 已脱离 DOM，必须定位重渲后的同一行再滚回可视区。
          const refreshed = Array.from(listEl.querySelectorAll(".fbk-item")).find(
            (el) => el instanceof HTMLElement && el.dataset.id === it.id,
          );
          refreshed?.querySelector(".fbk-prio-row")?.scrollIntoView({ block: "nearest" });
        })
        .catch((err) => {
          prioErr.textContent = legacyHint(msgOf(err));
          prioErr.hidden = false;
          flash(prioErr.textContent);
        })
        .finally(() => {
          for (const x of Array.from(group.children)) {
            if (x instanceof HTMLButtonElement) x.disabled = false;
          }
        });
    });
    group.append(b);
  }
  row.append(group, prioErr);
  return row;
}

/**
 * 跳到某条反馈对应的页码（2026-12-17 用户需求：点击某条反馈自动跳转到对应页码）。
 * 三个页面各有跳法：成品页 `#pg-N` 滚动；对比页 `#page-jump` 下拉触发翻页；
 * 若反馈属于另一卷，成品页先切卷（#doc-pick change）再等目标页出现；对比页直接换 URL。
 * @param {number} page 1-based 页码
 * @param {string} docId 反馈所属卷（可空）
 */
function jumpToFeedbackPage(page, docId) {
  if (!Number.isFinite(page) || page < 1) return;
  const cur = currentDoc();
  const pick = /** @type {HTMLSelectElement | null} */ (document.getElementById("doc-pick"));
  if (pick) {
    if (docId && cur && docId !== cur) {
      pick.value = docId;
      pick.dispatchEvent(new Event("change", { bubbles: true }));
      void refreshList();
      let tries = 0;
      const tick = () => {
        const el = document.getElementById(`pg-${page}`);
        if (el) {
          el.scrollIntoView({ block: "start", behavior: "smooth" });
          flash(`已跳到第 ${page} 页`);
          return;
        }
        if (++tries < 120) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return;
    }
    const sec = document.getElementById(`pg-${page}`);
    if (sec) {
      sec.scrollIntoView({ block: "start", behavior: "smooth" });
      flash(`已跳到第 ${page} 页`);
    }
    return;
  }
  const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("page-jump"));
  if (sel) {
    if (docId && cur && docId !== cur) {
      const u = new URL(location.href);
      u.searchParams.set("doc", docId);
      u.searchParams.set("page", String(page - 1));
      location.href = u.toString();
      return;
    }
    if ([...sel.options].some((o) => o.value === String(page - 1))) {
      sel.value = String(page - 1);
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      flash(`已跳到第 ${page} 页`);
    }
    return;
  }
  flash(`这条反馈针对第 ${page} 页`);
}

/**
 * 手工勾选「已修复」：勾上 → POST set-status fixed；取消 → open（重新打开）。
 * 失败回滚勾选状态并在行内写红字（不静默）；成功后刷新列表（队列会按新状态重排）。
 * @param {FeedbackItem} it
 * @returns {HTMLElement}
 */
function buildFixedEditor(it) {
  const row = h("div", "fbk-check-row");
  const label = h("label", "fbk-check");
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = (it.status ?? "open") === "fixed";
  cb.setAttribute("aria-label", "标记为已修复");
  label.append(cb, h("span", "", "已修复（手工勾选）"));
  const note = h("span", "fbk-hint", cb.checked ? "取消勾选可重新打开" : "确认已修复就勾上");
  const err = h("p", "fbk-err", "");
  err.hidden = true;
  cb.addEventListener("change", () => {
    const next = cb.checked ? "fixed" : "open";
    cb.disabled = true;
    err.hidden = true;
    postJson(API, { action: "set-status", id: it.id, status: next })
      .then(async () => {
        flash(next === "fixed" ? "已标记为已修复" : "已重新打开");
        await refreshList();
      })
      .catch((e) => {
        cb.checked = !cb.checked;
        err.textContent = legacyHint(msgOf(e));
        err.hidden = false;
      })
      .finally(() => {
        cb.disabled = false;
      });
  });
  row.append(label, note, err);
  return row;
}

/**
 * 一条反馈：折叠行永远渲染；展开体（优先级/全文/截图/补充/追问/表单）只在展开时建。
 * @param {FeedbackItem} it
 * @returns {HTMLElement}
 */
function buildRow(it) {
  const qc = countQuestions(it.questions);
  const box = h("div", qc.pending ? "fbk-item needs-info" : "fbk-item");
  box.dataset.id = it.id; // stashDrafts 据此认出「眼前这个展开体属于哪一条」
  const headBtn = btn("fbk-item-head", "");
  headBtn.setAttribute("aria-expanded", it.id === expandedId ? "true" : "false");
  // 第一行：编号 + 优先级 + 类型 + 状态（+ 待澄清），右侧元信息
  const headParts = [noBadge(it), priorityBadge(it), kindBadge(it), badge(it.status ?? "open")];
  // 待澄清高亮：未答项让整行一眼可见；答完了降级成低调的「已回答 N 项」
  if (qc.pending) headParts.push(h("span", "fbk-qopen", `待澄清 ${qc.pending} 项`));
  else if (qc.total) headParts.push(h("span", "fbk-qdone", `已回答 ${qc.answered} 项`));
  headParts.push(h("span", "fbk-meta", rowMeta(it)));
  // 第二行：日期 + 摘要，独占整行
  const sum = h("span", "fbk-sum");
  sum.append(h("span", "fbk-date", fmtDay(it.createdAt)), summarize(it.comment));
  headParts.push(sum);
  headBtn.append(...headParts);
  headBtn.addEventListener("click", () => {
    expandedId = expandedId === it.id ? "" : it.id;
    // 点击某条反馈自动跳到对应页码（只有页面问题挂页码；其它类型是全局诉求）
    if ((it.kind ?? "page-issue") === "page-issue" && it.page != null) {
      jumpToFeedbackPage(Number(it.page), it.docId ?? "");
    }
    renderList(lastItems); // 展开/收起用缓存重渲，不重复拉网络
  });
  box.append(headBtn);
  if (it.id !== expandedId) return box;

  const itemBody = h("div", "fbk-item-body");
  // 行内错误行：提交失败的红字跟着这一条走（列表长时顶部消息会滚出视口）；最后才 append 到末尾
  const rowErr = h("p", "fbk-err", "");
  rowErr.hidden = true;
  const full = h("p", "fbk-full", String(it.comment ?? ""));
  itemBody.append(full, buildPriorityEditor(it), buildFixedEditor(it));
  // 编号给人看（「#8 那个」），完整 id 给 Agent 对账（中台规则按 id 匹配事件）
  const metaEl = h("p", "fbk-loc", "");
  const metaParts = [
    noText(it),
    it.questionNumber ? `题号 ${it.questionNumber}` : "",
    fmtDate(it.createdAt) ? `${fmtDate(it.createdAt)} 提交` : "",
  ].filter(Boolean);
  metaEl.append(metaParts.join(" · "));
  if (it.page != null) {
    if (metaParts.length) metaEl.append(" · ");
    const jb = btn("fbk-jump", `第 ${it.page} 页 ↗`);
    jb.title = "跳到这一页";
    jb.addEventListener("click", () => jumpToFeedbackPage(Number(it.page), it.docId ?? ""));
    metaEl.append(jb);
  }
  if (metaParts.length || it.page != null) itemBody.append(metaEl);
  if (!hasNo(it)) itemBody.append(h("p", "fbk-hint", NO_MISSING_HINT)); // iPad 点不出 title ⇒ 直接写出来
  itemBody.append(h("p", "fbk-loc", `反馈 ID ${it.id}`));
  const shotRels = shotsOf(it);
  if (shotRels.length) {
    const shotBox = h("div", "fbk-shots");
    shotRels.forEach((rel, idx) => {
      const img = document.createElement("img");
      img.className = "fbk-shot";
      img.src = shotUrl(rel);
      img.alt = shotRels.length > 1 ? `反馈截图 ${idx + 1}` : "反馈截图";
      img.loading = "lazy";
      attachShotHover(img, shotUrl(rel));
      shotBox.append(img);
    });
    itemBody.append(shotBox);
  }
  for (const s of it.supplements ?? []) {
    const p = h("p", "fbk-sup", `${fmtTime(s.at)} 补充：${String(s.text ?? "")}`);
    itemBody.append(p);
  }

  // 追问清单：Agent 在等回答时逐条列出来（答完显示「你答：…」）
  if ((it.questions ?? []).length) {
    const qBox = h("div", "fbk-questions");
    qBox.append(h("p", "fbk-q-title", "Agent 追问（回答后我会继续）"));
    for (const q of it.questions ?? []) qBox.append(buildQuestion(it, q, rowErr));
    itemBody.append(qBox);
  }

  const supForm = h("form", "fbk-mini");
  const supInput = document.createElement("input");
  supInput.type = "text";
  supInput.maxLength = 4000;
  supInput.placeholder = "补充线索（可选，回车提交）";
  supInput.setAttribute("aria-label", "补充内容");
  const supBtn = btn("", "补充");
  supBtn.type = "submit";
  supForm.append(supInput, supBtn);
  supForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = supInput.value.trim();
    if (!text) return;
    supBtn.disabled = true;
    postJson(API, { action: "supplement", id: it.id, text })
      .then(() => {
        supInput.value = ""; // 已入库：不再当草稿
        flash("已补充");
        return refreshList();
      })
      .catch((err) => {
        rowErr.textContent = msgOf(err);
        rowErr.hidden = false;
      })
      .finally(() => {
        supBtn.disabled = false;
      });
  });
  itemBody.append(supForm);

  // 修改评论：仅 open 态（服务端对 non-open 回 409「只能追加补充」，UI 先对齐口径）
  if ((it.status ?? "open") === "open") {
    const editForm = h("form", "fbk-mini");
    const editArea = document.createElement("textarea");
    editArea.rows = 2;
    editArea.maxLength = 4000;
    editArea.value = String(it.comment ?? "");
    editArea.setAttribute("aria-label", "修改评论");
    const editBtn = btn("", "保存修改");
    editBtn.type = "submit";
    editForm.append(editArea, editBtn);
    editForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const comment = editArea.value.trim();
      if (!comment) return;
      editBtn.disabled = true;
      postJson(API, { action: "update", id: it.id, comment })
      .then(() => {
        editArea.dataset.saved = "1"; // 这份已经入库：重建时别把它当「改过的草稿」
        flash("已修改");
        return refreshList();
      })
        .catch((err) => {
          rowErr.textContent = msgOf(err);
          rowErr.hidden = false;
        })
        .finally(() => {
          editBtn.disabled = false;
        });
    });
    itemBody.append(editForm);
  } else {
    itemBody.append(h("p", "fbk-hint", "该反馈已进入处理：不能改正文，可追加补充。"));
  }

  itemBody.append(rowErr);
  box.append(itemBody);
  return box;
}

/* ── 提交 / 截图事件 ── */

/** 重建待提交截图预览：每张缩略图各带自己的「清除」按钮（可选定清除哪一张）。 */
function renderShotPreview() {
  shotPopPinned = null;
  hideShotPop();
  preview.replaceChildren();
  shots.forEach((s, i) => {
    const tile = h("div", "fbk-shot-tile");
    const img = document.createElement("img");
    img.className = "fbk-thumb";
    img.alt = `截图 ${i + 1}`;
    img.src = s.dataUrl;
    attachShotHover(img, s.dataUrl);
    const rm = btn("fbk-shot-rm", "清除");
    rm.title = `清除第 ${i + 1} 张截图`;
    rm.setAttribute("aria-label", `清除第 ${i + 1} 张截图`);
    rm.addEventListener("click", () => {
      shots.splice(i, 1);
      renderShotPreview();
      setMsg(shots.length ? `还剩 ${shots.length} 张截图` : "截图已清除", false);
    });
    tile.append(img, rm);
    preview.append(tile);
  });
  preview.hidden = shots.length === 0;
}

function clearShots() {
  shots = [];
  renderShotPreview();
}

/**
 * 追加多张截图（不再覆盖之前的）；超过 MAX_SHOTS 时明确提示不假装收下。
 * @param {File[]} files
 */
async function takeFiles(files) {
  if (!files.length) return;
  setMsg("截图处理中…", false);
  let added = 0;
  try {
    for (const file of files) {
      if (shots.length >= MAX_SHOTS) {
        setMsg(`最多添加 ${MAX_SHOTS} 张截图（多出的未收）`, true);
        break;
      }
      try {
        const dataUrl = await readImageDataUrl(file);
        shots.push({ dataUrl, name: file.name || `截图${shots.length + 1}` });
        added++;
      } catch (e) {
        setMsg(msgOf(e), true);
        break;
      }
    }
    if (added) renderShotPreview();
    if (added && shots.length <= MAX_SHOTS) setMsg(`截图已就绪（${shots.length} 张）`, false);
  } catch (e) {
    setMsg(msgOf(e), true);
  }
}

async function submitCreate() {
  const kind = currentKind();
  const isPage = kind === "page-issue";
  // 页面问题必须挂卷；需求/缺陷/想法是全局诉求，不要求卷（服务端也允许空 docId）
  const doc = isPage ? currentDoc() : "";
  if (isPage && !doc) {
    setMsg("拿不到当前卷：先在上方选一卷，或在网址后加 ?doc=<docId>", true);
    return;
  }
  const comment = commentArea.value.trim();
  if (!comment) {
    setMsg(KIND_HINT[kind].empty, true);
    return;
  }
  /** @type {{ kind: FeedbackKind, priority: FeedbackPriority, docId?: string, comment: string, page?: number, questionNumber?: string, shotDataUrl?: string, shotDataUrls?: string[] }} */
  const item = { kind, priority: toPriority(prioSel.value), comment };
  if (isPage) item.docId = doc;
  if (isPage) {
    const pageStr = pageInput.value.trim();
    if (pageStr) {
      const n = Number(pageStr);
      if (!Number.isFinite(n) || n < 1) {
        setMsg("页码要填正整数（或留空）", true);
        return;
      }
      item.page = n;
    }
    const qnum = qnumInput.value.trim();
    if (qnum) item.questionNumber = qnum;
  }
  if (shots.length) {
    item.shotDataUrls = shots.map((x) => x.dataUrl);
    item.shotDataUrl = shots[0]?.dataUrl; // 兼容尚未重启的旧服务端进程（只认单张字段）
  }

  sendBtn.disabled = true;
  setMsg("提交中…", false);
  try {
    const j = await postJson(API, { action: "create", item });
    const chosen = toPriority(item.priority);
    // 新服务端会带回短编号和生效的优先级；旧进程两样都不回（优先级也没存）⇒ 如实说清楚：
    // 不显示 undefined，也不让用户以为自己选的档生效了
    const numbered = typeof j.no === "number";
    if (numbered) {
      setMsg(`已提交 #${j.no}（优先级：${PRIORITY_LABEL[toPriority(j.priority)]}）`, false);
    } else {
      const lost =
        chosen !== "medium" ? `；你选的「${PRIORITY_LABEL[chosen]}」没存上（按「中」入库），重启后再改` : "";
      setMsg(`已提交（服务端还是旧版本：重启预览服务后，新反馈才会自动编号${lost}）`, false);
    }
    flash(numbered ? `反馈已提交 #${j.no}，谢谢` : "反馈已提交，谢谢");
    commentArea.value = "";
    qnumInput.value = "";
    pageInput.value = "";
    prioSel.value = DEFAULT_PRIORITY; // 优先级是「这一条」的判断，不沿用到下一条（类型下拉沿用是旧行为）
    clearShots();
    prefillPage(); // 还停在同一页，顺手把页码补回去
    await refreshList();
  } catch (e) {
    setMsg(msgOf(e), true); // 含 403 FEEDBACK_WRITE=0：红字说出原因，不静默
  } finally {
    sendBtn.disabled = false;
  }
}

/* ── 面板拖动与边框缩放（2026-12-07 拖动；2026-12-10 加缩放）──
   按住标题栏拖（Pointer Events：鼠标 / 触摸 / 触控笔同一套）；边框/四角把手缩放；
   整块面板始终留在视口内；位置与尺寸记在 localStorage；「归位」清掉记录回默认停靠位。
   几何数学在 stages/floating-panel.js（纯函数，两面板共用），本区只绑 DOM。 */

const POS_KEY = "fbk.panelPos";
/** 面板与视口边缘的最小间距。 */
const POS_MARGIN = 8;
/** 自定义 rect（视口坐标，面板左上角 + 可选尺寸 px）；null = 默认停靠位（样式表里的 right/bottom）。
 *  老存档只有 {x,y}：读入后 w/h 为 undefined ⇒ 尺寸仍走样式表（clampPos 用真实 offset 尺寸）。 */
let panelPos = readPos();
/** 缩放下限（px）：再小标题栏按钮/页签就放不下；上限走视口（clamp 时动态算）。 */
const FBK_MIN = { minW: 300, minH: 220 };

/** @returns {import("../stages/floating-panel.js").PanelRect | null} */
function readPos() {
  return parsePanelRect(lsGet(POS_KEY));
}

/** 视口尺寸（不用 innerWidth：含经典滚动条，面板会钻到滚动条下）。 */
function viewportSize() {
  return {
    w: document.documentElement.clientWidth || window.innerWidth,
    h: document.documentElement.clientHeight || window.innerHeight,
  };
}

/** 把位置夹回视口内：整块面板都留在屏幕里。无自定义尺寸时用真实 offset 尺寸喂纯函数
 * （默认宽 ≤100vw−24px、高 ≤72vh 恒小于视口）；有自定义尺寸时纯函数还会先把尺寸夹回视口可用区。
 * @param {number} x @param {number} y @returns {{ x: number, y: number }} */
function clampPos(x, y) {
  const rect = clampPanelRect(
    { x, y, w: panelPos?.w ?? panel.offsetWidth, h: panelPos?.h ?? panel.offsetHeight },
    viewportSize(), FBK_MIN, POS_MARGIN,
  );
  return { x: rect.x, y: rect.y };
}

/** 只写内联坐标/尺寸、不量尺寸：面板还 hidden 时 offsetWidth=0 量不了，但存下来的坐标是上次夹好的，可直接用。
 *  未定尺寸（老存档只有坐标）不写 width/height：交给样式表（width:min(...) / max-height）。
 * @param {import("../stages/floating-panel.js").PanelRect} p */
function setInlinePos(p) {
  panel.style.left = `${p.x}px`;
  panel.style.top = `${p.y}px`;
  panel.style.right = "auto";
  panel.style.bottom = "auto";
  panel.style.width = p.w === undefined ? "" : `${p.w}px`;
  panel.style.height = p.h === undefined ? "" : `${p.h}px`;
  panel.style.maxHeight = p.h === undefined ? "" : "none";
}

/** 应用当前位置（**只在面板可见时调用**，否则量不到尺寸）：null = 清掉内联定位回默认停靠位。 */
function applyPos() {
  if (!panelPos) {
    panel.style.left = panel.style.top = panel.style.right = panel.style.bottom = "";
    panel.style.width = panel.style.height = panel.style.maxHeight = "";
    resetBtn.hidden = true;
    return;
  }
  const clamped = clampPanelRect(
    { ...panelPos, w: panelPos.w ?? panel.offsetWidth, h: panelPos.h ?? panel.offsetHeight },
    viewportSize(), FBK_MIN, POS_MARGIN,
  );
  // 自定义尺寸被视口夹小时写回 panelPos（否则下次打开又按旧大号→小视口反复夹，坐标还会漂）
  panelPos = {
    x: clamped.x, y: clamped.y,
    ...(panelPos.w === undefined ? {} : { w: clamped.w }),
    ...(panelPos.h === undefined ? {} : { h: clamped.h }),
  };
  setInlinePos(panelPos);
  resetBtn.hidden = false;
}

/** 本次按下的拖动状态；位移超过 slop 才算拖（手指微动不该把一次普通点按当成拖）。
 * @type {{ id: number, startX: number, startY: number, origX: number, origY: number, moved: boolean } | null} */
let drag = null;

head.addEventListener("pointerdown", (e) => {
  // 只认主指针、只认主键（第二根手指搭上来不抢走拖动）；标题栏里的按钮（归位 / 收起）照常点，不当成拖动
  if (!e.isPrimary) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (e.target instanceof Element && e.target.closest("button")) return;
  const r = panel.getBoundingClientRect();
  drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: r.left, origY: r.top, moved: false };
  try {
    head.setPointerCapture(e.pointerId); // 鼠标拖出标题栏后事件仍送到这里（触摸本身有隐式捕获）
  } catch {
    // 指针已不在（合成事件等）：退回不捕获，仍在标题栏内可拖
  }
});
head.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.startX;
  const dy = e.clientY - drag.startY;
  if (!drag.moved) {
    if (!passedSlop(dx, dy)) return;
    drag.moved = true;
    panel.classList.add("is-dragging");
    // 第一次真拖到：把当前真实 rect 钉成自定义 rect（锚点从 right/bottom 转 left/top，尺寸显式写出）
    const r = panel.getBoundingClientRect();
    if (!panelPos) panelPos = { x: r.left, y: r.top, w: r.width, h: r.height };
    else panelPos = { x: r.left, y: r.top, w: panelPos.w ?? r.width, h: panelPos.h ?? r.height };
  }
  const base = panelPos ?? { x: drag.origX, y: drag.origY };
  panelPos = { ...base, ...clampPos(drag.origX + dx, drag.origY + dy) };
  applyPos();
});

/** @param {PointerEvent} e */
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const moved = drag.moved;
  drag = null;
  panel.classList.remove("is-dragging");
  if (moved && panelPos) lsSet(POS_KEY, serializePanelRect(panelPos)); // 面板停在哪就记哪（含被系统打断的 pointercancel）
}
head.addEventListener("pointerup", endDrag);
head.addEventListener("pointercancel", endDrag);
// 捕获丢了（拖到一半面板被隐藏 / 元素被移走）也要收尾，否则 is-dragging 残留 ⇒ 整个面板选不了文字
head.addEventListener("lostpointercapture", endDrag);

/* ── 边框缩放 ── */
/** @type {{ id: number, edge: import("../stages/floating-panel.js").ResizeEdge, startX: number, startY: number, orig: import("../stages/floating-panel.js").PanelRect, moved: boolean } | null} */
let resizing = null;

for (const hd of rzHandles) {
  hd.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const edge = /** @type {import("../stages/floating-panel.js").ResizeEdge} */ (hd.dataset.edge ?? "se");
    // panelPos 为空（默认停靠）时先按当前真实 rect 钉住，缩放的锚边才有确定起点
    const r = panel.getBoundingClientRect();
    const orig = { x: r.left, y: r.top, w: r.width, h: r.height };
    resizing = { id: e.pointerId, edge, startX: e.clientX, startY: e.clientY, orig, moved: false };
    try { hd.setPointerCapture(e.pointerId); } catch { /* 同上：退回不捕获 */ }
  });
  hd.addEventListener("pointermove", (e) => {
    if (!resizing || e.pointerId !== resizing.id) return;
    const dx = e.clientX - resizing.startX;
    const dy = e.clientY - resizing.startY;
    if (!resizing.moved) {
      if (!passedSlop(dx, dy)) return;
      resizing.moved = true;
      panel.classList.add("is-resizing");
    }
    panelPos = applyResize(resizing.orig, resizing.edge, dx, dy, viewportSize(), FBK_MIN, POS_MARGIN);
    applyPos();
  });
  const endResize = (/** @type {PointerEvent} */ e) => {
    if (!resizing || e.pointerId !== resizing.id) return;
    const moved = resizing.moved;
    resizing = null;
    panel.classList.remove("is-resizing");
    if (moved && panelPos) lsSet(POS_KEY, serializePanelRect(panelPos));
  };
  hd.addEventListener("pointerup", endResize);
  hd.addEventListener("pointercancel", endResize);
  hd.addEventListener("lostpointercapture", endResize);
}

resetBtn.addEventListener("click", () => {
  panelPos = null;
  lsRemove(POS_KEY);
  applyPos();
});

// 面板高度随列表 / 展开态变化、窗口旋转或缩放：重新夹一次，别让底部掉出屏幕
// （自定义了高度的用户尺寸不跟内容走 ⇒ 只在无自定义尺寸时靠内容高度变化触发；有尺寸时夹取幂等无害）
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => {
    if (!panel.hidden && panelPos) applyPos();
  }).observe(panel);
}
/** 面板可见且被拖过时，重新夹回视口内（尺寸一起夹：大号面板在小视口上先缩尺寸）。 */
function reclamp() {
  if (!panel.hidden && panelPos) applyPos();
}
window.addEventListener("resize", reclamp);
// 横竖屏切换：resize 可能只在过渡态触发一次（终态不再触发）⇒ 方向变化后再补夹两次
window.addEventListener("orientationchange", () => {
  reclamp();
  setTimeout(reclamp, 300);
});
// 软键盘 / 捏合缩放改变的是「可视视口」，不一定触发 window 的 resize
const vv = window.visualViewport;
if (vv) vv.addEventListener("resize", reclamp);

/* ── 面板开合与挂载 ── */

async function openPanel() {
  // 「我的反馈」页签 + 面板被拖过：列表到达前面板矮一截，先显示再长高会被夹取规则顶着往上跳
  // ⇒ 先拉列表再显示。最多等 400ms：服务端没响应时面板照常打开，列表稍后再填。
  const prefetch = panelPos !== null && readTab() === "list" && !listRendered;
  if (prefetch) {
    await Promise.race([refreshList(), new Promise((r) => setTimeout(r, 400))]);
  }
  // 先落位再显示：避免闪一下默认停靠位
  if (panelPos) setInlinePos(panelPos);
  panel.hidden = false;
  applyPos(); // 显示后按真实尺寸再夹一次（上次之后旋转过 / 窗口变过也能整块留在屏内）
  fab.setAttribute("aria-expanded", "true");
  prefillPage();
  if (!docsCache) {
    try {
      await ensureDocs();
    } catch (e) {
      // 清单读不到：下拉里兜底塞 URL doc（fillDocSelect），并把原因说出来。
      // 停在「我的反馈」页签时表单页是隐藏的，红字会被藏住 ⇒ 切到「写反馈」让人看见
      setMsg(`文档清单读取失败（${msgOf(e)}）：只能按网址 doc 参数提交`, true);
      showTab("write");
    }
  }
  fillDocSelect();
  if (!listRendered) await refreshList(); // 预取已经渲染过就不重复拉
}

function closePanel() {
  panel.hidden = true;
  fab.setAttribute("aria-expanded", "false");
}

fab.addEventListener("click", () => {
  if (panel.hidden) void openPanel();
  else closePanel();
});
closeBtn.addEventListener("click", closePanel);
refreshBtn.addEventListener("click", () => void refreshList());
docSel.addEventListener("change", () => {
  docChoice = docSel.value;
  void refreshList();
});
kindSel.addEventListener("change", applyKind);
applyKind(); // 初始形态（page-issue）与 HTML 一致，顺手把文案钉死
zone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  void takeFiles(Array.from(fileInput.files ?? []));
  fileInput.value = ""; // 允许重复选同一张
});
sendBtn.addEventListener("click", () => void submitCreate());

// 粘贴：面板开着时，往面板任何地方（含评语框）贴图都收；纯文本粘贴不拦
panel.addEventListener("paste", (e) => {
  const files = imageFiles(e.clipboardData);
  if (!files.length) return;
  e.preventDefault();
  void takeFiles(files);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !panel.hidden) closePanel();
});

// 当前阅读页变化（滚动 / 翻页 / 切卷）时同步「写反馈」的默认页码（面板开着且用户没手改过才跟随）
for (const id of ["page-now", "page-label"]) {
  const node = document.getElementById(id);
  if (node && typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      if (!panel.hidden) prefillPage();
    }).observe(node, { childList: true, characterData: true, subtree: true });
  }
}

document.body.append(fab, panel);
