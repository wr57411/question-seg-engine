// tests/paper-flow.test.ts — A4 保真拼版分页纯逻辑：片段图幅按估高排进双栏。
// 2026-12-14 内部保真拍板后，块级流式分页（flowBlocks/paginate）已废弃删除；
// 片段分页补正（问题 B）：paginateQuestions 按片段条目分页，同 questionId 可重复
// 出现多段、各段独立进栏，左栏→右栏→下一页，页码连续。段内保真由 picked.js 保证。
import assert from "node:assert/strict";
import { test } from "node:test";

import { A4, paginateQuestions, QUESTION_GAP_PT } from "../picked/paper-flow.js";

test("A4 常量", () => {
  assert.equal(A4.widthPt, 596);
  assert.equal(A4.heightPt, 842);
  assert.equal(A4.marginX, 45);
  assert.equal(A4.marginY, 42);
  assert.ok(QUESTION_GAP_PT > 0);
});

test("短题按序填左栏→右栏，顺序不乱、不丢", () => {
  const items = [
    { questionId: "q1", heightPt: 80 },
    { questionId: "q2", heightPt: 60 },
    { questionId: "q3", heightPt: 50 },
  ];
  const r = paginateQuestions(items, 758);
  assert.equal(r.pages.length, 1);
  assert.deepEqual([...r.pages[0]!.left, ...r.pages[0]!.right], ["q1", "q2", "q3"]);
});

test("段不可拆：当前栏剩余不足该段时整段移下一栏（段内不切块）", () => {
  // cap=200：左栏放 q1(120)+gap10+q2(60)=190，再放 q3(60) 超 → q3 进右栏（不拆 q3 本段）
  const r = paginateQuestions(
    [
      { questionId: "q1", heightPt: 120 },
      { questionId: "q2", heightPt: 60 },
      { questionId: "q3", heightPt: 60 },
    ],
    200,
  );
  assert.deepEqual(r.pages[0]!.left, ["q1", "q2"]);
  assert.deepEqual(r.pages[0]!.right, ["q3"], "q3 本段在右栏，不被切成两半");
});

test("片段分页：同 questionId 两段可分落连续栏位、段序保持、无丢失（问题 B 回归）", () => {
  // 跨页题 X 两段高 100/190：栏容量 300。前面塞 Y(170) 使左栏只剩 ~120——
  // 整题口径 (100+190=290) 放不进剩余、会被整体推走；片段口径第一段进左栏填空，
  // 第二段进右栏，顺序连续、不吞内容。
  const r = paginateQuestions(
    [
      { questionId: "Y", heightPt: 170 },
      { questionId: "X", heightPt: 100 },
      { questionId: "X", heightPt: 190 },
      { questionId: "Z", heightPt: 50 },
    ],
    300,
  );
  const flat = r.pages.flatMap((p) => [...p.left, ...p.right]);
  assert.deepEqual(flat, ["Y", "X", "X", "Z"], "重复 id 按段出现、顺序不乱不多不少");
  assert.ok(r.pages[0]!.left.includes("X"), "X 第一段填入左栏剩余空间，不被整题口径推走");
  assert.ok(r.pages[0]!.right.includes("X"), "X 第二段落下一栏（右栏）");
  assert.ok(r.pages[0]!.left.indexOf("X") > r.pages[0]!.left.indexOf("Y"), "段序：Y 先、X 段一后");
});

test("右栏满翻页、页码连续、题序全局连续", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ questionId: `q${i}`, heightPt: 200 }));
  const r = paginateQuestions(items, 758);
  assert.ok(r.pages.length >= 2, "20×200pt 必超一页");
  assert.deepEqual(
    r.pages.flatMap((p) => [...p.left, ...p.right]),
    items.map((x) => x.questionId),
  );
  r.pages.forEach((p, i) => assert.equal(p.pageNo, i + 1));
});

test("单题超整栏容量时独占一栏不拆（下一题进下一栏）", () => {
  const r = paginateQuestions(
    [
      { questionId: "big", heightPt: 500 },
      { questionId: "next", heightPt: 50 },
    ],
    200,
  );
  const ids = r.pages.flatMap((p) => [...p.left, ...p.right]);
  assert.deepEqual(ids, ["big", "next"]);
  assert.ok(r.pages.length >= 2 || r.pages[0]!.right.includes("next"));
});

test("边距越大单栏容量越小、每页能放的题越少（marginY 回归）", () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ questionId: `q${i}`, heightPt: 100 }));
  const small = paginateQuestions(items, 842 - 2 * 20 - 24);
  const large = paginateQuestions(items, 842 - 2 * 80 - 24);
  assert.ok(large.pages.length >= small.pages.length, "大边距页数不少于小边距");
});

test("坏数据不崩：空输入给一张空页，零高/缺字段题不丢", () => {
  const empty = paginateQuestions([], 758);
  assert.equal(empty.pages.length, 1);
  assert.deepEqual(empty.pages[0]!.left, []);
  const r = paginateQuestions(
    [
      { questionId: "z", heightPt: 0 },
      { questionId: "w", heightPt: Number.NaN },
    ],
    758,
  );
  assert.deepEqual([...r.pages[0]!.left, ...r.pages[0]!.right], ["z", "w"]);
});
