// page-fixes.test.ts —— 成品页保真四小修（填空横线 / 提示条 / 行首标点）的回归锁定。
import assert from "node:assert/strict";
import { test } from "node:test";
import { isBlankOnlyText, hasInlineBlank, prettifyLatexForDisplay } from "../stages/latex-display.js";
import { planBlankFixes, planPipeTables, isChromeBanner, findPrevLine, lineStartPunctFix } from "../stages/page-fixes.js";

const HB = 822;

test("填空横线：\\_ / _ / ＿ 识别与展示层下划线 span", () => {
  assert.equal(isBlankOnlyText("\\_\\_\\_\\_"), true);
  assert.equal(isBlankOnlyText("_ _ _"), true);
  assert.equal(isBlankOnlyText("＿ ＿"), true);
  assert.equal(isBlankOnlyText("A ___"), false);
  assert.equal(isBlankOnlyText("_"), false);
  assert.equal(hasInlineBlank("A 端与 ___ （填"), true);
  assert.equal(hasInlineBlank("a_b + c"), false);
  assert.equal(hasInlineBlank("\\_\\_\\_"), true);
  const html = prettifyLatexForDisplay("A端与\\_\\_\\_\\_（填）");
  assert.ok(html.includes('class="blk-blank"'), "应输出干净下划线 span");
  assert.ok(!html.includes("\\_"), "不应漏出反斜杠下划线源码");
  // 重复横线不被 collapseImmediateRepeat 折叠（10 单元仍 5.2em）
  const html10 = prettifyLatexForDisplay("\\_".repeat(10));
  assert.ok(html10.includes("width:5.20em"), `10 段横线宽应 5.2em，实际 ${html10}`);
});

test("填空横线块：被内联横线正文覆盖 ⇒ drop；上下叠块 ⇒ 合并成一条", () => {
  const blocks = [
    { i: 3, kind: "text", text: "(1) 图甲中的 A 端与 ___ （填“红”或“黑”）", bbox: [50.8, 271.4, 282.9, 283.5] },
    { i: 5, kind: "text", text: "\\_\\_\\_\\_\\_\\_\\_\\_\\_\\_", bbox: [166.4, 272.8, 218.6, 277.8] },
    { i: 6, kind: "text", text: "\\_\\_\\_\\_\\_\\_\\_\\_", bbox: [166.4, 280.5, 218.6, 285.5] },
    // 无内联横线正文的独立横线：上下叠块 → 合并为一条
    { i: 20, kind: "text", text: "\\_\\_\\_\\_\\_\\_\\_\\_", bbox: [100, 500, 150, 505] },
    { i: 21, kind: "text", text: "\\_\\_\\_\\_\\_\\_\\_\\_", bbox: [100, 507.5, 150, 512.5] },
    // 独立的单条横线：保留原样
    { i: 30, kind: "text", text: "\\_\\_\\_\\_", bbox: [300, 600, 330, 605] },
  ];
  const plan = planBlankFixes(blocks);
  assert.deepEqual([...plan.drop].sort((a, b) => a - b), [5, 6, 21]);
  assert.equal(plan.rule.has(20), true);
  assert.deepEqual(plan.rule.get(20), [100, 500, 150, 512.5]);
  assert.equal(plan.rule.has(30), false);
});

test("页顶提示条：命中计划用时/必刷知识/答案 D143/刷提分；正文题号行不受影响", () => {
  const banner = (text: string, y0 = 42, y1 = 58) => ({ i: 0, kind: "text", text, bbox: [40, y0, 280, y1] });
  assert.equal(isChromeBanner(banner("刷提分"), HB), true);
  assert.equal(isChromeBanner(banner("计划用时【 】分钟 · 答案 D143"), HB), true);
  assert.equal(isChromeBanner(banner("☑ 计划用时"), HB), true);
  assert.equal(isChromeBanner(banner("建议用时：10 分钟 · 答案 D10"), HB), true);
  assert.equal(isChromeBanner(banner("国必刷知识 T3 · 必刷考点 T1 ~ 2 · 必刷方法 T4"), HB), true);
  assert.equal(isChromeBanner(banner("真题 ☐ 答案 P277"), HB), true);
  assert.equal(isChromeBanner(banner("1 刷基础"), HB), true);
  // 非页顶 ⇒ 不删（正文里出现「答案」不能误伤）
  assert.equal(isChromeBanner(banner("答案 D143", 500, 516), HB), false);
  // 题号开头 ⇒ 不删；普通正文 ⇒ 不删
  assert.equal(isChromeBanner(banner("1. 如图，计划用时 5 分钟完成实验"), HB), false);
  assert.equal(isChromeBanner(banner("如图所示，一带电粒子从 A 点射入"), HB), false);
  // 块太高（整段）⇒ 不删
  assert.equal(isChromeBanner(banner("计划用时【 】分钟 · 答案 D143", 42, 120), HB), false);
});

test("行首标点悬挂：行首「，」/「、」摘掉挂到上一行；跨栏不误挂", () => {
  // p269 右栏：块 59 结尾 → 块 60 以「，」开头
  const blocks = [
    { i: 59, kind: "text", text: "阻，保持$S_{2}$闭合，将单刀双掷开关$S_{1}$扳到位置a", bbox: [307.8, 286.1, 539.4, 297.1] },
    { i: 60, kind: "text", text: "，调节$R_{1}, R_{2}$，当电流表$A_{1}$的读数为0", bbox: [307.8, 304.6, 539.4, 315.6] },
    // 另一栏（左栏）行首「、」不应挂到右栏的 60 上
    { i: 70, kind: "text", text: "、电感对交变电流的阻碍作用", bbox: [50.8, 304.6, 280, 315.6] },
  ];
  assert.equal(findPrevLine(blocks[1]!, blocks)?.i, 59);
  assert.equal(findPrevLine(blocks[2]!, blocks), null);
  assert.equal(lineStartPunctFix(blocks[0]!, blocks).hang, "，");
  const fix60 = lineStartPunctFix(blocks[1]!, blocks);
  assert.equal(fix60.strip, "调节$R_{1}, R_{2}$，当电流表$A_{1}$的读数为0");
  assert.equal(lineStartPunctFix(blocks[2]!, blocks).strip, undefined);
  // 连续多个收尾标点（p269 块 4「”）表笔相连接.」）：整串一起摘、整串一起挂
  const two = [
    { i: 3, kind: "text", text: "(1) 图甲中的 A 端与 ___ （填“红”或“黑", bbox: [50.8, 271.4, 282.9, 283.5] },
    { i: 4, kind: "text", text: "”）表笔相连接.", bbox: [50.8, 288.9, 282.9, 301] },
  ];
  assert.equal(lineStartPunctFix(two[1]!, two).strip, "表笔相连接.");
  assert.equal(lineStartPunctFix(two[0]!, two).hang, "”）");
  // 只有标点没有正文的块不摘（不丢内容）
  const only = [
    { i: 1, kind: "text", text: "上一行文字到这里结束", bbox: [40, 100, 280, 112] },
    { i: 2, kind: "text", text: "，", bbox: [40, 114, 50, 124] },
  ];
  assert.equal(lineStartPunctFix(only[1]!, only).strip, undefined);
  // 跨题大间隔（> 1.6 × 行高）不挂
  const far = [
    { i: 1, kind: "text", text: "上一题最后一行", bbox: [40, 100, 280, 112] },
    { i: 2, kind: "text", text: "，下一题从逗号开始（异常）", bbox: [40, 150, 280, 162] },
  ];
  assert.equal(lineStartPunctFix(far[1]!, far).strip, undefined);
});
test("被拉平的竖线数据表：同栏连续 `a | b | c` 行合成网格；正文竖线不误认", () => {
  const blocks = [
    { i: 50, kind: "text", text: "$F/N$ | 0.89 | 0.98 | 1.06 | 1.14 | 1.21", bbox: [342, 242, 576, 251] },
    { i: 51, kind: "text", text: "$v^2/(\\mathrm{m}^2\\cdot\\mathrm{s}^{-2})$ | 0.17 | 0.48 | 0.77 | 1.05 | 1.24", bbox: [342, 262, 576, 271] },
    // 单行（列数不同）不成表
    { i: 60, kind: "text", text: "a | b | c", bbox: [340, 400, 500, 410] },
    // 普通正文（仅一个竖线）不误认
    { i: 61, kind: "text", text: "左右两栏 A | B 的分界", bbox: [340, 430, 520, 440] },
  ];
  const plan = planPipeTables(blocks);
  assert.deepEqual([...plan.drop], [51]);
  const t = plan.tables.get(50);
  assert.ok(t, "50 应成表");
  assert.equal(t!.rows.length, 2);
  assert.equal(t!.rows[0]!.length, 6);
  assert.deepEqual(t!.rows[1]![1], "0.17");
  assert.deepEqual(t!.bbox, [342, 242, 576, 271]);
  assert.equal(plan.tables.has(60), false);
  assert.equal(plan.tables.has(61), false);
});
