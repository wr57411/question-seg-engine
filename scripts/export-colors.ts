// scripts/export-colors.ts —— B-129 彩色还原后处理：读原卷页图为 stages.json 的文字块补颜色字段。
//
// 用法：npx tsx scripts/export-colors.ts <docId>[,<docId>...]
//
// 为什么做成后处理而不是改 profile 导出器：profile 的 export-stages.ts / oxr-convert.ts
// 在 tests/profiles/oxr-nomineru-v1/fidelity.json 里有 sha256 冻结闭包；颜色是纯展示增强，
// 读原卷页图 + 写 stages.json 字段，不改文本/几何/题号，放导出后一步做不会碰冻结闭包。
// 失败的页/块保持无颜色（保守不猜），并把统计打出来，不静默。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PYTHON = process.env.COLOR_PYTHON ?? "/opt/homebrew/bin/python3";
const argv = process.argv.slice(2);
if (!argv.length || argv.includes("--help")) {
  console.error("用法: npx tsx scripts/export-colors.ts <docId>[,<docId>...]");
  process.exit(argv.length ? 0 : 2);
}

interface ColorLead {
  frac: number;
  fg?: string;
  bg?: string;
}
interface BlockColor {
  bg?: string;
  fg?: string;
  lead?: ColorLead;
}

const docIds = argv[0]!
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
let touchedDocs = 0;
let touchedBlocks = 0;

for (const docId of docIds) {
  const outDir = join(ROOT, "data", "out", docId);
  const stagesPath = join(outDir, "stages.json");
  if (!existsSync(stagesPath)) {
    console.log(`· ${docId}：无 stages.json，跳过`);
    continue;
  }
  const script = join(ROOT, "scripts", "lib", "page_colors.py");
  const r = spawnSync(PYTHON, [script, docId, outDir, stagesPath], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 300_000,
  });
  if (r.status !== 0 || !r.stdout) {
    console.log(`⚠ ${docId}：颜色后处理失败（退出码 ${r.status ?? "-"}）${(r.stderr ?? "").trim().slice(0, 200)}`);
    continue;
  }
  let analyzed: { pages?: Record<string, { blocks?: Record<string, BlockColor> }> };
  try {
    analyzed = JSON.parse(r.stdout) as typeof analyzed;
  } catch (e) {
    console.log(`⚠ ${docId}：颜色分析输出非 JSON，跳过（${String(e).slice(0, 120)}）`);
    continue;
  }
  const data = JSON.parse(readFileSync(stagesPath, "utf8")) as {
    pages?: Array<{ index?: number; blocks?: Array<{ i?: number; color?: BlockColor }> }>;
  };
  let n = 0;
  for (const p of data.pages ?? []) {
    const got = analyzed.pages?.[String(p.index ?? 0)]?.blocks ?? {};
    for (const b of p.blocks ?? []) {
      const key = String(b.i ?? "");
      if (key && got[key]) {
        b.color = got[key];
        n++;
      } else {
        delete b.color;
      }
    }
  }
  writeFileSync(stagesPath, `${JSON.stringify(data, null, 1)}\n`);
  touchedDocs++;
  touchedBlocks += n;
  console.log(`· ${docId}：着色块 ${n} 个（原卷页图 → stages.json 块级 color 字段）`);
}
console.log(`颜色后处理完成：${touchedDocs} 册 / ${touchedBlocks} 个块`);