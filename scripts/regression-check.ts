// scripts/regression-check.ts —— 回归问题检查清单 CLI（`npm run regression:check`）。
//
// 用法：
//   npm run regression:check                     # 与基线对比；有回归退出码 1
//   npm run regression:check -- --update-baseline # 把当前命中数写成新基线（收紧/登记既有问题）
//   npm run regression:check -- --json           # 机器可读输出
//
// 清单说明见 docs/REGRESSION-CHECKLIST.md；检查逻辑在 scripts/regression-checks.ts。
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  compareToBaseline,
  makeBaseline,
  readBaseline,
  runChecks,
  type CompareResult,
} from "./regression-checks.js";

const ROOT = resolve(import.meta.dirname, "..");
const BASELINE_PATH = join(ROOT, "scripts", "regression-baseline.json");
const argv = process.argv.slice(2);
const hasFlag = (name: string): boolean => argv.includes(`--${name}`);

const checks = runChecks(ROOT);

if (hasFlag("update-baseline")) {
  const base = makeBaseline(checks, new Date().toISOString());
  writeFileSync(BASELINE_PATH, `${JSON.stringify(base, null, 2)}\n`);
  console.log(`已写入基线：${BASELINE_PATH}`);
  for (const c of checks) {
    console.log(`  ${c.id}: ${c.hits.length} 条既有命中`);
  }
  process.exit(0);
}

const baseline = readBaseline(BASELINE_PATH);
if (!baseline) {
  console.error(
    `缺少/损坏回归基线：${BASELINE_PATH}\n` +
      `首次使用请跑：npm run regression:check -- --update-baseline（把当前既有问题登记为基线）`,
  );
  process.exit(2);
}

const results: CompareResult[] = compareToBaseline(checks, baseline);
if (hasFlag("json")) {
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
} else {
  console.log("回归问题检查（重点维护书籍 × 已知问题类型）\n");
  for (const r of results) {
    const tag = r.status === "ok" ? "✓ 通过" : r.status === "improved" ? "↓ 改善" : "✗ 回归";
    console.log(`  ${tag}  ${r.id}（${r.title}） 当前 ${r.current} / 基线 ${r.baseline}`);
    if (r.status === "improved") {
      console.log(`      ↓ 命中减少：${r.improvedDocs.join("、")}（可跑 --update-baseline 收紧基线）`);
    }
    if (r.status === "regressed") {
      console.log(`      ✗ 新增命中：${r.regressedDocs.join("、")}`);
      for (const h of r.hits.filter((x) => r.regressedDocs.some((d) => d.startsWith(`${x.doc}（`)))) {
        console.log(`        - ${h.doc} · 第 ${h.page} 页 · ${h.detail}`);
      }
    }
  }
}

const regressed = results.filter((r) => r.status === "regressed");
if (regressed.length) {
  console.error(`\n✗ 回归检查失败：${regressed.map((r) => r.id).join("、")}`);
  process.exit(1);
}
const improved = results.filter((r) => r.status === "improved");
if (improved.length && !hasFlag("json")) {
  console.log(`\n↓ 有 ${improved.length} 项命中少于基线（${improved.map((r) => r.id).join("、")}）；确认后可 --update-baseline 收紧基线。`);
}
if (!hasFlag("json")) console.log(`\n✓ 回归检查通过（${results.length} 项；既有问题已登记在基线，不假装已修）`);
if (!existsSync(BASELINE_PATH)) process.exit(2);
