// tests/missing-figures.test.ts —— 疑似漏图检测（原卷页图成块墨迹簇 vs image 块认领）单测。
// 锁住：① 成块线图/实心图簇被检出；② 已有 image 块覆盖的簇不算漏图；
// ③ 单行正文高度不够、小图标尺寸不够，不误报；④ 基本落在二维公式宿主文本块内的跨行公式墨迹不误报（仅浅重叠的配图不误杀，反馈 #32）；
// ⑤ 基线稳定键格式。
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Raster } from "../scripts/lib/inline-image-place.js";
import {
  MISSING_FIGURE_DEFAULTS,
  classifyMissingFigure,
  findInkClusters,
  findMissingFigures,
  missingFigureKey,
} from "../scripts/lib/missing-figures.js";

const W = 1000;
const H = 1400;
const PAGE = { width: 596, height: 820.9 };

function blank(): Raster {
  return { width: W, height: H, ink: new Float32Array(W * H) };
}
function setPx(r: Raster, x: number, y: number, v = 255): void {
  if (x >= 0 && y >= 0 && x < W && y < H) r.ink[y * W + x] = v;
}
function line(r: Raster, x0: number, y0: number, x1: number, y1: number, thick = 1): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let k = 0; k <= steps; k++) {
    const x = Math.round(x0 + ((x1 - x0) * k) / steps);
    const y = Math.round(y0 + ((y1 - y0) * k) / steps);
    for (let dx = -thick; dx <= thick; dx++) for (let dy = -thick; dy <= thick; dy++) setPx(r, x + dx, y + dy);
  }
}
/** 画一个「图形」：矩形框 + 对角线（模拟物理配图线稿）。 */
function drawFigure(r: Raster, x0: number, y0: number, w: number, h: number): void {
  line(r, x0, y0, x0 + w, y0);
  line(r, x0, y0 + h, x0 + w, y0 + h);
  line(r, x0, y0, x0, y0 + h);
  line(r, x0 + w, y0, x0 + w, y0 + h);
  line(r, x0, y0, x0 + w, y0 + h);
}

test("成块线图被检出；pt 坐标落在页内且尺寸合理", () => {
  const r = blank();
  // 像素 400..520 × 400..520 → pt ≈ 238..310 × 235..305（约 71×70pt）
  drawFigure(r, 400, 400, 120, 120);
  const clusters = findInkClusters(r, PAGE);
  assert.equal(clusters.length, 1, `应检出 1 个簇，实际 ${JSON.stringify(clusters)}`);
  const b = clusters[0]!.bbox;
  assert.ok(b[0] > 230 && b[0] < 245, `x0=${b[0]}`);
  assert.ok(b[2] > 305 && b[2] < 320, `x1=${b[2]}`);
  assert.ok(b[1] > 225 && b[1] < 245, `y0=${b[1]}`);
  assert.ok(b[3] > 295 && b[3] < 315, `y1=${b[3]}`);
  assert.ok(clusters[0]!.inkDensity > 0.01 && clusters[0]!.inkDensity < 0.5);
});

test("已有 image 块覆盖的簇不算漏图；无 image 块时算漏图", () => {
  const r = blank();
  drawFigure(r, 400, 400, 120, 120);
  const missing = findMissingFigures(r, { ...PAGE, blocks: [] });
  assert.equal(missing.length, 1);
  const claimed = findMissingFigures(r, {
    ...PAGE,
    blocks: [{ kind: "image", bbox: [236, 232, 320, 310] }],
  });
  assert.equal(claimed.length, 0, "image 块覆盖后不应再报漏图");
  // 重叠只擦边（<20%）仍算未认领
  const edge = findMissingFigures(r, {
    ...PAGE,
    blocks: [{ kind: "image", bbox: [60, 60, 80, 80] }],
  });
  assert.equal(edge.length, 1);
});

test("单行正文高度 / 小图标尺寸不误报", () => {
  // 单行文字簇：高 20px ≈ 12pt < 30pt 阈值
  const r1 = blank();
  for (let x = 200; x < 700; x += 12) for (let dx = 0; dx < 6; dx++) setPx(r1, x + dx, 500);
  assert.equal(findInkClusters(r1, PAGE).length, 0, "单行高度不够不应检出");
  // 小图标：30×20px ≈ 18×12pt
  const r2 = blank();
  drawFigure(r2, 300, 500, 30, 20);
  assert.equal(findInkClusters(r2, PAGE).length, 0, "小图标不应检出");
});

test("跨行二维公式（宿主文本块含 \\frac/\\sqrt）不误报", () => {
  const r = blank();
  drawFigure(r, 400, 400, 120, 120);
  const bbox = findInkClusters(r, PAGE)[0]!.bbox;
  // 宿主文本块与候选重叠 >=15% 且含 \frac
  const hostCover = {
    kind: "text",
    text: "$\\frac{\\sqrt{3}}{2}mg$，方向沿斜面向下",
    bbox: [bbox[0], bbox[1], bbox[2] - 10, bbox[3]] as number[],
  };
  assert.equal(findMissingFigures(r, { ...PAGE, blocks: [hostCover] }).length, 0);
  // 宿主文本块只是普通行内 $F$：不排除（配图旁选项常带行内公式）
  const hostPlain = {
    kind: "text",
    text: "A. 拉力 $F$ 沿水平方向向右时",
    bbox: [bbox[0], bbox[1], bbox[2] - 10, bbox[3]] as number[],
  };
  assert.equal(findMissingFigures(r, { ...PAGE, blocks: [hostPlain] }).length, 1);
  // 选项行只横向压过图 ~21%（含 \sqrt 的选项块）：是配图不是公式，不得误杀（反馈 #32 p36 Q5 四圆柱图）
  const optLine = {
    kind: "text",
    text: "A. 力 $F$ 的最小值为 $\\sqrt{3}mg$",
    bbox: [bbox[0] - 40, bbox[1] + 2, bbox[2] + 10, bbox[1] + 14] as number[],
  };
  assert.equal(findMissingFigures(r, { ...PAGE, blocks: [optLine] }).length, 1);
});

test("行内二维公式被误当 Picture 的小碎片（≤80×40pt 落在含 \\frac/\\sqrt 行内）不误报", () => {
  // 27版主书 p76/p64 实测形态：免费 OXR 把行内根式/分式框成 Picture；字节检测须排除这一形态
  const r = blank();
  // 84×56px ≈ 50×33pt（1000×1400 → 596×820.9）
  drawFigure(r, 400, 400, 84, 56);
  const bbox = findInkClusters(r, PAGE)[0]!.bbox;
  const host = {
    kind: "text",
    text: "度大小为 $\\sqrt{\\frac{GM}{R+h_1}}$",
    bbox: [bbox[0] - 8, bbox[1] + 5, bbox[2] + 60, bbox[1] + 28] as number[],
  };
  assert.equal(findMissingFigures(r, { ...PAGE, blocks: [host] }).length, 0, "行内公式碎片应排除");
  // 同一几何位置若宿主行没有二维公式特征：仍是疑似漏图
  const plainHost = { ...host, text: "普通说明文字，没有分式根式" };
  assert.equal(findMissingFigures(r, { ...PAGE, blocks: [plainHost] }).length, 1);
  // 尺寸超出碎片阈值（>80pt 宽）的真配图即使压过公式行也不排除（参考 p36 Q5）
  const r2 = blank();
  drawFigure(r2, 400, 400, 160, 80); // ≈95×47pt
  const b2 = findInkClusters(r2, PAGE)[0]!.bbox;
  const host2 = { kind: "text", text: "$\\frac{a}{b}$", bbox: [b2[0], b2[1] + 8, b2[2] + 40, b2[1] + 30] as number[] };
  assert.equal(findMissingFigures(r2, { ...PAGE, blocks: [host2] }).length, 1);
});

test("基线稳定键：页号 + 四舍五入 bbox", () => {
  assert.equal(missingFigureKey(30, [469.1, 236.5, 537.0, 291.9]), "p30|469,237,537,292");
  assert.equal(missingFigureKey(0, [1.4, 2.6, 3.2, 4.5]), "p0|1,3,3,5");
});

test("默认参数：阈值与尺寸常量明确（避免被静默改松）", () => {
  assert.equal(MISSING_FIGURE_DEFAULTS.inkThreshold, 140);
  assert.equal(MISSING_FIGURE_DEFAULTS.minHeightPt, 30);
  assert.equal(MISSING_FIGURE_DEFAULTS.imageOverlapMax, 0.2);
});


test("B-124 三分类：页眉/二维码→decoration，公式行内小簇→formula，普通配图→figure", () => {
  const mk = (bbox: [number, number, number, number], density = 0.05) => ({
    bbox,
    pxW: 100,
    pxH: 100,
    inkDensity: density,
  });
  const page = {
    width: PAGE.width,
    height: PAGE.height,
    blocks: [
      { kind: "text", bbox: [100, 200, 300, 215], text: "选项 $a=\\sqrt{\\frac{x}{y}}$" },
    ],
  };
  assert.equal(classifyMissingFigure(mk([40, 70, 80, 110], 0.5), page), "decoration"); // 页眉带
  assert.equal(classifyMissingFigure(mk([480, 300, 540, 360], 0.4), page), "decoration"); // 小方块高密度
  assert.equal(classifyMissingFigure(mk([130, 198, 210, 214]), page), "formula"); // 落在公式行内
  assert.equal(classifyMissingFigure(mk([120, 400, 220, 480]), page), "figure");
});
