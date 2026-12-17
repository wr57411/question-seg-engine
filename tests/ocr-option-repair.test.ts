// tests/ocr-option-repair.test.ts
// 选择题缺失选项自动补回（scripts/lib/ocr-option-repair.ts）：反馈 fb-20261217T041926-o6hu。
// 锁：候选 raw 行分组并集几何补回；fullText 唯一未覆盖行兜底；找不到同题选项块时宁可跳过（不误配别题）。
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { repairMissingChoiceOptions, type RepairDocLike, type RepairResultLike } from "../scripts/lib/ocr-option-repair.js";

function withDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "ocr-opt-repair-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const makePage = () => ({
  index: 0,
  width: 596,
  height: 842,
  blocks: [
    { kind: "text", bbox: [309, 229, 554, 242], text: "5.[山东临沭一中2022摸底](多选)如图所示,在" },
    { kind: "text", bbox: [319, 382, 500, 394], text: "B. 小球自由下落，管固定不动，小球" },
    { kind: "text", bbox: [319, 456, 500, 468], text: "C. 小球自由下落，管固定不动，小球" },
    { kind: "text", bbox: [319, 508, 555, 521], text: "D. 两者均无初速度释放，但小球提前 $\\Delta t$ 时间" },
    { kind: "text", bbox: [310, 577, 555, 590], text: "6.[重庆开州中学2022月考]自高为h的塔顶自" },
  ],
});

const q5 = {
  id: "doc:p0:q43",
  type: "choice",
  options: [
    { key: "B", text: "小球自由下落，管固定不动，小球" },
    { key: "C", text: "小球自由下落，管固定不动，小球" },
    { key: "D", text: "两者均无初速度释放，但小球提前 $\\Delta t$ 时间" },
  ],
};

test("候选组补回缺失选项 A：同 raw 碎片并集 bbox，注入块带 ocrRepair 且内容正确", () => {
  withDir((dir) => {
    writeFileSync(
      join(dir, "ocr-page-fill.json"),
      JSON.stringify({
        pages: [
          {
            page: 0,
            fullText: "",
            items: [
              // 真缺项 A：两片同 raw，应并集为整行块
              { bbox: [324, 346, 551, 357], text: "A. 两者均无初速度且同时释放,小球在空中能", raw: "A. 两者均无初速度且同时释放,小球在空中能穿过管", accepted: true },
              { bbox: [338, 365, 371, 369], text: "穿过管", raw: "A. 两者均无初速度且同时释放,小球在空中能穿过管", accepted: true },
              // 假阳性碎片（raw 已在 p6/stem 覆盖或过短）：不得参与修复
              { bbox: [325, 666, 366, 668], text: "说法中不", raw: "6.[重庆开州中学2022月考]自高为h的塔顶自", accepted: true },
            ],
          },
        ],
      }),
      "utf8",
    );
    const doc: RepairDocLike = { pages: [makePage()] };
    const result: RepairResultLike = { questions: [q5] };
    const rep = repairMissingChoiceOptions(doc, dir, result);
    assert.equal(rep.repaired, 1);
    assert.equal(rep.items[0]?.key, "A");
    assert.equal(rep.items[0]?.source, "candidate");
    assert.deepEqual(rep.items[0]?.bbox, [324, 346, 551, 369]);
    const injected = doc.pages[0]!.blocks.find((b) => b.ocrRepair);
    assert.ok(injected, "注入选项块");
    assert.equal(injected!.text, "A. 两者均无初速度且同时释放,小球在空中能穿过管");
    assert.equal(injected!.fromOcr, true);
  });
});

test("fullText 兜底：唯一未覆盖的 D 行放在 C 下方（相邻选项块几何）", () => {
  withDir((dir) => {
    const page = {
      index: 0,
      width: 596,
      height: 842,
      blocks: [
        { kind: "text", bbox: [40, 100, 280, 112], text: "5.题干" },
        { kind: "text", bbox: [45, 120, 280, 132], text: "A. 甲选项" },
        { kind: "text", bbox: [45, 140, 280, 152], text: "B. 乙选项" },
        { kind: "text", bbox: [45, 160, 280, 172], text: "C. 丙选项" },
      ],
    };
    writeFileSync(
      join(dir, "ocr-page-fill.json"),
      JSON.stringify({ pages: [{ page: 0, fullText: "5.题干\nA. 甲选项\nB. 乙选项\nC. 丙选项\nD. 丁选项", items: [] }] }),
      "utf8",
    );
    const doc: RepairDocLike = { pages: [page] };
    const rep = repairMissingChoiceOptions(doc, dir, {
      questions: [
        {
          id: "doc:p0:q1",
          type: "choice",
          options: [
            { key: "A", text: "甲选项" },
            { key: "B", text: "乙选项" },
            { key: "C", text: "丙选项" },
          ],
        },
      ],
    });
    assert.equal(rep.repaired, 1);
    assert.equal(rep.items[0]?.source, "fulltext");
    assert.equal(rep.items[0]?.key, "D");
    assert.equal(rep.items[0]?.text, "D. 丁选项");
    const injected = doc.pages[0]!.blocks.find((b) => b.ocrRepair);
    assert.deepEqual(injected?.bbox, [45, 173, 280, 185], "放在 C 下方同栏位置");
  });
});

test("不误配别题：同页找不到该题现有选项块时宁可跳过，不把别题选项当兄弟几何", () => {
  withDir((dir) => {
    const page = makePage();
    writeFileSync(
      join(dir, "ocr-page-fill.json"),
      JSON.stringify({ pages: [{ page: 0, fullText: "A. 若甲车在乙车前方且 $ S_{0}=S_{1} $，两车相遇2次", items: [] }] }),
      "utf8",
    );
    const doc: RepairDocLike = { pages: [page] };
    // 题目选项文本与页上的 B/C/D 块都不吻合（模拟选项在下一页的跨页题）
    const rep = repairMissingChoiceOptions(doc, dir, {
      questions: [
        {
          id: "doc:p0:q6",
          type: "choice",
          options: [
            { key: "B", text: "不匹配的选项B文本" },
            { key: "C", text: "不匹配的选项C文本" },
            { key: "D", text: "不匹配的选项D文本" },
          ],
        },
      ],
    });
    assert.equal(rep.repaired, 0);
    assert.equal(rep.skipped, 1);
    assert.equal(doc.pages[0]!.blocks.some((b) => b.ocrRepair), false);
  });
});

test("fullText 兜底守门：同页别题的 D 行（行序在本题选项之前）不得拿来补；三选项原题保持不动", () => {
  withDir((dir) => {
    const page = {
      index: 0,
      width: 596,
      height: 842,
      blocks: [
        // 前一题 q2 的 A-D 行（D 是 OCR 全文里唯一"未覆盖"的 D 行，实际属于 q2）
        { kind: "text", bbox: [45, 60, 280, 72], text: "2.题干" },
        { kind: "text", bbox: [45, 80, 280, 92], text: "A. 甲的选项" },
        { kind: "text", bbox: [45, 100, 280, 112], text: "B. 乙的选项" },
        { kind: "text", bbox: [45, 120, 280, 132], text: "C. 丙的选项" },
        // q5 只有 A/B/C 三个选项（原书就是这样）
        { kind: "text", bbox: [300, 200, 540, 212], text: "5.题干" },
        { kind: "text", bbox: [305, 220, 540, 232], text: "A. 小铁块末速度" },
        { kind: "text", bbox: [305, 240, 540, 252], text: "B. 长木板长度" },
        { kind: "text", bbox: [305, 260, 540, 272], text: "C. 产生的热量" },
      ],
    };
    writeFileSync(
      join(dir, "ocr-page-fill.json"),
      JSON.stringify({
        pages: [
          {
            page: 0,
            fullText: [
              "2.题干",
              "A. 甲的选项",
              "B. 乙的选项",
              "C. 丙的选项",
              "D. 丙的补充选项",
              "5.题干",
              "A. 小铁块末速度",
              "B. 长木板长度",
              "C. 产生的热量",
            ].join("\n"),
            items: [],
          },
        ],
      }),
      "utf8",
    );
    const doc: RepairDocLike = { pages: [page] };
    const rep = repairMissingChoiceOptions(doc, dir, {
      questions: [
        {
          id: "doc:p0:q5",
          type: "choice",
          options: [
            { key: "A", text: "小铁块末速度" },
            { key: "B", text: "长木板长度" },
            { key: "C", text: "产生的热量" },
          ],
        },
      ],
    });
    assert.equal(rep.repaired, 0, "行序在本题选项之前十几行的 D 行不得被当成 q5 的 D");
    assert.equal(doc.pages[0]!.blocks.some((b) => b.ocrRepair), false);
  });
});
