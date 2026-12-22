// scripts/audit-geometry.ts —— 展示层「真实浏览器几何不变量」审计（系统性预防未知回归）。
//
// 背景（2026-12-17）：回归 3e7465d 把「整页顺延」按 p.blocks 原 bbox 判，而选项列布局已把
// 4 个选项搬成同行 —— 单测全绿、数据级审计全绿、但成品页 D 掉到下一行压住下一题。
// 既有门禁（tests/*.test.ts / audit-render 数据审计 / regression:check 数据检查）都看不到
// **真实布局几何**。本审计补上这一层：
//   1. 用无头 Chrome（CDP，零依赖）打开 `final/?doc=<keybook>` 整册成品页（renderPaper 同源）；
//   2. 采集每页每个 .blk[data-bi] 的显示框（DOM rect → pt，相对 canvas）；
//   3. 用 `scripts/lib/geometry-invariants.ts` 的性质检查器逐页判违规（选项组同行/不上移/
//      未改宽不横移/同栏顺序单调/无新重叠）——检查器只看「原 bbox 即期望」的独立性质，
//      不复算 layoutOptionGroup 公式，避免循环论证；
//   4. 与 `scripts/geometry-baseline.json` 基线对比：违规集合**新增** = 红（exit 1），
//      减少 = 提示可收紧（--update-baseline）。
// 每轮审计先跑内置**变异自检**（synthetic page 注入 7 类已知违规，检查器必须全抓到，
// 否则 exit 3 —— 防检查器坏成「恒绿死门」）。
//
// 用法：
//   npm run audit:geometry                       全重点书全页
//   npm run audit:geometry -- --doc=<id>         只审一卷（逗号分隔多卷）
//   npm run audit:geometry -- --update-baseline  重写基线（仅当确认本次变化是修复/有意变更）
//   npm run audit:geometry -- --port=4173 --no-spawn-server
// 退出码：0 通过；1 有新增违规（回归）；2 环境问题（无 Chrome/无服务/快照缺失）；3 自检失败。
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readKeyBooks } from "./key-books.js";
import { mergePlan } from "../stages/block-dedup.js";
import { hasLayoutRule } from "../stages/doc-layout-rules.js";
import {
  checkPageGeometry,
  violationKey,
  GEOMETRY_RULES,
  type GeomPageInput,
  type GeometryViolation,
} from "./lib/geometry-invariants.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const argOf = (name: string, def: string): string => {
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = argv.indexOf(name);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : def;
};
const flag = (name: string): boolean => argv.includes(name);
const PORT = argOf("--port", "4173");
const CDP_PORT = Number(argOf("--cdp-port", "9391"));
const PAGE_LIMIT = Number(argOf("--pages", "0")) || 0;
const UPDATE_BASELINE = flag("--update-baseline");
const SPAWN_SERVER = !flag("--no-spawn-server");
const DOC_FILTER = argOf("--doc", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const BASELINE_FILE = join(ROOT, "scripts/geometry-baseline.json");
const OUT_DIR = join(ROOT, "tmp", "geometry-audit");
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface BaselineFile {
  version: 1;
  updatedAt?: string;
  note?: string;
  /** docId → 违规稳定键（`rule|p{page}|i{i}|j{j}`）排序数组 */
  docs: Record<string, string[]>;
}

/* ── 检查器自检（注入已知违规必须被抓到；防恒绿死门） ─────────────────── */
function selfTestChecker(): string[] {
  const blocks: GeomPageInput["blocks"] = [
    { i: 0, bbox: [60, 50, 300, 62], kind: "text", text: "题干" },
    { i: 1, bbox: [60, 100, 300, 105], kind: "text", text: "A. 3" },
    { i: 2, bbox: [60, 104.3, 300, 109.3], kind: "text", text: "B. 8" },
    { i: 3, bbox: [60, 108.6, 300, 113.6], kind: "text", text: "C. 9" },
    { i: 4, bbox: [60, 112.9, 300, 117.9], kind: "text", text: "D. 10" },
    { i: 5, bbox: [60, 130, 300, 142], kind: "text", text: "下一题" },
    { i: 6, bbox: [60, 160, 300, 172], kind: "text", text: "再下一题" },
    // fb #34：图片块（框 60×40pt，自然长宽比 1.5）
    { i: 7, bbox: [380, 200, 440, 240], kind: "image" },
  ];
  const clean = new Map<number, number[]>([
    [0, [60, 50, 300, 62]],
    [1, [60, 100, 105, 109]],
    [2, [120, 100, 165, 109]],
    [3, [180, 100, 225, 109]],
    [4, [240, 100, 285, 109]],
    [5, [60, 130, 300, 142]],
    [6, [60, 160, 300, 172]],
    [7, [380, 200, 440, 240]],
  ]);
  const base: GeomPageInput = {
    doc: "__selftest__",
    pageNo: 1,
    width: 600,
    height: 800,
    columns: 1,
    blocks,
    optionGroups: [{ start: 1, decision: "cols4" }],
    rendered: clean,
    imageAspect: new Map([[7, 1.5]]),
  };
  const errs: string[] = [];
  const ok = checkPageGeometry(base);
  if (ok.length) errs.push(`干净基线不应有违规，实际：${ok.map((v) => `${v.rule}:${v.detail}`).join("; ")}`);
  const expectRule = (name: string, rule: string, mutate: (m: Map<number, number[]>) => void): void => {
    const m = new Map<number, number[]>();
    for (const [k, v] of clean) m.set(k, [...v]);
    mutate(m);
    const vs = checkPageGeometry({ ...base, rendered: m });
    if (!vs.some((v) => v.rule === rule)) {
      errs.push(`变异「${name}」未被检查器抓成 ${rule}：实得 ${vs.map((v) => v.rule).join(",") || "（空）"}`);
    }
  };
  expectRule("选项阶梯位移（今早回归形态）", "option-rows", (m) => {
    [1, 2, 3, 4].forEach((bi, k) => {
      const r = m.get(bi);
      if (r) {
        r[1] = (r[1] ?? 0) + k * 8.63;
        r[3] = (r[3] ?? 0) + k * 8.63;
      }
    });
  });
  expectRule("整块上移", "no-upward-shift", (m) => {
    const r = m.get(6);
    if (r) {
      r[1] = (r[1] ?? 0) - 5;
      r[3] = (r[3] ?? 0) - 5;
    }
  });
  expectRule("未改宽横移", "x-shift-without-resize", (m) => {
    const r = m.get(6);
    if (r) {
      r[0] = (r[0] ?? 0) + 10;
      r[2] = (r[2] ?? 0) + 10;
    }
  });
  expectRule("同栏顺序回退", "order-monotonic", (m) => {
    const r = m.get(5);
    if (r) {
      r[1] = 185;
      r[3] = 197;
    }
  });
  expectRule("新增显示重叠", "new-overlap", (m) => {
    const r = m.get(6);
    if (r) {
      r[1] = 132;
      r[3] = 144;
    }
  });
  expectRule("单行块折成多行", "wrap-growth", (m) => {
    const r = m.get(6);
    if (r) {
      r[3] = 188;
    }
  });
  expectRule("块越出页底", "page-overflow", (m) => {
    const r = m.get(6);
    if (r) {
      r[1] = 792;
      r[3] = 804;
    }
  });
  expectRule("图片框被缩窄变形（fb #34 图让位只移左缘）", "image-aspect", (m) => {
    const r = m.get(7);
    if (r) {
      r[0] = 405; // 60×40 → 35×40（框比 0.875 vs 图自然比 1.5）
    }
  });
  // B③ column-gutter：双栏页左栏墨迹越过右栏左缘必须被抓（防恒绿死门）
  const twoColBase = {
    doc: "__selftest__",
    pageNo: 1,
    width: 600,
    height: 800,
    columns: 2,
    blocks: [
      { i: 0, bbox: [50, 50, 280, 62], kind: "text", text: "左栏一行" },
      { i: 1, bbox: [320, 50, 550, 62], kind: "text", text: "右栏一行" },
    ],
    rendered: new Map<number, number[]>([
      [0, [50, 50, 280, 62]],
      [1, [320, 50, 550, 62]],
    ]),
    textInk: new Map<number, number[]>([
      [0, [50, 50, 280, 62]],
      [1, [320, 50, 550, 62]],
    ]),
  };
  const twoColBad = new Map([...twoColBase.textInk].map(([k, v]) => [k, [...v]] as [number, number[]]));
  twoColBad.set(0, [50, 50, 332, 62]);
  if (!checkPageGeometry({ ...twoColBase, textInk: twoColBad }).some((v) => v.rule === "column-gutter")) {
    errs.push("变异「左栏墨迹压右栏」未被检查器抓成 column-gutter");
  }
  return errs;
}

/* ── 最小 CDP 客户端（node 22 原生 WebSocket/fetch，零依赖） ───────────── */
class Cdp {
  ws: WebSocket;
  id = 0;
  pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void }>();
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data)) as { id?: number; error?: { message: string }; result?: unknown };
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (!p) return;
        if (m.error) p.rej(new Error(`CDP error: ${m.error.message}`));
        else p.res(m.result);
      }
    });
    ws.addEventListener("close", () => {
      for (const p of this.pending.values()) p.rej(new Error("CDP 连接意外关闭"));
      this.pending.clear();
    });
  }
  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<unknown> {
    const id = ++this.id;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        rej(new Error(`CDP ${method} 超时 ${timeoutMs}ms（页面可能崩溃/卡死）`));
      }, timeoutMs);
      this.pending.set(id, {
        res: (v) => {
          clearTimeout(timer);
          res(v);
        },
        rej: (e) => {
          clearTimeout(timer);
          rej(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function startChrome(): Promise<{ chrome: ChildProcess; cdp: Cdp }> {
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome 可执行文件：${CHROME}（可用 CHROME_PATH 指定）`);
  const profile = join(OUT_DIR, "chrome-profile");
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--hide-scrollbars",
      "--window-size=1500,2000",
      "--no-first-run",
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${CDP_PORT}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let spawnErr: Error | null = null;
  chrome.on("error", (e) => {
    spawnErr = e;
  });
  let target: { webSocketDebuggerUrl?: string } | null = null;
  for (let i = 0; i < 80; i++) {
    if (spawnErr) throw spawnErr;
    try {
      const list = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()) as Array<{
        type?: string;
        webSocketDebuggerUrl?: string;
      }>;
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? null;
      if (target?.webSocketDebuggerUrl) break;
    } catch {
      /* 端口未就绪 */
    }
    await sleep(250);
  }
  if (!target?.webSocketDebuggerUrl) {
    chrome.kill();
    throw new Error(`Chrome 起不来：20 秒内端口 ${CDP_PORT} 上未等到调试目标`);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((res, rej) => {
    ws.addEventListener("open", () => res(), { once: true });
    ws.addEventListener("error", () => rej(new Error("CDP WebSocket 连接失败")), { once: true });
  });
  const cdp = new Cdp(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  return { chrome, cdp };
}

async function evalValue<T>(cdp: Cdp, expression: string): Promise<T> {
  const r = (await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as {
    exceptionDetails?: { exception?: { description?: string }; text?: string };
    result?: { value?: T };
  };
  if (r.exceptionDetails) throw new Error(`页面求值异常: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? ""}`);
  return r.result?.value as T;
}

async function ensureServer(): Promise<ChildProcess | null> {
  const url = `http://127.0.0.1:${PORT}/api/docs`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(1200) });
    if (r.ok) return null;
  } catch {
    /* 未启动 */
  }
  if (!SPAWN_SERVER) throw new Error(`服务未在端口 ${PORT} 运行（--no-spawn-server 时不代起）`);
  const srv = spawn(process.execPath, ["--import", "tsx", join(ROOT, "scripts", "view-server.ts")], {
    cwd: ROOT,
    env: { ...process.env, PORT, HOST: "127.0.0.1", TAGS_WRITE: "0" },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return srv;
    } catch {
      /* 等端口 */
    }
  }
  srv.kill();
  throw new Error(`无法启动临时 view-server（端口 ${PORT}）`);
}

interface RawPage {
  index?: number;
  width: number;
  height: number;
  columns?: number;
  blocks?: Array<{ i?: number; kind?: string; bbox?: number[]; text?: string }>;
  optionMiddle?: { groups?: Array<{ groupStart?: number; decision?: string }> };
}
interface StagesLike {
  pages?: RawPage[];
}

/** 采集一册成品页所有页的块显示框（归一化分数：x/宽、y/高）+ 图片块的自然长宽比（0 = 非图片/未加载）。
 *  返回 no → 块数组 [bi, x0, y0, x1, y1, naturalAspect]。 */
interface MeasuredBlk {
  bi: number;
  r: [number, number, number, number];
  na: number;
  ink?: [number, number, number, number];
}

async function collectDoc(cdp: Cdp, docId: string, pageCount: number): Promise<Map<number, MeasuredBlk[]>> {
  const url = `http://127.0.0.1:${PORT}/final/?doc=${encodeURIComponent(docId)}`;
  await cdp.send("Page.navigate", { url });
  let last = -1;
  let stable = 0;
  let ready = false;
  for (let i = 0; i < 160; i++) {
    await sleep(250);
    const s = await evalValue<{ rs: string; pgs: number; blks: number }>(
      cdp,
      `(() => ({ rs: document.readyState, pgs: document.querySelectorAll('[id^="pg-"]').length, blks: document.querySelectorAll('.blk[data-bi]').length }))()`,
    );
    if (s.rs === "complete" && s.pgs === pageCount && s.blks > 0) {
      if (s.blks === last) stable++;
      else stable = 0;
      last = s.blks;
      if (stable >= 2) {
        ready = true;
        break;
      }
    } else {
      stable = 0;
    }
  }
  if (!ready) throw new Error(`成品页未就绪：doc=${docId}（期望 ${pageCount} 页；最后 blocks=${last}）`);
  // 等字体（KaTeX woff2）异步就绪 + 两帧 rAF 的顺延重算稳定 —— 2026-12-17 实测：
  // `document.fonts.ready` 后 autoHeight 折行高度会变、applyOverflowShifts 会重跑，只睡 500ms 可能采到旧几何（假绿）。
  await evalValue<number>(
    cdp,
    `new Promise((res) => {
      const done = () => requestAnimationFrame(() => requestAnimationFrame(() => res(1)));
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(done, done);
      else done();
    })`,
  ).catch(() => 0);
  await sleep(650);
  const raw = await evalValue<string>(
    cdp,
    `JSON.stringify(Array.from(document.querySelectorAll('[id^="pg-"]')).map((sec) => {
      const no = Number(sec.id.slice(3));
      const canvas = sec.querySelector('.canvas');
      if (!canvas) return [no, null];
      const cr = canvas.getBoundingClientRect();
      const blks = [];
      for (const el of canvas.querySelectorAll('.blk[data-bi]')) {
        const r = el.getBoundingClientRect();
        const im = el.querySelector('img');
        const na = im && im.naturalWidth > 0 && im.naturalHeight > 0 ? Math.round((im.naturalWidth / im.naturalHeight) * 1e4) / 1e4 : 0;
        let ink = null;
        const t = el.querySelector('.txt');
        if (t && t.textContent && t.textContent.trim()) {
          try {
            const rg = document.createRange();
            rg.selectNodeContents(t);
            const rr = rg.getBoundingClientRect();
            if (rr.width > 0 && rr.height > 0) {
              ink = [
                Math.round((rr.left - cr.left) / cr.width * 1e5) / 1e5,
                Math.round((rr.top - cr.top) / cr.height * 1e5) / 1e5,
                Math.round((rr.right - cr.left) / cr.width * 1e5) / 1e5,
                Math.round((rr.bottom - cr.top) / cr.height * 1e5) / 1e5,
              ];
            }
          } catch {}
        }
        blks.push([Number(el.dataset.bi),
          Math.round((r.left - cr.left) / cr.width * 1e5) / 1e5,
          Math.round((r.top - cr.top) / cr.height * 1e5) / 1e5,
          Math.round((r.right - cr.left) / cr.width * 1e5) / 1e5,
          Math.round((r.bottom - cr.top) / cr.height * 1e5) / 1e5,
          na, ink]);
      }
      return [no, blks];
    }))`,
  );
  const parsed = JSON.parse(raw) as Array<
    [number, Array<[number, number, number, number, number, number, [number, number, number, number] | null]> | null]
  >;
  const out = new Map<number, MeasuredBlk[]>();
  for (const [no, blks] of parsed) {
    if (!Array.isArray(blks)) continue;
    out.set(
      no,
      blks.map(([bi, x0, y0, x1, y1, na, ink]) => ({
        bi,
        r: [x0, y0, x1, y1],
        na,
        ...(ink ? { ink } : {}),
      })),
    );
  }
  return out;
}

function pageInputOf(docId: string, p: RawPage, pageNo: number, renderedMap: Map<number, number[]>, imageAspect?: Map<number, number>, textInk?: Map<number, number[]>): GeomPageInput {
  const W = p.width;
  const H = p.height;
  // 同页块级重复的并集合并（展示层合法变换）：keep 块的期望几何是**两块 bbox 并集**，
  // 用它当「原 bbox」基准，否则合并后的上/左外扩会被误判成 no-upward-shift/x-shift。
  const blocks0 = (p.blocks ?? [])
    .filter((b) => typeof b.i === "number" && Array.isArray(b.bbox) && b.bbox.length >= 4)
    .map((b) => ({ i: b.i as number, kind: b.kind, bbox: b.bbox as number[], text: b.text }));
  const mergedBbox = new Map<number, number[]>();
  try {
    const plan = mergePlan(blocks0.map((b) => ({ ...b, bbox: [...b.bbox] })));
    for (const [i, m] of plan.keep) mergedBbox.set(i, m.bbox);
  } catch {
    /* 合并计划失败不阻塞：用原 bbox */
  }
  return {
    doc: docId,
    pageNo,
    width: W,
    height: H,
    columns: p.columns ?? 1,
    // 题目标注小图标（按卷规则 question-marker-icon）：小图会被搬到所属题行最左并垂直居中
    // （y 可上/下移 ≤ 图高原差），属合法变换，不按「不得上移」判。判据同 renderer.findMarkerIcons：小尺寸图。
    markerIconRule: hasLayoutRule(docId, "question-marker-icon"),
    blocks: blocks0.map((b) => ({ ...b, bbox: mergedBbox.get(b.i) ?? b.bbox })),
    optionGroups: (p.optionMiddle?.groups ?? []).map((g) => ({ start: g.groupStart ?? -1, decision: g.decision })),
    rendered: renderedMap,
    ...(imageAspect && imageAspect.size ? { imageAspect } : {}),
    ...(textInk && textInk.size ? { textInk } : {}),
  };
}

async function main(): Promise<number> {
  // 自检先行（防死门）
  const stErrs = selfTestChecker();
  if (stErrs.length) {
    console.error("几何检查器自检失败（检查器可能已成死门，审计中止）：");
    for (const e of stErrs) console.error(`  ✗ ${e}`);
    return 3;
  }

  // 基线读取/校验
  let baseline: BaselineFile | null = null;
  if (existsSync(BASELINE_FILE)) {
    try {
      const b = JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as BaselineFile;
      if (b.version !== 1 || !b.docs || typeof b.docs !== "object") throw new Error("version/docs 形状不符");
      for (const [k, v] of Object.entries(b.docs)) if (!Array.isArray(v)) throw new Error(`docs[${k}] 不是数组`);
      baseline = b;
    } catch (e) {
      console.error(`几何基线文件非法：${String(e)}（${BASELINE_FILE}）`);
      return 2;
    }
  }

  // 重点书清单（缺快照显式列出）
  const docs = readKeyBooks(ROOT)
    .map((b) => b.id)
    .filter((id) => DOC_FILTER.length === 0 || DOC_FILTER.includes(id))
    .map((id) => ({ id, stages: join(ROOT, "data", "out", id, "stages.json") }))
    .filter((d) => existsSync(d.stages));
  if (!docs.length) {
    console.error("没有可审的重点书（key-books.json 缺项或 stages.json 不存在）");
    return 2;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const srv = await ensureServer();
  const allViolations: GeometryViolation[] = [];
  const docStats: Array<{ doc: string; pages: number; blocks: number; opts: number; byRule: Record<string, number> }> = [];
  try {
    for (const d of docs) {
      const stages = JSON.parse(readFileSync(d.stages, "utf8")) as StagesLike;
      const pages = stages.pages ?? [];
      if (!pages.length) {
        console.error(`快照无 pages：${d.id}`);
        return 2;
      }
      // 每册独立起停 Chrome（实测顺序审 5 册后 Chrome 内存膨胀，第 6 册 eval 无响应会无限挂住；
      // 单册进程 + Cdp.send 120s 超时 ⇒ 卡死显式报错不拖死全量审计）。
      const started = await startChrome();
      let measured: Map<number, MeasuredBlk[]>;
      try {
        measured = await collectDoc(started.cdp, d.id, pages.length);
      } finally {
        try {
          started.cdp.ws.close();
        } catch {
          /* 忽略 */
        }
        started.chrome.kill();
      }
      let blocksN = 0;
      let opts = 0;
      const byRule: Record<string, number> = {};
      pages.forEach((p, idx) => {
        const no = idx + 1;
        const list = measured.get(no);
        if (!list) return;
        const W = p.width;
        const H = p.height;
        const rendered = new Map<number, number[]>();
        const imageAspect = new Map<number, number>();
        const textInk = new Map<number, number[]>();
        for (const m of list) {
          rendered.set(m.bi, [m.r[0] * W, m.r[1] * H, m.r[2] * W, m.r[3] * H]);
          if (m.na && m.na > 0) imageAspect.set(m.bi, m.na);
          if (m.ink) textInk.set(m.bi, [m.ink[0] * W, m.ink[1] * H, m.ink[2] * W, m.ink[3] * H]);
        }
        blocksN += rendered.size;
        const input = pageInputOf(d.id, p, no, rendered, imageAspect, textInk);
        opts += (input.optionGroups ?? []).filter((g) => g.decision === "cols4" || g.decision === "cols2").length;
        const vs = checkPageGeometry(input);
        for (const v of vs) {
          allViolations.push(v);
          byRule[v.rule] = (byRule[v.rule] ?? 0) + 1;
        }
      });
      docStats.push({ doc: d.id, pages: pages.length, blocks: blocksN, opts, byRule });
      const summary = GEOMETRY_RULES.filter((r) => (byRule[r] ?? 0) > 0)
        .map((r) => `${r}=${byRule[r]}`)
        .join(" ");
      console.log(`· ${d.id} … ${pages.length} 页 / ${blocksN} 块 / 选项组 ${opts} ｜ ${summary || "0 违规"}`);
      if (PAGE_LIMIT > 0 && docStats.length >= PAGE_LIMIT) break;
    }
  } catch (e) {
    console.error(`几何审计环境错误：${(e as Error).message}`);
    return 2;
  } finally {
    srv?.kill();
  }

  // 报告落盘 + 控制台样例
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    docs: docStats,
    violations: allViolations,
  };
  writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify(report, null, 1));
  const byRuleTotal: Record<string, number> = {};
  for (const v of allViolations) byRuleTotal[v.rule] = (byRuleTotal[v.rule] ?? 0) + 1;
  if (allViolations.length) {
    console.log("\n违规按规则：");
    for (const r of GEOMETRY_RULES) if (byRuleTotal[r]) console.log(`  ${r} ×${byRuleTotal[r]}`);
    console.log("样例（前 15 条）：");
    for (const v of allViolations.slice(0, 15)) {
      console.log(`  [${v.rule}] ${v.doc} p${v.page} i=${v.i ?? "-"}${v.j !== undefined ? ` j=${v.j}` : ""}: ${v.detail}`);
    }
  }
  console.log(`\n报告的完整违规清单：${join(OUT_DIR, "report.json")}（共 ${allViolations.length} 条）`);

  // 基线对比
  const currentByDoc: Record<string, string[]> = {};
  for (const v of allViolations) {
    const k = v.doc;
    (currentByDoc[k] ??= []).push(violationKey(v));
  }
  for (const k of Object.keys(currentByDoc)) currentByDoc[k] = [...new Set(currentByDoc[k] ?? [])].sort();

  if (UPDATE_BASELINE) {
    const next: BaselineFile = {
      version: 1,
      updatedAt: new Date().toISOString(),
      note: "展示层真实浏览器显示几何不变量基线（scripts/audit-geometry.ts 生成）。docs[docId]=违规稳定键；新增=回归红，减少=可收紧。禁止不查明原因直接洗白。",
      docs: currentByDoc,
    };
    writeFileSync(BASELINE_FILE, `${JSON.stringify(next, null, 1)}\n`);
    console.log(`\n已写入几何基线：${BASELINE_FILE}（${Object.values(currentByDoc).reduce((a, b) => a + b.length, 0)} 条）`);
    return 0;
  }

  const baseDocs = baseline?.docs ?? {};
  const regressed: string[] = [];
  const fixedKeys: string[] = [];
  for (const doc of new Set([...Object.keys(baseDocs), ...Object.keys(currentByDoc)])) {
    const cur = currentByDoc[doc] ?? [];
    const base = baseDocs[doc] ?? [];
    const baseSet = new Set(base);
    for (const k of cur) if (!baseSet.has(k)) regressed.push(`${doc} :: ${k}`);
    const curSet = new Set(cur);
    for (const k of base) if (!curSet.has(k)) fixedKeys.push(`${doc} :: ${k}`);
  }
  if (regressed.length) {
    console.error(`\n✗ 新增几何违规 ${regressed.length} 条（回归）：`);
    for (const k of regressed.slice(0, 40)) console.error(`  + ${k}`);
    if (regressed.length > 40) console.error(`  … 其余见 report.json`);
    console.error("修复后重跑；若属有意行为变化须先写 DECISIONS 并人工核对页面，再 --update-baseline。");
    return 1;
  }
  if (fixedKeys.length) {
    console.log(`\n✓ 较基线减少 ${fixedKeys.length} 条既有违规（改善）；确认后可 --update-baseline 收紧基线。`);
  }
  console.log(`\n✓ 几何不变量审计通过：${docStats.reduce((a, d) => a + d.pages, 0)} 页，无新增违规。`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error("几何审计异常终止：", e);
    process.exit(2);
  },
);
