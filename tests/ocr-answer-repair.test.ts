// tests/ocr-answer-repair.test.ts
//
// 2026-12-16（B-112）：答案册题目标题行两类上游缺陷 ——
//   1. 原生块丢了「题号+答案字母」前缀（只剩 `突破点▶…`）⇒ OCR 行补回原块；
//   2. 页尾最后一行标题整行丢失 / 被 OCR 补成截断幽灵块（`10. BD`）⇒ 页尾注入完整标题、删幽灵块。
// 本测试锁判据：只认答案条目形态、已有同号同内容不重复造题、幽灵块前缀比例守卫、页尾规范化。

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { repairOcrAnswerEntries, type AnswerRepairDoc } from "../scripts/lib/ocr-answer-repair.js";

function writeOcr(dir: string, pages: { page: number; fullText: string }[]): void {
  writeFileSync(join(dir, "ocr-page-fill.json"), JSON.stringify({ pages }), "utf8");
}

test("前缀修复：原生块缺「题号+答案字母」时按 OCR 行补回（改原块、不新增块）", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 10,
          width: 596,
          height: 842,
          blocks: [
            { kind: "text", bbox: [46, 300, 560, 320], text: "突破点x-t 图像、平均速度", firstLine: "突破点x-t 图像、平均速度", lineCount: 1 },
            { kind: "text", bbox: [46, 340, 560, 360], text: "【解析】x-t 图像的斜率表示速度", firstLine: "【解析】x-t 图像的斜率表示速度", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 10, fullText: "刷难关\n1. B 突破点 x-t 图像、平均速度\n【解析】x-t 图像的斜率表示速度" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.errors.length, 0);
    assert.equal(r.prefixRepaired, 1);
    assert.equal(r.tailInjected, 0);
    const b = doc.pages[0]!.blocks[0]!;
    assert.equal(b.text, "1. B 突破点x-t 图像、平均速度");
    assert.equal(b.firstLine, "1. B 突破点x-t 图像、平均速度");
    assert.equal(doc.pages[0]!.blocks.length, 2, "不新增块");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("幽灵块：OCR 补行留下 `10. BD` 截断块 ⇒ 删掉并修复原生完整块，避免同题切两道", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 171,
          width: 596,
          height: 842,
          blocks: [
            { kind: "text", bbox: [46, 500, 560, 520], text: "考查点·库仑力作用下的动态平衡问题", firstLine: "考查点·库仑力作用下的动态平衡问题", lineCount: 1 },
            { kind: "text", bbox: [46, 540, 560, 560], text: "【解析】如图所示，分析小球的受力情况", firstLine: "【解析】如图所示，分析小球的受力情况", lineCount: 1 },
            { kind: "text", bbox: [46, 200, 90, 220], text: "10. BD", firstLine: "10. BD", lineCount: 1, fromOcr: true },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 171, fullText: "10. BD 考查点·库仑力作用下的动态平衡问题\n【解析】如图所示，分析小球的受力情况" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.prefixRepaired, 1);
    assert.ok(r.items.some((x) => x.kind === "prefix-replace-ghost"));
    const texts = doc.pages[0]!.blocks.map((b) => b.text);
    assert.ok(!texts.includes("10. BD"), "幽灵块已删除");
    assert.ok(texts.includes("10. BD 考查点·库仑力作用下的动态平衡问题"), "原生块已补全");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("已有同号同内容块 ⇒ 不重复修复；非答案条目行不认", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 0,
          width: 596,
          height: 842,
          blocks: [
            { kind: "text", bbox: [46, 100, 560, 120], text: "2. D 考查点·时间、时刻、参考系、质点", firstLine: "2. D 考查点·时间、时刻、参考系、质点", lineCount: 1 },
            { kind: "text", bbox: [46, 140, 560, 160], text: "考查点·时间、时刻、参考系、质点", firstLine: "考查点·时间、时刻、参考系、质点", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 0, fullText: "2. D 考查点·时间、时刻、参考系、质点\n1. 下列物理量中属于矢量的是" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.prefixRepaired, 0);
    assert.equal(r.tailInjected, 0);
    assert.equal(doc.pages[0]!.blocks[1]!.text, "考查点·时间、时刻、参考系、质点");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("页尾标题行：OCR 最后一行是答案条目 ⇒ 规范化后补到本页最后一个文本块下方", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 1,
          width: 596,
          height: 842,
          blocks: [
            { kind: "text", bbox: [46, 300, 560, 320], text: "3. C 突破点·时间、平均速度、路程的计算", firstLine: "3. C 突破点·时间、平均速度、路程的计算", lineCount: 1 },
            { kind: "text", bbox: [46, 500, 560, 520], text: "，D 错误.", firstLine: "，D 错误.", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 1, fullText: "3. C 突破点·时间、平均速度、路程的计算\n【解析】……\n，D 错误.\n4 B 创新点·位移传感器的测速原理" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.tailInjected, 1);
    const added = doc.pages[0]!.blocks.at(-1)!;
    assert.equal(added.text, "4. B 创新点·位移传感器的测速原理");
    assert.equal(added.firstLine, "4. B 创新点·位移传感器的测速原理");
    assert.equal(added.fromOcr, true);
    assert.ok((added.bbox[1] ?? 0) > 520, "补在最后一个文本块下方");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ocr-page-fill.json 损坏 ⇒ 返回 errors（不静默、不抛异常）", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    writeFileSync(join(dir, "ocr-page-fill.json"), "{bad", "utf8");
    const doc: AnswerRepairDoc = { pages: [{ index: 0, width: 596, height: 842, blocks: [] }] };
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.prefixRepaired, 0);
    assert.equal(r.tailInjected, 0);
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0]!, /读不动/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("结构兜底：OCR 也漏读的标题块按前后题号推断缺号（prev+1，下一题恰为 prev+1 不补）", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 0,
          width: 596,
          height: 842,
          blocks: [
            { kind: "text", bbox: [46, 100, 560, 120], text: "考查点·质点参考系位移", firstLine: "考查点·质点参考系位移", lineCount: 1 },
            { kind: "text", bbox: [46, 140, 560, 160], text: "【解析】甲题解析内容足够长", firstLine: "【解析】甲题解析内容足够长", lineCount: 1 },
            { kind: "text", bbox: [46, 300, 560, 320], text: "突破点·匀变速直线运动规律", firstLine: "突破点·匀变速直线运动规律", lineCount: 1 },
            { kind: "text", bbox: [46, 340, 560, 360], text: "【解析】乙题解析内容足够长", firstLine: "【解析】乙题解析内容足够长", lineCount: 1 },
            { kind: "text", bbox: [46, 500, 560, 520], text: "3. C 考查点·牛顿运动定律应用", firstLine: "3. C 考查点·牛顿运动定律应用", lineCount: 1 },
            { kind: "text", bbox: [46, 540, 560, 560], text: "【解析】丙题解析内容足够长", firstLine: "【解析】丙题解析内容足够长", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 0, fullText: "1. A 考查点·质点参考系位移\n【解析】甲题解析内容足够长\n【解析】乙题解析内容足够长\n3. C 考查点·牛顿运动定律应用" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.prefixRepaired, 2);
    assert.ok(r.items.some((x) => x.kind === "prefix-structural"));
    assert.equal(doc.pages[0]!.blocks[0]!.text, "1. A 考查点·质点参考系位移");
    assert.equal(doc.pages[0]!.blocks[2]!.text, "2. 突破点·匀变速直线运动规律");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("页尾补行不被页眉家具（x≥半页）带偏：补在正文最后一个块下方", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 1,
          width: 596,
          height: 842,
          blocks: [
            { kind: "text", bbox: [367, 11, 500, 32], text: "包学习APP", firstLine: "包学习APP", lineCount: 1 },
            { kind: "text", bbox: [46, 300, 560, 320], text: "3. C 突破点·匀变速直线运动规律", firstLine: "3. C 突破点·匀变速直线运动规律", lineCount: 1 },
            { kind: "text", bbox: [46, 500, 560, 520], text: "，D 错误.", firstLine: "，D 错误.", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 1, fullText: "3. C 突破点·匀变速直线运动规律\n，D 错误.\n4 B 创新点·位移传感器测速原理" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.tailInjected, 1);
    const added = doc.pages[0]!.blocks.at(-1)!;
    assert.ok((added.bbox[1] ?? 0) > 520, "应补在正文末尾（不是页眉下方）");
    assert.equal(added.text, "4. B 创新点·位移传感器测速原理");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("OCR 标题行整行缺失：非标签主题短语 + 同页后面有同号块，仍按内容判重并插到解析块上方", () => {
  const dir = mkdtempSync(join(tmpdir(), "bgx-ocr-answer-"));
  try {
    const doc: AnswerRepairDoc = {
      pages: [
        {
          index: 0,
          width: 330,
          height: 480,
          blocks: [
            { kind: "text", bbox: [30, 120, 300, 140], text: "由于卡通玩具悬停在空中，则玩具受平衡力的作用", firstLine: "由于卡通玩具悬停在空中，则玩具受平衡力的作用", lineCount: 1 },
            { kind: "text", bbox: [30, 200, 300, 220], text: "2. D 动量定理 + 图像思维 设滑块运动到坐标 x 处速度为 v", firstLine: "2. D 动量定理 + 图像思维 设滑块运动到坐标 x 处速度为 v", lineCount: 1 },
          ],
        },
      ],
    };
    writeOcr(dir, [{ page: 0, fullText: "2. D 力的平衡条件 + 流体柱状模型 + 能量守恒定律 + 动量定理\n由于卡通玩具悬停在空中，则玩具受平衡力的作用\n2. D 动量定理 + 图像思维" }]);
    const r = repairOcrAnswerEntries(doc, dir);
    assert.equal(r.titleInjected, 1);
    assert.ok(doc.pages[0]!.blocks.some((b) => b.text === "2. D 力的平衡条件 + 流体柱状模型 + 能量守恒定律 + 动量定理" && b.fromOcr));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
