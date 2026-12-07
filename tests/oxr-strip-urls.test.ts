import assert from "node:assert/strict";
import { test } from "node:test";
import { stripImageUrls } from "../scripts/oxr-convert.js";

/**
 * B-96：正式版 OXR 会把图片 URL 写进正文（实测《磁场》43 处 `*.aliyuncs.com/...`）。
 * 只删 URL 令牌，**不删周围文字**——红线「不丢内容」。
 */
test("剥离裸 URL：保留周围文字", () => {
  assert.equal(
    stripImageUrls("如图所示 https://tec-test-cn.shanghai.aliyuncs.com/a.png 导体棒受安培力"),
    "如图所示 导体棒受安培力",
  );
});

test("剥离 markdown 图片语法：整段只删图片记号", () => {
  assert.equal(stripImageUrls("![图甲](https://x.aliyuncs.com/p1.png)图甲所示"), "图甲所示");
  assert.equal(stripImageUrls("![](https://x.aliyuncs.com/p1.png)"), "");
});

test("不误伤：公式与普通数字原样保留", () => {
  const src = "由 $F=BIL\\sin\\theta$ 得 $F=0.5\\,\\mathrm{N}$";
  assert.equal(stripImageUrls(src), src);
  assert.equal(stripImageUrls("见 3 题，答案 2.0×10^{5} Pa"), "见 3 题，答案 2.0×10^{5} Pa");
});
