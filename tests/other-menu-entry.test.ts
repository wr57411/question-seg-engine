// tests/other-menu-entry.test.ts — 「其他」快捷入口设计契约的机械门（2026-12-10 用户定）。
// 契约: 常用页（stages 对比页）工具栏含「其他」按钮，展开低频功能（审计选书），
//       用户无需记网址；将来自定义设置先挂此菜单，禁止平铺主栏或新建孤立入口页无链接。
// 本门锁: index.html 有 #other-btn/#other-menu 且菜单内含 /audit/ 链接；stages.js 有展开逻辑。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");

test("对比页工具栏有「其他」按钮且菜单直达审计选书（不输网址）", () => {
  const html = readFileSync(join(ROOT, "stages", "index.html"), "utf8");
  assert.match(html, /id="other-btn"[^>]*>[\s\S]*?其他/, "缺少 #other-btn「其他」按钮");
  assert.match(html, /id="other-menu"/, "缺少 #other-menu 展开菜单");
  assert.match(html, /href="\/audit\/"/, "「其他」菜单必须直达 /audit/ 审计选书");
  assert.match(html, /id="other-audit-link"/, "缺少审计选书链接节点");
});

test("菜单有展开/关闭逻辑（点按钮切换、Escape 关闭）", () => {
  const js = readFileSync(join(ROOT, "stages", "stages.js"), "utf8");
  assert.match(js, /initOtherMenu/, "缺少 initOtherMenu");
  assert.match(js, /aria-expanded/, "「其他」按钮须有 aria-expanded 状态");
  assert.match(js, /Escape/, "菜单须支持 Escape 关闭");
});

test("审计页真实存在（入口不悬空）", () => {
  const auditHtml = readFileSync(join(ROOT, "audit", "index.html"), "utf8");
  assert.match(auditHtml, /审计选书/, "audit/index.html 应为审计选书页");
});

test("成品页与对比页「其他」菜单都直达组卷预览（低频入口不平铺主栏）", () => {
  const finalHtml = readFileSync(join(ROOT, "final", "index.html"), "utf8");
  assert.match(finalHtml, /id="more-menu"/, "成品页缺少 #more-menu");
  assert.match(finalHtml, /id="lnk-picked"[^>]*href="\/picked\/"/, "成品页「⋯」菜单须含组卷预览链接");
  const stagesHtml = readFileSync(join(ROOT, "stages", "index.html"), "utf8");
  assert.match(stagesHtml, /id="other-picked-link"[^>]*href="\/picked\/"/, "对比页「其他」菜单须含组卷预览链接");
  const pickedHtml = readFileSync(join(ROOT, "picked", "index.html"), "utf8");
  assert.match(pickedHtml, /组卷预览/, "picked/index.html 应为组卷预览页");
});
