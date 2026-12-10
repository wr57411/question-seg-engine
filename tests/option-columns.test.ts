// tests/option-columns.test.ts
//
// T03：展示层消费每页判定清单 `p.optionMiddle`，恢复 2 列布局（SPEC-20261210-OPTION-MIDDLE-INK）。
// 清单由 T02 按「组自身中线像素两段式」算好并注入快照；这里只测消费逻辑（纯函数，无 PDF）：
//   2 列 = A/C 左、B/D 右，A/B 同行、C/D 同行；4 列 = 一行四个；keep 跳过；
//   无清单/旧快照回退 ratio≥5 只认 4 列；畸形清单不报错、不误判。

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COLS4_RATIO,
  detectOptionGroups,
  layoutOptionGroup,
  type OCBlock,
  type OCMiddlePage,
} from "../stages/option-columns.js";

/** 一组：四行 x 相同、等行距的 A/B/C/D 块。宽/行距决定 ratio。 */
function group(startY: number, step: number, x0: number, x1: number, h = 8): OCBlock[] {
  return (["A", "B", "C", "D"] as const).map((letter, k) => ({
    i: 0,
    text: `${letter}. 选项${k}`,
    bbox: [x0, startY + k * step, x1, startY + k * step + h],
  }));
}

function makePage(blocks: OCBlock[], optionMiddle?: unknown, index?: number) {
  const p: { width: number; height: number; index?: number; blocks: OCBlock[]; optionMiddle?: unknown } = {
    width: 596,
    height: 842,
    blocks,
  };
  if (index !== undefined) p.index = index;
  if (optionMiddle !== undefined) p.optionMiddle = optionMiddle;
  return p;
}

/** 造清单条目（ratio/rate/hgap 是清单里的展示值，消费层不拿它裁决） */
function entry(groupStart: number, decision: string, ratio = 2.7, hgap = 0): OCMiddlePage["groups"] {
  return [{ page: 1, groupStart, midX: 140, bbox: [51, 100, 229, 160], ratio, rate: 0, hgap, decision } as never];
}

const BOUNDS = { leftEdge: 50, midEdge: 300, rightEdge: 550 };

test("清单 cols2：还原两组 —— A/C 左列、B/D 右列，A/B 同行、C/D 同行", () => {
  // ratio 2.70 的 2×2 组 ×2（几何同源：宽 177.8、行距 16.46 ⇒ 177.8/(4×16.46)≈2.70）
  const blocks = [...group(100, 16.46, 51, 228.8), ...group(200, 16.46, 51, 228.8)];
  const mid: OCMiddlePage = {
    page: 1,
    groups: [...(entry(0, "cols2") ?? []), ...(entry(4, "cols2") ?? [])],
  };
  const groups = detectOptionGroups(makePage(blocks, mid));
  assert.equal(groups.length, 2);
  assert.deepEqual(
    groups.map((g) => [g.start, g.cols]),
    [
      [0, 2],
      [4, 2],
    ],
  );

  const laid = layoutOptionGroup(groups[0]!, BOUNDS, 596);
  assert.deepEqual(
    laid.map((x) => x.i),
    [0, 1, 2, 3],
  );
  const box = new Map(laid.map((x) => [x.i, x.bbox]));
  // A/B 同行（y 相同）、C/D 同行
  assert.equal(box.get(0)![1], box.get(1)![1], "A/B 同行 top");
  assert.equal(box.get(2)![1], box.get(3)![1], "C/D 同行 top");
  assert.ok(box.get(2)![1]! > box.get(0)![1]!, "C 行在 A 行之下");
  // A/C 在左列（x = leftEdge），B/D 在半栏均分后的右半（x = leftEdge + (mid-left)/2）
  assert.equal(box.get(0)![0], 50, "A 左列");
  assert.equal(box.get(2)![0], 50, "C 左列");
  assert.equal(box.get(1)![0], 175, "B 右列");
  assert.equal(box.get(3)![0], 175, "D 右列");
  // 每块高度都必须给足 ~2×行距（分式上下两行），不能回落到单行墨迹高（h=8）
  for (const k of [0, 1, 2, 3]) {
    const b = box.get(k)!;
    assert.ok(b[3]! - b[1]! >= 2 * 16.46, `块 ${k} 高度应 ≥ 2×步长，实测 ${b[3]! - b[1]!}`);
  }
});

test("cols2 第二行（C/D）高度不回落到墨迹高（行距锚定首行，Round 1 修复）", () => {
  // 复现入参：y=100/116/132/148、墨迹高 6、步长 16 ⇒ 每块高须 ≥32，
  // 修复前 C/D 因步长算成负数被钳为 1、高度只剩 6。
  const blocks = group(100, 16, 51, 228.8, 6);
  const groups = detectOptionGroups(makePage(blocks, { page: 1, groups: entry(0, "cols2") }));
  assert.equal(groups.length, 1);
  const laid = layoutOptionGroup(groups[0]!, BOUNDS, 596);
  for (const x of laid) {
    assert.ok(x.bbox[3]! - x.bbox[1]! >= 32, `块 ${x.i} 高度 ${x.bbox[3]! - x.bbox[1]!} 应 ≥ 32`);
  }
  const box = new Map(laid.map((x) => [x.i, x.bbox]));
  assert.equal(box.get(0)![1], box.get(1)![1], "A/B 同行 top");
  assert.equal(box.get(2)![1], box.get(3)![1], "C/D 同行 top");
  assert.ok(box.get(2)![1]! > box.get(0)![1]!, "下行在上行之下");
});

test("清单 cols2（右栏）：inRightColumn 分支按右栏范围均分", () => {
  const blocks = group(100, 16, 310, 490, 6);
  const groups = detectOptionGroups(makePage(blocks, { page: 1, groups: entry(0, "cols2") }));
  assert.equal(groups.length, 1);
  const laid = layoutOptionGroup(groups[0]!, BOUNDS, 596);
  const box = new Map(laid.map((x) => [x.i, x.bbox]));
  // 右栏 [midEdge=300, rightEdge=550]，slotW=125
  assert.equal(box.get(0)![0], 300, "A 右栏左列");
  assert.equal(box.get(2)![0], 300, "C 右栏左列");
  assert.equal(box.get(1)![0], 425, "B 右栏右列");
  assert.equal(box.get(3)![0], 425, "D 右栏右列");
  assert.equal(box.get(0)![1], box.get(1)![1], "A/B 同行");
  assert.equal(box.get(2)![1], box.get(3)![1], "C/D 同行");
  for (const x of laid) assert.ok(x.bbox[3]! - x.bbox[1]! >= 32, `块 ${x.i} 高度应 ≥32`);
});

test("清单 cols4：四个同一行（一行四列）", () => {
  // ratio≈7.17 的 4 列组；注意清单 decision=cols4（T02 已认 ratio≥5 优先），
  // 即便 groupRatio 展示值 <5，也直接 honor decision，不二次裁决
  const blocks = group(100, 6.28, 48, 228);
  const mid: OCMiddlePage = { page: 1, groups: entry(0, "cols4", 7.17) };
  const groups = detectOptionGroups(makePage(blocks, mid));
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.cols, 4);

  const laid = layoutOptionGroup(groups[0]!, BOUNDS, 596);
  const ys = new Set(laid.map((x) => x.bbox[1]));
  assert.equal(ys.size, 1, "四个 y 全同（同一行）");
  const xs = laid.map((x) => x.bbox[0]);
  assert.deepEqual(xs, [50, 112.5, 175, 237.5], "四列均分左栏宽");
});

test("v2 hgap 不二次裁决：cols4 带正 hgap 仍 4 列、cols2 带 ratio≥5 仍 2 列（只 honor decision）", () => {
  // p56 型：ratio 5.03、hgap 0、decision cols2（旧规则会拉成一行四列）
  const blocks2 = group(100, 8.4, 49, 230);
  const got2 = detectOptionGroups(makePage(blocks2, { page: 1, groups: entry(0, "cols2", 5.03, 0) }));
  assert.deepEqual(got2.map((g) => [g.start, g.cols]), [[0, 2]]);
  // p9 型：ratio 6.97、hgap 0.114952、decision cols4（不得因 hgap>0.01 被拉成 2 列）
  const blocks4 = group(100, 6.28, 49, 268);
  const got4 = detectOptionGroups(makePage(blocks4, { page: 1, groups: entry(0, "cols4", 6.97, 0.114952) }));
  assert.deepEqual(got4.map((g) => [g.start, g.cols]), [[0, 4]]);
  // p8 型：rate 0.010926、hgap 0.007228、decision keep（旧规则误判 cols2，v2 收紧为 keep）
  const blocksKeep = group(100, 16.46, 309, 437);
  const gotKeep = detectOptionGroups(makePage(blocksKeep, { page: 1, groups: [{ page: 1, groupStart: 0, ratio: 1.54, rate: 0.010926, hgap: 0.007228, decision: "keep" }] }));
  assert.deepEqual(gotKeep, []);
});

test("清单 keep：跳过不还原（真竖排）；同页 cols2 仍还原", () => {
  const blocks = [...group(100, 16.46, 51, 228.8), ...group(200, 21.53, 49, 229)];
  const mid: OCMiddlePage = {
    page: 1,
    groups: [...(entry(0, "cols2") ?? []), ...(entry(4, "keep", 2.09) ?? [])],
  };
  const got = detectOptionGroups(makePage(blocks, mid));
  assert.deepEqual(
    got.map((g) => [g.start, g.cols]),
    [[0, 2]],
  );
});

test("无清单（旧快照）：回退 ratio≥5 只认 4 列，2 列组不误判", () => {
  // ratio≈2.70（2列几何）+ ratio≈7.17（4列几何）。无清单时绝不猜 2 列。
  const blocks = [...group(100, 16.46, 51, 228.8), ...group(200, 6.28, 48, 228)];
  const got = detectOptionGroups(makePage(blocks));
  assert.deepEqual(
    got.map((g) => [g.start, g.cols]),
    [[4, 4]],
  );
  assert.ok(got[0]!.ratio >= COLS4_RATIO);
});

test("畸形清单（形状不对）：回退旧判据，不报错", () => {
  const blocks = [...group(100, 16.46, 51, 228.8), ...group(200, 6.28, 48, 228)];
  const bads: unknown[] = [null, "not-an-object", {}, { groups: "nope" }];
  for (const bad of bads) {
    const got = detectOptionGroups(makePage(blocks, bad));
    assert.deepEqual(
      got.map((g) => [g.start, g.cols]),
      [[4, 4]],
      `畸形清单 ${JSON.stringify(bad)} 应回退 ratio 判据`,
    );
  }
  // groups 非空但没有任何可识别 decision ⇒ 畸形清单，回退旧判据（不静默压制回退）
  assert.deepEqual(
    detectOptionGroups(makePage(blocks, { groups: [null, 42, "x"] })).map((g) => [g.start, g.cols]),
    [[4, 4]],
  );
});

test("畸形条目：未识别 decision / groupStart 越界或非整数 / 几何不符 ⇒ 安全跳过", () => {
  const blocks = group(100, 16.46, 51, 228.8);
  const cases: unknown[][] = [
    [{ groupStart: 0, decision: "bogus" }],
    [{ groupStart: 99, decision: "cols2" }],
    [{ groupStart: -1, decision: "cols2" }],
    [{ groupStart: 0.5, decision: "cols2" }],
    [{ groupStart: "0", decision: "cols2" }],
    [{ decision: "cols2" }],
    [{ groupStart: 0 }],
  ];
  for (const groups of cases) {
    const got = detectOptionGroups(makePage(blocks, { page: 1, groups }));
    assert.deepEqual(got, [], `条目 ${JSON.stringify(groups)} 应被跳过`);
  }
  // 几何不符：groupStart 指向非 A/B/C/D 的四行（题干行顶替）
  const shifted = [...blocks.slice(1), { i: 0, text: "E. 尾行", bbox: [51, 100 + 4 * 16.46, 228.8, 108 + 4 * 16.46] }];
  assert.deepEqual(detectOptionGroups(makePage(shifted, { page: 1, groups: entry(0, "cols2") })), []);
});

test("有效清单但无可还原组（全 keep）：返回空，不回退（清单是权威来源）", () => {
  // ratio≈7.17 的组若清单说 keep，无清单的话旧判据会当 4 列 —— 有清单就以清单为准
  const blocks = group(100, 6.28, 48, 228);
  const got = detectOptionGroups(makePage(blocks, { page: 1, groups: entry(0, "keep", 7.17) }));
  assert.deepEqual(got, []);
});

test("畸形清单（非空但无可识别 decision）：回退旧判据认出 ratio≥5 组", () => {
  const blocks = group(100, 6.28, 48, 228);
  const garbage: unknown[] = [
    [{ groupStart: 0, decision: "bogus" }],
    [{ groupStart: 0 }],
    [null, 42],
  ];
  for (const groups of garbage) {
    const got = detectOptionGroups(makePage(blocks, { page: 1, groups }));
    assert.deepEqual(
      got.map((g) => [g.start, g.cols]),
      [[0, 4]],
      `仅垃圾条目 ${JSON.stringify(groups)} 应回退 ratio 判据`,
    );
  }
});

test("重复 groupStart：第一个通过校验的为准，后续同 start 跳过", () => {
  const blocks = group(100, 16.46, 51, 228.8);
  const mid: OCMiddlePage = {
    page: 1,
    groups: [...(entry(0, "cols2") ?? []), ...(entry(0, "cols4") ?? [])],
  };
  const got = detectOptionGroups(makePage(blocks, mid));
  assert.deepEqual(
    got.map((g) => [g.start, g.cols]),
    [[0, 2]],
  );
});

test("条目页码与页面 index 不符（1-based vs 0-based）：跳过该条；index 缺失则不拒绝", () => {
  const blocks = group(100, 16.46, 51, 228.8);
  // entry() 写死 page:1；页面 index=1（0-based，第二页）⇒ 条目属于上一页，跳过
  const got = detectOptionGroups(makePage(blocks, { page: 2, groups: entry(0, "cols2") }, 1));
  assert.deepEqual(got, []);
  // 页面无 index ⇒ 不做页码校验，条目照常生效
  const got2 = detectOptionGroups(makePage(blocks, { page: 2, groups: entry(0, "cols2") }));
  assert.equal(got2.length, 1);
  // 页码相符（index=0 ⇔ page=1）⇒ 照常生效
  const got3 = detectOptionGroups(makePage(blocks, { page: 1, groups: entry(0, "cols2") }, 0));
  assert.equal(got3.length, 1);
});
