// tests/trim-image-margins.test.ts —— fb #34「图片裁白边」（scripts/lib/trim-image-margins.ts）回归锁。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  ASPECT_EPS,
  cropRectFor,
  decodePng,
  encodeCroppedPng,
  inkBBox,
  trimSnapshotImageMargins,
  type PngRaw,
} from "../scripts/lib/trim-image-margins.js";

/** 造一张 8-bit RGB 图：白底（含 1px 极淡灰边框模拟抗锯齿），中央黑色矩形 [50..89]×[60..99]。 */
function makePng(w: number, h: number, ink: [number, number, number, number]): PngRaw {
  const pixels = new Uint8Array(w * h * 3).fill(255);
  for (let y = ink[1]; y <= ink[3]; y++) {
    for (let x = ink[0]; x <= ink[2]; x++) {
      const p = (y * w + x) * 3;
      pixels[p] = 10;
      pixels[p + 1] = 10;
      pixels[p + 2] = 10;
    }
  }
  return { width: w, height: h, colorType: 2, channels: 3, pixels };
}

test("decode/encode/inkBBox：裁到墨迹框（含 1px 安全带）、墨迹位置与像素不丢", () => {
  const w = 140, h = 160;
  const src = makePng(w, h, [50, 60, 89, 99]);
  const png = encodeCroppedPng(src, [0, 0, w - 1, h - 1]);
  const dec = decodePng(png);
  assert.equal(dec.width, w);
  assert.equal(dec.height, h);
  const ink = inkBBox(dec)!;
  assert.deepEqual(ink, [50, 60, 89, 99]);
  const crop = cropRectFor(ink, w, h)!;
  assert.deepEqual(crop, [49, 59, 90, 100], "墨迹外留 1px 安全带");
  const out = decodePng(encodeCroppedPng(dec, crop));
  assert.equal(out.width, 42);
  assert.equal(out.height, 42);
  // 裁后墨迹再测 = 原墨迹在裁框内平移后的位置（白边已无）
  assert.deepEqual(inkBBox(out), [1, 1, 40, 40]);
});

test("cropRectFor：白边 ≤2px 不值得裁 / 无墨迹图不裁（返回 null）", () => {
  const w = 100, h = 50;
  // 墨迹占满（只差 0–1px 边）⇒ null
  assert.equal(cropRectFor([0, 0, 99, 49], w, h), null);
  assert.equal(cropRectFor([1, 0, 99, 49], w, h), null, "裁掉 1px 不值得（MIN_CUT_PX=3）");
  const src = makePng(w, h, [0, 0, 99, 49]);
  const blank = decodePng(encodeCroppedPng({ ...src, pixels: new Uint8Array(w * h * 3).fill(255) }, [0, 0, w - 1, h - 1]));
  assert.equal(inkBBox(blank), null, "纯白图无墨迹");
});

test("trimSnapshotImageMargins：裁图写 -t.png、bbox 按墨迹收紧（等比）、幂等、原图保留", () => {
  const dir = mkdtempSync(join(tmpdir(), "trim-img-"));
  try {
    const w = 200, h = 100;
    const png = encodeCroppedPng(makePng(w, h, [40, 20, 159, 79]), [0, 0, w - 1, h - 1]);
    writeFileSync(join(dir, "abc123.png"), png);
    // 块框：200×100pt（与图像素同比例 2:1）
    const snap = {
      pages: [
        {
          blocks: [
            { kind: "image", img: "abc123.png", bbox: [100, 50, 300, 150] },
            { kind: "text", bbox: [100, 160, 300, 172] },
          ],
        },
      ],
    };
    const rep = trimSnapshotImageMargins(snap, dir);
    assert.equal(rep.trimmed, 1);
    assert.equal(rep.failed, 0);
    const b = snap.pages[0]!.blocks[0]!;
    assert.equal(b.img, "abc123-t.png");
    // 裁框 [39,19,160,80]（122×62 px）在原 200×100pt 框（1pt/px）中的位置：
    // 左上 (100+39, 50+19)，等比 k=1 ⇒ 122×62
    const [x0, y0, x1, y1] = b.bbox!;
    assert.ok(Math.abs(x0! - 139) < 0.02 && Math.abs(y0! - 69) < 0.02, `bbox 左上 ${x0},${y0}`);
    assert.ok(Math.abs(x1! - x0! - 122) < 0.05 && Math.abs(y1! - y0! - 62) < 0.05, `bbox 尺寸 ${x1! - x0!}×${y1! - y0!}`);
    // 长宽比 = 裁后图自然比（122/62）—— contain 不再内嵌留白
    const nt = decodePng(readFileSync(join(dir, "abc123-t.png")));
    assert.ok(Math.abs((x1! - x0!) / (y1! - y0!) / (nt.width / nt.height) - 1) < 0.005);
    // 原图仍在、幂等（第二次运行：已 -t.png 跳过）
    assert.equal(readFileSync(join(dir, "abc123.png")).length, png.length);
    const rep2 = trimSnapshotImageMargins(snap, dir);
    assert.equal(rep2.trimmed, 0);
    assert.equal(rep2.unchanged, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("trimSnapshotImageMargins：框长宽比偏差 >1% 且无需裁边时，只缩偏长的一边校正到自然比", () => {
  const dir = mkdtempSync(join(tmpdir(), "trim-img-"));
  try {
    // 图 100×50（自然比 2.0），墨迹占满（无可裁白边）
    const png = encodeCroppedPng(makePng(100, 50, [0, 0, 99, 49]), [0, 0, 99, 49]);
    writeFileSync(join(dir, "full.png"), png);
    // 块框 100×50pt 但被上游给成 80×50（框比 1.6 vs 2.0，偏差 20%）
    const snap = { pages: [{ blocks: [{ kind: "image", img: "full.png", bbox: [10, 20, 90, 70] }] }] };
    const rep = trimSnapshotImageMargins(snap, dir);
    assert.equal(rep.trimmed, 0);
    assert.equal(rep.aspectFixed, 1);
    const [, , x1, y1] = snap.pages[0]!.blocks[0]!.bbox!;
    const a = (x1! - 10) / (y1! - 20);
    assert.ok(Math.abs(a / 2 - 1) <= 0.01, `校正后框比 ${a}`);
    assert.equal(x1, 90, "宽度是短边，保持不动");
    assert.ok(ASPECT_EPS < 0.02);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
