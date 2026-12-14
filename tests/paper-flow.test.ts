// tests/paper-flow.test.ts — A4 流式纸面纯逻辑：块序列 → 双栏分页 → 续栏。
/**
 * 红先行（evidence-first-dev 路径 A）：实现前本文件须红，红因只能是模块缺失。
 * 契约来自 2026-12-14 用户确认的 UI 方案：
 * - A4 596×842pt、页边距 45/42、栏宽 245、栏距 16、题距 10、栏内高 758pt；
 * - 来源信息不进纸面（由 picked.js 放纸外清单）；
 * - 单栏装不下的题在**块边界**续到下一栏，标「（续）」，绝不切断一行文字。
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  A4,
  columnHeightPt,
  flowBlocks,
  paginate,
  type FlowBlock,
} from "../picked/paper-flow.js";

/** 造题：每个块带估算高度（pt）。 */
function q(id: string, heights: number[]): FlowBlock[] {
  return heights.map((h, i) => ({ kind: "text", text: `${id}-b${i}`, heightPt: h }));
}

test("A4 常量与栏容量", () => {
  assert.equal(A4.widthPt, 596);
  assert.equal(A4.heightPt, 842);
  assert.equal(A4.marginX, 45);
  assert.equal(A4.marginY, 42);
  assert.equal(A4.columnWidth, 245);
  assert.equal(A4.columnGap, 16);
  assert.equal(columnHeightPt(), 758);
});

test("分页：短题按序填入左栏→右栏，禁止单题跨栏", () => {
  const items = [
    { questionId: "q1", blocks: q("q1", [40, 40]) },
    { questionId: "q2", blocks: q("q2", [60]) },
    { questionId: "q3", blocks: q("q3", [50]) },
  ];
  const result = paginate(items);
  assert.equal(result.pages.length, 1);
  const page = result.pages[0];
  assert.ok(page);
  assert.equal(page.left.length + page.right.length, 3, "三题都在本页");
  assert.deepEqual(
    [...page.left, ...page.right].map((s) => s.questionId),
    ["q1", "q2", "q3"],
    "阅读顺序 = 左栏自上而下 → 右栏自上而下",
  );
  assert.deepEqual(page.left[0]?.blocks.map((b) => b.text), ["q1-b0", "q1-b1"], "块按序不丢");
});

test("长题在块边界续栏：续段标记，整行不切", () => {
  // 单题 9 块 × 120pt = 1080pt > 单栏 758pt；应在块边界切成两段
  const items = [{ questionId: "big", blocks: q("big", Array(9).fill(120)) }];
  const result = paginate(items);
  const segments = result.pages.flatMap((p) => [...p.left, ...p.right]);
  assert.ok(segments.length >= 2, `应至少两段，实际 ${segments.length}`);
  assert.ok(segments[0]?.continuedFrom === undefined, "首段无续标记");
  assert.ok(segments.slice(1).every((s) => s.continuedFrom !== undefined), "后续段标（续）");
  assert.deepEqual(
    segments.flatMap((s) => s.blocks.map((b) => b.text)),
    Array.from({ length: 9 }, (_, i) => `big-b${i}`),
    "块完整不丢不重",
  );
  for (const s of segments) {
    assert.ok(s.blocks.length > 0, "每段至少一个完整块");
    assert.ok(s.heightPt <= columnHeightPt(), "每段高度不超栏");
  }
});

test("分页：多页时页码连续、题号连续（题号由层外分配，这里只验段序）", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ questionId: `q${i}`, blocks: q(`q${i}`, [200]) }));
  const result = paginate(items);
  assert.ok(result.pages.length >= 2, "20×200pt 必超一页");
  const ids = result.pages.flatMap((p) => [...p.left, ...p.right].map((s) => s.questionId));
  assert.deepEqual(ids, items.map((x) => x.questionId), "顺序不乱");
  result.pages.forEach((p, i) => assert.ok(p.pageNo === i + 1, `页码 ${i + 1}`));
});

test("分页：同题多专题归属时用全局组卷序，不重复编号", () => {
  // 题池层会合并同题多专题；进入纸面前顺序已按全局组卷序排好，
  // 本用例锁住「一题一段」，杜绝同题在两段各占一个题号。
  const items = Array.from({ length: 3 }, (_, i) => ({ questionId: `q${i}`, blocks: q(`q${i}`, [40]) }));
  const result = paginate(items);
  const ids = result.pages.flatMap((p) => [...p.left, ...p.right].map((s) => s.questionId));
  assert.equal(new Set(ids).size, ids.length, "每题只出现一次，题号才能唯一");
  assert.deepEqual(ids, ["q0", "q1", "q2"]);
});

test("坏数据不崩：空输入、零高块、缺字段", () => {
  // 空输入给一张空白 A4（纸面总有一张），不是 undefined / 崩
  const empty = paginate([]);
  assert.equal(empty.pages.length, 1);
  assert.deepEqual(empty.pages[0]?.left, []);
  assert.deepEqual(empty.pages[0]?.right, []);
  const zero = paginate([{ questionId: "z", blocks: q("z", [0, 0]) }]);
  assert.equal(zero.pages.length, 1);
  const weird = paginate([{ questionId: "w", blocks: [{ kind: "text", heightPt: 0 }] }]);
  assert.equal(weird.pages.length, 1);
});

test("flowBlocks：页内块下标 → 块对象，保留 kind/img/html 与来源", () => {
  const snap = {
    pages: [
      {
        index: 0,
        width: 596,
        blocks: [
          { i: 0, kind: "text", text: "1. 题干", bbox: [40, 10, 280, 24] },
          { i: 1, kind: "image", img: "a.png", bbox: [50, 30, 150, 90] },
          { i: 2, kind: "text", text: "2. 下一题", bbox: [300, 10, 540, 24] },
        ],
        questions: [{ id: "doc:p0:q0", number: "1", blocks: [0, 1] }],
      },
    ],
  };
  const blocks = flowBlocks(snap, "doc:p0:q0");
  assert.equal(blocks.length, 2, "只取本题块，不混入邻题");
  assert.equal(blocks[0]?.kind, "text");
  assert.equal(blocks[0]?.text, "题干", "首块剥原题号，避免与卷面新题号双重编号");
  assert.equal(blocks[1]?.kind, "image");
  assert.equal(blocks[1]?.img, "a.png");
  // bbox 100×60pt，栏宽 245pt 内不放大 ⇒ 60pt×1.4(图注/留白余量)+14.7pt 行高 = 98.7
  assert.ok(Math.abs((blocks[1]?.heightPt ?? 0) - 98.7) < 0.01, "图高按 bbox 比例换算到栏宽内并留余量");
  assert.deepEqual(flowBlocks(snap, "不存在"), []);
});

test("flowBlocks：只剥首块题号，续行题号不动；多题各剥各的", () => {
  const snap = {
    pages: [{
      index: 0, width: 596,
      blocks: [
        { i: 0, kind: "text", text: "3.[江苏 2025]如图", bbox: [40, 10, 280, 24] },
        { i: 1, kind: "text", text: "4. 这是另一题首行", bbox: [40, 30, 280, 44] },
      ],
      questions: [
        { id: "d:p0:q0", number: "3", blocks: [0] },
        { id: "d:p0:q1", number: "4", blocks: [1] },
      ],
    }],
  };
  assert.equal(flowBlocks(snap, "d:p0:q0")[0]?.text, "[江苏 2025]如图");
  assert.equal(flowBlocks(snap, "d:p0:q1")[0]?.text, "这是另一题首行");
});
