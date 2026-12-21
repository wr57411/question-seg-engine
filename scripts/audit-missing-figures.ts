// scripts/audit-missing-figures.ts —— 疑似漏图审计（原卷页图 vs 快照图块，独立 oracle，接入 npm run check）。
//
// 为什么需要它（2026-12-18 反馈 fb-20261218T023939-rx70：2023 合订本 p31 第4/5题配图缺失）：
// 既有门禁都只看「快照 JSON 自身」：missing-image 只查被引用文件在不在；audit:geometry 查已渲染
// DOM 的几何；inkCoverage 用全部 bbox 并集当遮挡掩码（OXR 原始 choice 块 bbox 把整片选项+配图
// 包住，图块缺失时墨迹仍算已覆盖）。所以「上游干脆没返回图块」这类漏图可以一路静默到成品页，
// 直到人眼翻开看到空白。
//
// 本审计换一个与快照数据无关的信号：直接看原卷页栅格上「成块的图形墨迹」是否被某个 image 块
// 认领（算法见 scripts/lib/missing-figures.ts）。未认领的簇 = 疑似漏图候选。
//
// 用法：
//   npm run audit:missing-figures                       # 重点书题册全量（role=quiz；答案册含大量解析公式误报高不入门）
//   npm run audit:missing-figures -- --doc=<id>         # 只扫指定册（可逗号分隔，允许答案册）
//   npm run audit:missing-figures -- --update-baseline  # 把当前候选登记为新基线（只许如实登记/收紧，禁止洗白回归）
//   npm run audit:missing-figures -- --json             # 机器可读
//   npm run audit:missing-figures -- --scan-doc=<id>    # 内部：单册扫描输出 JSON（父进程并行子任务用）
// 退出码：0 通过；1 有新增疑似漏图（回归）；2 快照/基线/环境问题。
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readKeyBooks } from "./key-books.js";
import { decodePngInk } from "./lib/inline-image-place.js";
import {
  MISSING_FIGURE_DEFAULTS,
  classifyMissingFigure,
  findMissingFigures,
  missingFigureKey,
  type MissingFigureClass,
  type MissingFigureOpts,
} from "./lib/missing-figures.js";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_ROOT = join(ROOT, "data", "out");
const BASELINE_PATH = join(ROOT, "scripts", "missing-figure-baseline.json");
const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`);
const argOf = (name: string, def = ""): string => {
  const pref = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(pref));
  if (eq) return eq.slice(pref.length);
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : def;
};

interface ScanItem {
  page: number;
  bbox: [number, number, number, number];
  key: string;
  w: number;
  h: number;
  density: number;
  /** B-124 三分类：figure=更像真配图（优先核对）/ formula=公式碎片 / decoration=页眉页脚·二维码等 */
  cls: MissingFigureClass;
}
interface ScanResult {
  doc: string;
  pages: number;
  scanned: number;
  items: ScanItem[];
  skipped: string[];
}

export function scanDoc(docId: string, opts: MissingFigureOpts = MISSING_FIGURE_DEFAULTS): ScanResult {
  const dir = join(OUT_ROOT, docId);
  const stagesPath = join(dir, "stages.json");
  if (!existsSync(stagesPath)) throw new Error(`缺少快照：${stagesPath}`);
  const stages = JSON.parse(readFileSync(stagesPath, "utf8")) as {
    pages?: Array<{ index: number; width: number; height: number; blocks?: Array<{ kind?: string; bbox?: number[]; text?: string }> }>;
  };
  const pages = stages.pages ?? [];
  if (!pages.length) throw new Error(`快照无 pages：${docId}`);
  const items: ScanItem[] = [];
  const skipped: string[] = [];
  let scanned = 0;
  for (const p of pages) {
    const pgPath = join(dir, "pages", `page-${String(p.index + 1).padStart(3, "0")}.png`);
    if (!existsSync(pgPath)) {
      skipped.push(`p${p.index}（缺页图 ${pgPath}）`);
      continue;
    }
    const raster = decodePngInk(readFileSync(pgPath));
    const pageObj = { width: p.width, height: p.height, blocks: p.blocks };
    const found = findMissingFigures(raster, pageObj, opts);
    for (const f of found) {
      const bbox: [number, number, number, number] = [
        Math.round(f.bbox[0] * 10) / 10,
        Math.round(f.bbox[1] * 10) / 10,
        Math.round(f.bbox[2] * 10) / 10,
        Math.round(f.bbox[3] * 10) / 10,
      ];
      items.push({
        page: p.index,
        bbox,
        key: missingFigureKey(p.index, bbox),
        w: Math.round((bbox[2] - bbox[0]) * 10) / 10,
        h: Math.round((bbox[3] - bbox[1]) * 10) / 10,
        density: Math.round(f.inkDensity * 100) / 100,
        cls: classifyMissingFigure(f, pageObj, opts),
      });
    }
    scanned++;
  }
  return { doc: docId, pages: pages.length, scanned, items, skipped };
}

interface Baseline {
  version: 1;
  updatedAt?: string;
  note?: string;
  docs: Record<string, string[]>;
}

function readBaseline(): Baseline | null {
  if (!existsSync(BASELINE_PATH)) return null;
  try {
    const b = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline;
    if (b.version !== 1 || !b.docs || typeof b.docs !== "object") return null;
    for (const v of Object.values(b.docs)) if (!Array.isArray(v)) return null;
    return b;
  } catch {
    return null;
  }
}

function targetDocs(): string[] {
  const only = argOf("doc")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (only.length) return only;
  return readKeyBooks(ROOT)
    .filter((b) => b.role === "quiz")
    .map((b) => b.id);
}

/** 子进程单册扫描（父进程并行用）：stdout 只输出一行 JSON。 */
async function runScanChild(docId: string): Promise<ScanResult> {
  const res = scanDoc(docId);
  process.stdout.write(`${JSON.stringify(res)}\n`);
  return res;
}

async function scanParallel(docs: string[], jobs: number): Promise<ScanResult[]> {
  const script = resolve(import.meta.filename);
  const results: ScanResult[] = new Array(docs.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < docs.length) {
      const idx = next++;
      const doc = docs[idx]!;
      const r = await new Promise<ScanResult>((resolveP, rejectP) => {
        const child = spawn(process.execPath, ["--import", "tsx", script, `--scan-doc=${doc}`], {
          cwd: ROOT,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (d: string) => (out += d));
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (d: string) => (err += d));
        child.on("error", (e) => rejectP(e));
        child.on("close", (code) => {
          if (code !== 0) return rejectP(new Error(`扫描失败（${doc}，退出码 ${code}）：${err.slice(-300)}`));
          try {
            resolveP(JSON.parse(out.trim().split("\n").pop() || "{}") as ScanResult);
          } catch (e) {
            rejectP(new Error(`子进程输出非 JSON（${doc}）：${String(e)} ${out.slice(-200)}`));
          }
        });
      });
      results[idx] = r;
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, jobs), docs.length) }, () => worker()));
  return results;
}

async function main(): Promise<number> {
  const scanDocArg = argOf("scan-doc");
  if (scanDocArg) {
    await runScanChild(scanDocArg);
    return 0;
  }
  const docs = targetDocs();
  if (!docs.length) {
    console.error("没有可扫描的重点书（key-books.json 缺题册或 --doc 为空）");
    return 2;
  }
  for (const d of docs) {
    if (!existsSync(join(OUT_ROOT, d, "stages.json"))) {
      console.error(`找不到快照：data/out/${d}/stages.json`);
      return 2;
    }
  }
  const jobs = Math.max(1, Math.min(6, Number(argOf("jobs", "4")) || 4));
  const results = docs.length === 1 ? [scanDoc(docs[0]!)] : await scanParallel(docs, jobs);
  const current: Record<string, string[]> = {};
  for (const r of results) current[r.doc] = r.items.map((it) => it.key).sort();

  if (flag("update-baseline")) {
    const base: Baseline = {
      version: 1,
      updatedAt: new Date().toISOString(),
      note:
        "疑似漏图基线（scripts/audit-missing-figures.ts 生成）：docs[docId]=疑似漏图候选稳定键 `p{页}|x0,y0,x1,y1`（pt 整数）。" +
        "新增=回归红，减少=可收紧。基线只允许如实登记既有问题或修复后收紧，禁止用 --update-baseline 洗白新增回归。" +
        "候选 ≠ 一定漏图：可能是装饰图（二维码/吉祥物）或非题配图的边角图形，治理时逐页回原卷页图核对。",
      docs: Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b))),
    };
    writeFileSync(BASELINE_PATH, `${JSON.stringify(base, null, 2)}\n`);
    console.log(`已写入疑似漏图基线：${BASELINE_PATH}`);
    for (const r of results) console.log(`  ${r.doc}: ${r.items.length} 条候选`);
    return 0;
  }

  const baseline = readBaseline();
  if (!baseline) {
    console.error(
      `缺少/损坏疑似漏图基线：${BASELINE_PATH}\n` + `首次使用请跑：npm run audit:missing-figures -- --update-baseline`,
    );
    return 2;
  }

  let newCount = 0;
  let goneCount = 0;
  const report = results.map((r) => {
    const baseSet = new Set(baseline.docs[r.doc] ?? []);
    const curSet = new Set(current[r.doc] ?? []);
    const fresh = [...curSet].filter((k) => !baseSet.has(k));
    const gone = [...baseSet].filter((k) => !curSet.has(k));
    newCount += fresh.length;
    goneCount += gone.length;
    return { doc: r.doc, pages: r.pages, scanned: r.scanned, current: curSet.size, baseline: baseSet.size, fresh, gone, skipped: r.skipped, items: r.items };
  });

  if (flag("json")) {
    console.log(JSON.stringify({ generatedAt: new Date().toISOString(), newCount, goneCount, docs: report }, null, 2));
  } else {
    console.log("疑似漏图审计（原卷页图成块墨迹簇 vs 快照 image 块）\n");
    for (const d of report) {
      const tag = d.fresh.length ? "✗ 新增" : d.gone.length ? "↓ 改善" : "✓ 通过";
      const cc = { figure: 0, formula: 0, decoration: 0 };
      for (const it of d.items) cc[it.cls] += 1;
      console.log(
        `  ${tag}  ${d.doc}  当前 ${d.current} / 基线 ${d.baseline}${d.skipped.length ? `  ⚠ 跳过 ${d.skipped.length} 页` : ""}  分类：配图 ${cc.figure} / 公式 ${cc.formula} / 装饰 ${cc.decoration}`,
      );
      for (const k of d.fresh.slice(0, 20)) {
        const it = d.items.find((x) => x.key === k);
        console.log(`      + ${k}${it ? `  ${it.w}×${it.h}pt density=${it.density} [${it.cls}]` : ""}`);
      }
      if (d.fresh.length > 20) console.log(`      … 其余 ${d.fresh.length - 20} 条见 --json`);
      if (d.gone.length) console.log(`      ↓ 减少 ${d.gone.length} 条（确认后可 --update-baseline 收紧）`);
    }
  }
  if (newCount > 0) {
    console.error(`\n✗ 疑似漏图审计失败：新增 ${newCount} 条候选（原卷页图有图形墨迹但快照无 image 块）`);
    return 1;
  }
  if (!flag("json")) console.log(`\n✓ 疑似漏图审计通过（无新增；既有候选已登记基线${goneCount ? `；减少 ${goneCount} 条可收紧` : ""}）`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(String(e instanceof Error ? e.stack ?? e.message : e));
    process.exit(2);
  });
