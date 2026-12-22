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
  lineWidthsBalanced,
  pruneNonTextLines,
  tokenizeAlign,
  type GrayImg,
  type InkLine,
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

test("extractInkLines：窄上标与主行白缝 ≤3pt 且落在主带内 → 并回同一行（碎片合并）", () => {
  const W = 200;
  const H = 200;
  const img = makePage(W, H, 4);
  // 主带 3 个字块 y 20–28 x 20–54；上标 y 15.5–18（与主带缝 2pt），水平落在主带范围内
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 20, 30 + i * 12, 28);
  drawRect(img, W, H, 34, 15.5, 40, 18);
  const lines = extractInkLines(img, W, H, [10, 10, 90, 40]);
  assert.equal(lines.length, 1, "上标是同一行的字，应并回主行带");
  // 但若与主行隔得远（>3pt），仍应是独立带（不误并）
  const img2 = makePage(W, H, 4);
  for (let i = 0; i < 3; i++) drawRect(img2, W, H, 20 + i * 12, 20, 30 + i * 12, 28);
  drawRect(img2, W, H, 34, 8, 40, 12); // 白缝 8pt
  const lines2 = extractInkLines(img2, W, H, [10, 5, 90, 40]);
  assert.equal(lines2.length, 2, "白缝 >3pt 的上下带不应合并");
});

test("extractInkLines：excludeBoxes 内的插图块不参与行带与字块", () => {
  const W = 200;
  const H = 100;
  const img = makePage(W, H, 4);
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 20, 30 + i * 12, 30);
  drawRect(img, W, H, 90, 15, 140, 50); // 段落框内的插图块
  const withEx = extractInkLines(img, W, H, [10, 10, 170, 60], { excludeBoxes: [[90, 15, 140, 50]] });
  assert.equal(withEx.length, 1);
  assert.equal(withEx[0]!.clusters.length, 3);
  assert.ok(withEx[0]!.x1 < 60, "排除框里的插图不应进入 x1");
  const without = extractInkLines(img, W, H, [10, 10, 170, 60]);
  assert.ok(without.some((l) => l.x1 > 80), "不传 excludeBoxes 时插图块会被当成墨迹");
});

test("extractInkLines：横跨相邻字块的长图线（连通域大跨度）被清掉，不会把字粘成巨块", () => {
  const W = 200;
  const H = 100;
  const img = makePage(W, H, 4);
  for (let i = 0; i < 3; i++) drawRect(img, W, H, 20 + i * 12, 20, 30 + i * 12, 30);
  drawRect(img, W, H, 60, 24, 160, 25); // 与文字同一行带、长 100pt 的图线
  const lines = extractInkLines(img, W, H, [10, 10, 170, 50]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.clusters.length, 3, "图线被清理后只剩 3 个字块");
  assert.ok(lines[0]!.x1 < 60);
});

test("pruneNonTextLines：标题下装饰细带（<0.25×字号）与白字徽章碎点（无字号 <3pt）被丢弃", () => {
  const W = 200;
  const H = 120;
  const img = makePage(W, H, 4);
  drawRect(img, W, H, 20, 20, 70, 40); // 标题行带高 20pt
  drawRect(img, W, H, 20, 50, 120, 54); // 装饰横线带高 4pt（与标题隔 10pt）
  const lines = extractInkLines(img, W, H, [10, 10, 170, 90]);
  assert.equal(lines.length, 2);
  assert.equal(pruneNonTextLines(lines, 20).length, 1, "字号 20pt 时 4pt 装饰带应被丢弃");
  // 无字号（白字蓝底徽章量不到字号）：只有 <3pt 碎点时整块应被清空
  const onlyTiny = lines.map((l) => ({ ...l, y1: l.y0 + 2 }));
  assert.equal(pruneNonTextLines(onlyTiny, null).length, 0);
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

/** 直接构造像素行带（不画图）：给定每行字块宽（pt） */
function lineOf(y: number, widths: number[]): InkLine {
  let x = 20;
  const clusters = widths.map((w) => {
    const c = { x0: x, x1: x + w, w };
    x += w + 2;
    return c;
  });
  return {
    y0: y,
    y1: y + 10,
    x0: clusters[0]!.x0,
    x1: clusters[clusters.length - 1]!.x1,
    clusters,
    inkPx: 100,
  };
}

test("alignLinesToText：单行段落直通（字块再少也不判死）", () => {
  const r = alignLinesToText("甲", [lineOf(20, [10])], 10);
  assert.equal(r.cost, 0);
  assert.equal(r.lines[0]!.text, "甲");
});

test("alignLinesToText：字号量不到（fontPt=0）时用字块宽中位兜底", () => {
  const lines = [lineOf(20, [10, 10, 10]), lineOf(40, [10, 10, 10])];
  const r = alignLinesToText("甲乙丙丁戊己", lines, 0);
  assert.ok(r.cost !== null, "字号为 0 不应导致整段失败");
  assert.deepEqual(r.lines.map((l) => l.text), ["甲乙丙", "丁戊己"]);
});

test("alignLinesToText：二维公式被切成 >5 个字块也能对齐（maxM 从 5 放宽到 14）", () => {
  const lines = [lineOf(20, [10, 10, 10, 10]), lineOf(40, [5, 5, 5, 5, 5, 5, 5, 5])];
  const r = alignLinesToText("甲乙丙丁$$a=\\frac{1}{2}$$", lines, 10);
  assert.ok(r.cost !== null, "8 块二维公式不应因旧上限 5 判死");
  assert.ok(r.lines[1]!.text.includes("\\frac{1}{2}"), `行2=${r.lines[1]!.text}`);
});

test("alignLinesToText：标点比字块多（窄单元不占字块）仍能对齐", () => {
  // 像素 2 行共 3 个字块：第 1 行 2 块（甲、乙），第 2 行 1 块（丙）；文本多一个顿号
  const lines = [lineOf(20, [10, 10]), lineOf(40, [10])];
  const r = alignLinesToText("甲、乙丙", lines, 10);
  assert.ok(r.cost !== null, "多一个窄标点不应判死");
  assert.deepEqual(r.lines.map((l) => l.text), ["甲、乙", "丙"]);
});

test("clustersOfText：数字逐位计、二维公式整体计 1", () => {
  assert.equal(clustersOfText("2022年"), 5);
  assert.equal(clustersOfText("甲乙"), 2);
  assert.ok(clustersOfText("$a=\\frac{1}{2}$") >= 1);
});
test("alignLinesToText：显式换行数=像素行数 → 一行对一行直配，不把 A/B 并成一行", () => {
  // 教材基础练 p35 实测：4 行选项 A/B/C/D，DP 曾把 A+B 并到第一行、D 裂成两半
  const lines = [lineOf(20, [8, 8, 8]), lineOf(40, [8, 8, 8]), lineOf(60, [8, 8, 8]), lineOf(80, [8, 8, 8])];
  const text = "A. 甲\nB. 乙\nC. 丙\nD. 丁";
  const r = alignLinesToText(text, lines, 10);
  assert.deepEqual(r.lines.map((l) => l.text), ["A. 甲", "B. 乙", "C. 丙", "D. 丁"]);
  assert.equal(r.cost, 0);
});

test("lineWidthsBalanced：整行文本配到续行窄带 → 拒收；正常公式行通过", () => {
  // 2023 物理 p231：D 行估算 206pt 被配到续行“不变”22pt 带；p149：217pt → 50pt 公式带
  assert.equal(lineWidthsBalanced([130, 123, 206, 206], [228, 107, 227, 22]), false);
  assert.equal(lineWidthsBalanced([40, 86, 47, 96, 51, 217], [96, 114, 57, 114, 51, 50]), false);
  // 正常：长公式行估算略高于墨宽 / 窄墨带配短文本（单独一行不启用上下界）
  assert.equal(lineWidthsBalanced([100, 145], [100, 120]), true);
  assert.equal(lineWidthsBalanced([41], [50]), true);
});
