import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const mainSrc = readFileSync(join(ROOT, "stages", "reconstruct.js"), "utf8");
const profileRenderDir = join(ROOT, "profiles", "oxr-nomineru-v1", "render");

/**
 * 渲染归属（用户 2026-12-07 定案 B）：
 * **profile 只冻结「数据生产 + 切分」，渲染一律走主链 `renderPaper`。**
 *
 * 理由：主链渲染层本身不含 V3 行框，且比基准版本多了压图绕排 / 选项列还原 / 重复块去重三项；
 * 把渲染退回基准版只会丢掉这些改进。所以 profile 不提供渲染实现、主链也不按 profile 分派。
 */
test("渲染单一来源：主链 renderPaper 不 import 也不分派 profile 渲染器", () => {
  assert.equal(/profiles\/oxr-nomineru-v1\/render\/reconstruct/.test(mainSrc), false, "不得 import profile 渲染器");
  assert.equal(/profile\s*===\s*["']oxr-nomineru-v1["']/.test(mainSrc), false, "不得按 profile 分派渲染");
  assert.equal(mainSrc.match(/export function renderPaper/g)?.length, 1, "只允许一个 renderPaper 导出");
});

test("渲染单一来源：final/ 与 stages/ 不自建 renderPaper", () => {
  for (const rel of ["final/final.js", "stages/stages.js"]) {
    const body = readFileSync(join(ROOT, rel), "utf8");
    assert.equal(/function\s+renderPaper\s*\(/.test(body), false, `${rel} 不得自定义 renderPaper`);
  }
});

/**
 * 折行与渲染必须同一把尺子（项目既有红线）：转换器用 `render/font-metrics.js` 折行，
 * 渲染用 `stages/font-metrics.js` 度量。两者必须逐字节相同，否则同一段文字的折行宽度
 * 与放置宽度会不一致（历史上表现为文字冲出栏宽 / 压到纸边）。
 */
test("折行尺子同源：profile 的 font-metrics 与主链逐字节相同", () => {
  const profileBody = readFileSync(join(profileRenderDir, "font-metrics.js"), "utf8");
  const mainBody = readFileSync(join(ROOT, "stages", "font-metrics.js"), "utf8");
  // 冻结副本首行为 // @ts-nocheck 说明块（2 行注释），比较时去掉
  const lines = profileBody.split("\n");
  const stripped = lines.slice(lines.findIndex((l) => !l.startsWith("//"))).join("\n");
  assert.equal(
    createHash("sha256").update(stripped).digest("hex"),
    createHash("sha256").update(mainBody).digest("hex"),
    "profile 折行尺子必须与主链 font-metrics 一致",
  );
});
