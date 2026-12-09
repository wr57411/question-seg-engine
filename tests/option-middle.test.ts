// tests/option-middle.test.ts
//
// 选项组「中线像素判据」纯逻辑门（SPEC-20261210-OPTION-MIDDLE-INK T01）。
// 判据来自用户反馈 fb-20261125T134859-uf4y：取组中线附近一段像素，
// 空 ⇒ 「左A右B、左C右D」分列；有字 ⇒ 真竖排不动。
//
// 这里只测纯函数：造灰度夹具，不依赖 PDF / pdftoppm / 真实产物。

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyOptionColumns,
  COLS4_RATIO,
  inkRateAtMidline,
  isUniformOptionGroup,
  MIDLINE_BAND_PT,
  MIDLINE_INK_EMPTY,
  type GrayImageLike,
} from "../scripts/option-middle.js";

/** 造一张全白页，可在指定 px 矩形涂黑（模拟文字墨迹） */
function makeImage(W: number, H: number, darkRects: [number, number, number, number][] = []): GrayImageLike {
  const data = new Uint8Array(W * H).fill(255);
  for (const [x0, y0, x1, y1] of darkRects) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[y * W + x] = 0;
  }
  return { width: W, height: H, data };
}

test("中线全空 ⇒ 墨迹率 0，判为左右分列", () => {
  const img = makeImage(100, 100);
  // 组 bbox 覆盖页面中部；中点 x=50，带 ±10px，全白
  const r = inkRateAtMidline(img, [10, 20, 90, 80], 100, 100, 10);
  assert.equal(r.rate, 0);
  assert.equal(r.dark, 0);
  assert.ok(r.total > 0);
  assert.equal(classifyOptionColumns(2.7, r.rate), "cols2");
});

test("中线有墨迹 ⇒ 墨迹率显著高于阈值，判为保持竖排", () => {
  // 在中线附近（x=40~60）涂黑整条竖带
  const img = makeImage(100, 100, [[40, 20, 60, 80]]);
  const r = inkRateAtMidline(img, [10, 20, 90, 80], 100, 100, 10);
  assert.ok(r.rate > 0.3, `墨迹率应显著偏高，实际 ${r.rate}`);
  assert.equal(classifyOptionColumns(2.09, r.rate), "keep");
});

test("墨迹在组外侧（不影响中线）不应误判", () => {
  // 只在左缘 x=10~15 涂黑，中线 x=50 附近仍空
  const img = makeImage(100, 100, [[10, 20, 15, 80]]);
  const r = inkRateAtMidline(img, [10, 20, 90, 80], 100, 100, 10);
  assert.equal(r.dark, 0);
  assert.equal(classifyOptionColumns(2.7, r.rate), "cols2");
});

test("pt→px 换算：页图分辨率加倍时取到同一物理带", () => {
  // 100pt 宽页：组 [10,90] 中点 50pt，带 ±10pt ⇒ px 40~60
  const low = makeImage(100, 100, [[40, 20, 60, 80]]);
  const high = makeImage(200, 200, [[80, 40, 120, 160]]);
  const r1 = inkRateAtMidline(low, [10, 20, 90, 80], 100, 100, 10);
  const r2 = inkRateAtMidline(high, [10, 20, 90, 80], 100, 100, 10);
  assert.ok(Math.abs(r1.rate - r2.rate) < 1e-6, `${r1.rate} vs ${r2.rate}`);
});

test("★ 4 列组中线也空白：ratio≥5 必须优先判 4 列，不得降成 2 列", () => {
  // 实测反例：p9 i=8 ratio=6.97、p21 i=56 ratio=7.17、p25 i=9 ratio=12.3，墨迹率全 0
  for (const ratio of [6.97, 7.17, 12.3, COLS4_RATIO]) {
    assert.equal(classifyOptionColumns(ratio, 0), "cols4", `ratio=${ratio} 应判 4 列`);
  }
  // 4.49 是「ratio<5 但中线空」的真实 2 列/横排样本（p19 i=6），应判 2 列
  assert.equal(classifyOptionColumns(4.49, 0), "cols2");
});

test("阈值可覆盖：边界率值按传入阈值判定", () => {
  assert.equal(classifyOptionColumns(2.7, 0.019, MIDLINE_INK_EMPTY), "cols2");
  assert.equal(classifyOptionColumns(2.7, 0.021, MIDLINE_INK_EMPTY), "keep");
  assert.equal(classifyOptionColumns(2.7, 0.019, 0.01), "keep");
});

test("非法 bbox / 尺寸返回零统计，不抛错", () => {
  const img = makeImage(100, 100);
  for (const bb of [[10, 20, 10, 80], [10, 20, 90, 20]] as const) {
    const r = inkRateAtMidline(img, bb, 100, 100, MIDLINE_BAND_PT);
    assert.equal(r.total, 0);
  }
  assert.equal(inkRateAtMidline(img, [10, 20, 90, 80], 0, 100).total, 0);
});

test("isUniformOptionGroup：同 x 等行距为真，跨栏/不等距为假", () => {
  const ok = [0, 1, 2, 3].map((k) => ({ bbox: [50, 100 + k * 12, 200, 110 + k * 12] as [number, number, number, number] }));
  assert.equal(isUniformOptionGroup(ok), true);
  const badX = ok.map((b, i) => ({ bbox: [50 + (i === 2 ? 40 : 0), b.bbox[1], 200, b.bbox[3]] as [number, number, number, number] }));
  assert.equal(isUniformOptionGroup(badX), false);
  const badStep = ok.map((b, i) => ({ bbox: [50, 100 + i * (i === 2 ? 30 : 12), 200, b.bbox[3]] as [number, number, number, number] }));
  assert.equal(isUniformOptionGroup(badStep), false);
  assert.equal(isUniformOptionGroup(ok.slice(0, 3)), false);
});
