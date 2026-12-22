// scripts/audit-fidelity.ts —— 成品页「像素尺子」保真审计（B①，2026-12-21）。
//
// 为什么需要它：几何不变量（audit-geometry）只量 DOM 框，量不到「墨迹」——字号偏小 30%、
// 栏沟被压没、行位漂移、彩色徽章丢失、页底溢出都可能在框全绿时发生（60 页保真体检 17 页栏沟消失）。
// 本审计直接拿「原卷页图 vs 无头 Chrome 成品页截图」按像素量 5 个标量（口径见 scripts/lib/fidelity_metrics.py）：
//   gutter（栏沟进墨）/ inkRatio（墨量比）/ rowCoverage（行位覆盖率）/ bottomInk（页底溢出）/ colorRatio（彩色保真）。
// 与 scripts/fidelity-baseline.json 对比：变坏 = 红（exit 1）；无基线新页按绝对底线判。
//
// 用法：
//   npm run audit:fidelity                         重点书每册抽 2 页（约 20 页）
//   npm run audit:fidelity -- --doc=<id>           只审指定书（逗号分隔）
//   npm run audit:fidelity -- --pages-per-book=3   每册抽 3 页
//   npm run audit:fidelity -- --update-baseline    重写基线（确认变化属修复/有意变更后）
//   npm run audit:fidelity -- --port=4173 --no-spawn-server
// 退出码：0 通过；1 有回归；2 环境问题（无 Chrome/无服务/缺原图/缺 python PIL）；3 判据自检失败。
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readKeyBooks } from "./key-books.js";
import {
  judgeFidelity,
  fidelitySummary,
  type FidelityBaselineFile,
  type FidelityMetrics,
} from "./lib/fidelity-rules.js";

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
const CDP_PORT = Number(argOf("--cdp-port", "9392"));
const PER_BOOK = Math.max(1, Number(argOf("--pages-per-book", "2")) || 2);
const UPDATE_BASELINE = flag("--update-baseline");
const SPAWN_SERVER = !flag("--no-spawn-server");
const DOC_FILTER = argOf("--doc", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const BASELINE_FILE = join(ROOT, "scripts", "fidelity-baseline.json");
const OUT_DIR = join(ROOT, "tmp", "fidelity-audit");
const RENDER_DIR = join(OUT_DIR, "rendered");
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PYTHON = process.env.FIDELITY_PYTHON ?? "/opt/homebrew/bin/python3";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/* ── 判据自检（防恒绿死门） ───────────────────────────────────────────── */
function selfTestRules(): string[] {
  const errs: string[] = [];
  const base: FidelityMetrics = {
    inkRatio: 1.0,
    colorRatio: 1.0,
    rowCoverage: 0.9,
    bottomInk: 0,
    gutterW: 0.04,
    gutterInk: 0,
  };
  if (judgeFidelity(base, base).length) errs.push("相同指标不应报红");
  if (!judgeFidelity(base, { ...base, gutterInk: 0.05 }).some((j) => j.level === "red" && j.detail.includes("栏沟")))
    errs.push("栏沟进墨 5% 未被抓");
  if (!judgeFidelity(base, { ...base, inkRatio: 1.5 }).some((j) => j.detail.includes("墨量比")))
    errs.push("墨量比 +50% 未被抓");
  if (!judgeFidelity(base, { ...base, rowCoverage: 0.7 }).some((j) => j.detail.includes("行位")))
    errs.push("行位覆盖率跌 20 点未被抓");
  if (!judgeFidelity(base, { ...base, bottomInk: 0.03 }).some((j) => j.detail.includes("页底")))
    errs.push("页底墨迹 +3% 未被抓");
  if (!judgeFidelity(base, { ...base, colorRatio: 0.3 }).some((j) => j.detail.includes("彩色")))
    errs.push("彩色比 0.3 未被抓");
  // 无基线新页：绝对底线
  if (judgeFidelity(undefined, { ...base, gutterInk: 0.05, rowCoverage: 0.9 }).length === 0)
    errs.push("新页栏沟进墨 5% 未被绝对底线抓");
  return errs;
}

/* ── 最小 CDP 客户端（同 audit-geometry，零依赖） ─────────────────────── */
class Cdp {
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  constructor(private ws: WebSocket) {
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: unknown };
      if (typeof msg.id !== "number") return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    });
  }
  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function startChrome(): Promise<{ chrome: ChildProcess; cdp: Cdp }> {
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome：${CHROME}`);
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      `--user-data-dir=/tmp/chrome-fidelity-audit-${CDP_PORT}`,
      `--remote-debugging-port=${CDP_PORT}`,
      "--window-size=1400,1900",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let target: { type?: string; webSocketDebuggerUrl?: string } | null = null;
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const list = (await r.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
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
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1900, deviceScaleFactor: 1, mobile: false });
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
  blocks?: Array<{ i?: number; bbox?: number[] }>;
}
interface StagesLike {
  pages?: RawPage[];
}

/** 每册抽样页（1-based，确定性）：在有内容的页里按等距分位取 PER_BOOK 页 */
function samplePages(pages: RawPage[]): RawPage[] {
  const eligible = pages.filter((p) => (p.blocks?.length ?? 0) >= 5);
  if (!eligible.length) return [];
  const out: RawPage[] = [];
  for (let k = 0; k < PER_BOOK; k++) {
    const frac = (k + 0.5) / PER_BOOK;
    const pick = eligible[Math.min(eligible.length - 1, Math.floor(eligible.length * frac))];
    if (pick && !out.includes(pick)) out.push(pick);
  }
  return out;
}

async function shootPage(cdp: Cdp, docId: string, pageNo: number): Promise<{ png: Buffer; w: number; h: number } | null> {
  const url = `http://127.0.0.1:${PORT}/final/?doc=${encodeURIComponent(docId)}#pg-${pageNo}`;
  await cdp.send("Page.navigate", { url });
  let last = -1;
  let stable = 0;
  for (let i = 0; i < 90; i++) {
    await sleep(400);
    let raw: string | null = null;
    try {
      raw = await evalValue<string | null>(
        cdp,
        `(() => { const c = document.querySelector('#pg-${pageNo} .canvas'); if (!c) return null;
          return JSON.stringify({ ready: document.readyState, fonts: document.fonts?.status, n: c.querySelectorAll('.blk, img, .katex').length }); })()`,
      );
    } catch {
      continue;
    }
    if (!raw) continue;
    const o = JSON.parse(raw) as { ready: string; fonts: string; n: number };
    if (o.ready === "complete" && o.fonts === "loaded" && o.n > 3) {
      if (o.n === last) {
        if (++stable >= 3) break;
      } else {
        stable = 0;
        last = o.n;
      }
    }
  }
  await sleep(600);
  const infoRaw = await evalValue<string | null>(
    cdp,
    `(() => { const c = document.querySelector('#pg-${pageNo} .canvas'); if (!c) return null;
      const b = c.getBoundingClientRect();
      return JSON.stringify({ x: b.left + window.scrollX, y: b.top + window.scrollY, w: b.width, h: b.height }); })()`,
  );
  if (!infoRaw) return null;
  const info = JSON.parse(infoRaw) as { x: number; y: number; w: number; h: number };
  const shot = (await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: info.x, y: info.y, width: info.w, height: info.h, scale: 1 },
  })) as { data: string };
  return { png: Buffer.from(shot.data, "base64"), w: info.w, h: info.h };
}

function measurePage(origPng: string, rendPng: string, columns: number, w: number, h: number): FidelityMetrics {
  const metricsPy = join(ROOT, "scripts", "lib", "fidelity_metrics.py");
  const out = execFileSync(PYTHON, [metricsPy, origPng, rendPng, String(columns), String(w), String(h)], {
    encoding: "utf8",
    timeout: 60_000,
  });
  return JSON.parse(out.trim()) as FidelityMetrics;
}

async function main(): Promise<number> {
  const selfErrs = selfTestRules();
  if (selfErrs.length) {
    console.error("✗ 保真判据自检失败：\n  " + selfErrs.join("\n  "));
    return 3;
  }
  const docs = readKeyBooks(ROOT).filter((d) => !DOC_FILTER.length || DOC_FILTER.includes(d.id));
  if (!docs.length) {
    console.error("没有可审的重点书（检查 key-books.json / --doc）");
    return 2;
  }

  let baseline: FidelityBaselineFile | null = null;
  if (existsSync(BASELINE_FILE)) {
    baseline = JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as FidelityBaselineFile;
  }
  const nextDocs: FidelityBaselineFile["docs"] = baseline ? { ...baseline.docs } : {};

  mkdirSync(RENDER_DIR, { recursive: true });
  let srv: ChildProcess | null = null;
  let chrome: ChildProcess | null = null;
  const reds: string[] = [];
  let measuredPages = 0;
  try {
    srv = await ensureServer();
    const started = await startChrome();
    chrome = started.chrome;
    const cdp = started.cdp;

    for (const d of docs) {
      const stagesPath = join(ROOT, "data", "out", d.id, "stages.json");
      if (!existsSync(stagesPath)) {
        console.log(`· ${d.id} … 无 stages.json，跳过`);
        continue;
      }
      const stages = JSON.parse(readFileSync(stagesPath, "utf8")) as StagesLike;
      const pages = stages.pages ?? [];
      const sampled = samplePages(pages);
      if (!sampled.length) {
        console.log(`· ${d.id} … 无可抽样页，跳过`);
        continue;
      }
      const docOut: Record<string, FidelityMetrics> = baseline?.docs[d.id] ? { ...baseline.docs[d.id] } : {};
      const renderDocDir = join(RENDER_DIR, d.id.replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 60));
      mkdirSync(renderDocDir, { recursive: true });
      const lines: string[] = [];
      for (const p of sampled) {
        const no = (p.index ?? pages.indexOf(p)) + 1;
        const pad = String(no).padStart(3, "0");
        const pagesDir = join(ROOT, "data", "out", d.id, "pages");
        const origPng = [join(pagesDir, `page-${pad}.png`), join(pagesDir, `page-${String(no).padStart(2, "0")}.png`), join(pagesDir, `page-${no}.png`)].find(
          (f) => existsSync(f),
        ) ?? join(pagesDir, `page-${pad}.png`);
        if (!existsSync(origPng)) {
          console.log(`  ! ${d.id} p${no} 缺原卷页图 ${origPng}，跳过`);
          continue;
        }
        let shot: { png: Buffer; w: number; h: number } | null = null;
        try {
          shot = await shootPage(cdp, d.id, no);
        } catch (e) {
          console.log(`  ! ${d.id} p${no} 截图失败：${(e as Error).message}`);
        }
        if (!shot) continue;
        const rendPng = join(renderDocDir, `p${pad}.png`);
        writeFileSync(rendPng, shot.png);
        const cur = measurePage(origPng, rendPng, p.columns ?? 1, p.width, p.height);
        measuredPages++;
        const base = baseline?.docs[d.id]?.[String(no)];
        const verdicts = judgeFidelity(base, cur);
        const red = verdicts.filter((v) => v.level === "red");
        lines.push(`  p${no}: ${fidelitySummary(cur)}${red.length ? `  ✗ ${red.map((r) => r.detail).join("；")}` : "  ✓"}`);
        for (const r of red) reds.push(`${d.id} p${no}: ${r.detail}`);
        docOut[String(no)] = cur;
      }
      nextDocs[d.id] = docOut;
      console.log(`· ${d.id}`);
      for (const l of lines) console.log(l);
    }
  } catch (e) {
    console.error(`保真审计环境错误：${(e as Error).message}`);
    return 2;
  } finally {
    try {
      chrome?.kill();
    } catch {
      /* 忽略 */
    }
    srv?.kill();
  }

  if (UPDATE_BASELINE) {
    const next: FidelityBaselineFile = {
      version: 1,
      updatedAt: new Date().toISOString(),
      note: "成品页像素尺子基线（scripts/audit-fidelity.ts 生成）：原卷页图 vs 成品页截图的 gutter/inkRatio/rowCoverage/bottomInk/colorRatio。变坏=红；禁止不查明原因直接洗白。",
      docs: nextDocs,
    };
    writeFileSync(BASELINE_FILE, `${JSON.stringify(next, null, 1)}\n`);
    console.log(`\n已写入保真基线：${BASELINE_FILE}（${measuredPages} 页）`);
    return 0;
  }

  if (reds.length) {
    console.error(`\n✗ 像素保真回归 ${reds.length} 条：`);
    for (const r of reds) console.error(`  + ${r}`);
    console.error("修复后重跑；若属有意变化须先写 DECISIONS 并人工核对页面，再 --update-baseline。");
    return 1;
  }
  console.log(`\n✓ 像素保真审计通过：${measuredPages} 页，无回归。`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error("保真审计异常终止：", e);
    process.exit(2);
  },
);