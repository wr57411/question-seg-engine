// scripts/repair-pairing.ts
/**
 * 配对识别修复（CLI）：已绑定书籍 → 重导（含 OCR 答案条目补回）→ 重跑配对 → 报告。
 *
 * 用法：
 *   npm run repair:pair                 # 只修配对率 <100% 的已绑定书
 *   npm run repair:pair -- --all        # 全部已绑定书
 *   npm run repair:pair -- --quiz <题册doc> --answer <答案册doc>
 *   npm run repair:pair -- --ocr-missing # 对 ocr-page-fill.json 缺页补跑整页 OCR（调 PaddleOCR）
 *
 * 选项：`--ocr-missing`、`--no-reexport`（只重跑配对）、`--state <dir>`（默认 data/repair）
 *
 * 设计：本脚本只编排，不重写配对/切题——重导调 profile 导出器（复用 layout.json，
 * 不调 OXR API；自动应用 ocr-answer-repair/ocr-headings/corrections），配对调 bank-all。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pct, repairPair, type PairRepairResult } from "./lib/pair-repair.js";

const ROOT = resolve(import.meta.dirname, "..");
const BINDINGS_PATH = join(ROOT, "bank-bindings.json");

function argOf(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const hasFlag = (name: string): boolean => process.argv.includes(`--${name}`);

interface Binding {
  quiz: string;
  answer: string;
}

function readBindings(): Binding[] {
  if (!existsSync(BINDINGS_PATH)) {
    console.error(`缺少 ${BINDINGS_PATH}`);
    process.exit(2);
  }
  const j = JSON.parse(readFileSync(BINDINGS_PATH, "utf8")) as { bindings?: Binding[] };
  if (!Array.isArray(j.bindings)) {
    console.error(`${BINDINGS_PATH} 缺 bindings 数组`);
    process.exit(2);
  }
  return j.bindings;
}

function main(): void {
  const opts = { reexport: !hasFlag("no-reexport"), ocrMissing: hasFlag("ocr-missing") };
  const stateDirArg = argOf("state") ?? join("data", "repair");
  const stateDir = resolve(ROOT, stateDirArg);
  const all = readBindings();

  let pairs: Binding[];
  const quizArg = argOf("quiz");
  const answerArg = argOf("answer");
  if (quizArg && answerArg) {
    pairs = [{ quiz: quizArg, answer: answerArg }];
  } else if (hasFlag("all")) {
    pairs = all;
  } else {
    pairs = all.filter((b) => {
      const p = join(ROOT, "data", "out", "bank", `${b.quiz}.unpaired.json`);
      if (!existsSync(p)) return true;
      try {
        const j = JSON.parse(readFileSync(p, "utf8")) as { matched?: number; total?: number };
        return typeof j.matched === "number" && typeof j.total === "number" && j.matched < j.total;
      } catch {
        return true;
      }
    });
  }

  console.log(`[repair:pair] 待修复 ${pairs.length} 对（reexport=${opts.reexport}，ocrMissing=${opts.ocrMissing}）`);
  if (!pairs.length) {
    console.log("所有已绑定书籍配对率均为 100%，无需修复。用 --all 可强制全部重跑。");
    return;
  }

  const startedAt = new Date().toISOString();
  const results: PairRepairResult[] = [];
  for (const b of pairs) {
    console.log(`\n=== ${b.quiz} × ${b.answer} ===`);
    const r = repairPair(b.quiz, b.answer, opts);
    results.push(r);
    for (const d of r.docs) {
      if (d.reexported) {
        console.log(
          `  · 重导 ${d.doc}：题号前缀 ${d.prefixRepaired} · 页尾标题 ${d.tailInjected}` +
            ` · 幽灵块 ${d.ghostsRemoved} · 跳过 ${d.skipped}` +
            (d.ocrPagesRun ? ` · OCR 缺页补跑 ${d.ocrPagesRun}` : ""),
        );
      }
      if (d.error) console.log(`  ⚠ ${d.doc}：${d.error}`);
    }
    console.log(
      `  配对：${r.before?.matched ?? "?"}/${r.before?.total ?? "?"}（${pct(r.before)}）` +
        ` → ${r.after?.matched ?? "?"}/${r.after?.total ?? "?"}（${pct(r.after)}）` +
        (r.error ? ` · ⚠ ${r.error}` : ""),
    );
  }

  mkdirSync(stateDir, { recursive: true });
  const reportPath = join(stateDir, "report.md");
  const lastRunPath = join(stateDir, "last-run.json");
  const lines = [
    "# 配对识别修复报告",
    "",
    `生成时间：${new Date().toISOString()}（开始 ${startedAt}）`,
    "",
    "| 题册 | 答案册 | 修复前 | 修复后 | 题号前缀 | 页尾标题 | 幽灵块 | 说明 |",
    "|---|---|---:|---:|---:|---:|---:|---|",
  ];
  for (const r of results) {
    const prefix = r.docs.reduce((a, d) => a + d.prefixRepaired, 0);
    const tail = r.docs.reduce((a, d) => a + d.tailInjected, 0);
    const ghost = r.docs.reduce((a, d) => a + d.ghostsRemoved, 0);
    const note = r.error ? r.error : r.after && r.after.matched === r.after.total ? "已 100%" : "仍有未配对（见 unpaired.json）";
    lines.push(
      `| ${r.quiz} | ${r.answer} | ${r.before?.matched ?? "—"}/${r.before?.total ?? "—"}（${pct(r.before)}） | ` +
        `${r.after?.matched ?? "—"}/${r.after?.total ?? "—"}（${pct(r.after)}） | ${prefix} | ${tail} | ${ghost} | ${note} |`,
    );
  }
  lines.push("", "> 明细：`data/out/<doc>/stages.json.ocrAnswerRepairs`；配对明细：`data/out/bank/<quiz>.report.md`。", "");
  writeFileSync(reportPath, lines.join("\n"));
  writeFileSync(lastRunPath, `${JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), results }, null, 2)}\n`);
  console.log(`\n报告：${reportPath}\n机器可读：${lastRunPath}`);
}

main();
