#!/usr/bin/env node
/**
 * scripts/picked-verify.mjs —— B-103 组卷页排版一致性**验收探针**（只读验收工具，不改任何项目数据）。
 *
 * 验什么（B-103 修复目标，五条不变式）：
 *   V1 同源     —— 组卷页每个 .blk .txt 的 computed font-size（±0.011px）、white-space，
 *                  以及每个 .blk 的内联 left/top/width/height 字符串 == 成品页同块。
 *   V2 单一倍数 —— 每个 article.pf-q：k=parseFloat(data-k) ≤ 1；题内每块 rect 宽/高 ÷ 成品页
 *                  同块宽/高 == k（相对误差 ≤ 0.5%）；.pf-scale 实际 transform 矩阵 a/d == k（±0.001）。
 *   V3 无暗压无溢出 —— .pf-win rect 宽/高 == 内联宽/高（±0.6px）；每块 rect 完全落在所属 .pf-win
 *                  rect 内（±0.8px）；.txt scrollWidth ≤ clientWidth+1（成品页同块本就溢出 ⇒
 *                  记 inherited，不算红，单独计数）。
 *   V4 内容齐全 —— 题池每题：快照中每个页内片段，若成品页渲染了 ≥1 块，则组卷页必须有对应
 *                  article.pf-q（同 doc、同 data-page；同页续排拆多 band 时按该页各 band 并集
 *                  且互不重复核对），块 data-bi 集合 == 成品页实际渲染集合，每块 textContent 相等
 *                  （例外：band 0 的第一块允许剥行首原题号）。题池每道题都应出现；记录 .pf-fallback。
 *   V5 不裁切   —— 每个 .pf-sheet：所有 article.pf-q rect 底/右 ≤ 内容区底/右 +1px；
 *                  每个 .pf-col / .pf-rows / .pf-cols 的 scrollHeight ≤ clientHeight +1。
 *
 * 页面结构契约（实现方遵守，探针按此测量）：
 *   article.pf-q[data-question-id][data-doc][data-page][data-band][data-k]
 *     > .pf-num + .pf-win（overflow:hidden，内联宽高=缩放后像素）
 *       > .pf-scale（transform:scale(k)，负 left/top）> .canvas（整页画布克隆）> .blk[data-bi] > .txt
 *   兜底：article.pf-q.pf-fallback（不含 .pf-win）。
 *
 * 用法：
 *   node scripts/picked-verify.mjs [--port 4180] [--vw 1280,1000,820] [--out tmp/picked-fix] [--full]
 *
 * 退出码：任一视口有 V1~V5 违规或兜底 > 0 ⇒ 1；Chrome/服务/题池环境故障 ⇒ 2；全部通过 ⇒ 0。
 *
 * 现状实现还没有 .pf-win 契约时：V1~V3 如实报「0 个可量片段」（不崩溃），V2 记「结构不符」、
 * V4 记「片段缺失」，并附基线文本弱匹配字号诊断（不计违规）。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9381;
const USER_DATA_DIR = "/tmp/chrome-pk-verify";
const STRIP_NUM_RE = /^\s*\d+\s*[.．、]\s*/;
const PRINT_CAP = 40;
const JSON_CAP = 3000;

// ── CLI 参数 ──
const argv = process.argv.slice(2);
const USAGE = "用法: node scripts/picked-verify.mjs [--port 4180] [--vw 1280,1000,820] [--out tmp/picked-fix] [--full]";
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
/** @param {string} name @param {string} def */
const argOf = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const PORT = Number(argOf("--port", "4180"));
const VWS = argOf("--vw", "1280,1000,820")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n >= 300);
const OUT_ARG = argOf("--out", "");
const FULL = argv.includes("--full");
const BASE = `http://127.0.0.1:${PORT}`;
const OUT_DIR = OUT_ARG
  ? path.resolve(OUT_ARG)
  : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tmp", "picked-fix");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** @param {string} msg */
function fail(msg) {
  console.error(`\n[环境错误] ${msg}`);
  console.error("探针退出（码 2）。确认服务可达、题池非空、本机装有 Chrome 且 9381 端口未被占用。");
  process.exit(2);
}
/** @param {string} url @returns {Promise<any>} */
async function getJson(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60000);
  try {
    const res = await fetch(url, { signal: ac.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
const r3 = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const trunc = (s, n = 40) => {
  const t = String(s ?? "").replace(/\s+/g, " ");
  return t.length > n ? t.slice(0, n) + "…" : t;
};

/* ── 最小 CDP 客户端（node 22 原生 WebSocket/fetch） ── */
class Cdp {
  /** @param {WebSocket} ws */
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    /** @type {Map<number, {resolve: (v: any) => void, reject: (e: Error) => void}>} */
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(`CDP error: ${m.error.message}`));
        else resolve(m.result);
      }
    });
    ws.addEventListener("close", () => {
      for (const { reject } of this.pending.values()) reject(new Error("CDP 连接意外关闭"));
      this.pending.clear();
    });
  }
  /** @param {string} method @param {object} [params] @returns {Promise<any>} */
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* 忽略 */
    }
  }
}

/** @param {Cdp} cdp @param {string} expression @param {{ awaitPromise?: boolean }} [opts] */
async function evalExpr(cdp, expression, { awaitPromise = false } = {}) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
  if (r?.exceptionDetails) {
    const d = r.exceptionDetails;
    const msg = d.exception?.description || d.exception?.value || d.text || "未知页面异常";
    throw new Error(`页面求值异常: ${trunc(msg, 300)}`);
  }
  return r?.result?.value;
}

async function launchChrome() {
  // 清空临时 profile 目录，保证没有上次残留的 localStorage（筛选/移出）或锁文件
  try {
    fs.rmSync(USER_DATA_DIR, { recursive: true, force: true });
  } catch {
    /* 忽略 */
  }
  if (!fs.existsSync(CHROME)) {
    throw new Error(`找不到 Chrome 可执行文件：${CHROME}`);
  }
  let chrome;
  try {
    chrome = spawn(
      CHROME,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--no-first-run",
        `--user-data-dir=${USER_DATA_DIR}`,
        `--remote-debugging-port=${CDP_PORT}`,
        "about:blank",
      ],
      { stdio: "ignore" },
    );
  } catch (e) {
    throw new Error(`Chrome 启动失败：${e.message}`);
  }
  let spawnErr = null;
  chrome.on("error", (e) => {
    spawnErr = e;
  });

  let target = null;
  for (let i = 0; i < 60; i++) {
    if (spawnErr) throw new Error(`Chrome 启动失败：${spawnErr.message}`);
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const pageTarget = Array.isArray(list) ? list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? list[0] : null;
      if (pageTarget?.webSocketDebuggerUrl) {
        target = pageTarget;
        break;
      }
    } catch {
      /* 等待端口就绪 */
    }
    await sleep(300);
  }
  if (!target) {
    try {
      chrome.kill();
    } catch {}
    throw new Error(`Chrome 起不来：18 秒内在端口 ${CDP_PORT} 上未等到调试目标`);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP WebSocket 连接失败")), { once: true });
  });
  return { chrome, cdp: new Cdp(ws) };
}

/** 构造页内就绪等待脚本：字体 + 指定容器内图片 + 两帧 rAF（均设超时上限）。 */
function settleExpr(canvasIndices = null) {
  const arg = JSON.stringify(canvasIndices);
  return `((canvasIndices) => (async () => {
    const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
    try {
      if (document.fonts && document.fonts.ready) await withTimeout(document.fonts.ready, 4000);
    } catch (e) {}
    let imgs = [];
    if (Array.isArray(canvasIndices)) {
      const cvs = document.querySelectorAll("#book .canvas");
      for (const pi of canvasIndices) {
        if (cvs[pi]) imgs.push(...cvs[pi].querySelectorAll("img"));
      }
    } else {
      imgs = Array.from(document.images || []);
    }
    try {
      await withTimeout(
        Promise.all(
          imgs.map((im) =>
            im.complete
              ? null
              : new Promise((r) => {
                  im.addEventListener("load", r, { once: true });
                  im.addEventListener("error", r, { once: true });
                }),
          ),
        ),
        6000,
      );
    } catch (e) {}
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { images: imgs.length, pending: imgs.filter((im) => !im.complete).length };
  })())(${arg})`;
}

/* ── 页内提取脚本 ── */

/**
 * 成品页提取：只对需要的画布下标读取全部 .blk（大册 263 页时大幅提速），
 * 所有画布仍读宽度用于统计画布宽众数。
 * @param {number[]} neededCanvasIndices
 */
function finalExtractExpr(neededCanvasIndices) {
  const arg = JSON.stringify(neededCanvasIndices);
  return `((needed) => {
    const num = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
    const needSet = new Set(needed);
    const cvs = Array.from(document.querySelectorAll("#book .canvas"));
    const canvasWidths = cvs.map((cv) => num(cv.getBoundingClientRect().width));
    const canvases = [];
    cvs.forEach((cv, pi) => {
      if (!needSet.has(pi)) return;
      const cr = cv.getBoundingClientRect();
      canvases.push({
        pi,
        w: num(cr.width),
        h: num(cr.height),
        blocks: Array.from(cv.querySelectorAll(".blk")).map((b) => {
          const t = b.querySelector(".txt");
          const r = b.getBoundingClientRect();
          return {
            bi: b.getAttribute("data-bi"),
            hasTxt: !!t,
            fs: t ? num(parseFloat(getComputedStyle(t).fontSize)) : null,
            ws: t ? getComputedStyle(t).whiteSpace : null,
            left: b.style.left || "",
            top: b.style.top || "",
            width: b.style.width || "",
            height: b.style.height || "",
            w: num(r.width),
            h: num(r.height),
            sw: t ? t.scrollWidth : null,
            cw: t ? t.clientWidth : null,
            txt: t ? t.textContent : b.textContent,
          };
        }),
      });
    });
    return { innerW: window.innerWidth, totalCanvases: cvs.length, canvasWidths, canvases };
  })(${arg})`;
}

/** 组卷页提取：纸面、行/栏容器、article.pf-q 契约属性与 win/scale/块几何。 */
const PICKED_EXTRACT = `(() => {
  const num = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
  const stacks = Array.from(document.querySelectorAll(".pf-stack"));
  const stackIdx = new Map(stacks.map((s, i) => [s, i]));
  const sheets = Array.from(document.querySelectorAll(".pf-sheet"));
  const sheetIdx = new Map(sheets.map((s, i) => [s, i]));
  const matOf = (el) => {
    const t = getComputedStyle(el).transform;
    if (!t || t === "none") return { raw: t || "none", a: 1, d: 1, isNone: true };
    const m2 = t.match(/^matrix\\(([^)]+)\\)$/);
    if (m2) {
      const p = m2[1].split(",").map((x) => parseFloat(x));
      return { raw: t, a: p[0], d: p[3], isNone: false };
    }
    const m3 = t.match(/^matrix3d\\(([^)]+)\\)$/);
    if (m3) {
      const p = m3[1].split(",").map((x) => parseFloat(x));
      return { raw: t, a: p[0], d: p[5], isNone: false };
    }
    return { raw: t, a: NaN, d: NaN, isNone: false };
  };
  return {
    innerW: window.innerWidth,
    articleCount: document.querySelectorAll("article.pf-q").length,
    winCount: document.querySelectorAll("article.pf-q .pf-win").length,
    sheets: sheets.map((sh) => {
      const r = sh.getBoundingClientRect();
      const cs = getComputedStyle(sh);
      return {
        x: num(r.x),
        y: num(r.y),
        w: num(r.width),
        h: num(r.height),
        padT: num(parseFloat(cs.paddingTop) || 0),
        padB: num(parseFloat(cs.paddingBottom) || 0),
        padL: num(parseFloat(cs.paddingLeft) || 0),
        padR: num(parseFloat(cs.paddingRight) || 0),
        wideRows: sh.querySelectorAll(".pf-row-wide").length,
        boxes: Array.from(sh.querySelectorAll(".pf-col, .pf-rows, .pf-cols")).map((c) => ({
          cls: String(c.className),
          scrollH: c.scrollHeight,
          clientH: c.clientHeight,
        })),
      };
    }),
    articles: Array.from(document.querySelectorAll("article.pf-q")).map((a) => {
      const r = a.getBoundingClientRect();
      const win = a.querySelector(".pf-win");
      const scale = a.querySelector(".pf-scale");
      const wr = win ? win.getBoundingClientRect() : null;
      return {
        qid: a.getAttribute("data-question-id"),
        doc: a.getAttribute("data-doc"),
        page: a.getAttribute("data-page"),
        band: a.getAttribute("data-band"),
        kRaw: a.getAttribute("data-k"),
        fallback: a.classList.contains("pf-fallback"),
        hasWin: !!win,
        hasScale: !!scale,
        inlineW: win ? win.style.width || "" : null,
        inlineH: win ? win.style.height || "" : null,
        winX: wr ? num(wr.x) : null,
        winY: wr ? num(wr.y) : null,
        winW: wr ? num(wr.width) : null,
        winH: wr ? num(wr.height) : null,
        scaleM: scale ? matOf(scale) : null,
        stack: stackIdx.get(a.closest(".pf-stack")) ?? 0,
        sheet: sheetIdx.get(a.closest(".pf-sheet")) ?? null,
        rect: { x: num(r.x), y: num(r.y), w: num(r.width), h: num(r.height) },
        blocks: Array.from(a.querySelectorAll(".blk")).map((b) => {
          const t = b.querySelector(".txt");
          const br = b.getBoundingClientRect();
          return {
            bi: b.getAttribute("data-bi"),
            borrowed: b.classList.contains("blk-borrowed"),
            hasTxt: !!t,
            fs: t ? num(parseFloat(getComputedStyle(t).fontSize)) : null,
            ws: t ? getComputedStyle(t).whiteSpace : null,
            left: b.style.left || "",
            top: b.style.top || "",
            width: b.style.width || "",
            height: b.style.height || "",
            x: num(br.x),
            y: num(br.y),
            w: num(br.width),
            h: num(br.height),
            sw: t ? t.scrollWidth : null,
            cw: t ? t.clientWidth : null,
            txt: t ? t.textContent : b.textContent,
          };
        }),
      };
    }),
  };
})()`;

/* ── 题池 / 快照解析 ── */

/** @param {any} raw @returns {{ qids: string[], docOf: Map<string, string>, docs: string[], topicEntries: number }} */
function poolOf(raw) {
  const qids = [];
  const docOf = new Map();
  const docs = new Set();
  let topicEntries = 0;
  if (raw && Array.isArray(raw.topics)) {
    for (const t of raw.topics) {
      if (!t || !Array.isArray(t.items)) continue;
      for (const it of t.items) {
        if (!it || typeof it.questionId !== "string" || !it.questionId) continue;
        topicEntries++;
        if (!docOf.has(it.questionId)) {
          qids.push(it.questionId);
          docOf.set(it.questionId, typeof it.doc === "string" ? it.doc : "");
        }
        if (typeof it.doc === "string" && it.doc) docs.add(it.doc);
      }
    }
  }
  return { qids, docOf, docs: [...docs], topicEntries };
}

/**
 * 题目在快照中的页内片段列表（按页序）。
 * @param {any} snap @param {string} qid @returns {{ page: number, arrayIdx: number, blocks: number[] }[]}
 */
function segmentsOf(snap, qid) {
  const out = [];
  const pages = snap?.pages ?? [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    for (const q of p?.questions ?? []) {
      if (q && q.id === qid) {
        out.push({
          page: typeof p.index === "number" ? p.index : i,
          arrayIdx: i,
          blocks: Array.isArray(q.blocks) ? q.blocks.slice() : [],
        });
      }
    }
  }
  out.sort((a, b) => a.page - b.page);
  return out;
}

/** 成品页测量 → pageIndex → (bi → block)。 */
function finalIndexOf(fin, snap) {
  const byPage = new Map();
  for (const cv of fin?.canvases ?? []) {
    const pageIndex = snap?.pages?.[cv.pi]?.index ?? cv.pi;
    const m = new Map();
    for (const b of cv.blocks ?? []) m.set(String(b.bi), b);
    byPage.set(pageIndex, m);
  }
  return byPage;
}

/* ── 五条不变式判定 ── */

function evaluate(vw, finalsRaw, snaps, pool, picked) {
  /** @type {Map<string, Map<number, Map<string, any>>>} */
  const finals = new Map();
  for (const [doc, raw] of finalsRaw) finals.set(doc, finalIndexOf(raw, snaps.get(doc)));

  /** @type {{ v1: any[], v2: any[], v3: any[], v4: any[], v5: any[], inherited: any[], fallbacks: any[], borrowed: any[] }} */
  const vio = { v1: [], v2: [], v3: [], v4: [], v5: [], inherited: [], fallbacks: [], borrowed: [] };
  const push = (arr, entry, cap = JSON_CAP) => {
    if (arr.length < cap) arr.push(entry);
  };

  const contract = []; // 契约完整、可量 V1~V3 的片段
  /** @type {Map<string, Map<number, number>>} qid → (band → k) */
  const kByQid = new Map();
  /** @type {any[]} --full 逐块明细 */
  const blockRows = [];

  for (const a of picked.articles ?? []) {
    if (a.fallback) {
      push(vio.fallbacks, { qid: a.qid, doc: a.doc, page: a.page, band: a.band });
      continue;
    }
    const attrsOk =
      a.qid != null && a.doc != null && a.page != null && a.band != null && a.kRaw != null;
    if (!(a.hasWin && attrsOk)) {
      const missing = [
        !a.hasWin && "缺 .pf-win",
        a.qid == null && "缺 data-question-id",
        a.doc == null && "缺 data-doc",
        a.page == null && "缺 data-page",
        a.band == null && "缺 data-band",
        a.kRaw == null && "缺 data-k",
      ].filter(Boolean);
      push(vio.v2, {
        kind: "结构不符",
        qid: a.qid ?? "(无 qid)",
        msg: missing.join("、"),
        blocks: (a.blocks ?? []).length,
      });
      continue;
    }
    contract.push(a);
    const k = parseFloat(a.kRaw);
    const bandNum = Number(a.band);
    if (Number.isFinite(k)) {
      let m = kByQid.get(a.qid);
      if (!m) {
        m = new Map();
        kByQid.set(a.qid, m);
      }
      if (!m.has(bandNum)) m.set(bandNum, r3(k));
    }
  }

  contract.sort(
    (x, y) =>
      (x.doc || "").localeCompare(y.doc || "") ||
      Number(x.page) - Number(y.page) ||
      Number(x.band) - Number(y.band),
  );

  // ── V1 同源 + V2 单一倍数 + V3 无暗压无溢出 ──
  for (const a of contract) {
    const pageIdx = Number(a.page);
    const band = Number(a.band);
    const k = parseFloat(a.kRaw);
    const finPage = finals.get(a.doc)?.get(pageIdx) ?? null;

    // V2：k ≤ 1 且 .pf-scale 实际 transform 矩阵 a/d == k（±0.001）
    if (!Number.isFinite(k) || k <= 0) {
      push(vio.v2, { kind: "k 非法", qid: a.qid, page: pageIdx, band, msg: `data-k="${a.kRaw}"` });
    } else {
      if (k > 1) push(vio.v2, { kind: "k>1", qid: a.qid, page: pageIdx, band, msg: `k=${r3(k)} > 1` });
      if (!a.hasScale || !a.scaleM) {
        push(vio.v2, { kind: "缺 .pf-scale", qid: a.qid, page: pageIdx, band, msg: "缺少 .pf-scale 缩放层" });
      } else if (!Number.isFinite(a.scaleM.a) || !Number.isFinite(a.scaleM.d)) {
        push(vio.v2, { kind: "矩阵解析失败", qid: a.qid, page: pageIdx, band, msg: `transform="${a.scaleM.raw}"` });
      } else if (!near(a.scaleM.a, k, 0.001) || !near(a.scaleM.d, k, 0.001)) {
        push(vio.v2, {
          kind: "矩阵≠k",
          qid: a.qid,
          page: pageIdx,
          band,
          msg: `matrix a=${r3(a.scaleM.a)} d=${r3(a.scaleM.d)} vs k=${r3(k)} (${a.scaleM.raw})`,
        });
      }
    }

    // V3：.pf-win rect == 内联宽高（±0.6px）
    const winInlineW = parseFloat(a.inlineW ?? "");
    const winInlineH = parseFloat(a.inlineH ?? "");
    if (!Number.isFinite(winInlineW) || !Number.isFinite(winInlineH)) {
      push(vio.v3, {
        kind: "win 缺内联宽高",
        qid: a.qid,
        page: pageIdx,
        band,
        msg: `style.width="${a.inlineW}" style.height="${a.inlineH}"`,
      });
    } else if (a.winW == null || a.winH == null) {
      push(vio.v3, { kind: "win 无 rect", qid: a.qid, page: pageIdx, band, msg: "getBoundingClientRect 缺失" });
    } else if (!near(a.winW, winInlineW, 0.6) || !near(a.winH, winInlineH, 0.6)) {
      push(vio.v3, {
        kind: "win 暗压/不符",
        qid: a.qid,
        page: pageIdx,
        band,
        msg: `内联 ${r3(winInlineW)}×${r3(winInlineH)} vs 实测 ${r3(a.winW)}×${r3(a.winH)}`,
      });
    }

    // 逐块：V1 / V2 / V3
    for (const b of a.blocks ?? []) {
      const fb = finPage?.get(String(b.bi)) ?? null;

      // V3：每块 rect 完全落在所属 .pf-win rect 内（±0.8px）
      if (a.winX != null && a.winY != null && a.winW != null && a.winH != null) {
        const over = [];
        if (b.x < a.winX - 0.8) over.push(`左越 ${r3(a.winX - b.x)}px`);
        if (b.x + b.w > a.winX + a.winW + 0.8) over.push(`右越 ${r3(b.x + b.w - a.winX - a.winW)}px`);
        if (b.y < a.winY - 0.8) over.push(`上越 ${r3(a.winY - b.y)}px`);
        if (b.y + b.h > a.winY + a.winH + 0.8) over.push(`下越 ${r3(b.y + b.h - a.winY - a.winH)}px`);
        if (over.length) {
          push(vio.v3, { kind: "块越窗", qid: a.qid, page: pageIdx, band, bi: b.bi, msg: over.join(" ") });
        }
      }

      // V3：.txt 横向溢出（scrollWidth ≤ clientWidth + 1）；若成品页同块本身就溢出 ⇒ inherited
      if (b.sw != null && b.cw != null && b.sw > b.cw + 1) {
        if (fb && fb.sw != null && fb.cw != null && fb.sw > fb.cw + 1) {
          push(vio.inherited, {
            qid: a.qid,
            page: pageIdx,
            band,
            bi: b.bi,
            sw: b.sw,
            cw: b.cw,
            finSw: fb.sw,
            finCw: fb.cw,
          });
        } else {
          push(vio.v3, {
            kind: "txt 溢出",
            qid: a.qid,
            page: pageIdx,
            band,
            bi: b.bi,
            msg: `scrollWidth ${b.sw} > clientWidth ${b.cw}`,
          });
        }
      }

      // V1 + V2 需成品页同块
      if (!fb) {
        push(vio.v1, {
          qid: a.qid,
          doc: a.doc,
          page: pageIdx,
          band,
          bi: b.bi,
          msg: "成品页无此块（未渲染或 data-page/data-bi 不匹配）",
        });
        continue;
      }

      // V1：computed font-size（±0.011px）、white-space 及内联 left/top/width/height 字符串
      const diffs = [];
      if (b.hasTxt !== fb.hasTxt) {
        diffs.push(`.txt 有无不等（组卷 ${b.hasTxt} vs 成品 ${fb.hasTxt}）`);
      } else if (b.hasTxt) {
        if (b.fs == null || fb.fs == null || !near(b.fs, fb.fs, 0.011)) {
          diffs.push(`font-size ${b.fs}≠${fb.fs}`);
        }
        if ((b.ws ?? "") !== (fb.ws ?? "")) {
          diffs.push(`white-space ${b.ws}≠${fb.ws}`);
        }
      }
      for (const prop of ["left", "top", "width", "height"]) {
        if ((b[prop] ?? "") !== (fb[prop] ?? "")) {
          diffs.push(`${prop} "${b[prop]}"≠"${fb[prop]}"`);
        }
      }
      if (diffs.length) {
        push(vio.v1, { qid: a.qid, doc: a.doc, page: pageIdx, band, bi: b.bi, msg: diffs.join(" · ") });
      }

      // V2：块 rect 宽、高 ÷ 成品页同块宽、高 == k（相对误差 ≤ 0.5%）
      let wr = null;
      let hr = null;
      if (Number.isFinite(k) && k > 0) {
        for (const dim of ["w", "h"]) {
          if (!(fb[dim] > 0.5)) continue;
          const ratio = b[dim] / fb[dim];
          if (dim === "w") wr = r3(ratio);
          else hr = r3(ratio);
          const rel = Math.abs(ratio - k) / k;
          if (rel > 0.005) {
            push(vio.v2, {
              kind: "尺寸比≠k",
              qid: a.qid,
              page: pageIdx,
              band,
              bi: b.bi,
              msg: `${dim === "w" ? "宽" : "高"}比 ${r3(ratio)} vs k ${r3(k)}（相对差 ${(rel * 100).toFixed(2)}%）`,
            });
          }
        }
      }

      if (FULL) {
        blockRows.push({
          qid: a.qid,
          page: pageIdx,
          band,
          bi: b.bi,
          k: r3(k),
          fs: b.fs,
          finFs: fb.fs,
          wr,
          hr,
          ws: b.ws,
          sw: b.sw,
          cw: b.cw,
          txt: trunc(b.txt, 20),
        });
      }
    }
  }

  // ── V4 内容齐全 ──
  // 按 (qid → stack → articles) 分组，支持：
  //   1) 同题多专题（在每个 .pf-stack 出现一次，逐次核对）；
  //   2) 同页续排题（同一 doc+page 拆成多个 band，同 occurrence 内取块集并集并查无重复）；
  //   3) 跨页题（每页独立核对）。
  /** @type {Map<string, Map<number, any[]>>} */
  const artsByQidStack = new Map();
  for (const a of picked.articles ?? []) {
    if (a.qid == null) continue;
    let byStack = artsByQidStack.get(a.qid);
    if (!byStack) {
      byStack = new Map();
      artsByQidStack.set(a.qid, byStack);
    }
    const list = byStack.get(a.stack) ?? [];
    list.push(a);
    byStack.set(a.stack, list);
  }

  let segChecked = 0;
  for (const qid of pool.qids) {
    const doc = pool.docOf.get(qid) ?? "";
    const byStack = artsByQidStack.get(qid);
    if (!byStack || byStack.size === 0) {
      push(vio.v4, { kind: "整题缺失", qid, doc, msg: "题池有此题，但组卷页 DOM 中未出现任何 article.pf-q" });
      continue;
    }
    const segs = segmentsOf(snaps.get(doc), qid);
    if (!segs.length) {
      push(vio.v4, { kind: "快照无片段", qid, doc, msg: "题池有此题，但 stages.json 中找不到任何片段" });
      continue;
    }
    const finDoc = finals.get(doc);

    for (const [stackIdx, occArts] of byStack) {
      const stackTag = byStack.size > 1 ? `组#${stackIdx + 1} ` : "";
      for (let segIdx = 0; segIdx < segs.length; segIdx++) {
        const seg = segs[segIdx];
        const fp = finDoc?.get(seg.page);
        const rendered = seg.blocks.filter((bi) => fp?.has(String(bi)));
        if (!rendered.length) continue; // 成品页没渲染任何块 ⇒ 不计
        segChecked++;

        const pageArts = occArts
          .filter((a) => !a.fallback && a.doc === doc && a.page != null && Number(a.page) === seg.page)
          .sort((x, y) => Number(x.band ?? 0) - Number(y.band ?? 0));

        if (!pageArts.length) {
          push(vio.v4, {
            kind: "片段缺失",
            qid,
            doc,
            page: seg.page,
            msg: `${stackTag}成品页渲染了 ${rendered.length} 块，组卷页无对应 (doc, data-page=${seg.page}) article`,
          });
          continue;
        }

        // 汇总该页内一个或多个 band 的块集，并检查同页多 band 之间无重复块
        /** @type {Set<string>} */
        const pickedSet = new Set();
        /** @type {string[]} */
        const dupBlocks = [];
        /** @type {Map<string, { b: any, band: number }>} */
        const blkInfo = new Map();

        for (const a of pageArts) {
          const bnd = Number(a.band);
          for (const b of a.blocks ?? []) {
            const bi = String(b.bi);
            if (pickedSet.has(bi)) dupBlocks.push(bi);
            else {
              pickedSet.add(bi);
              blkInfo.set(bi, { b, band: bnd });
            }
          }
        }

        if (dupBlocks.length) {
          push(vio.v4, {
            kind: "同页块重复",
            qid,
            doc,
            page: seg.page,
            msg: `${stackTag}多 band 重复包含块 [${dupBlocks.join(",")}]`,
          });
        }

        const renderedSet = new Set(rendered.map(String));
        const missing = [...renderedSet].filter((x) => !pickedSet.has(x));
        // 借入块豁免（B-103 定性，2026-12-14）：题内块被成品页表格覆盖/合并抑制时，
        // 实现从覆盖节点借入可见内容（不借=静默丢题干表）。凡 `.blk-borrowed` 标记的
        // 额外块记入 borrowed 例外计数不判红；未标记的额外块仍判 V4（防错借）。
        const extra = [...pickedSet].filter((x) => !renderedSet.has(x));
        const borrowedExtra = extra.filter((x) => blkInfo.get(x)?.b?.borrowed);
        const extraRed = extra.filter((x) => !blkInfo.get(x)?.b?.borrowed);
        for (const bi of borrowedExtra) {
          push(vio.borrowed, { qid, doc, page: seg.page, bi, msg: "借入豁免（成品页表格/合并抑制题内块，组卷页从覆盖节点借入）" });
        }
        if (missing.length || extraRed.length) {
          push(vio.v4, {
            kind: "块集不符",
            qid,
            doc,
            page: seg.page,
            msg: `${stackTag}缺 [${missing.join(",")}] 多 [${extraRed.join(",")}]${borrowedExtra.length ? `（另有借入豁免块 [${borrowedExtra.join(",")}]）` : ""}`,
          });
        }

        // 文本逐块相等；例外：题内第一个片段（band===0）的第一块允许剥行首原题号
        const firstRenderedBi = String(rendered[0]);
        const firstRenderedTextBi = rendered.map(String).find((bi) => fp.get(bi)?.hasTxt) ?? firstRenderedBi;

        for (const bi of renderedSet) {
          const info = blkInfo.get(bi);
          if (!info) continue;
          const fb = fp.get(bi);
          const pt = info.b?.txt ?? "";
          const ft = fb?.txt ?? "";
          let ok = pt === ft;
          if (!ok && segIdx === 0 && info.band === 0 && (bi === firstRenderedBi || bi === firstRenderedTextBi)) {
            ok = pt === ft.replace(STRIP_NUM_RE, "");
          }
          if (!ok) {
            push(vio.v4, {
              kind: "文本不符",
              qid,
              doc,
              page: seg.page,
              band: info.band,
              bi,
              msg: `${stackTag}组卷 "${trunc(pt, 30)}" ≠ 成品 "${trunc(ft, 30)}"`,
            });
          }
        }
      }
    }
  }

  // ── V5 不裁切 + 纸面内容区利用率 ──
  const sheetUtils = [];
  (picked.sheets ?? []).forEach((s, i) => {
    const contentTop = s.y + s.padT;
    const contentBottom = s.y + s.h - s.padB;
    const contentRight = s.x + s.w - s.padR;
    const contentH = s.h - s.padT - s.padB;
    const arts = (picked.articles ?? []).filter((a) => a.sheet === i);
    let maxBottom = contentTop;
    for (const a of arts) {
      const aBottom = a.rect.y + a.rect.h;
      const aRight = a.rect.x + a.rect.w;
      if (aBottom > contentBottom + 1) {
        push(vio.v5, {
          kind: "题超内容区底",
          qid: a.qid,
          sheet: i + 1,
          msg: `底 ${r3(aBottom)} > 内容区底 ${r3(contentBottom)}（超 ${r3(aBottom - contentBottom)}px）`,
        });
      }
      if (aRight > contentRight + 1) {
        push(vio.v5, {
          kind: "题超内容区右",
          qid: a.qid,
          sheet: i + 1,
          msg: `右 ${r3(aRight)} > 内容区右 ${r3(contentRight)}（超 ${r3(aRight - contentRight)}px）`,
        });
      }
      if (aBottom > maxBottom) maxBottom = aBottom;
    }
    sheetUtils.push(contentH > 0 ? Math.round(((maxBottom - contentTop) / contentH) * 1000) / 10 : null);
    for (const box of s.boxes ?? []) {
      if (box.scrollH > box.clientH + 1) {
        push(vio.v5, {
          kind: "容器滚动溢出",
          sheet: i + 1,
          msg: `.${String(box.cls).trim().split(/\s+/).join(".")} scrollHeight ${box.scrollH} > clientHeight ${box.clientH}`,
        });
      }
    }
  });

  // ── 汇总统计 ──
  const allCanvasW = [];
  for (const fin of finalsRaw.values()) {
    for (const w of fin.canvasWidths ?? []) allCanvasW.push(Math.round(w));
  }
  const widthMode = (() => {
    const freq = new Map();
    for (const w of allCanvasW) freq.set(w, (freq.get(w) ?? 0) + 1);
    let bestC = 0;
    let bestW = 0;
    for (const [w, c] of freq) {
      if (c > bestC || (c === bestC && w > bestW)) {
        bestC = c;
        bestW = w;
      }
    }
    return bestW;
  })();

  const kTable = {};
  let kLow = 0;
  for (const [qid, bandMap] of kByQid) {
    const arr = [...bandMap.entries()].sort((a, b) => a[0] - b[0]).map(([, k]) => k);
    kTable[qid] = arr;
    if (arr.some((k) => k < 0.9)) kLow++;
  }
  const wideRows = (picked.sheets ?? []).reduce((acc, s) => acc + (s.wideRows ?? 0), 0);

  return {
    vw,
    summary: {
      canvasW: widthMode,
      sheets: (picked.sheets ?? []).length,
      fragments: contract.length,
      wideRows,
      kLow,
      v1: vio.v1.length,
      v2: vio.v2.length,
      v3: vio.v3.length,
      v4: vio.v4.length,
      v5: vio.v5.length,
      fallback: vio.fallbacks.length,
      inherited: vio.inherited.length,
      borrowed: vio.borrowed.length,
      segChecked,
      pass:
        vio.v1.length + vio.v2.length + vio.v3.length + vio.v4.length + vio.v5.length + vio.fallbacks.length === 0,
    },
    kTable,
    sheetUtils,
    borrowed: vio.borrowed.slice(0, JSON_CAP),
    fallbacks: vio.fallbacks.slice(0, 200),
    violations: {
      v1: vio.v1.slice(0, JSON_CAP),
      v2: vio.v2.slice(0, JSON_CAP),
      v3: vio.v3.slice(0, JSON_CAP),
      v4: vio.v4.slice(0, JSON_CAP),
      v5: vio.v5.slice(0, JSON_CAP),
      inherited: vio.inherited.slice(0, JSON_CAP),
    },
    blockRows,
  };
}

/**
 * 基线诊断（仅在 0 个契约片段时跑，不计入违规）：
 * 按题号对应的快照页 + 文本弱匹配，对比现状旧 DOM 与成品页同块的 computed font-size 与 txt 溢出。
 */
function legacyDiag(picked, finalsRaw, snaps, pool) {
  let compared = 0;
  let neq = 0;
  let unmatched = 0;
  let txtOverflow = 0;
  const samples = [];
  const finalIdx = new Map();
  for (const [doc, raw] of finalsRaw) finalIdx.set(doc, finalIndexOf(raw, snaps.get(doc)));

  for (const a of picked.articles ?? []) {
    if (a.hasWin || a.fallback) continue;
    const doc = pool.docOf.get(a.qid ?? "") ?? "";
    const segs = segmentsOf(snaps.get(doc), a.qid ?? "");
    if (!segs.length) continue;
    const finPages = segs.map((s) => ({
      page: s.page,
      blocks: [...(finalIdx.get(doc)?.get(s.page)?.values() ?? [])].sort((x, y) => Number(x.bi) - Number(y.bi)),
    }));
    const consumed = new Set();
    const findMatch = (txt, isFirst) => {
      for (const pp of finPages) {
        for (const fb of pp.blocks) {
          if (!fb.hasTxt || fb.fs == null) continue;
          const key = `${pp.page}|${fb.bi}`;
          if (consumed.has(key)) continue;
          if (fb.txt === txt || (isFirst && fb.txt != null && fb.txt.replace(STRIP_NUM_RE, "") === txt)) {
            consumed.add(key);
            return fb;
          }
        }
      }
      return null;
    };
    let firstText = true;
    for (const b of a.blocks ?? []) {
      if (!b.hasTxt || b.fs == null) continue;
      if (b.sw != null && b.cw != null && b.sw > b.cw + 1) txtOverflow++;
      const fb = findMatch(b.txt ?? "", firstText);
      firstText = false;
      if (!fb) {
        unmatched++;
        continue;
      }
      compared++;
      if (!near(b.fs, fb.fs, 0.011)) {
        neq++;
        if (samples.length < 10) {
          samples.push({
            qid: a.qid,
            bi: b.bi,
            picked: b.fs,
            final: fb.fs,
            ratio: r3(b.fs / fb.fs),
            txt: trunc(b.txt, 16),
          });
        }
      }
    }
  }
  return { compared, neq, unmatched, txtOverflow, samples };
}

/* ── 打印输出 ── */

/** @param {string} title @param {any[]} list */
function printVio(title, list) {
  if (!list.length) return;
  const shown = FULL ? list : list.slice(0, PRINT_CAP);
  console.log(`${title}（${list.length} 条${list.length > shown.length ? `，显示前 ${shown.length}` : ""}）：`);
  for (const v of shown) {
    const where = [
      v.qid != null ? `q=${trunc(v.qid, 44)}` : null,
      v.page != null ? `p${v.page}` : null,
      v.band != null ? `band${v.band}` : null,
      v.bi != null ? `bi${v.bi}` : null,
      v.sheet != null ? `纸#${v.sheet}` : null,
    ]
      .filter(Boolean)
      .join(" ");
    const tag = v.kind ? `[${v.kind}] ` : "";
    console.log(`  ${tag}${where}${where && v.msg ? " · " : ""}${v.msg ?? ""}`);
  }
}

function printReport(rep, diag, meta) {
  const s = rep.summary;
  console.log(
    `视口 ${rep.vw} | 成品页画布 ${s.canvasW}px | 纸 ${s.sheets} 张 | 片段 ${s.fragments} | 跨栏行 ${s.wideRows} | k<0.9: ${s.kLow} | V1 违规 ${s.v1} | V2 ${s.v2} | V3 ${s.v3} | V4 ${s.v4} | V5 ${s.v5} | 兜底 ${s.fallback} | inherited ${s.inherited}`,
  );
  if (s.fragments === 0) {
    console.log(
      `注：0 个可量片段（页面无 .pf-win 契约结构，article.pf-q=${meta.articleCount}、.pf-win=${meta.winCount}，轮询${meta.winStable ? "已稳定" : "超时未等到 .pf-win"}）。V1/V3 按 0 计不崩溃；V2「结构不符」与 V4「片段缺失」如实报红。`,
    );
    if (diag && diag.compared > 0) {
      const pct = ((diag.neq / diag.compared) * 100).toFixed(1);
      console.log(
        `基线诊断（旧 DOM 文本弱匹配，不计违规）：比对 ${diag.compared} 块，字号不等 ${diag.neq} 块（${pct}%），txt 横向溢出 ${diag.txtOverflow} 块，未匹配 ${diag.unmatched} 块。样例：`,
      );
      for (const d of diag.samples) {
        console.log(`  q=${trunc(d.qid, 38)} bi${d.bi} 组卷 ${d.picked}px ÷ 成品 ${d.final}px = ${d.ratio} | ${d.txt}`);
      }
    }
  }
  printVio("V1 同源违规", rep.violations.v1);
  printVio("V2 单一倍数违规", rep.violations.v2);
  printVio("V3 暗压/溢出违规", rep.violations.v3);
  printVio("V4 内容齐全违规", rep.violations.v4);
  printVio("V5 裁切违规", rep.violations.v5);
  if (s.inherited > 0) console.log(`inherited（成品页同块本身已溢出，不计违规）：${s.inherited} 块`);
  if (s.borrowed > 0) console.log(`borrowed（借入豁免：成品页表格/合并抑制题内块，组卷页从覆盖节点借入，不计违规）：${s.borrowed} 块`);
  if (s.fallback > 0) {
    console.log(`兜底 pf-fallback（${s.fallback} 个）：${rep.fallbacks.map((f) => trunc(f.qid, 42)).join("、")}`);
  }
  if (rep.sheetUtils.length) {
    console.log(`纸面内容区利用率: ${rep.sheetUtils.map((u, i) => `#${i + 1}:${u == null ? "?" : u + "%"}`).join("  ")}`);
  }
  const ks = Object.entries(rep.kTable);
  if (ks.length) {
    const shownK = FULL ? ks : ks.slice(0, 30);
    console.log(
      `k 值表${ks.length > shownK.length ? `（前 ${shownK.length}/${ks.length} 题，全表见 JSON）` : ""}: ` +
        shownK
          .map(([q, list]) => `${q.split(":").slice(-2).join(":")}=[${list.map((k) => (k < 0.9 ? `${k}!` : `${k}`)).join(",")}]`)
          .join("  "),
    );
  }
  if (FULL && rep.blockRows.length) {
    console.log(`全部块明细（${rep.blockRows.length} 块）：`);
    for (const b of rep.blockRows) {
      console.log(
        `  q=${trunc(b.qid, 34)} p${b.page} b${b.band} bi${b.bi} k=${b.k} fs=${b.fs}/${b.finFs} w比=${b.wr} h比=${b.hr} sw/cw=${b.sw}/${b.cw} ws=${b.ws} | ${b.txt}`,
      );
    }
  }
}

/* ── 浏览器测量流程 ── */

/** 轮询计数稳定（连续两次相同且 ≥ min），最长 tries × interval ms。 */
async function waitForStableCount(cdp, expr, { min = 1, tries = 40, interval = 500 } = {}) {
  let prev = -1;
  let cur = 0;
  for (let i = 0; i < tries; i++) {
    cur = Number(await evalExpr(cdp, expr)) || 0;
    if (cur === prev && cur >= min) return { count: cur, stable: true };
    prev = cur;
    await sleep(interval);
  }
  return { count: cur, stable: false };
}

/**
 * 组卷页轮询等待：.pf-win 数量连续两次不变且 ≥ 1（最长 20 秒）；
 * 若存在多册懒加载（部分题先出 .pf-win、另一些还在 .pf-fallback），继续等到 fallback 归零或
 * (win, fallback) 组合连续 4 次稳定，避免多册尚未加载完就提前开量。
 */
async function waitForPickedReady(cdp) {
  const probe = `(() => ({
    wins: document.querySelectorAll('article.pf-q .pf-win').length,
    fbs: document.querySelectorAll('article.pf-q.pf-fallback').length,
    arts: document.querySelectorAll('article.pf-q').length,
    blks: document.querySelectorAll('article.pf-q .blk').length,
  }))()`;
  let prevWins = -1;
  let prevKey = "";
  let sameKeyCount = 0;
  let last = { wins: 0, fbs: 0, arts: 0, blks: 0 };

  for (let i = 0; i < 40; i++) {
    last = (await evalExpr(cdp, probe)) || last;
    const key = `${last.wins}|${last.fbs}|${last.arts}`;
    if (key === prevKey) sameKeyCount++;
    else {
      prevKey = key;
      sameKeyCount = 1;
    }
    if (last.wins >= 1 && last.wins === prevWins) {
      // 无 fallback：两次一致即就绪；有 fallback（可能多册加载中）：等 4 次稳定（2 秒）确认是真兜底
      if (last.fbs === 0 || sameKeyCount >= 4) {
        return { winCount: last.wins, winStable: true };
      }
    }
    prevWins = last.wins;
    await sleep(500);
  }
  return { winCount: last.wins, winStable: false };
}

async function measureFinal(cdp, doc, snap, neededCanvasIndices) {
  await cdp.send("Page.navigate", { url: `${BASE}/final/?doc=${encodeURIComponent(doc)}&_probe=${Date.now()}` });
  const expected = snap?.pages?.length ?? 0;
  const { count } = await waitForStableCount(cdp, `document.querySelectorAll('#book .canvas').length`, {
    min: Math.max(1, expected),
    tries: 90,
    interval: 500,
  });
  if (expected > 0 && count !== expected) {
    throw new Error(`成品页画布数 ${count} ≠ 快照页数 ${expected}（${doc}），页面未按快照渲染完整`);
  }
  await evalExpr(cdp, settleExpr(neededCanvasIndices), { awaitPromise: true });
  await sleep(800);
  return await evalExpr(cdp, finalExtractExpr(neededCanvasIndices));
}

async function measurePicked(cdp) {
  await cdp.send("Page.navigate", { url: `${BASE}/picked/?_probe=${Date.now()}` });
  const { winCount, winStable } = await waitForPickedReady(cdp);
  await evalExpr(cdp, settleExpr(null), { awaitPromise: true });
  await sleep(1500); // 额外等 1.5 秒让图片与挂载后逻辑跑完
  const data = await evalExpr(cdp, PICKED_EXTRACT);
  return { data, winCount, winStable };
}

async function runViewport(cdp, vw, pool, snaps, neededByDoc) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: vw,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const finalsRaw = new Map();
  for (const doc of pool.docs) {
    finalsRaw.set(doc, await measureFinal(cdp, doc, snaps.get(doc), neededByDoc.get(doc) ?? [0]));
  }
  const picked = await measurePicked(cdp);
  const rep = evaluate(vw, finalsRaw, snaps, pool, picked.data);
  const diag = rep.summary.fragments === 0 ? legacyDiag(picked.data, finalsRaw, snaps, pool) : null;
  return {
    rep,
    diag,
    meta: {
      innerW: picked.data.innerW,
      articleCount: picked.data.articleCount,
      winCount: picked.winCount,
      winStable: picked.winStable,
    },
  };
}

/* ── 主入口 ── */

async function main() {
  if (!Number.isFinite(PORT) || PORT <= 0) fail(`端口参数不合法：--port ${PORT}`);
  if (!VWS.length) fail("视口参数不合法：--vw 需要形如 1280,1000,820");

  // 1) 读题池（只 GET）
  let index;
  try {
    index = await getJson(`${BASE}/data/out/topics/index.json`);
  } catch (e) {
    fail(`服务 ${BASE} 不通或题池不可读：${e.message}`);
  }
  const pool = poolOf(index);
  if (!pool.qids.length) fail(`题池为空：${BASE}/data/out/topics/index.json 无任何题目`);

  // 2) 读各册快照（只 GET）并计算成品页需要扫描的画布下标
  const snaps = new Map();
  const neededByDoc = new Map();
  for (const doc of pool.docs) {
    try {
      snaps.set(doc, await getJson(`${BASE}/data/out/${encodeURIComponent(doc)}/stages.json`));
    } catch (e) {
      fail(`快照不可读（${doc}）：${e.message}`);
    }
    neededByDoc.set(doc, new Set([0])); // 至少含第 0 页以拿到画布宽
  }
  for (const qid of pool.qids) {
    const doc = pool.docOf.get(qid);
    const set = neededByDoc.get(doc);
    if (!set) continue;
    for (const seg of segmentsOf(snaps.get(doc), qid)) set.add(seg.arrayIdx);
  }
  const neededArrByDoc = new Map([...neededByDoc].map(([d, s]) => [d, [...s].sort((a, b) => a - b)]));

  console.log(
    `题池 ${pool.qids.length} 题（专题条目 ${pool.topicEntries}）· ${pool.docs.length} 册（${pool.docs.map((d) => trunc(d, 26)).join(" / ")}）· 服务 ${BASE} · 视口 ${VWS.join(",")}`,
  );

  // 3) 启动无头 Chrome（端口 9381）
  let browser;
  try {
    browser = await launchChrome();
  } catch (e) {
    fail(e.message);
  }
  const { chrome, cdp } = browser;
  const cleanup = () => {
    try {
      cdp.close();
    } catch {}
    try {
      chrome.kill();
    } catch {}
  };
  process.on("SIGINT", () => {
    cleanup();
    process.exit(2);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(2);
  });

  // 4) 逐视口运行并落盘
  const runs = [];
  try {
    for (const vw of VWS) {
      console.log(`\n== 视口 ${vw} ==`);
      const run = await runViewport(cdp, vw, pool, snaps, neededArrByDoc);
      runs.push(run);
      printReport(run.rep, run.diag, run.meta);

      const out = {
        generatedAt: new Date().toISOString(),
        port: PORT,
        base: BASE,
        vw,
        pool: { uniqueQuestions: pool.qids.length, topicEntries: pool.topicEntries, docs: pool.docs },
        summary: run.rep.summary,
        kTable: run.rep.kTable,
        sheetUtils: run.rep.sheetUtils,
        fallbacks: run.rep.fallbacks,
        violations: run.rep.violations,
        legacyDiag: run.diag,
        pickedMeta: run.meta,
        ...(FULL ? { blockRows: run.rep.blockRows } : {}),
      };
      fs.mkdirSync(OUT_DIR, { recursive: true });
      const file = path.join(OUT_DIR, `verify-${PORT}-${vw}.json`);
      fs.writeFileSync(file, JSON.stringify(out, null, 1));
      console.log(`结果已写入 ${file}`);
    }
  } finally {
    cleanup();
  }

  // 5) 总判定与退出码
  console.log("\n== 总判定 ==");
  let failed = false;
  for (const { rep } of runs) {
    const s = rep.summary;
    const why = [
      s.v1 && `V1 ${s.v1}`,
      s.v2 && `V2 ${s.v2}`,
      s.v3 && `V3 ${s.v3}`,
      s.v4 && `V4 ${s.v4}`,
      s.v5 && `V5 ${s.v5}`,
      s.fallback && `兜底 ${s.fallback}`,
    ]
      .filter(Boolean)
      .join(" · ");
    if (!s.pass) failed = true;
    console.log(`视口 ${rep.vw}: ${s.pass ? "通过" : `不通过（${why}）`}`);
  }
  process.exit(failed ? 1 : 0);
}

// 直接 `node scripts/picked-verify.mjs` 运行才执行；被 import 时只暴露内部函数（供一次性冒烟测试复用同一套判定逻辑）。
export {
  evaluate,
  legacyDiag,
  finalIndexOf,
  segmentsOf,
  poolOf,
  finalExtractExpr,
  finalExtractExpr as _finalExtractExpr,
  PICKED_EXTRACT,
  settleExpr,
  waitForStableCount,
  waitForPickedReady,
  launchChrome,
  evalExpr,
  Cdp,
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`\n[环境错误] ${e?.stack || e}`);
    process.exit(2);
  });
}
