// tests/ocr-injection-guards.test.ts
//
// 2026-12-15 用户要求：解决题册上游「一题被拆成多段 / 缺题」的两类 OCR 缺陷。
// 本测试锁两条守卫：
//   1. OCR 补行 item 的 title 片段必须是完整 OCR 行（`raw`）的行首前缀（行首碎片守卫）
//      —— `text="1. $ \mathrm{EW} $ [河北20"` 实为 raw `11. $ \mathrm{EW} $ …` 的截图片段，
//      不是 `1.` 题号，不得注入；
//   2. 独占一行的裸题号 `N.` 只在序号衔接（=上一题+1）或节首（expectedNext=null）时成立
//      —— 答案册 #16 末尾「2 或 5.」的 `5.` 不得切出新题；光学卷独占一行题号仍放行。

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { injectOcrQuestionLines } from "../scripts/export-stages.js";
import { matchFirstLine } from "../src/patterns.js";
import type { ParsedDocument } from "../src/types.js";

test("行首碎片守卫：OCR 片段不是 raw 行首（11. 被截成 1. / (1) 丢括号）时不注入题号行", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-linehead-"));
  try {
    const doc: ParsedDocument = { docId: "linehead", pages: [{ index: 1, width: 596, height: 842, blocks: [] }] };
    writeFileSync(
      join(dir, "ocr-page-fill.json"),
      JSON.stringify({
        pages: [
          {
            page: 1,
            items: [
              // 片段：raw 是 11.，text 是从行中截出的 `1.`（不是行首）
              { bbox: [10, 40, 300, 50], text: "1. $ \\mathrm{EW} $ [河北20", raw: "11. $ \\mathrm{EW} $ [河北2025·14,14分]如图,一长为" },
              // 片段：raw `(1) a …`，text 丢开括号成 `1) a …`
              { bbox: [10, 60, 300, 70], text: "1) a 运动到最高点的时间 t；", raw: "(1) a 运动到最高点的时间 t；" },
              // 完整行首（行首前缀）：可注入
              { bbox: [10, 80, 300, 90], text: "6.[山东烟台2022一模]如图", raw: "6.[山东烟台2022一模]如图所示电路中,理想变压器原线圈两" },
            ],
          },
        ],
      }),
      "utf8",
    );
    const r = injectOcrQuestionLines(doc, dir);
    assert.equal(r.injected, 1, "只有行首前缀的完整行可注入");
    const texts = doc.pages[0]!.blocks.map((b) => (b as { text: string }).text);
    assert.equal(texts.length, 1);
    assert.match(texts[0]!, /^6\.\[山东烟台/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("裸题号守卫：独占一行的 `5.` 在 #16 之后（期望 17）不是题号；序号衔接/节首/带正文仍成立", () => {
  const after16 = matchFirstLine("5.", 17);
  assert.equal(after16.kind, "other", "#16 末尾「或 5.」不得切出假 #5");
  assert.equal(matchFirstLine("3.", 3).kind, "question_no", "光学卷题号独占一行且序号衔接 → 仍认");
  assert.equal(matchFirstLine("5.", null).kind, "question_no", "节首/首题无参照 → 仍认（光学卷 #1）");
  assert.equal(matchFirstLine("1. [河北石家庄二中 2025 期末] 如图", 17).kind, "question_no", "带正文的题号行不受守卫影响");
});
