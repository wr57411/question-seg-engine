// scripts/lib/page-pixels.ts —— 原卷 PDF 页 → 像素（唯一渲染入口，供像素真值行 / 彩色徽章共用）
//
// 为什么单独抽：pdftoppm 的 PPM 解析、灰度换算以前写在 scripts/pixel-lines.ts 里；
// 接入主链（oxr-convert）后不能在两个地方各持一份（灰度和颜色口径一漂，像素尺子就对不上）。
// 300dpi 渲染一页约 0.25–0.4s；调用方按页缓存，不要重复渲染同一页。

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GrayImg } from "./pixel-lines.js";

export interface RgbImg {
  width: number;
  height: number;
  /** 行优先 RGB，每像素 3 字节 */
  data: Uint8Array;
}

/** 解析二进制 PPM（P6, maxval=255）。只认这一种（pdftoppm 默认输出）。 */
export function parsePpmRgb(buf: Uint8Array): RgbImg {
  let pos = 0;
  const tok = (): string => {
    for (;;) {
      while (pos < buf.length && (buf[pos]! <= 32 || buf[pos] === 35)) {
        if (buf[pos] === 35) while (pos < buf.length && buf[pos] !== 10) pos++;
        else pos++;
      }
      if (buf[pos] === 35) continue;
      break;
    }
    const s = pos;
    while (pos < buf.length && buf[pos]! > 32) pos++;
    return Buffer.from(buf.subarray(s, pos)).toString("ascii");
  };
  if (tok() !== "P6") throw new Error("PPM 头不是 P6");
  const width = Number(tok());
  const height = Number(tok());
  const maxv = Number(tok());
  if (!(width > 0 && height > 0)) throw new Error(`PPM 尺寸无效：${width}x${height}`);
  if (maxv !== 255) throw new Error(`不支持的 PPM maxval=${maxv}`);
  pos++; // maxval 后只吃一个空白（像素字节可能 <=32）
  const need = width * height * 3;
  const data = new Uint8Array(need);
  if (pos + need > buf.length) throw new Error(`PPM 像素不足：期望 ${need} 实际 ${buf.length - pos}`);
  data.set(buf.subarray(pos, pos + need));
  return { width, height, data };
}

/** 渲染单页为 RGB 像素（1-based 页码）。失败抛错，由调用方决定兜底/记录。 */
export function renderPageRgb(pdfPath: string, page1: number, dpi = 300): RgbImg {
  const dir = mkdtempSync(join(tmpdir(), "qseg-px-"));
  try {
    execFileSync("pdftoppm", ["-r", String(dpi), "-f", String(page1), "-l", String(page1), "-singlefile", pdfPath, join(dir, "p")], {
      timeout: 120_000,
      stdio: ["ignore", "ignore", "pipe"],
    });
    return parsePpmRgb(new Uint8Array(readFileSync(join(dir, "p.ppm"))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** RGB → 有效墨迹灰度（0=白纸，255=纯黑；彩色按与白色的欧氏距离，与 pixel-lines 口径一致）。 */
export function rgbToGray(rgb: RgbImg): GrayImg {
  const n = rgb.width * rgb.height;
  const data = new Uint8Array(n);
  const k = 1 / Math.sqrt(3);
  const d = rgb.data;
  for (let i = 0; i < n; i++) {
    const dr = 255 - d[i * 3]!;
    const dg = 255 - d[i * 3 + 1]!;
    const db = 255 - d[i * 3 + 2]!;
    const v = Math.round(255 - Math.sqrt(dr * dr + dg * dg + db * db) * k);
    data[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return { width: rgb.width, height: rgb.height, data };
}

export function renderPageGray(pdfPath: string, page1: number, dpi = 300): GrayImg {
  return rgbToGray(renderPageRgb(pdfPath, page1, dpi));
}
