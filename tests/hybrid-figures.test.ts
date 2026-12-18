// tests/hybrid-figures.test.ts —— 混合补图纯几何匹配单测（免费 OXR Picture 补付费漏图）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { cropRect, matchHybridPictures } from "../scripts/lib/hybrid-figures.js";

const PAGE = { width: 596, height: 820.9 };
const RASTER = { width: 1000, height: 1379 };

test("免费 Picture 命中候选簇：换算 pt 并返回匹配", () => {
  const cands = [{ bbox: [431, 267, 541, 318] as [number, number, number, number] }];
  // 像素 [723,448,907,534] → pt ≈ [430.9,266.7,540.6,317.8]
  const pics = [{ bbox: [723, 448, 907, 534] as [number, number, number, number] }];
  const m = matchHybridPictures({ candidates: cands, pictures: pics, existingImages: [], pageSize: PAGE, rasterSize: RASTER });
  assert.equal(m.length, 1);
  assert.ok(Math.abs(m[0]!.bboxPt[0] - 430.9) < 1);
  assert.ok(m[0]!.coverage > 0.9);
});

test("已付费 image 块覆盖的 Picture 跳过；qrcode 块覆盖的跳过", () => {
  const cands = [{ bbox: [430, 266, 541, 318] as [number, number, number, number] }];
  const pics = [{ bbox: [723, 448, 907, 534] as [number, number, number, number] }];
  const covered = matchHybridPictures({
    candidates: cands,
    pictures: pics,
    existingImages: [[430, 266, 541, 318]],
    pageSize: PAGE,
    rasterSize: RASTER,
  });
  assert.equal(covered.length, 0, "付费已有同位置图块不应重复补");
  const qr = matchHybridPictures({
    candidates: cands,
    pictures: pics,
    existingImages: [],
    qrcodeBoxes: [[430, 266, 541, 318]],
    pageSize: PAGE,
    rasterSize: RASTER,
  });
  assert.equal(qr.length, 0, "落在付费 qrcode 块上的 Picture 不当作配图");
});

test("过小/长宽比不符的 Picture 不匹配；不重叠的不匹配", () => {
  const cands = [{ bbox: [430, 266, 541, 318] as [number, number, number, number] }];
  const tiny = matchHybridPictures({
    candidates: cands,
    pictures: [{ bbox: [723, 448, 750, 470] }],
    existingImages: [],
    pageSize: PAGE,
    rasterSize: RASTER,
  });
  assert.equal(tiny.length, 0);
  const far = matchHybridPictures({
    candidates: cands,
    pictures: [{ bbox: [100, 100, 300, 200] }],
    existingImages: [],
    pageSize: PAGE,
    rasterSize: RASTER,
  });
  assert.equal(far.length, 0);
});

test("cropRect：pt→栅格像素 + pad 且钳到图内", () => {
  const r = cropRect([430.9, 266.7, 540.6, 317.8], PAGE, RASTER, 2);
  assert.ok(Math.abs(r.x - 721) <= 1 && Math.abs(r.y - 446) <= 1);
  assert.ok(r.w > 180 && r.h > 80);
  const edge = cropRect([0, 0, 5, 5], PAGE, RASTER, 10);
  assert.equal(edge.x, 0);
  assert.equal(edge.y, 0);
});
