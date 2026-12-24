import { test } from "node:test";
import assert from "node:assert/strict";
import { filterStackedTinyBlocks, findWideOptionLabelGroups } from "../scripts/lib/layout-heuristics.js";
import { splitInlineOptionRow } from "../stages/reconstruct.js";

const txt = (content: string, bbox: number[]) => ({ type: "text", bbox, lines: [{ spans: [{ content }] }] });

test("filterStackedTinyBlocks：≥6 条同 x 微字堆叠整组删除，正常选项行不动", () => {
  const stack = Array.from({ length: 7 }, (_, i) => txt(`姓名${i}`, [100, 100 + i * 1.3, 260, 105 + i * 1.3]));
  const normal = [
    txt("正文正常行", [100, 70, 400, 84]),
    txt("A. 0.4 B. 0.3", [100, 140, 340, 152]),
  ];
  const pdf = [{ page_idx: 0, para_blocks: [...stack, ...normal] }];
  assert.equal(filterStackedTinyBlocks(pdf as never), 7);
  assert.equal(pdf[0]!.para_blocks.length, 2);
});

test("findWideOptionLabelGroups：宽框 A/B/C/D 竖排识别为漏图组", () => {
  const blocks = [
    txt("题干", [300, 280, 560, 292]),
    txt("A", [331, 316, 566, 324]),
    txt("B", [331, 329, 566, 337]),
    txt("C", [331, 342, 566, 350]),
    txt("D", [331, 355, 566, 363]),
  ];
  const gs = findWideOptionLabelGroups([{ page_idx: 0, para_blocks: blocks }] as never);
  assert.equal(gs.length, 1);
  assert.equal(gs[0]!.letters.join(""), "ABCD");
  assert.deepEqual(gs[0]!.blockIndexes, [1, 2, 3, 4]);
});

test("findWideOptionLabelGroups：普通窄标签 A/B/C/D 不误报", () => {
  const blocks = [txt("A", [40, 100, 70, 112]), txt("B", [40, 116, 70, 128]), txt("C", [40, 132, 70, 144]), txt("D", [40, 148, 70, 160])];
  assert.equal(findWideOptionLabelGroups([{ page_idx: 0, para_blocks: blocks }] as never).length, 0);
});

test("splitInlineOptionRow：同行四选项拆 4 段，含公式也保留", () => {
  assert.deepEqual(splitInlineOptionRow("A.0.4 B.0.3 C.0.2 D.0.1"), ["A.0.4", "B.0.3", "C.0.2", "D.0.1"]);
  assert.deepEqual(splitInlineOptionRow("A. 45 s B. 37 s C. 12 s D. 8 s"), ["A. 45 s", "B. 37 s", "C. 12 s", "D. 8 s"]);
  assert.equal(splitInlineOptionRow("行周期约为（）A.84 min B.115 min C.180 min D.206 min"), null);
  assert.equal(splitInlineOptionRow("A. 只有两个 B. 两个以上"), null);
});
