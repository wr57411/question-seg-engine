import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { assertPaidChannel, shouldSplitPdf } from "../scripts/oxr-client.js";

const ROOT = join(import.meta.dirname, "..");

/**
 * 用户定案（2026-12-07）：**解析一律走 SoMark 正式版，不允许免费档**。
 *
 * 旧行为是「没配 `OXR_BASE_URL` 就静默用免费档」，这既是静默换通道（违反「不静默失败」红线），
 * 也让「这本书为什么切得差」无法归因——实测同一批书两种通道的响应形态完全不同。
 */
test("OXR 通道：未配置正式版时响亮失败，不回退免费档", () => {
  assert.throws(() => assertPaidChannel(), /拒绝使用免费 OXR 通道/);
});

test("OXR 通道：源码里不得再留免费档默认值（主链与 profile 一致）", () => {
  for (const rel of ["scripts/oxr-client.ts", "profiles/oxr-nomineru-v1/scripts/oxr-client.ts"]) {
    const body = readFileSync(join(ROOT, rel), "utf8");
    assert.equal(
      body.includes('?? "https://free-oxr'),
      false,
      `${rel} 仍把免费档当默认值（会静默降级）`,
    );
    assert.ok(body.includes("assertPaidChannel"), `${rel} 缺少通道守卫`);
  }
});

test("正式版分片阈值：>300 页或 >200MiB 必须分片（code=1132 实测 328 页被拒）", () => {
  // 2026-12-16 实测：328 页 / 107.7MB 单片直传 → 服务端 code=1132「文件最大支持 200M/300 页」
  assert.equal(shouldSplitPdf(328, 112_900_675, true), true);
  assert.equal(shouldSplitPdf(249, 373_028_038, true), true, ">200MiB 即使 249 页也要分片");
  assert.equal(shouldSplitPdf(249, 163_317_176, true), false, "249 页 / 155.8MB 可单片");
  assert.equal(shouldSplitPdf(301, 1024, true), true, "页数是硬上限");
  assert.equal(shouldSplitPdf(300, 1024, true), false);
  assert.equal(shouldSplitPdf(21, 1024, false), true, "免费档 20 页上限仍生效");
});
