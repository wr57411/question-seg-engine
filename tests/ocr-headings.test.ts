// tests/ocr-headings.test.ts
//
// 2026-12-16：答案册章标题印成装饰字体横幅时，OXR 只返回 image 块（无文字）⇒
// 引擎读不到 `第N章 …` ⇒ 该章之后沿用上一章章号 ⇒ 配对按章门控全灭。
// 整页 OCR 全文（ocr-page-fill.json）读到了多数章标题，但既有注入只补题号行。
// 本测试锁 `injectOcrChapterHeadings` 的判据与几何：
//   1. 页首 1–2 行里的章标题行、且文档没有该章号 ⇒ 注入；
//   2. 已有该章号（含汉字章号）/ 同页已有同文块 ⇒ 跳过；
//   3. 非页首行 / 过长行 ⇒ 不认；
//   4. 位置沿用同文档已有章标题块几何中位数（跨栏、排在正文前）；
//   5. OCR 文件坏掉 → 返回 errors（不静默）。

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { injectOcrChapterHeadings, type HeadingDocLike } from "../scripts/lib/ocr-headings.js";
import { matchFirstLine } from "../src/patterns.js";

function writeOcr(dir: string, pages: { page: number; fullText: string }[]): void {
  writeFileSync(join(dir, "ocr-page-fill.json"), JSON.stringify({ pages }), "utf8");
}

test("页首 OCR 读到的章标题补入（文档缺该章号）：跨栏 bbox、fromOcr 标记、排正文前", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-heading-"));
  try {
    const doc: HeadingDocLike = {
      pages: [
        {
          index: 1,
          width: 596,
          height: 1724,
          blocks: [
            // 已有章标题（第1章）：作为本书几何参照
            { kind: "text", bbox: [180, 94, 392, 120], text: "第 1 章 直线运动", firstLine: "第 1 章 直线运动", lineCount: 1 },
            { kind: "text", bbox: [46, 171, 568, 190], text: "1. A 考查点", firstLine: "1. A 考查点", lineCount: 1 },
          ],
        },
        {
          index: 2,
          width: 596,
          height: 1724,
          blocks: [
            { kind: "image", bbox: [126, 68, 469, 212] }, // 章标题横幅（无文字）
            { kind: "text", bbox: [46, 224, 568, 244], text: "1. B 考查点", firstLine: "1. B 考查点", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 2, fullText: "第2章 相互作用\n第1节 重力 弹力\n1. B 考查点·受力分析" }]);
    const r = injectOcrChapterHeadings(doc, dir, matchFirstLine);
    assert.equal(r.errors.length, 0);
    assert.equal(r.injected, 1);
    assert.deepEqual(r.items, [{ page: 2, chapter: "2", text: "第2章 相互作用" }]);
    const added = doc.pages[1]!.blocks.at(-1)!;
    assert.equal(added.kind, "text");
    assert.equal(added.text, "第2章 相互作用");
    assert.equal(added.fromOcr, true);
    // 几何 = 同文档已有章标题的中位数（[180,94,392,120]）
    assert.deepEqual(added.bbox, [180, 94, 392, 120]);
    // 跨栏：x0 ≤ 栏间、x1 ≥ 栏间（两栏页上是横幅，阅读顺序在正文前）
    assert.ok(added.bbox[0] <= 298 && added.bbox[2] >= 298);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("文档已有该章号（汉字章号）⇒ 不重复注入；同页已有同文块 ⇒ 跳过", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-heading-"));
  try {
    const doc: HeadingDocLike = {
      pages: [
        {
          index: 1,
          width: 596,
          height: 852,
          blocks: [
            { kind: "text", bbox: [187, 83, 377, 97], text: "第一章 质点的直线运动", firstLine: "第一章 质点的直线运动", lineCount: 1 },
          ],
        },
        {
          index: 2,
          width: 596,
          height: 852,
          blocks: [{ kind: "text", bbox: [100, 83, 400, 97], text: "第二章 相互作用", firstLine: "第二章 相互作用", lineCount: 1 }],
        },
      ],
    };
    // p1 的全文章标题与 layout 章号重复（1）；p2 同页已有同文块
    writeOcr(dir, [
      { page: 1, fullText: "第一章 质点的直线运动\n第1节 运动的描述" },
      { page: 2, fullText: "第二章 相互作用\n第1节 重力 弹力" },
    ]);
    const r = injectOcrChapterHeadings(doc, dir, matchFirstLine);
    assert.equal(r.injected, 0);
    assert.equal(r.skipped, 2);
    assert.equal(doc.pages[0]!.blocks.length, 1);
    assert.equal(doc.pages[1]!.blocks.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("只认页首 1–2 行与短行：正文里的同形句/过长行不认", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-heading-"));
  try {
    const doc: HeadingDocLike = {
      pages: [
        { index: 1, width: 596, height: 852, blocks: [{ kind: "text", bbox: [40, 60, 560, 80], text: "正文", firstLine: "正文", lineCount: 1 }] },
      ],
    };
    writeOcr(dir, [
      {
        page: 1,
        fullText: [
          "【解析】由题意可知，", // 第1行不是章标题
          "第1节 运动", // 第2行是节标题（section 不是 chapter）
          "第2章 相互作用", // 第3行：超出页首 2 行窗口
          "第3章 运动和力的关系以及带电粒子在复合场中运动的综合分析专题突破训练", // 过长
        ].join("\n"),
      },
    ]);
    const r = injectOcrChapterHeadings(doc, dir, matchFirstLine);
    assert.equal(r.injected, 0);
    assert.equal(doc.pages[0]!.blocks.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ocr-page-fill.json 缺失 ⇒ 零注入且不报错；结构坏/读不动 ⇒ 记入 errors（不静默）", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-heading-"));
  try {
    const doc: HeadingDocLike = { pages: [{ index: 1, width: 596, height: 842, blocks: [] }] };
    const none = injectOcrChapterHeadings(doc, dir, matchFirstLine);
    assert.equal(none.injected, 0);
    assert.equal(none.errors.length, 0);

    writeFileSync(join(dir, "ocr-page-fill.json"), JSON.stringify({ pages: { page: 1 } }), "utf8");
    const bad = injectOcrChapterHeadings(doc, dir, matchFirstLine);
    assert.equal(bad.injected, 0);
    assert.match(bad.errors.join("；"), /pages 不是数组/);

    writeFileSync(join(dir, "ocr-page-fill.json"), "{not json", "utf8");
    const broken = injectOcrChapterHeadings(doc, dir, matchFirstLine);
    assert.equal(broken.injected, 0);
    assert.match(broken.errors.join("；"), /读不动/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
