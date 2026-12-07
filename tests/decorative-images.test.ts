import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

/**
 * 装饰性内嵌图的识别规则（用户 2026-12-07 定案）。
 *
 * 背景：上游把一部分图塞进正文（text/table/choice 的 content），这些图没有自己的 bbox。
 * 其中装饰性小图（题号旁「易错」徽标）本就不该按比例还原，按**像素尺寸区间**识别后给定尺寸。
 * 实测区间很干净：徽标 41~47px，最小的真实插图 120px，中间有数量级落差。
 */

interface DecoRule {
  id?: string;
  w: [number, number];
  h: [number, number];
  box: [number, number];
}

const cfg = JSON.parse(
  readFileSync(fileURLToPath(new URL("../scripts/decorative-images.json", import.meta.url)), "utf8"),
) as { version: number; rules: DecoRule[]; byDoc: Record<string, DecoRule[]> };

const hit = (w: number, h: number, docId = ""): DecoRule | undefined =>
  [...(cfg.byDoc[docId] ?? []), ...cfg.rules].find(
    (r) => w >= r.w[0] && w <= r.w[1] && h >= r.h[0] && h <= r.h[1],
  );

test("规则文件结构合法：有版本号、规则非空、字段齐全", () => {
  assert.equal(cfg.version, 1);
  assert.ok(cfg.rules.length > 0);
  for (const r of cfg.rules) {
    assert.ok(Array.isArray(r.w) && r.w.length === 2 && r.w[0] <= r.w[1], `${r.id} 宽区间非法`);
    assert.ok(Array.isArray(r.h) && r.h.length === 2 && r.h[0] <= r.h[1], `${r.id} 高区间非法`);
    assert.ok(Array.isArray(r.box) && r.box.length === 2 && r.box.every((v) => v > 0), `${r.id} box 非法`);
  }
});

test("命中：两本书实测的「易错」徽标", () => {
  // 磁场 47x32、万有引力 41x30（2026-12-07 实测）
  for (const [w, h] of [[47, 32], [41, 30]] as const) {
    const r = hit(w, h);
    assert.ok(r, `${w}x${h} 应命中装饰规则`);
  }
});

test("不命中：真实插图（含选项图与表格图）", () => {
  // 实测样本：120x175 / 134x177 / 194x175 / 1529x1017 / 1921x874
  for (const [w, h] of [[120, 175], [134, 177], [194, 175], [1529, 1017], [1921, 874]] as const) {
    assert.equal(hit(w, h), undefined, `${w}x${h} 是真实插图，不该命中装饰规则`);
  }
});

test("显示尺寸按原比例缩放进 box，不变形", () => {
  const r = hit(47, 32)!;
  const s = Math.min(r.box[0] / 47, r.box[1] / 32);
  const w = 47 * s;
  const h = 32 * s;
  assert.ok(w <= r.box[0] + 1e-6 && h <= r.box[1] + 1e-6, "不得超过 box");
  assert.ok(Math.abs(w / h - 47 / 32) < 1e-6, "必须保持原比例");
});
