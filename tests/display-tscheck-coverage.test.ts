// tests/display-tscheck-coverage.test.ts — 展示层类型纪律的机械门（替代 AGENTS 散文）。
// 规则 (effective gate, 非文件头散文): 纯逻辑文件被任一 tsconfig 纳管 (主: @ts-check+无DOM lib;
// viewer: checkJs+DOM lib) 之一即受类型门; DOM 文件不得进主 tsconfig、不得写 @ts-check, 须在 viewer。
// 写了 @ts-check 却没进任何 tsconfig = 假门 (本测红)。除豁免清单外不豁免。
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
/** 已知未还债清单: 每项须有 BACKLOG 编号, 清理一个删一项。 */
const EXEMPT = new Set(["topic/topic.js", "stages/ratio-review.js"]);

function tsconfigIncludes(p: string): Set<string> {
  const raw = readFileSync(join(ROOT, p), "utf8").replace(/\/\/.*$/gm, "");
  const cfg = JSON.parse(raw) as { include?: string[] };
  return new Set(cfg.include ?? []);
}
function isDom(src: string): boolean { return /\b(document|window)\s*[.\[]/.test(src); }

const mainInc = tsconfigIncludes("tsconfig.json");
const viewerInc = tsconfigIncludes("tsconfig.viewer.json");
const managed = new Set([...mainInc, ...viewerInc]);

function displayFiles(): string[] {
  const out: string[] = [];
  for (const d of ["viewer", "stages", "final", "topic", "picked"]) {
    for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      if (e.isFile() && (e.name.endsWith(".js") || e.name.endsWith(".mjs"))) out.push(`${d}/${e.name}`);
    }
  }
  return out.sort();
}

test("展示层类型纪律: 每文件 @ts-check 与 tsconfig 纳管一致", () => {
  const problems: string[] = [];
  for (const rel of displayFiles()) {
    if (EXEMPT.has(rel)) continue;
    const src = readFileSync(join(ROOT, rel), "utf8");
    const head = src.slice(0, 1200);
    const hasCheck = /^\/\/\s*@ts-check\b/m.test(head);
    const dom = isDom(src);
    const inManaged = managed.has(rel);
    if (dom && hasCheck) problems.push(`${rel}: DOM 文件不得写 // @ts-check (主 tsconfig 无 DOM lib)`);
    if (dom && mainInc.has(rel)) problems.push(`${rel}: DOM 文件不得进主 tsconfig`);
    if (dom && !viewerInc.has(rel)) problems.push(`${rel}: DOM 文件必须在 tsconfig.viewer.json 纳管`);
    if (!dom && !inManaged) problems.push(`${rel}: 纯逻辑文件未被任一 tsconfig 纳管`);
    if (!dom && hasCheck && !inManaged) problems.push(`${rel}: 写了 @ts-check 但没进 tsconfig (假门)`);
    if (!dom && mainInc.has(rel) && !hasCheck) problems.push(`${rel}: 进主 tsconfig 的纯逻辑文件须写 // @ts-check`);
  }
  assert.deepEqual(problems, [], problems.join("\n"));
});

test("豁免清单无僵尸: 每项文件须仍存在且仍违规", () => {
  const files = new Set(displayFiles());
  for (const rel of EXEMPT) {
    assert.ok(files.has(rel), `${rel} 已不存在, 从 EXEMPT 删除`);
    const src = readFileSync(join(ROOT, rel), "utf8");
    const dom = isDom(src);
    const hasCheck = /^\/\/\s*@ts-check\b/m.test(src.slice(0, 1200));
    const compliant = dom ? viewerInc.has(rel) && !hasCheck && !mainInc.has(rel) : managed.has(rel) && !(hasCheck && !managed.has(rel));
    assert.equal(compliant, false, `${rel} 已合规, 从 EXEMPT 删除以锁住`);
  }
});

test("扫描器自证: 能识别 DOM 与 @ts-check", () => {
  assert.equal(isDom("x = document.createElement('div')"), true);
  assert.equal(isDom("const y = a + b"), false);
  assert.match("// @ts-check\ncode", /^\/\/\s*@ts-check\b/m);
  assert.ok(displayFiles().length >= 15, "展示层文件扫描为空, 门是死的");
  void relative;
});
