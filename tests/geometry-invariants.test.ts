// tests/geometry-invariants.test.ts —— 显示几何不变量检查器 + 布局变换的属性/自检测试（2026-12-17）
//
// 这是「系统性预防未知回归」三层里的纯逻辑层（另两层：scripts/audit-geometry.ts 真实浏览器
// 全页采集、scripts/geometry-baseline.json 基线对比）。本文件锁：
//   1. 检查器有效性（自检 / 变异：每类违规注入必须被抓到；阈值边界；清白样例零违规）；
//   2. 布局变换的**属性**（不是具体案例）：选项列布局的同行/不重叠/列对齐性质；
//      planOverflowShifts 的恒等律（无撑高⇒零位移）、只下不上、不跨栏推动；
//   3. 真实回归形态（p16 q1 旧调用）被 option-rows 抓到。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkPageGeometry,
  violationKey,
  GEOM_TOL_PT,
  type GeomPageInput,
  type GeometryViolation,
} from "../scripts/lib/geometry-invariants.js";
import { layoutOptionGroup } from "../stages/option-columns.js";
import { planOverflowShifts } from "../stages/reconstruct.js";

/** 确定性 PRNG（mulberry32）：属性测试固定种子，失败可复现。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── 干净样例 ─────────────────────────────────────────────────────────── */
function cleanPage(): GeomPageInput {
  return {
    doc: "t",
    pageNo: 1,
    width: 600,
    height: 800,
    columns: 1,
    blocks: [
      { i: 0, bbox: [60, 50, 300, 62], kind: "text", text: "题干" },
      { i: 1, bbox: [60, 100, 300, 105], kind: "text", text: "A. 3" },
      { i: 2, bbox: [60, 104.3, 300, 109.3], kind: "text", text: "B. 8" },
      { i: 3, bbox: [60, 108.6, 300, 113.6], kind: "text", text: "C. 9" },
      { i: 4, bbox: [60, 112.9, 300, 117.9], kind: "text", text: "D. 10" },
      { i: 5, bbox: [60, 130, 300, 142], kind: "text", text: "下一题" },
      { i: 6, bbox: [60, 160, 300, 172], kind: "text", text: "再下一题" },
    ],
    optionGroups: [{ start: 1, decision: "cols4" }],
    rendered: new Map<number, number[]>([
      [0, [60, 50, 300, 62]],
      [1, [60, 100, 105, 109]],
      [2, [120, 100, 165, 109]],
      [3, [180, 100, 225, 109]],
      [4, [240, 100, 285, 109]],
      [5, [60, 130, 300, 142]],
      [6, [60, 160, 300, 172]],
    ]),
  };
}
const cloneRender = (m: Map<number, number[]>): Map<number, number[]> =>
  new Map([...m].map(([k, v]) => [k, [...v]]));
const rulesOf = (vs: GeometryViolation[]): string[] => vs.map((v) => v.rule);

/* ── 1. 检查器有效性（防死门） ─────────────────────────────────────────── */

test("检查器：清白页面零违规（含 cols4 同行、普通下顺延位）", () => {
  const vs = checkPageGeometry(cleanPage());
  assert.deepEqual(vs, [], `不应报违规：${vs.map((v) => `${v.rule}:${v.detail}`).join("; ")}`);
});

test("检查器：五类违规注入逐一必抓（变异自检）", () => {
  const base = cleanPage();
  const m1 = cloneRender(base.rendered);
  [1, 2, 3, 4].forEach((bi, k) => {
    const r = m1.get(bi)!;
    r[1] = (r[1] ?? 0) + k * 8.63;
    r[3] = (r[3] ?? 0) + k * 8.63;
  });
  assert.ok(rulesOf(checkPageGeometry({ ...base, rendered: m1 })).includes("option-rows"), "选项阶梯位移必抓");

  const m2 = cloneRender(base.rendered);
  m2.set(6, [60, 155, 300, 167]);
  assert.ok(rulesOf(checkPageGeometry({ ...base, rendered: m2 })).includes("no-upward-shift"), "整块上移必抓");

  const m3 = cloneRender(base.rendered);
  m3.set(6, [70, 160, 310, 172]);
  assert.ok(rulesOf(checkPageGeometry({ ...base, rendered: m3 })).includes("x-shift-without-resize"), "未改宽横移必抓");

  const m4 = cloneRender(base.rendered);
  m4.set(5, [60, 185, 300, 197]);
  assert.ok(rulesOf(checkPageGeometry({ ...base, rendered: m4 })).includes("order-monotonic"), "同栏顺序回退必抓");

  const m5 = cloneRender(base.rendered);
  m5.set(6, [60, 132, 300, 144]);
  assert.ok(rulesOf(checkPageGeometry({ ...base, rendered: m5 })).includes("new-overlap"), "新增显示重叠必抓");
});

test("检查器：阈值内噪声不误报（tol 边界）；cols2 列对齐性质", () => {
  const base = cleanPage();
  const m = cloneRender(base.rendered);
  const r = m.get(6)!;
  r[1] = (r[1] ?? 0) + GEOM_TOL_PT * 0.6; // < TOL 抖动
  r[3] = (r[3] ?? 0) + GEOM_TOL_PT * 0.6;
  assert.deepEqual(checkPageGeometry({ ...base, rendered: m }), [], "容差内位移不报");

  const cols2: GeomPageInput = {
    ...base,
    optionGroups: [{ start: 1, decision: "cols2" }],
    rendered: new Map<number, number[]>([
      [0, [60, 50, 300, 62]],
      [1, [60, 100, 165, 109]],
      [2, [280, 100, 385, 109]],
      [3, [60, 114, 165, 123]],
      [4, [280, 114, 385, 123]],
      [5, [60, 130, 300, 142]],
      [6, [60, 160, 300, 172]],
    ]),
  };
  assert.deepEqual(checkPageGeometry(cols2), [], "标准 2×2 选项布局应通过");
  const bad = cloneRender(cols2.rendered);
  bad.set(4, [270, 114, 375, 123]); // D 列没对齐 B
  assert.ok(rulesOf(checkPageGeometry({ ...cols2, rendered: bad })).includes("option-rows"), "D 列错位必抓");
});

test("检查器：题目标注小图标规则启用时，小图被垂直居中（上移）豁免；普通图仍受管", () => {
  const base: GeomPageInput = {
    ...cleanPage(),
    optionGroups: [],
    markerIconRule: true,
    blocks: [
      { i: 0, bbox: [60, 100, 300, 112], kind: "text" },
      { i: 1, bbox: [110, 101, 124, 111], kind: "image" }, // 小徽标（≤30×22）
      { i: 2, bbox: [60, 140, 300, 180], kind: "image" }, // 普通插图
    ],
    rendered: new Map<number, number[]>([
      [0, [60, 100, 300, 112]],
      [1, [60, 100, 74, 110]], // 被挪到行首（x 左移、y 上移 1pt 合法）
      [2, [60, 132, 300, 172]], // 普通图上移 8pt 仍应报
    ]),
  };
  const vs = checkPageGeometry(base);
  const upward = vs.filter((v) => v.rule === "no-upward-shift");
  assert.equal(upward.length, 1, `仅普通图（i=2）应报上移：${JSON.stringify(vs)}`);
  assert.equal(upward[0]?.i, 2);
});

/* ── 2. 选项列布局的属性测试（随机宽度/步长/栏位） ─────────────────────── */

test("属性：layoutOptionGroup 输出必满足 option-rows 不变量（cols4 同行递增 / cols2 2×2 对齐）", () => {
  const bounds = { leftEdge: 50, midEdge: 300, rightEdge: 560 };
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    const cols = seed % 2 === 0 ? 4 : 2;
    const rightCol = seed % 3 === 0;
    const x0 = rightCol ? 320 : 60;
    const w = 120 + r() * 110;
    const y0 = 80 + r() * 500;
    const step = 5 + r() * 7;
    const blocks = [0, 1, 2, 3].map((k) => ({
      i: 10 + k,
      bbox: [x0, y0 + k * step, x0 + w, y0 + k * step + step * 0.85],
      kind: "text",
      text: `${"ABCD"[k]}. x`,
    }));
    const out = layoutOptionGroup(
      { start: 10, cols, ratio: 5, blocks } as never,
      bounds,
      600,
    );
    assert.equal(out.length, 4);
    const rendered = new Map(out.map((o) => [o.i, o.bbox]));
    const page: GeomPageInput = {
      doc: `prop-${seed}`,
      pageNo: 1,
      width: 600,
      height: 800,
      columns: 2,
      blocks,
      optionGroups: [{ start: 10, decision: cols === 4 ? "cols4" : "cols2" }],
      rendered,
    };
    const vs = checkPageGeometry(page);
    assert.deepEqual(rulesOf(vs).filter((k) => k === "option-rows"), [], `seed=${seed} cols=${cols}: ${JSON.stringify(vs)}`);
    // 同一个显示行内的成员互不水平重叠（cols2 的上下两行左缘相同，只比同行）
    const rows = new Map<number, Array<{ i: number; bbox: number[] }>>();
    for (const o of out) {
      const key = Math.round((o.bbox[1] ?? 0) * 100);
      (rows.get(key) ?? rows.set(key, []).get(key)!).push(o);
    }
    for (const row of rows.values()) {
      const sorted = [...row].sort((a, b) => (a.bbox[0] ?? 0) - (b.bbox[0] ?? 0));
      for (let k = 0; k + 1 < sorted.length; k++) {
        const a = sorted[k]!;
        const b = sorted[k + 1]!;
        assert.ok((a.bbox[2] ?? 0) <= (b.bbox[0] ?? 0) + 1e-6, `seed=${seed}: 同行选项水平重叠`);
      }
    }
    assert.equal(new Set(out.map((o) => Math.round((o.bbox[1] ?? 0) * 100) / 100)).size, cols === 4 ? 1 : 2);
  }
});

/* ── 3. planOverflowShifts 的属性测试 ──────────────────────────────────── */

function pxPage(blocks: Array<{ i: number; bbox: number[] }>, canvasH = 1000) {
  const W = 600;
  const H = 800;
  const canvasW = (canvasH * W) / H;
  const toPx = (bbox: number[]): number[] => [
    (bbox[0]! / W) * canvasW,
    (bbox[1]! / H) * canvasH,
    (bbox[2]! / W) * canvasW,
    (bbox[3]! / H) * canvasH,
  ];
  return { page: { width: W, height: H, blocks, questions: [] }, canvasH, toPx, ky: canvasH / H };
}

test("属性（恒等律）：没有任何块被撑高（height == 显示框高）⇒ 顺延必须零位移（随机 60 组）", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed * 7919);
    const blocks = Array.from({ length: 8 }, (_, k) => ({
      i: k,
      bbox: [40 + r() * 60, 80 + k * 30 + r() * 6, 280 + r() * 20, 80 + k * 30 + 10 + r() * 6],
    }));
    const { page, canvasH, toPx } = pxPage(blocks);
    const rectPx = new Map(blocks.map((b) => [b.i, toPx(b.bbox)]));
    // 随机给显示位置加一点合法横向/纵向偏移（模拟重排后的显示几何），但高度与框高一致
    for (const [i, r2] of rectPx) {
      const dx = (r() - 0.5) * 40;
      const dy = (r() - 0.5) * 6;
      const h = (r2[3] ?? 0) - (r2[1] ?? 0);
      rectPx.set(i, [(r2[0] ?? 0) + dx, (r2[1] ?? 0) + dy, (r2[2] ?? 0) + dx, (r2[1] ?? 0) + dy + h]);
    }
    const tops = planOverflowShifts(
      page as never,
      { twoCol: false, mid: 300 },
      canvasH,
      (i) => (rectPx.get(i)![3] ?? 0) - (rectPx.get(i)![1] ?? 0),
      (i) => rectPx.get(i) ?? null,
      (i) => (rectPx.get(i)![3] ?? 0) - (rectPx.get(i)![1] ?? 0),
    );
    assert.equal(tops.size, 0, `seed=${seed} 无撑高却发生位移：${[...tops.entries()].map(([i, t]) => `${i}→${t.toFixed(2)}%`).join(",")}`);
  }
});

test("属性：撑高只向下顺延同栏后续块（等量）；不推前面块；不越栏", () => {
  const blocks = [
    { i: 0, bbox: [60, 100, 290, 110] },
    { i: 1, bbox: [60, 120, 290, 130] }, // 撑高块
    { i: 2, bbox: [60, 140, 290, 150] },
    { i: 3, bbox: [60, 160, 290, 170] },
    { i: 4, bbox: [320, 100, 550, 110] }, // 右栏
    { i: 5, bbox: [320, 120, 550, 130] },
  ];
  const { page, canvasH, toPx } = pxPage(blocks);
  const rectPx = new Map(blocks.map((b) => [b.i, toPx(b.bbox)]));
  const boxes = new Map(blocks.map((b) => [b.i, (rectPx.get(b.i)![3] ?? 0) - (rectPx.get(b.i)![1] ?? 0)]));
  const grown = 12 * (canvasH / 800); // 撑高 12pt
  const heightOf = (i: number): number => (boxes.get(i) ?? 0) + (i === 1 ? grown : 0);
  const tops = planOverflowShifts(page as never, { twoCol: true, mid: 300 }, canvasH, heightOf, (i) => rectPx.get(i) ?? null, (i) => boxes.get(i) ?? 0);
  assert.equal(tops.has(0), false, "前面块不推");
  assert.equal(tops.has(1), false, "撑高块自身不重设 top");
  assert.equal(tops.has(4), false, "右栏块不受左栏撑高影响");
  assert.equal(tops.has(5), false, "右栏块不受左栏撑高影响");
  assert.equal(tops.size, 2, `只应推 i=2,3，实际：${[...tops.keys()].join(",")}`);
  const base0 = ((rectPx.get(2)![1] ?? 0) / canvasH) * 100;
  const base1 = ((rectPx.get(3)![1] ?? 0) / canvasH) * 100;
  const d0 = (tops.get(2) ?? 0) - base0;
  const d1 = (tops.get(3) ?? 0) - base1;
  // 12pt 撑高扣掉 20pt 行距里的 10pt 空档，净下推 2pt ≈ 0.25% 页高
  assert.ok(d0 > 0.05 && d1 > 0.05, `后续块应下移（Δ=${d0}%/${d1}%）`);
  assert.ok(Math.abs(d0 - d1) < 0.01, `同栏后续块应等量下移：${d0}% vs ${d1}%`);
});

test("量纲单计：DOM 路径 rect 已是撑高后的显示高时，顺延量只算一次 grown（fb #33/#34 2026-12-21）", () => {
  // 旧式 need = origTop + origH + grown - nextTop 在 rectH === h 时把 growth 算两遍
  // （2026 p59 q6 实际增长 49pt 被顺延 92pt 把 q7 挤出页底）；本用例锁单计。
  const blocks = [
    { i: 0, bbox: [60, 100, 290, 110] }, // 撑高块：10 -> 22pt
    { i: 1, bbox: [60, 120, 290, 130] },
  ];
  const { page, canvasH, toPx, ky } = pxPage(blocks);
  const rectPx = new Map(blocks.map((b) => [b.i, toPx(b.bbox)]));
  const grownH = 22 * ky;
  rectPx.set(0, [rectPx.get(0)![0]!, rectPx.get(0)![1]!, rectPx.get(0)![2]!, rectPx.get(0)![1]! + grownH]);
  const heightOf = (i: number): number => (rectPx.get(i)![3] ?? 0) - (rectPx.get(i)![1] ?? 0);
  const tops = planOverflowShifts(page as never, { twoCol: false, mid: 300 }, canvasH, heightOf, (i) => rectPx.get(i) ?? null);
  const base1 = ((rectPx.get(1)![1] ?? 0) / canvasH) * 100;
  const shiftPt = (((tops.get(1) ?? base1) - base1) / 100) * page.height;
  // 底边 122pt - 下一块顶 120pt = 净下推 2pt（旧实现会推 14pt）
  assert.ok(Math.abs(shiftPt - 2) < 0.3, `净顺延应≈2pt，实际 ${shiftPt.toFixed(2)}pt`);
});

test("回归形态（p16 q1）：选项四块被顺延成阶梯 ⇒ option-rows 抓到（含 violationKey 稳定键）", () => {
  const p = cleanPage();
  const m = cloneRender(p.rendered);
  [1, 2, 3, 4].forEach((bi, k) => {
    const r = m.get(bi)!;
    r[1] = (r[1] ?? 0) + k * 8.63;
    r[3] = (r[3] ?? 0) + k * 8.63;
  });
  const vs = checkPageGeometry({ ...p, rendered: m }).filter((v) => v.rule === "option-rows");
  assert.ok(vs.length >= 1);
  assert.equal(vs[0] ? violationKey(vs[0]) : "", `option-rows|p1|i1|j-`);
});

test("新增规则：单行块折成多行 wrap-growth 与块越出页底 page-overflow 必被抓（反馈 #30）", () => {
  const p = cleanPage();
  // 干净页不应命中新规则
  assert.equal(checkPageGeometry(p).length, 0);
  // p16 回归形态：D 选项原单行高 12pt → 折成 30pt（宽未收窄）
  const m1 = cloneRender(p.rendered);
  const r1 = m1.get(6)!;
  r1[3] = (r1[1] ?? 0) + 30;
  const wg = checkPageGeometry({ ...p, rendered: m1 }).filter((v) => v.rule === "wrap-growth");
  assert.ok(wg.length >= 1, "单行块未收窄却折成多行必须命中 wrap-growth");
  // 正确收窄后的换行（autoHeight 绕排）不算回归
  const m2 = cloneRender(p.rendered);
  const r2 = m2.get(6)!;
  r2[2] = (r2[0] ?? 0) + 100;
  r2[3] = (r2[1] ?? 0) + 30;
  assert.equal(checkPageGeometry({ ...p, rendered: m2 }).filter((v) => v.rule === "wrap-growth").length, 0, "收窄换行属合法绕排");
  // 顺延把后续块推出页底（p16 q6 被裁形态）
  const m3 = cloneRender(p.rendered);
  const r3 = m3.get(6)!;
  r3[1] = 790;
  r3[3] = 802;
  const ov = checkPageGeometry({ ...p, rendered: m3 }).filter((v) => v.rule === "page-overflow");
  assert.ok(ov.length >= 1, "显示框越过页高必须命中 page-overflow");
});

test("新增规则 image-aspect（fb #34）：图片框被缩窄/拉扁必被抓，等比显示不报", () => {
  const pageWithImage = (disp: number[]): GeomPageInput => {
    const p = cleanPage();
    p.blocks.push({ i: 7, kind: "image", bbox: [380, 200, 440, 240] });
    p.rendered.set(7, disp);
    p.imageAspect = new Map([[7, 1.5]]);
    return p;
  };
  // 等比（60×40 框，自然比 1.5）⇒ 零违规
  assert.equal(checkPageGeometry(pageWithImage([380, 200, 440, 240])).filter((v) => v.rule === "image-aspect").length, 0);
  // 图让位旧行为：只移左缘（60×40 → 30×40，框比 0.75 vs 自然比 1.5）⇒ 必抓
  const bad = checkPageGeometry(pageWithImage([410, 200, 440, 240])).filter((v) => v.rule === "image-aspect");
  assert.equal(bad.length, 1, "缩窄变形必须命中 image-aspect");
  assert.ok(bad[0]!.detail.includes("偏差"), bad[0]!.detail);
  // 等比缩小后的图（30×20，框比仍 1.5）⇒ 合法，不报
  assert.equal(checkPageGeometry(pageWithImage([410, 200, 440, 220])).filter((v) => v.rule === "image-aspect").length, 0, "等比缩图合法");
  // 无自然比数据（non-image/未加载）⇒ 跳过，不误报
  const p2 = cleanPage();
  p2.blocks.push({ i: 7, kind: "image", bbox: [380, 200, 440, 240] });
  p2.rendered.set(7, [410, 200, 440, 240]);
  assert.equal(checkPageGeometry(p2).filter((v) => v.rule === "image-aspect").length, 0);
});

test("新增规则 column-gutter（B③ 栏边界红线）：左栏墨迹越过右栏左缘必抓，停在栏沟内不报，单栏页跳过", () => {
  const twoCol = (): GeomPageInput => ({
    doc: "t",
    pageNo: 1,
    width: 600,
    height: 800,
    columns: 2,
    blocks: [
      { i: 0, bbox: [50, 50, 280, 62], kind: "text", text: "左栏一行" },
      { i: 1, bbox: [320, 50, 550, 62], kind: "text", text: "右栏一行" },
    ],
    rendered: new Map<number, number[]>([
      [0, [50, 50, 280, 62]],
      [1, [320, 50, 550, 62]],
    ]),
    textInk: new Map<number, number[]>([
      [0, [50, 50, 280, 62]],
      [1, [320, 50, 550, 62]],
    ]),
  });
  assert.equal(checkPageGeometry(twoCol()).filter((v) => v.rule === "column-gutter").length, 0, "合法两栏零违规");
  // 墨迹长进栏沟但未到右栏左缘（280→300 < 320-1）⇒ 仍合法
  const gut = twoCol();
  gut.textInk!.set(0, [50, 50, 300, 62]);
  assert.equal(checkPageGeometry(gut).filter((v) => v.rule === "column-gutter").length, 0, "栏沟内不报");
  // 墨迹越过右栏左缘 320+1 ⇒ 必抓（防死门）
  const bad = twoCol();
  bad.textInk!.set(0, [50, 50, 332, 62]);
  const vs = checkPageGeometry(bad).filter((v) => v.rule === "column-gutter");
  assert.equal(vs.length, 1, "压栏必须命中 column-gutter");
  assert.ok(vs[0]!.detail.includes("压栏"), vs[0]!.detail);
  // 单栏页即便墨迹很宽也不触发（规则只适用双栏）
  const one = twoCol();
  one.columns = 1;
  one.textInk!.set(0, [50, 50, 400, 62]);
  assert.equal(checkPageGeometry(one).filter((v) => v.rule === "column-gutter").length, 0, "单栏不适用");
});
