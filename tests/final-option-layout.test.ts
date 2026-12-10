// tests/final-option-layout.test.ts —— T07：成品页启用 optionLayout（DECISIONS §128 / Spec §9）。
// 成品页是核心产物：paper() 的纸面模式必须传 optionLayout:true（与对比页同一判定 p.optionMiddle，只 honor decision）；
// 手机文本流（flowPaper）不经 renderPaper，不在此列。另锁挑题命中：选项块搬位后按显示 bbox 命中，原位不命中。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { pickQuestionAt } from "../final/pick-hit.js";
import { optionDisplayBboxes } from "../stages/reconstruct.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const finalSrc = readFileSync(join(root, "final/final.js"), "utf8");

test("成品页纸面模式 renderPaper 传 optionLayout:true 且共享同一判定入口", () => {
  const call = finalSrc.match(/renderPaper\(p, \{([\s\S]*?)\n  \}\);/);
  assert.ok(call, "final/final.js 找不到 renderPaper 调用");
  const opts = call[1]!;
  assert.match(opts, /optionLayout:\s*true/, "成品页必须启用选项组列还原");
  assert.match(opts, /§128/, "须注明决策依据 DECISIONS §128");
  // 搬位后命中覆盖：pointerup 须把显示 bbox 传给 pickQuestionAt
  assert.match(finalSrc, /pickQuestionAt\(slot\.p, xPt, yPt, 6, optionDisplayBboxes\(slot\.p\)\)/);
  // 块边框（fb-20261126T022118-4c03）：纸面模式须对真实 .canvas 落 frames class，
  // 且守卫必须是 classList.contains("canvas") —— 文本流 wrap 没有 canvas 语义，不得借这条路误伤。
  assert.match(finalSrc, /rendered\.canvas\.classList\.contains\("canvas"\)/);
  assert.match(finalSrc, /applyFramesToCanvases\(\[rendered\.canvas\], state\.frames\)/);
});

const PAGE = {
  width: 596,
  height: 842,
  index: 0,
  blocks: [
    { bbox: [50, 60, 280, 84], text: "题干" },
    ...(["A", "B", "C", "D"] as const).map((L, k) => ({
      bbox: [50, 100 + k * 20, 228, 108 + k * 20],
      text: `${L}. 选项${k}`,
    })),
  ],
  questions: [{ id: "q1", blocks: [0, 1, 2, 3, 4] }],
  optionMiddle: {
    page: 1,
    groups: [
      { page: 1, groupStart: 1, midX: 139, bbox: [50, 100, 228, 168], ratio: 2.7, rate: 0, hgap: 0, decision: "cols2" },
    ],
  },
};

test("optionDisplayBboxes：cols2 清单给出与 applyOptionLayout 相同的四块显示位置", () => {
  const m = optionDisplayBboxes(PAGE as never);
  assert.equal(m.size, 4);
  const [a, b, c, d] = [m.get(1)!, m.get(2)!, m.get(3)!, m.get(4)!];
  assert.equal(a[1], b[1], "A/B 同行");
  assert.equal(c[1], d[1], "C/D 同行");
  assert.ok(c[1]! > a[1]!, "C/D 在下一行");
  assert.ok(b[0]! > a[0]! && d[0]! > c[0]!, "B/D 在右侧列");
  assert.equal(a[0], c[0], "A/C 同一左列");
});

test("挑题命中按显示位：搬入点命中、新原位命中；未传覆盖时退回原始 bbox", () => {
  const m = optionDisplayBboxes(PAGE as never);
  const ref = m.get(1)!; // A 显示框
  const cx = (ref[0]! + ref[2]!) / 2;
  const cy = (ref[1]! + ref[3]!) / 2;
  assert.equal(pickQuestionAt(PAGE as never, cx, cy, 6, m)?.id, "q1", "显示位命中");
  // B 原位（第二行左端）已搬走：距各显示块 >6pt 应不命中本页该题（宽容容差外）
  const bOrig = PAGE.blocks[2]!.bbox;
  // D 原位右端外侧（x=280,y=164）：D 显示框在 [174,140,296,180] 内含此点 → 会命中；
  // 取显示区右缘以外 +20pt 且在纵区中部、距题干框 >6pt 的空位才应落空
  assert.equal(pickQuestionAt(PAGE as never, bOrig[2]! + 100, (bOrig[1]! + bOrig[3]!) / 2, 6, m), null);
  assert.equal(pickQuestionAt(PAGE as never, cx, cy, 6)?.id, "q1", "无覆盖时原始 bbox 行为不变");
});
