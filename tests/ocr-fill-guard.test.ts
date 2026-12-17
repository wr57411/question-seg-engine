// tests/ocr-fill-guard.test.ts
// OCR 补行候选守卫（scripts/lib/ocr-fill-guard.ts）：反馈 fb-20261217T041926-o6hu「假阳性」。
// 锁三条：① 证据框被原生块覆盖 >50% 作废；② 文本已在页面块中（含仅标点差异）作废；
// ③ 归一化后 <3 字的碎片作废；真正缺失的行保留。
import assert from "node:assert/strict";
import { test } from "node:test";
import { PageContentIndex, normOcrContent, guardOcrFillPage, type OcrFillCandidate } from "../scripts/lib/ocr-fill-guard.js";

const item = (over: Partial<OcrFillCandidate>): OcrFillCandidate => ({
  bbox: [10, 100, 200, 110],
  win: [2, 97, 208, 113],
  text: "候选文本",
  raw: "候选文本",
  accepted: true,
  ...over,
});

test("normOcrContent：全半角标点/空白/LaTeX 记号不参与内容比较", () => {
  assert.equal(normOcrContent("A. $ x_{0} $，小球  "), "ax0小球");
  assert.equal(normOcrContent("A. x0, 小球"), "ax0小球");
});

test("PageContentIndex：标点差异的已覆盖行命中，真正缺失行不命中", () => {
  const idx = new PageContentIndex(
    "6.[重庆开州中学2022月考]自高为h的塔顶自由落下一物体a,与此同时物体b从塔底以初速度大小$v_{0}$竖直上抛",
  );
  assert.equal(idx.isCovered("由落下一物体a，与此同时物体b从塔底以初速度大小 $ v_{0} $竖直上抛"), true);
  assert.equal(idx.isCovered("A. 两者均无初速度且同时释放,小球在空中能穿过管"), false);
});

test("guardOcrFillPage：覆盖/重复/碎片三类假阳性作废，真缺行保留且幂等", () => {
  const blocks = [
    { kind: "text", bbox: [10, 40, 200, 50] as [number, number, number, number], text: "6.自高为h的塔顶自由落下一物体a,与此同时物体b从塔底以初速度大小$v_0$竖直上抛" },
    { kind: "text", bbox: [10, 100, 200, 110] as [number, number, number, number], text: "原生块" },
  ];
  const items: OcrFillCandidate[] = [
    // ① 几何覆盖
    item({ bbox: [12, 101, 198, 109], text: "任何", raw: "任何" }),
    // ② 整行重复（全半角/标点差异）
    item({ bbox: [10, 52, 200, 62], text: "小差异", raw: "6.自高为h的塔顶自由落下一物体a，与此同时物体b从塔底以初速度大小 $ v_{0} $竖直上抛" }),
    // ③ 过短碎片
    item({ bbox: [10, 70, 30, 72], text: "（）", raw: "（）" }),
    // ④ 真正缺失的选项 A
    item({ bbox: [324, 346, 551, 357], text: "A. 两者均无初速度且同时释放,小球在空中能", raw: "A. 两者均无初速度且同时释放,小球在空中能穿过管" }),
  ];
  const r = guardOcrFillPage(blocks, items);
  assert.equal(r.removedCovered, 1);
  assert.equal(r.removedDuplicate, 1);
  assert.equal(r.removedTiny, 1);
  assert.equal(r.items[0]?.accepted, false);
  assert.match(String(r.items[0]?.reason), /覆盖/);
  assert.equal(r.items[1]?.accepted, false);
  assert.match(String(r.items[1]?.reason), /重复候选/);
  assert.equal(r.items[2]?.accepted, false);
  assert.match(String(r.items[2]?.reason), /过短/);
  assert.equal(r.items[3]?.accepted, true, "真正缺失行保留");
  // 幂等：再跑一次不再改任何东西
  const again = guardOcrFillPage(blocks, r.items);
  assert.equal(again.removedCovered + again.removedDuplicate + again.removedTiny, 0);
  assert.equal(again.items[3]?.accepted, true);
});
