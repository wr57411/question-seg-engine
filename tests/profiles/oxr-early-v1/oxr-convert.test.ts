import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { convertOxrResponse, type OxrResponse } from "../../../profiles/oxr-early-v1/scripts/oxr-convert.js";

const RESPONSE = join(import.meta.dirname, "..", "..", "..", "data", "out", "23必刷题 2相互作用-OXR", "oxr-response.json");

test("cfbce09 早期 OXR 转换：缓存响应的页数/块/行/图/字号与原始批量一致", async () => {
  const raw = JSON.parse(readFileSync(RESPONSE, "utf8")) as OxrResponse;
  const { layout, stats } = await convertOxrResponse(raw, {
    docId: "__cfbce09_convert_test__",
    outDir: join(import.meta.dirname, "tmp"),
    noImages: true,
  });
  assert.equal(layout.pdf_info.length, 15);
  assert.equal(stats.pages, 15);
  assert.equal(stats.blocks, 308);
  assert.equal(stats.lines, 964);
  assert.equal(stats.imageBlocks, 90);
  assert.equal(stats.fontSize.p50, 11.5);
  assert.equal(stats.fontSize.p10, 7.6);
  assert.equal(stats.fontSize.p90, 12.9);
});

test("cfbce09 早期 OXR 转换：不叠加 pageWidthPt/后续清洗", async () => {
  const raw = JSON.parse(readFileSync(RESPONSE, "utf8")) as OxrResponse;
  const { layout } = await convertOxrResponse(raw, {
    docId: "__cfbce09_convert_test__",
    outDir: join(import.meta.dirname, "tmp"),
    noImages: true,
  });
  const first = layout.pdf_info[0] as { page_size: number[] };
  assert.deepEqual(first.page_size, [596, 820.9]);
});
