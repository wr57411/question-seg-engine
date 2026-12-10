// tests/option-middle.test.ts
//
// 选项组「中线像素判据」纯逻辑门（SPEC-20261210-OPTION-MIDDLE-INK T01 / T01r v2）。
// 判据来自用户反馈 fb-20261125T134859-uf4y：取组中线附近一段像素，
// 空 ⇒ 「左A右B、左C右D」分列；有字 ⇒ 真竖排不动。
// v2 三段式：中线 rate + 组水平间隙 hgap 联合（Spec §9）。
//
// 这里只测纯函数：造灰度夹具，不依赖 PDF / pdftoppm / 真实产物。

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyOptionColumns,
  COLS4_RATIO,
  hgapFrac,
  inkRateAtMidline,
  isUniformOptionGroup,
  MIDLINE_BAND_PT,
  MIDLINE_HGAP_EMPTY,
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
  // 全白 ⇒ hgapFrac 按约定返回 0（零墨迹），且 rate=0（E）⇒ G∧E ⇒ cols2
  assert.equal(hgapFrac(img, [10, 20, 90, 80], 100, 100), 0);
  assert.equal(classifyOptionColumns(2.7, r.rate, 0), "cols2");
});

test("中线有墨迹 ⇒ 墨迹率显著高于阈值，判为保持竖排", () => {
  // 在中线附近（x=40~60）涂黑整条竖带
  const img = makeImage(100, 100, [[40, 20, 60, 80]]);
  const r = inkRateAtMidline(img, [10, 20, 90, 80], 100, 100, 10);
  assert.ok(r.rate > 0.3, `墨迹率应显著偏高，实际 ${r.rate}`);
  // 单条贯通墨迹带在中心区也有墨迹 ⇒ hgap>0.01（!G），且 rate 不空 ⇒ keep
  const hg = hgapFrac(img, [10, 20, 90, 80], 100, 100);
  assert.ok(hg > 0.02, `单行贯通夹具 hgap 应 >0.02，实际 ${hg}`);
  assert.equal(classifyOptionColumns(2.09, r.rate, hg), "keep");
});

test("墨迹在组外侧（不影响中线）不应误判", () => {
  // 只在左缘 x=10~15 涂黑，中线 x=50 附近仍空；竖带贯通 ⇒ hgap>0.01（!G）⇒ 风险格 ⇒ keep
  const img = makeImage(100, 100, [[10, 20, 15, 80]]);
  const r = inkRateAtMidline(img, [10, 20, 90, 80], 100, 100, 10);
  assert.equal(r.dark, 0);
  assert.ok(hgapFrac(img, [10, 20, 90, 80], 100, 100) > 0.02);
  assert.equal(classifyOptionColumns(2.7, r.rate, hgapFrac(img, [10, 20, 90, 80], 100, 100)), "keep");
});

test("pt→px 换算：页图分辨率加倍时取到同一物理带", () => {
  // 100pt 宽页：组 [10,90] 中点 50pt，带 ±10pt ⇒ px 40~60
  const low = makeImage(100, 100, [[40, 20, 60, 80]]);
  const high = makeImage(200, 200, [[80, 40, 120, 160]]);
  const r1 = inkRateAtMidline(low, [10, 20, 90, 80], 100, 100, 10);
  const r2 = inkRateAtMidline(high, [10, 20, 90, 80], 100, 100, 10);
  assert.ok(Math.abs(r1.rate - r2.rate) < 1e-6, `${r1.rate} vs ${r2.rate}`);
});

test("hgapFrac：两行墨迹带 + 白色中间 ⇒ ≤0.01（有真实水平空带）", () => {
  // 组高 60px（y 20..80），上下各一条 10px 墨迹带，中间全白 ⇒ 中心窗暗像素 0
  const img = makeImage(100, 100, [
    [10, 20, 90, 30],
    [10, 70, 90, 80],
  ]);
  const hg = hgapFrac(img, [10, 20, 90, 80], 100, 100);
  assert.ok(hg <= MIDLINE_HGAP_EMPTY, `两物理行夹具 hgap 应 ≤0.01，实际 ${hg}`);
  assert.equal(hg, 0);
});

test("hgapFrac：一行贯通墨迹带 ⇒ >0.02（无空带）", () => {
  // 一条横贯中心区、无白带的子带（模拟分数分子-横线-分母连通的单物理行，组内墨迹连续）：
  // 中心 30–70% 的每个 8px 窗都压到墨迹 ⇒ 最小占比 >0.02
  const img = makeImage(100, 100, [[10, 38, 90, 66]]);
  const hg = hgapFrac(img, [10, 20, 90, 80], 100, 100);
  assert.ok(hg > 0.02, `单物理行夹具 hgap 应 >0.02，实际 ${hg}`);
});

test("hgapFrac：退化几何返回 1（无间隙证据，不强制 cols2）", () => {
  const img = makeImage(100, 100, [[10, 20, 90, 80]]);
  // 组像素高 <2
  assert.equal(hgapFrac(img, [10, 20, 90, 21], 100, 100), 1);
  // 非法 bbox
  assert.equal(hgapFrac(img, [10, 20, 10, 80], 100, 100), 1);
  assert.equal(hgapFrac(img, [10, 20, 90, 80], 0, 100), 1);
});

test("hgapFrac：组内零墨迹返回 0（与中线 rate 联合判定）", () => {
  const img = makeImage(100, 100);
  assert.equal(hgapFrac(img, [10, 20, 90, 80], 100, 100), 0);
});

test("v2 三段式决策表（Spec §9）：G/E/ratio 六格", () => {
  const G = 0; // 有空带
  const nG = 0.05; // 无空带
  const E = 0; // 中线基本空（<0.005）
  const nE = 0.1; // 中线有字
  // ratio≥5 ∧ E ∧ G ⇒ cols2（5–6 带 16 组真 2×2）
  assert.equal(classifyOptionColumns(5.6, E, G), "cols2");
  // ratio≥5 ∧ E ∧ !G ⇒ cols4（真一行四列）
  assert.equal(classifyOptionColumns(6.97, E, nG), "cols4");
  // ratio≥5 ∧ !E ∧ G ⇒ cols2（p206 g10 陷阱：中线被跨列公式污染，须先看 hgap）
  assert.equal(classifyOptionColumns(6.83, 0.111, G), "cols2");
  // ratio<5 ∧ E ∧ G ⇒ cols2（经典 2×2）
  assert.equal(classifyOptionColumns(2.7, E, G), "cols2");
  // ratio<5 ∧ E ∧ !G ⇒ keep（风险格，保守不动）
  assert.equal(classifyOptionColumns(2.7, E, nG), "keep");
  // ratio<5 ∧ !E ∧ 任意 ⇒ keep（真竖排）
  assert.equal(classifyOptionColumns(2.09, nE, G), "keep");
  assert.equal(classifyOptionColumns(2.09, nE, nG), "keep");
  // 边界：ratio 恰等于阈值走 ≥ 分支
  assert.equal(classifyOptionColumns(COLS4_RATIO, E, nG), "cols4");
  assert.equal(classifyOptionColumns(COLS4_RATIO, nE, G), "cols2");
});

test("低 rate 竖排修复：rate=0.0109 且有空带但 !E ⇒ keep（p8/p121 型）", () => {
  // p8 g50：rate=0.0109、hgap=0.0068（G 侧）——旧阈值 0.02 误判 cols2，
  // v2 INK_EMPTY=0.005 下 !E ⇒ keep（G∧!E∧ratio<5 不进 cols2 分支）
  assert.ok(0.0109 >= MIDLINE_INK_EMPTY);
  assert.equal(classifyOptionColumns(1.54, 0.0109, 0.0068), "keep");
  // p121 g63：rate=0.0100、hgap=0.0054
  assert.equal(classifyOptionColumns(1.95, 0.01, 0.0054), "keep");
});

test("阈值可覆盖：边界率值按传入阈值判定", () => {
  // 默认 INK_EMPTY=0.005：0.004 < 0.005 ⇒ E，配合 G ⇒ cols2；0.006 ≥ 0.005 ⇒ !E ⇒ keep
  assert.equal(classifyOptionColumns(2.7, 0.004, 0), "cols2");
  assert.equal(classifyOptionColumns(2.7, 0.006, 0), "keep");
  // 自定义阈值：rate=0.004 配阈值 0.003 ⇒ !E ⇒ keep
  assert.equal(classifyOptionColumns(2.7, 0.004, 0, 0.003), "keep");
});

test("常量校准值：BAND_PT=6、INK_EMPTY=0.005、HGAP=0.01、COLS4_RATIO=5", () => {
  assert.equal(MIDLINE_BAND_PT, 6);
  assert.equal(MIDLINE_INK_EMPTY, 0.005);
  assert.equal(MIDLINE_HGAP_EMPTY, 0.01);
  assert.equal(COLS4_RATIO, 5.0);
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
