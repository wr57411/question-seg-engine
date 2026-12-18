// tests/inline-image-place.test.ts —— 内嵌图原位校准（反馈 #29）纯逻辑锁：
//   PNG 解码 / 模板匹配定位（合成图已知位置尺寸）/ 批量校准落盘无页图时如实记 missed。
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  _pngCrc32,
  decodePngInk,
  imagePxToPt,
  locateInlineImage,
  placeInlineImages,
  resizeInk,
  resolvePageRaster,
  type Raster,
} from "../scripts/lib/inline-image-place.js";

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(_pngCrc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

/** 8-bit 灰度 PNG 编码（filter 0；与 pdftoppm 产物同族，供解码往返测试） */
function encodeGrayPng(w: number, h: number, gray: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type gray
  const raw = Buffer.alloc(h * (w + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = gray[y * w + x]!;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function pattern(w: number, h: number): Raster {
  const ink = new Float32Array(w * h);
  let seed = 7;
  for (let i = 0; i < ink.length; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    ink[i] = seed % 251;
  }
  return { width: w, height: h, ink };
}

test("PNG 解码：灰度/灰度值往返为 ink = 255 - gray", () => {
  const w = 5;
  const h = 3;
  const gray = new Uint8Array([0, 30, 60, 120, 255, 255, 200, 100, 50, 0, 10, 20, 30, 40, 50]);
  const r = decodePngInk(encodeGrayPng(w, h, gray));
  assert.equal(r.width, w);
  assert.equal(r.height, h);
  for (let i = 0; i < gray.length; i++) assert.ok(Math.abs(r.ink[i]! - (255 - gray[i]!)) < 0.51, `pixel ${i}`);
});

test("模板匹配：合成页上准确还原内嵌图位置与尺寸（150dpi 尺寸口径）", () => {
  const page: Raster = { width: 200, height: 260, ink: new Float32Array(200 * 260) };
  // 提取图 100×50 px ⇒ 150dpi 显示 48×24pt；页栅格 1px/pt ⇒ 模板 48×24px
  const img = pattern(100, 50);
  const tpl = resizeInk(img, 48, 24);
  const px = 70;
  const py = 100;
  for (let y = 0; y < 24; y++) for (let x = 0; x < 48; x++) page.ink[(py + y) * 200 + px + x] = tpl.ink[y * 48 + x]!;
  const hit = locateInlineImage({ page, pagePtW: 200, pagePtH: 260, img, hintPt: [40, 70, 180, 180] });
  assert.ok(hit, "应命中");
  assert.ok(hit.score > 0.98, `score=${hit.score}`);
  assert.ok(Math.abs(hit.bbox[0] - px) <= 1 && Math.abs(hit.bbox[1] - py) <= 1, `位置偏差过大：${hit.bbox}`);
  assert.ok(Math.abs(hit.bbox[2] - hit.bbox[0] - imagePxToPt(100)) <= 1, `尺寸不符：${hit.bbox}`);
  assert.ok(Math.abs(hit.bbox[3] - hit.bbox[1] - imagePxToPt(50)) <= 1, `高度不符：${hit.bbox}`);
});

test("批量校准：inline 块就地更新 bbox 并标 imgPlaced；缺页图如实记 missed（不静默）", () => {
  const dir = mkdtempSync(join(tmpdir(), "qseg-inline-"));
  try {
    mkdirSync(join(dir, "pages"), { recursive: true });
    mkdirSync(join(dir, "images"), { recursive: true });
    const page: Raster = { width: 200, height: 260, ink: new Float32Array(200 * 260) };
    for (let i = 0; i < page.ink.length; i++) page.ink[i] = i % 7 === 0 ? 200 : 0;
    // 提取图 50×25 px（显示 24×12pt），页栅格下 24×12px
    const img = pattern(50, 25);
    const tpl = resizeInk(img, 24, 12);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 24; x++) page.ink[(60 + y) * 200 + 80 + x] = tpl.ink[y * 24 + x]!;
    writeFileSync(join(dir, "pages", "page-001.png"), encodeGrayPng(200, 260, Uint8Array.from(page.ink, (v) => Math.round(255 - v))));
    writeFileSync(join(dir, "images", "t.png"), encodeGrayPng(50, 25, Uint8Array.from(img.ink, (v) => Math.round(255 - v))));
    const snapshot = {
      pages: [
        {
          index: 0,
          width: 200,
          height: 260,
          blocks: [
            { i: 0, kind: "image", bbox: [10, 10, 22, 22], img: "t.png", inline: true, inlineHost: [50, 50, 190, 120] },
            { i: 1, kind: "image", bbox: [10, 10, 22, 22], img: "t.png" },
          ],
        },
        { index: 1, width: 200, height: 260, blocks: [{ i: 0, kind: "image", bbox: [0, 0, 10, 10], img: "t.png", inline: true }] },
      ],
    };
    const rep = placeInlineImages(snapshot, dir);
    assert.equal(rep.placed, 1);
    assert.equal(rep.missed, 1);
    const b = snapshot.pages[0]!.blocks[0]! as { imgPlaced?: boolean; bbox: number[] };
    assert.equal(b.imgPlaced, true);
    assert.ok(Math.abs(b.bbox[0]! - 80) <= 1.5 && Math.abs(b.bbox[1]! - 60) <= 1.5, `bbox=${b.bbox}`);
    const nonInline = snapshot.pages[0]!.blocks[1]! as { imgPlaced?: boolean; bbox: number[] };
    assert.equal(nonInline.imgPlaced, undefined, "非 inline 图不得被自动改位");
    assert.deepEqual(nonInline.bbox, [10, 10, 22, 22]);
    assert.equal(rep.details.find((d) => d.page === 2)?.reason, "no-page-raster");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("页栅格命名兼容：page-001 / page-01 / page-1 都能解析（历史产物混用）", () => {
  const dir = mkdtempSync(join(tmpdir(), "qseg-page-name-"));
  try {
    assert.equal(resolvePageRaster(dir, 1), null);
    writeFileSync(join(dir, "page-1.png"), Buffer.from([1]));
    assert.equal(resolvePageRaster(dir, 1), join(dir, "page-1.png"));
    writeFileSync(join(dir, "page-01.png"), Buffer.from([1]));
    assert.equal(resolvePageRaster(dir, 1), join(dir, "page-01.png"));
    writeFileSync(join(dir, "page-001.png"), Buffer.from([1]));
    assert.equal(resolvePageRaster(dir, 1), join(dir, "page-001.png"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
