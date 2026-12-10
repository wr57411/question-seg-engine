// tests/option-middle-export.test.ts
//
// T02：导出期「选项组中线像素判定」的可测纯函数门。
// 几何分组 + ratio + 给定 rate → decision 不依赖 pdftoppm / 原卷 PDF；
// 真实产物断言只在 stages.json 已注入时执行（缺 PDF 时按设计优雅降级）。

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  collectOptionMiddleGroups,
  computeOptionMiddleSummary,
  type StageBlock,
} from "../scripts/export-stages.js";
import { MIDLINE_BAND_PT, MIDLINE_INK_EMPTY } from "../scripts/option-middle.js";
import {
  collectOptionMiddleGroups as collectProfileOptionMiddleGroups,
  computeOptionMiddleSummary as computeProfileOptionMiddleSummary,
} from "../profiles/oxr-nomineru-v1/scripts/export-stages.js";

function block(text: string, bbox: [number, number, number, number]): StageBlock {
  return { i: 0, kind: "text", bbox, text };
}

function group(startY: number, step: number, x0: number, x1: number, h: number): StageBlock[] {
  return ["A", "B", "C", "D"].map((letter, k) =>
    block(`${letter}. 选项${k}`, [x0, startY + k * step, x1, startY + k * step + h]),
  );
}

function makePage(blocks: StageBlock[], index = 18) {
  return { index, width: 596, height: 851.4, blocks };
}

test("collectOptionMiddleGroups：A/B/C/D 几何分组 + ratio + 注入信号 → 三段式判定（hgap 透传）", () => {
  const page = makePage([
    ...group(100, 16.46, 51, 228.8, 8), // ratio≈2.70，rate=0 ⇒ 2 列
    ...group(200, 21.53, 49, 229, 8), // ratio≈2.09，rate≈10% ⇒ 保持竖排
    ...group(300, 6.28, 48, 228, 6), // ratio≈7.17，rate=0 ⇒ ratio 优先判 4 列
  ]);
  // 每组信号 {rate,hgap}：题1 2×2（E∧G⇒cols2）、题2 竖排（!E⇒keep）、题3 ratio 高且无空带（!G∧ratio≥5⇒cols4）
  const sigs = [
    { rate: 0, hgap: 0 },
    { rate: 0.10235, hgap: 0 },
    { rate: 0, hgap: 0.0346 },
  ];
  const got = collectOptionMiddleGroups(page, () => sigs.shift() ?? { rate: 0, hgap: 0 });

  assert.equal(got.page, 19, "page 用人类页码 1-based");
  assert.deepEqual(
    got.groups.map((g) => [g.groupStart, g.decision]),
    [
      [0, "cols2"],
      [4, "keep"],
      [8, "cols4"],
    ],
  );
  assert.ok(Math.abs(got.groups[0]!.ratio - 2.7) < 0.01);
  assert.ok(Math.abs(got.groups[1]!.ratio - 2.09) < 0.01);
  assert.ok(Math.abs(got.groups[2]!.ratio - 7.17) < 0.01);
  assert.equal(got.groups[0]!.midX, 139.9);
  assert.deepEqual(got.groups.map((g) => g.hgap), [0, 0, 0.0346]);
});

test("profile 导出器与主流导出器中线判据一致（OXR 目标卷路径）", () => {
  // 单一来源：两个导出器再导出的必须是同一个函数引用，而不是两份同逻辑副本
  assert.equal(collectProfileOptionMiddleGroups, collectOptionMiddleGroups);
  assert.equal(computeProfileOptionMiddleSummary, computeOptionMiddleSummary);
  const page = makePage([
    ...group(100, 16.46, 51, 228.8, 8),
    ...group(200, 21.53, 49, 229, 8),
    ...group(300, 6.28, 48, 228, 6),
  ]);
  // 每次调用各给一份独立信号队列（shift 会消费数组），保证两次调用可比
  const freshRates = () => {
    const sigs = [
      { rate: 0, hgap: 0 },
      { rate: 0.10235, hgap: 0 },
      { rate: 0, hgap: 0.0346 },
    ];
    return () => sigs.shift() ?? { rate: 0, hgap: 0 };
  };
  const mainGot = collectOptionMiddleGroups(page, freshRates());
  const profileGot = collectProfileOptionMiddleGroups(page, freshRates());
  // 完整输出深相等（OptionMiddlePage 全字段，不只是选挑的字段）
  assert.deepEqual(profileGot, mainGot);
  assert.deepEqual(
    profileGot.groups.map((g) => [g.groupStart, g.decision]),
    [
      [0, "cols2"],
      [4, "keep"],
      [8, "cols4"],
    ],
  );
  assert.equal(profileGot.groups[0]!.midX, 139.9);
});

test("collectOptionMiddleGroups：x 漂移/行距不均/字母不连续都不成组", () => {
  const ok = group(100, 12, 50, 200, 8);
  const cases: StageBlock[][] = [
    [ok[0]!, ok[1]!, ok[2]!, { ...ok[3]!, bbox: [90, 136, 240, 144] }], // x 漂移 40pt
    [ok[0]!, ok[1]!, ok[2]!, { ...ok[3]!, bbox: [50, 160, 200, 168] }], // 行距 12/12/24
    [block("题干", [50, 100, 200, 108]), ok[1]!, ok[2]!, ok[3]!], // 不以 A. 开头
    ok.slice(0, 3), // 不足四行
  ];
  for (const blocks of cases) {
    assert.deepEqual(collectOptionMiddleGroups(makePage(blocks), () => ({ rate: 0, hgap: 0 })).groups, []);
  }
});

test("真实样本几何：19页三组 ratio/rate/decision 与 Spec §6.2 一致（rate 注入，不渲染 PDF）", () => {
  // 几何取自《2026《高考必刷题•》新高考版》第19页 stages.json（index=18）。
  const blocks: StageBlock[] = Array.from({ length: 61 }, (_, i) => block(`题干${i}`, [0, 0, 1, 1]));
  const put = (start: number, x0: number, x1: number, ys: number[], h: number) => {
    ["A", "B", "C", "D"].forEach((letter, k) => {
      blocks[start + k] = block(`${letter}. 选项`, [x0, ys[k]!, x1, ys[k]! + h]);
    });
  };
  put(6, 51.1, 228.9, [200.4, 210.3, 220.2, 230.1], 6.8); // 题1：横排/2 列
  put(13, 48.9, 222.3, [319.9, 340.6, 361.4, 382.1], 9.5); // 题2：真竖排
  put(25, 47.4, 233.0, [548.2, 565.4, 582.6, 599.8], 11.9); // 题3：2×2

  const sigs = new Map<number, { rate: number; hgap: number }>([
    [200.4, { rate: 0, hgap: 0 }],
    [319.9, { rate: 0.10235, hgap: 0 }],
    [548.2, { rate: 0, hgap: 0 }],
  ]);
  const got = collectOptionMiddleGroups(
    makePage(blocks),
    (bbox) => sigs.get(Math.round(bbox[1] * 10) / 10) ?? { rate: 0, hgap: 0 },
  );
  assert.ok(got.groups.every((g) => typeof g.hgap === "number"), "每组须带 hgap 字段");
  assert.deepEqual(
    got.groups.map((g) => g.groupStart),
    [6, 13, 25],
  );
  assert.deepEqual(
    got.groups.map((g) => g.decision),
    ["cols2", "keep", "cols2"],
  );
  assert.ok(Math.abs(got.groups[0]!.ratio - 4.49) < 0.01);
  assert.ok(Math.abs(got.groups[1]!.ratio - 2.09) < 0.01);
  assert.ok(Math.abs(got.groups[2]!.ratio - 2.7) < 0.01);
  assert.equal(got.groups[0]!.rate, 0);
  assert.ok(got.groups[1]!.rate > 0.1);
  assert.equal(got.groups[2]!.rate, 0);
});

test("computeOptionMiddleSummary：灰度夹具走 inkRateAtMidline，白/黑中线分别判 2 列/保持", () => {
  // 单一来源：profile 与主流导出器再导出的汇总函数必须是同一个引用
  assert.equal(computeProfileOptionMiddleSummary, computeOptionMiddleSummary);
  // 这里页高必须与夹具图高一致（100pt ↔ 100px），否则 pt→px 换算会落到白区
  const page = { index: 0, width: 100, height: 100, blocks: group(20, 8, 10, 90, 6) };
  const white = { width: 100, height: 100, data: new Uint8Array(100 * 100).fill(255) };
  const darkData = new Uint8Array(100 * 100).fill(255);
  for (let y = 20; y < 80; y++) for (let x = 44; x < 56; x++) darkData[y * 100 + x] = 0;
  const dark = { width: 100, height: 100, data: darkData };
  const pages = [page, { ...page, index: 1 }];
  const images = [white, dark];

  const mainSummary = computeOptionMiddleSummary(pages, images, 100);
  const profileSummary = computeProfileOptionMiddleSummary(pages, images, 100);
  // 同一 fixture 两次调用的完整汇总对象深相等（dpi/bandPt/inkEmpty/cols4Ratio + 每页每组全字段）
  assert.deepEqual(profileSummary, mainSummary);
  assert.equal(mainSummary.bandPt, MIDLINE_BAND_PT);
  assert.equal(mainSummary.inkEmpty, MIDLINE_INK_EMPTY);
  assert.ok(mainSummary.pages.every((p) => p.groups.every((g) => typeof g.hgap === "number")));
  assert.deepEqual(
    mainSummary.pages.map((p) => p.groups[0]?.decision),
    ["cols2", "keep"],
  );
  assert.equal(mainSummary.pages[0]!.groups[0]!.rate, 0);
  assert.ok(mainSummary.pages[1]!.groups[0]!.rate > 0.3);
  assert.throws(() => computeOptionMiddleSummary([page], [white, dark], 100), /灰度页数/);
  assert.throws(() => computeProfileOptionMiddleSummary([page], [white, dark], 100), /灰度页数/);
});

test("真实产物（若已导出）：第19页三组的注入结果与 Spec §6.2 一致", (t) => {
  const path = "data/out/2026《高考必刷题•》新高考版/stages.json";
  if (!existsSync(path)) {
    t.skip("未导出该快照；纯函数门已覆盖判据");
    return;
  }
  const snap = JSON.parse(readFileSync(path, "utf8")) as {
    pages: Array<{ index: number; optionMiddle?: { groups: Array<{ groupStart: number; rate: number; decision: string }> } }>;
  };
  const page = snap.pages[18];
  if (!page?.optionMiddle) {
    t.skip("快照未注入 optionMiddle（无原卷 PDF / pdftoppm 缺失，已写 optionMiddleError）");
    return;
  }
  const byStart = new Map(page.optionMiddle.groups.map((g) => [g.groupStart, g]));
  const q1 = byStart.get(6);
  const q2 = byStart.get(13);
  const q3 = byStart.get(25);
  assert.ok(q1 && q2 && q3, "第19页三组都应落库");
  assert.equal(q1.decision, "cols2");
  assert.equal(q2.decision, "keep");
  assert.equal(q3.decision, "cols2");
  assert.ok(q1.rate < MIDLINE_INK_EMPTY);
  // Spec §6.2 的 10.235% 是早期 ±14pt 取样；T01 校准后取 ±6pt，同一样本实测 13.1%。
  // 两者都远高于 INK_EMPTY=0.005，判定同为「保持竖排」——这里只守这个不变量。
  assert.ok(q2.rate > 0.06 && q2.rate < 0.2, `题2 墨迹率应显著非空，实际 ${q2.rate}`);
  assert.ok(q3.rate < MIDLINE_INK_EMPTY);
});
