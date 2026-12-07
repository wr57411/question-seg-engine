import assert from "node:assert/strict";
import { test } from "node:test";
import { extractInlineImages, stripImageUrls } from "../scripts/oxr-convert.js";

/**
 * B-96（2026-12-07 修正版）：正式版 OXR 会把图片写进正文，形如 `![描述](url)`。
 *
 * 处理拆成两步，顺序不能反：
 *   ① `extractInlineImages` 把图片**抽出来**（拿 URL 去下载，内容不能丢）；
 *   ② `stripImageUrls` 再把残留的裸 URL 删掉。
 *
 * 早前把两步合成一个「只删不抽」的函数，结果图既没下载、痕迹也被删掉，页面上真的缺图。
 */

test("抽图：markdown 图片语法被抽出，URL 进列表，文字原样留下", () => {
  const { urls, rest } = extractInlineImages("![图甲](https://x.aliyuncs.com/p1.png)图甲所示");
  assert.deepEqual(urls, ["https://x.aliyuncs.com/p1.png"]);
  assert.equal(rest.trim(), "图甲所示");

  const only = extractInlineImages("![](https://x.aliyuncs.com/p1.png)");
  assert.deepEqual(only.urls, ["https://x.aliyuncs.com/p1.png"]);
  assert.equal(only.rest.trim(), "");
});

test("抽图：一张块里多张图按出现顺序返回（顺序决定落位）", () => {
  const { urls } = extractInlineImages(
    "前![a](https://x/1.png)中![b](https://x/2.png)后![c](https://x/3.png)",
  );
  assert.deepEqual(urls, ["https://x/1.png", "https://x/2.png", "https://x/3.png"]);
});

test("剥离裸 URL：保留周围文字", () => {
  assert.equal(
    stripImageUrls("如图所示 https://tec-test-cn.shanghai.aliyuncs.com/a.png 导体棒受安培力"),
    "如图所示 导体棒受安培力",
  );
});

test("两步串联：先抽图再剥 URL，正文干净且图不丢", () => {
  const src = "1[粤教版]![易错徽标](https://x/a.png)如图所示，导体棒受安培力";
  const { urls, rest } = extractInlineImages(src);
  assert.equal(urls.length, 1);
  assert.equal(stripImageUrls(rest), "1[粤教版] 如图所示，导体棒受安培力");
});

test("不误伤：公式与普通数字原样保留", () => {
  const src = "由 $F=BIL\\sin\\theta$ 得 $F=0.5\\,\\mathrm{N}$";
  assert.equal(stripImageUrls(src), src);
  assert.equal(stripImageUrls("见 3 题，答案 2.0×10^{5} Pa"), "见 3 题，答案 2.0×10^{5} Pa");
  assert.deepEqual(extractInlineImages(src).urls, []);
});
