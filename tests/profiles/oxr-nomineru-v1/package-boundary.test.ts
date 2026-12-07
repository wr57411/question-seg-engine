import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PROFILE = join(ROOT, "profiles", "oxr-nomineru-v1");

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });

test("profile 包边界：oxr-nomineru-v1 闭包就位", () => {
  assert.ok(existsSync(PROFILE), "profiles/oxr-nomineru-v1 应存在");
  assert.ok(statSync(PROFILE).isDirectory());
  for (const entry of ["src", "scripts", "render"]) {
    assert.ok(existsSync(join(PROFILE, entry)), `${entry}/ 应存在`);
  }
  for (const rel of [
    "src/index.ts",
    "scripts/oxr-convert.ts",
    "scripts/export-stages.ts",
    "render/font-metrics.js",
  ]) {
    assert.ok(existsSync(join(PROFILE, rel)), `${rel} 应存在`);
  }
});

/**
 * **判据与实现不同源**：不查文件名黑名单，直接查包内**内容**是否引用了被排除的行框能力。
 *
 * 为什么：文件名黑名单只能挡住「照抄已知坏文件」；新增一个叫法不同的行框消费者，
 * 黑名单完全无效（2026-12-07 检阅既有 profile 时发现的判据太弱问题）。
 */
test("profile 包边界：包内零行框引用（内容级）", () => {
  const banned = [/lineBoxes/, /geom\s*=\s*v3/, /table-v3-lines/, /v3-line-boxes/];
  const hits: string[] = [];
  for (const file of walk(PROFILE)) {
    if (!/\.(ts|js)$/.test(file)) continue;
    const body = readFileSync(file, "utf8");
    for (const re of banned) {
      if (re.test(body)) hits.push(`${file.slice(ROOT.length + 1)} :: ${re}`);
    }
  }
  assert.deepEqual(hits, [], `包内不得引用行框能力：\n${hits.join("\n")}`);
});

test("profile 包边界：不得混入行框生成器与 V3 专用模块", () => {
  const names = walk(PROFILE).map((p) => p.split("/").slice(-1)[0]!);
  for (const name of ["oxr-title-guard.ts", "table-v3-full.ts", "table-v3-sample.ts", "v3-line-boxes.ts"]) {
    assert.equal(names.includes(name), false, `不得混入 ${name}`);
  }
});

test("profile 标识只作数据溯源：导出器写 ID，主链渲染不按它分派（用户定案 B）", async () => {
  const exporter = await import("../../../profiles/oxr-nomineru-v1/scripts/export-stages.js");
  const main = readFileSync(join(ROOT, "stages", "reconstruct.js"), "utf8");
  assert.equal(exporter.PROFILE_ID, "oxr-nomineru-v1");
  assert.equal(
    main.includes(exporter.PROFILE_ID),
    false,
    "主链渲染不得按 profile 分派（渲染一律主链，见 render-dispatch.test.ts）",
  );
});

test("渲染只留尺子：profile 的 render/ 只有 font-metrics（不携带第二套渲染器）", () => {
  const files = readdirSync(join(PROFILE, "render")).sort();
  assert.deepEqual(files, ["font-metrics.js"], `render/ 只应保留折行尺子，实际：${files.join(", ")}`);
});
