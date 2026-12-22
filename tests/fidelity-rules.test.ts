import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeFidelity, fidelitySummary, type FidelityMetrics } from "../scripts/lib/fidelity-rules.js";

const base: FidelityMetrics = {
  inkRatio: 1.0,
  colorRatio: 1.0,
  rowCoverage: 0.9,
  rowBands: 30,
  bottomInk: 0,
  gutterW: 0.04,
  gutterInk: 0,
};

test("保真判据：与基线相同 ⇒ 不报", () => {
  assert.deepEqual(judgeFidelity(base, base), []);
});

test("保真判据·栏沟：进墨超过基线+1.5% 或 1.5 倍 ⇒ 红；轻微抖动不报", () => {
  assert.equal(judgeFidelity(base, { ...base, gutterInk: 0.01 }).length, 0, "1% 抖动不报");
  const red = judgeFidelity(base, { ...base, gutterInk: 0.05 });
  assert.equal(red.filter((v) => v.level === "red").length, 1);
  assert.ok(red[0]!.detail.includes("栏沟"), red[0]!.detail);
  // 原卷无栏沟（单栏页）⇒ 不适用
  assert.equal(judgeFidelity({ ...base, gutterW: 0, gutterInk: 0 }, { ...base, gutterW: 0, gutterInk: 0.2 }).length, 0);
});

test("保真判据·墨量比：偏离基线 ±20/25% ⇒ 红", () => {
  assert.equal(judgeFidelity(base, { ...base, inkRatio: 1.15 }).length, 0);
  assert.ok(judgeFidelity(base, { ...base, inkRatio: 1.3 })[0]!.detail.includes("墨量比"));
  assert.ok(judgeFidelity(base, { ...base, inkRatio: 0.75 })[0]!.detail.includes("墨量比"));
});

test("保真判据·行位覆盖率 / 页底溢出 / 彩色丢失 ⇒ 红", () => {
  assert.equal(judgeFidelity(base, { ...base, rowCoverage: 0.85 }).length, 0, "跌 5 点不报");
  assert.ok(judgeFidelity(base, { ...base, rowCoverage: 0.8 })[0]!.detail.includes("行位"), "跌 10 点报");
  assert.ok(judgeFidelity(base, { ...base, bottomInk: 0.02 })[0]!.detail.includes("页底"));
  assert.equal(judgeFidelity(base, { ...base, colorRatio: 0.7 }).length, 0, "彩色保留 70% 不报");
  assert.ok(judgeFidelity(base, { ...base, colorRatio: 0.5 })[0]!.detail.includes("彩色"));
  // 基线本身没彩色（原卷无彩色）⇒ 不报
  assert.equal(judgeFidelity({ ...base, colorRatio: null }, { ...base, colorRatio: null }).length, 0);
});

test("保真判据·无基线新页：绝对底线只抓明显失真，正常页不误伤", () => {
  const normal: FidelityMetrics = { inkRatio: 1.05, colorRatio: 0.8, rowCoverage: 0.93, bottomInk: -0.02, gutterW: 0.04, gutterInk: 0.005 };
  assert.deepEqual(judgeFidelity(undefined, normal), []);
  assert.ok(judgeFidelity(undefined, { ...normal, gutterInk: 0.05 }).some((v) => v.detail.includes("栏沟")));
  assert.ok(judgeFidelity(undefined, { ...normal, inkRatio: 1.8 }).some((v) => v.detail.includes("墨量比")));
  assert.ok(judgeFidelity(undefined, { ...normal, rowCoverage: 0.4 }).some((v) => v.detail.includes("行位")));
  assert.ok(judgeFidelity(undefined, { ...normal, bottomInk: 0.03 }).some((v) => v.detail.includes("页底")));
  assert.ok(judgeFidelity(undefined, { ...normal, colorRatio: 0.1 }).some((v) => v.detail.includes("彩色")));
});

test("fidelitySummary 带栏沟信息时包含 gutter", () => {
  assert.ok(fidelitySummary({ ...base, gutterInk: 0.012 }).includes("gutter=1.20%"));
  assert.ok(!fidelitySummary({ ...base, gutterW: 0 }).includes("gutter="));
});
