// scripts/gates.ts — 门禁注册表工具：打印三档分类、跑快速门（秒级）、校验注册表与文件一致。
// 用法: npx tsx scripts/gates.ts [--list|--fast|--check]
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const ROOT = process.cwd();
const REG = join(ROOT, "scripts", "gates.json");

interface Gate { id: string; tier: string; rule: string; enforcedBy?: string; test?: string; fast?: boolean }

function load(): { gates: Gate[] } {
  return JSON.parse(readFileSync(REG, "utf8")) as { gates: Gate[] };
}

function printList(): void {
  const { gates } = load();
  const byTier = new Map<string, Gate[]>();
  for (const g of gates) { const a = byTier.get(g.tier) ?? []; a.push(g); byTier.set(g.tier, a); }
  const LABEL: Record<string, string> = {
    T0: "生成前结构预防（写错路径不存在）",
    T1: "生成中拦截（秒级，先于全量）",
    T2: "快速后置（秒级测试，打完即查）",
    T3: "全量后置（npm run check 末段）",
  };
  for (const tier of ["T0", "T1", "T2", "T3"]) {
    const list = byTier.get(tier) ?? [];
    console.log(`\n${tier} ${LABEL[tier]}（${list.length}）`);
    for (const g of list) console.log(`  - ${g.id}：${g.rule}${g.enforcedBy ? `  → ${g.enforcedBy}` : ""}`);
  }
}

function checkRegistry(): void {
  const { gates } = load();
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const g of gates) {
    if (seen.has(g.id)) problems.push(`${g.id}: 重复 id`);
    seen.add(g.id);
    if (!["T0", "T1", "T2", "T3"].includes(g.tier)) problems.push(`${g.id}: tier 非法 ${g.tier}`);
    if (!g.rule) problems.push(`${g.id}: 缺 rule`);
    if (g.test && !existsSync(join(ROOT, g.test))) problems.push(`${g.id}: test 不存在 ${g.test}`);
    if (g.id !== "full-suite" && !g.test && g.tier !== "T0") problems.push(`${g.id}: 非 T0/full-suite 须有 test`);
  }
  // 模板必须含「其他」入口（新页面拷模板即合规，生成前预防）
  const tpl = join(ROOT, "templates", "display-page.html");
  if (existsSync(tpl)) {
    const body = readFileSync(tpl, "utf8");
    if (!body.includes('id="other-btn"') || !body.includes("/audit/")) problems.push("templates/display-page.html: 缺「其他」入口");
  } else {
    problems.push("templates/display-page.html: 不存在");
  }
  if (problems.length) { console.log("注册表不一致：\n" + problems.join("\n")); process.exit(1); }
  console.log(`注册表一致：${gates.length} 门，模板存在。`);
}

function runFast(): void {
  const { gates } = load();
  const files = gates.filter((g) => g.fast && g.test).map((g) => g.test as string);
  const uniq = [...new Set(files)];
  console.log(`快速门（${uniq.length} 文件，秒级；不等全量 check 的审计慢段）：\n  ${uniq.join("\n  ")}`);
  const r = spawnSync("node", ["--import", "tsx", "--test", ...uniq], { stdio: "inherit", cwd: ROOT });
  process.exit(r.status ?? 1);
}

const arg = process.argv[2] ?? "--list";
if (arg === "--fast") runFast();
else if (arg === "--check") checkRegistry();
else printList();
