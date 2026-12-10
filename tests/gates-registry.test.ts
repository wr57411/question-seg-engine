// tests/gates-registry.test.ts — 门禁注册表一致性门（防「三档分类」烂尾）。
// 新门必须先在 scripts/gates.json 登记（tier+rule+test），否则本测红；
// 快速门集合必须能在秒级跑完（files<=12 且不含全量审计脚本）。
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const reg = JSON.parse(readFileSync(join(ROOT, "scripts", "gates.json"), "utf8")) as {
  gates: Array<{ id: string; tier: string; rule?: string; test?: string; fast?: boolean }>;
};

test("注册表每门有 tier/rule/(test 除 T0/full-suite 外必填)", () => {
  assert.ok(reg.gates.length >= 8, "门太少，注册表是死的");
  for (const g of reg.gates) {
    assert.match(g.tier, /^T[0-3]$/, `${g.id} tier=${g.tier}`);
    assert.ok(g.rule && g.rule.length > 4, `${g.id} 缺 rule`);
    if (g.tier !== "T0" && g.id !== "full-suite") {
      assert.ok(g.test, `${g.id} 缺 test（先登记再写测试）`);
    }
    if (g.test) assert.ok(existsSync(join(ROOT, g.test)), `${g.id} test 不存在: ${g.test}`);
  }
});

test("快速门只含秒级结构测试（不夹全量审计慢段）", () => {
  const fast = reg.gates.filter((g) => g.fast && g.test).map((g) => g.test as string);
  assert.ok(fast.length >= 4 && fast.length <= 12, `fast 文件数 ${fast.length}`);
  for (const f of fast) assert.ok(!/audit-numbering|audit-suspicious|bank-all/.test(f), `${f} 不该进快速门`);
});

test("页面骨架模板自带「其他」入口（生成前预防：拷模板即合规）", () => {
  const tpl = readFileSync(join(ROOT, "templates", "display-page.html"), "utf8");
  assert.ok(tpl.includes('id="other-btn"'), "模板缺 #other-btn");
  assert.ok(tpl.includes('href="/audit/"'), "模板缺 /audit/ 入口");
});

test("npm scripts 暴露 gates:list/fast/check", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
  for (const k of ["gates:list", "gates:fast", "gates:check"]) assert.ok(pkg.scripts[k], `package.json 缺 ${k}`);
});
