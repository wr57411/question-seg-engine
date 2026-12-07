import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { assertPaidChannel } from "../scripts/oxr-client.js";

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
