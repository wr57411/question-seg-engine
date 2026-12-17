/**
 * 配对修复编排（可复用库，CLI 与 `npm run produce` 共用）。
 *
 * 做三件事（不重写引擎/配对算法）：
 * 1. 用当前导出器重导册产物（`profiles/oxr-nomineru-v1/scripts/export-stages.ts`，复用已有
 *    `layout.json`，不调 OXR API）—— 自动应用 `ocr-answer-repair`（题号前缀/页尾标题补回）
 *    与 `ocr-headings`（章标题补回）、corrections 等全部现有修正；
 * 2. 可选：对 `ocr-page-fill.json` 缺页补跑整页 OCR（`--ocr-missing`）；
 * 3. 重跑 `scripts/bank-all.ts` 并对比修复前后的配对率。
 *
 * 为什么不直接 `daily.ts --reuse-oxr`：那会重新 convert OXR 响应并重写 layout；
 * 本脚本只重导快照/切题（等价于 `export-stages` 步骤），速度更快且不改变 layout。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");
const OUT_ROOT = join(ROOT, "data", "out");
const BANK_DIR = join(OUT_ROOT, "bank");

export interface PairStats {
  matched: number;
  total: number;
  counts?: { unmatchedQuiz?: number; needsReview?: number; reviewItems?: number; unmatchedAns?: number };
}

export interface DocRepairSummary {
  doc: string;
  reexported: boolean;
  prefixRepaired: number;
  tailInjected: number;
  ghostsRemoved: number;
  skipped: number;
  ocrPagesRun: number;
  error?: string;
}

export interface PairRepairResult {
  quiz: string;
  answer: string;
  before: PairStats | null;
  after: PairStats | null;
  docs: DocRepairSummary[];
  bankOk: boolean;
  bankStatus: number | null;
  error?: string;
}

export interface PairRepairOptions {
  /** 重导快照（默认 true）；false 只重跑配对 */
  reexport?: boolean;
  /** 对 OCR 缺页补跑整页 OCR（默认 false；会调 PaddleOCR 服务） */
  ocrMissing?: boolean;
}

function runNode(scriptRel: string, args: string[], env?: Record<string, string>): { ok: boolean; status: number | null; output: string } {
  const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, scriptRel), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...(env ?? {}) },
  });
  return { ok: r.status === 0, status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

export function readPairStats(quizDoc: string): PairStats | null {
  const p = join(BANK_DIR, `${quizDoc}.unpaired.json`);
  if (!existsSync(p)) return null;
  try {
    const j = JSON.parse(readFileSync(p, "utf8")) as PairStats;
    if (typeof j.matched !== "number" || typeof j.total !== "number") return null;
    return j;
  } catch {
    return null;
  }
}

function originPdfOf(docId: string): string | null {
  const dir = join(OUT_ROOT, docId);
  for (const f of [`${docId}_origin.pdf`, "origin.pdf"]) {
    const p = join(dir, f);
    if (existsSync(p)) return p;
  }
  return null;
}

function missingOcrPages(docId: string): number[] {
  const outDir = join(OUT_ROOT, docId);
  const stagesPath = join(outDir, "stages.json");
  if (!existsSync(stagesPath)) return [];
  let total = 0;
  try {
    const st = JSON.parse(readFileSync(stagesPath, "utf8")) as { pages?: unknown[] };
    total = Array.isArray(st.pages) ? st.pages.length : 0;
  } catch {
    return [];
  }
  if (!total) return [];
  const ocrPath = join(outDir, "ocr-page-fill.json");
  const have = new Set<number>();
  if (existsSync(ocrPath)) {
    try {
      const j = JSON.parse(readFileSync(ocrPath, "utf8")) as { pages?: { page?: number }[] };
      for (const pg of j.pages ?? []) if (typeof pg.page === "number") have.add(pg.page + 1);
    } catch {
      /* 坏文件按缺页处理，让 OCR 重跑覆盖 */
    }
  }
  const out: number[] = [];
  for (let i = 1; i <= total; i++) if (!have.has(i)) out.push(i);
  return out;
}

function refreshMeta(docId: string): void {
  const pdf = originPdfOf(docId);
  if (!pdf) return;
  runNode("scripts/daily.ts", [pdf, "--id", docId, "--meta-only"]);
}

/** 重导一册快照/切题（复用 layout.json），返回修复统计 */
export function reexportDocWithRepairs(docId: string, opts: PairRepairOptions = {}): DocRepairSummary {
  const summary: DocRepairSummary = {
    doc: docId,
    reexported: false,
    prefixRepaired: 0,
    tailInjected: 0,
    ghostsRemoved: 0,
    skipped: 0,
    ocrPagesRun: 0,
  };
  const outDir = join(OUT_ROOT, docId);
  const layoutPath = join(outDir, "layout.json");
  if (!existsSync(layoutPath)) {
    summary.error = `缺少 layout.json：${layoutPath}`;
    return summary;
  }
  // 导出器按 parser 选：OXR 走 profile（受控差异），其它（mineru/prebuilt）走主链导出器
  let useProfile = true;
  try {
    const meta = JSON.parse(readFileSync(join(outDir, "meta.json"), "utf8")) as { source?: { parser?: string } };
    const parser = meta.source?.parser;
    if (parser && parser !== "oxr") useProfile = false;
  } catch {
    /* 缺 meta 按 OXR 处理 */
  }
  if (opts.ocrMissing) {
    const missing = missingOcrPages(docId);
    if (missing.length) {
      const r = runNode(
        "scripts/ocr-page-fill.ts",
        [docId, "--pages", missing.join(","), "--all-pages"],
        { QSE_ENGINE: "oxr" },
      );
      summary.ocrPagesRun = missing.length;
      if (!r.ok) summary.error = `OCR 缺页补跑失败（退出码 ${r.status}）：${r.output.slice(-300)}`;
    }
  }
  if (opts.reexport !== false) {
    const r = useProfile
      ? runNode(
          "profiles/oxr-nomineru-v1/scripts/export-stages.ts",
          [docId, layoutPath, "--engine", "oxr"],
          { QSE_ENGINE: "oxr" },
        )
      : runNode("scripts/export-stages.ts", [docId, layoutPath]);
    if (!r.ok) {
      summary.error = `重导失败（退出码 ${r.status}）：${r.output.slice(-300)}`;
      return summary;
    }
    summary.reexported = true;
    refreshMeta(docId);
    try {
      const st = JSON.parse(readFileSync(join(outDir, "stages.json"), "utf8")) as {
        ocrAnswerRepairs?: { prefixRepaired?: number; tailInjected?: number; items?: { kind?: string }[] };
      };
      const rep = st.ocrAnswerRepairs;
      summary.prefixRepaired = Number(rep?.prefixRepaired ?? 0);
      summary.tailInjected = Number(rep?.tailInjected ?? 0);
      summary.ghostsRemoved = (rep?.items ?? []).filter((x) => String(x.kind ?? "").endsWith("-ghost")).length;
      summary.skipped = Number((rep as { skipped?: number } | undefined)?.skipped ?? 0);
    } catch {
      /* 快照缺字段不阻塞配对；报告里按 0 计 */
    }
  }
  return summary;
}

export function runBankAll(): { ok: boolean; status: number | null; output: string } {
  return runNode("scripts/bank-all.ts", []);
}

/**
 * 修复一对已绑定书籍：重导两册（可选 OCR 缺页）→ 重跑 bank-all → 返回前后配对统计。
 */
export function repairPair(quizDoc: string, answerDoc: string, opts: PairRepairOptions = {}): PairRepairResult {
  const before = readPairStats(quizDoc);
  const docs: DocRepairSummary[] = [];
  for (const doc of [quizDoc, answerDoc]) {
    if (!existsSync(join(OUT_ROOT, doc, "layout.json"))) {
      docs.push({
        doc,
        reexported: false,
        prefixRepaired: 0,
        tailInjected: 0,
        ghostsRemoved: 0,
        skipped: 0,
        ocrPagesRun: 0,
        error: "缺少 layout.json（未生产过）",
      });
      continue;
    }
    docs.push(reexportDocWithRepairs(doc, opts));
  }
  const bank = runBankAll();
  const after = readPairStats(quizDoc);
  const errs = docs.map((d) => d.error).filter(Boolean);
  return {
    quiz: quizDoc,
    answer: answerDoc,
    before,
    after,
    docs,
    bankOk: bank.ok,
    bankStatus: bank.status,
    ...(errs.length ? { error: errs.join("；") } : {}),
  };
}

export function pct(stats: PairStats | null): string {
  if (!stats || !stats.total) return "—";
  return `${((100 * stats.matched) / stats.total).toFixed(1)}%`;
}
