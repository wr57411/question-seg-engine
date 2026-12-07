import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { segmentFromLayout } from "../../../profiles/oxr-nomineru-v1/src/index.js";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * 黄金对照（数据依赖版）。
 *
 * ⚠️ **输入来自 `data/out/`（gitignored 快照，`tasks/lessons.md` L7）**：
 * 缺文件时**显式 skip 并说明**，不当成红 —— 但也不假装通过。
 * 自包含的那部分判据在 `recovered-questions.test.ts`（合成 layout，不读 data/）。
 */
const CASES = [
  {
    doc: "物理_教材基础练万有引力-OXR",
    expect: 30,
    /** 这两道在 main 上会被整题丢弃（无印刷题号）；本包必须能找回 */
    mustHave: [/牛顿/, /嫦娥六号/],
  },
  { doc: "23必刷题 2相互作用-OXR", expect: 83, mustHave: [] as RegExp[] },
  { doc: "教材基础练 磁场-OXR", expect: 34, mustHave: [] as RegExp[] },
];

for (const c of CASES) {
  test(`黄金对照：${c.doc} 切出 ${c.expect} 题`, (t) => {
    const layoutPath = join(ROOT, "data", "out", c.doc, "layout.json");
    if (!existsSync(layoutPath)) {
      t.skip(`缺少 ${layoutPath}（data/ 不入库，请先跑 npm run daily -- <pdf>）`);
      return;
    }
    const layout = JSON.parse(readFileSync(layoutPath, "utf8")) as unknown;
    const result = segmentFromLayout(layout, c.doc);
    assert.equal(result.questions.length, c.expect);
    const stems = result.questions.map((q) => q.stem ?? "");
    for (const re of c.mustHave) {
      assert.ok(stems.some((s) => re.test(s)), `必须包含匹配 ${re} 的题目`);
    }
  });
}
