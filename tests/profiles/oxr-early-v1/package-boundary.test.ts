import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PROFILE = join(ROOT, "profiles", "oxr-early-v1");

test("profile 包边界：cfbce09 早期闭包就位，且不混入 NoMinerU 后期能力", () => {
  assert.ok(existsSync(PROFILE), "profiles/oxr-early-v1 应存在");
  assert.ok(statSync(PROFILE).isDirectory());
  for (const entry of ["src", "scripts", "render"]) {
    assert.ok(existsSync(join(PROFILE, entry)), `${entry}/ 应存在`);
  }
  assert.ok(existsSync(join(PROFILE, "src", "index.ts")), "早期引擎入口应存在");
  assert.ok(existsSync(join(PROFILE, "scripts", "oxr-convert.ts")), "早期 OXR 转换应存在");
  assert.ok(existsSync(join(PROFILE, "scripts", "export-stages.ts")), "早期导出器应存在");
  assert.ok(existsSync(join(PROFILE, "render", "reconstruct.js")), "早期渲染策略应存在");

  const forbidden = [
    "table-v3-full.ts",
    "table-v3-sample.ts",
    "v3-line-boxes.ts",
    "band-mask.ts",
    "oxr-title-guard.ts",
    "feedback-collect.ts",
    "feedback-write-guards.ts",
  ];
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
  const files = walk(PROFILE).map((p) => p.split("/").slice(-1)[0]!);
  for (const name of forbidden) {
    assert.equal(files.includes(name), false, `不得混入 ${name}`);
  }
});
