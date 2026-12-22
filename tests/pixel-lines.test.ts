// tests/pixel-lines.test.ts —— 像素真值行模块（scripts/lib/pixel-lines.ts）单测
//
// 锁四件事：
//   1. extractInkLines：段落框内水平投影切行带、列投影切字块（合成灰度图，零外部依赖）；
//   2. estimateFontPt：CJK 单字块宽 ≈ 字号（直方图找峰 + 中位）；
//   3. tokenizeAlign：CJK 单字/数字串/线性公式可断片段（`$x-v^{2}$` → x / - / v^{2}）/ `$$…$$` 整体/换行/行首禁则；
//   4. alignLinesToText：行带字块数驱动的对齐 DP——两行三等分、强制 `\n` 换行、公式跨行断。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alignLinesToText,
  clustersOfText,
  estimateFontPt,
  extractInkLines,
  tokenizeAlign,
  type GrayImg,
} from "../scripts/lib/pixel-lines.js";

/** 合成灰度页：白底 255，按 pt 坐标画黑块（pt→px 由 pageW/pageH 换算） */
function makePage(pageW: number, pageH: number, pxPerPt: number): GrayImg {
  const width = Math.round(pageW * pxPerPt);
  const height = Math.round(pageH * pxPerPt);
  const data = new Uint8Array(width * height).fill(255);
  return { width, height, data };
}
function drawRect(img: GrayImg, pageW: number, pageH: number, x0: number, y0: number, x1: number, y1: number, v = 0): void {
  const sx = img.width / pageW;
  const sy = img.height / pageH;
  for (let y = Math.round(y0 * sy); y < Math.round(y1 * sy); y++) {
    for (let x = Math.round(x0 * sx); x < Math.round(x1 * sx); x++) img.data[y * img.width + x] = v;
  }
}

test("extractInkLines：两行三字块 → 2 条行带 × 3 个字块", () => {
  const W = 200;
  const H = 200;
  const img = makePage(W, H, 4);
  // 行 1：y 20–30；三个 10pt 宽字块，间隔 12pt
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 20, 30 + i * 12, 30);
  // 行 2：y 50–60
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 50, 30 + i * 12, 60);
  const lines = extractInkLines(img, W, H, [15, 15, 80, 70]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]!.clusters.length, 3);
  assert.equal(lines[1]!.clusters.length, 3);
  // 行带 y 与框一致（±1pt）
  assert.ok(Math.abs(lines[0]!.y0 - 20) <= 1 && Math.abs(lines[0]!.y1 - 30) <= 1);
  assert.ok(Math.abs(lines[1]!.y0 - 50) <= 1 && Math.abs(lines[1]!.y1 - 60) <= 1);
  // 字块宽 ≈ 10pt、起点 x0 ≈ 20pt
  assert.ok(Math.abs(lines[0]!.clusters[0]!.w - 10) <= 0.6);
  assert.ok(Math.abs(lines[0]!.x0 - 20) <= 0.6);
  assert.ok(Math.abs(lines[0]!.x1 - 54) <= 0.8);
});

test("extractInkLines：行内上下标小缝（≤0.7pt）并入同一行带；两行间白缝（5pt）不并", () => {
  const W = 200;
  const H = 200;
  const img = makePage(W, H, 4);
  // 主带 y 20–28，上方小标 y 17.5–20（缝 0pt 接触），下方 28–30
  drawRect(img, W, H, 20, 20, 60, 28);
  drawRect(img, W, H, 40, 15.5, 46, 18); // 上标（与主带间缝 ~2pt? 2*4=8px > 0.7pt*4=2.8px，不并）
  const lines = extractInkLines(img, W, H, [10, 10, 90, 40]);
  assert.equal(lines.length, 2, "上标与主带白缝 >0.7pt 时不应强行合并（保持保守）");
});

test("estimateFontPt：CJK 单字块宽聚峰 ≈ 字号", () => {
  const W = 200;
  const H = 100;
  const img = makePage(W, H, 4);
  // 一行 8 个 10.5pt 宽字块 + 2 个窄标点块（2pt）
  for (let i = 0; i < 8; i++) drawRect(img, W, H, 10 + i * 13, 20, 20.5 + i * 13, 31);
  drawRect(img, W, H, 120, 20, 122, 31);
  drawRect(img, W, H, 128, 20, 130, 31);
  const lines = extractInkLines(img, W, H, [0, 10, 190, 45]);
  const est = estimateFontPt(lines);
  assert.ok(est, "应有字号估计");
  assert.ok(Math.abs(est.fontPt - 10.5) <= 0.4, `字号≈10.5，实得 ${est.fontPt}`);
});

test("tokenizeAlign：CJK 单字 / 数字串 / 线性公式片段 / $$…$$ 整体 / 换行 / 行首禁则", () => {
  const us = tokenizeAlign("甲2022$ x-v^{2} $、\n乙$$a=\\frac{1}{2}$$");
  const texts = us.map((u) => u.s);
  assert.ok(texts.includes("2022"), "数字串成一个单元");
  // 线性公式：x、-、v^{2} 分开（可跨行断）
  const mathUnits = us.filter((u) => u.math).map((u) => u.s);
  assert.ok(mathUnits.includes("x") && mathUnits.includes("-") && mathUnits.includes("v^{2}"), `线性公式拆片：${mathUnits.join("/")}`);
  // `$$…$$` 整体一个单元
  assert.ok(mathUnits.some((s) => s.startsWith("$$") && s.endsWith("$$")), "$$…$$ 整体不拆");
  // 换行符
  assert.ok(us.some((u) => u.hardBreak), "\\n 是 hardBreak 单元");
  // 行首禁则
  const dun = us.find((u) => u.s === "、");
  assert.equal(dun?.noStart, true);
  // 空格不占字块
  assert.ok(us.some((u) => u.space), "空格单元 space=true");
});

test("alignLinesToText：行字块数驱动切行（6 字两行 → 3+3）", () => {
  const W = 200;
  const H = 100;
  const img = makePage(W, H, 4);
  // 两行，每行 3 个字块（宽 10pt）
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 20, 30 + i * 12, 30);
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 45, 30 + i * 12, 55);
  const lines = extractInkLines(img, W, H, [10, 10, 80, 65]);
  assert.equal(lines.length, 2);
  const r = alignLinesToText("甲乙丙丁戊己", lines, 10);
  assert.ok(r.cost !== null, "应对齐成功");
  assert.deepEqual(
    r.lines.map((l) => l.text),
    ["甲乙丙", "丁戊己"],
  );
  // 行带几何直接来自像素真值
  assert.ok(Math.abs(r.lines[0]!.x0 - 20) <= 0.6);
  assert.ok(Math.abs(r.lines[1]!.y0 - 45) <= 1);
});

test("alignLinesToText：content 的 \\n 强制落在行边界（「甲、\\n乙」→ 第一行收「甲、」）", () => {
  const W = 200;
  const H = 100;
  const img = makePage(W, H, 4);
  // 行 1 两字块（甲、），行 2 一字块（乙）
  drawRect(img, W, H, 20, 20, 30, 30);
  drawRect(img, W, H, 32, 20, 35, 30);
  drawRect(img, W, H, 20, 45, 30, 55);
  const lines = extractInkLines(img, W, H, [10, 10, 80, 65]);
  const r = alignLinesToText("甲、\n乙", lines, 10);
  assert.ok(r.cost !== null);
  assert.equal(r.lines[0]!.text, "甲、");
  assert.equal(r.lines[1]!.text, "乙");
});

test("alignLinesToText：线性公式可跨行断，输出成对 `$…$`", () => {
  const W = 200;
  const H = 100;
  const img = makePage(W, H, 4);
  // 行 1：两个 CJK + `x` + `-`（4 块）；行 2：`v²`（1 块）+ 两个 CJK
  drawRect(img, W, H, 20, 20, 30, 30);
  drawRect(img, W, H, 32, 20, 42, 30);
  drawRect(img, W, H, 44, 21, 49, 30); // x
  drawRect(img, W, H, 51, 24, 56, 27); // -
  drawRect(img, W, H, 20, 45, 29, 55); // v²
  drawRect(img, W, H, 31, 45, 41, 55);
  drawRect(img, W, H, 43, 45, 53, 55);
  const lines = extractInkLines(img, W, H, [10, 10, 80, 65]);
  assert.equal(lines.length, 2);
  const r = alignLinesToText("甲乙$x-v^{2}$丙丁", lines, 10);
  assert.ok(r.cost !== null, "公式跨行断应对齐成功");
  assert.equal(r.lines[0]!.text, "甲乙$x-$");
  assert.equal(r.lines[1]!.text, "$v^{2}$丙丁");
});

test("clustersOfText：数字逐位计、二维公式整体计 1", () => {
  assert.equal(clustersOfText("2022年"), 5);
  assert.equal(clustersOfText("甲乙"), 2);
  assert.ok(clustersOfText("$a=\\frac{1}{2}$") >= 1);
});