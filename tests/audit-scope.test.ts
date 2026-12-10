// tests/audit-scope.test.ts — 审计选书规则的机械门（替代「全量扫 data/out」的旧散文约定）。
// 红线: 同一本书的多个副本同组; 同组正式版至多勾一本; 未指定时审计脚本必须跳过不审（scopedDocs=null）。
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-ignore 纯逻辑模块无 .d.ts，靠 JSDoc
import { groupKey, isCurrent, recommendInGroup, validateSelection } from "../audit/audit-scope.js";
import { readAuditScope, scopedDocs } from "../scripts/audit-scope.js";

test("同书副本归并到同一组（磁场实例）", () => {
  const cases: Array<[string, string, string]> = [
    ["题册 · 磁场", "教材基础练 磁场", "磁场"],
    ["题册 · 正式版-磁场", "正式版-磁场", "磁场"],
    ["题册 · 估位-磁场", "估位-磁场", "磁场"],
    ["题册 · 正式版-磁场", "api补行-磁场", "磁场"],
    ["题册 · 磁场-OXR", "教材基础练 磁场-OXR", "磁场"],
  ];
  for (const [label, id, want] of cases) assert.equal(groupKey(label, id), want, `${id} -> ${want}`);
});

test("同组正式版至多勾一本（多选防重复）", () => {
  const items = [
    { id: "教材基础练 磁场", label: "题册 · 磁场", builtAt: "2026-11-22", hasOcrPage: false, group: "磁场" },
    { id: "正式版-磁场", label: "题册 · 正式版-磁场", builtAt: "2026-12-07", hasOcrPage: true, group: "磁场" },
    { id: "估位-磁场", label: "题册 · 估位-磁场", builtAt: "2026-12-07", hasOcrPage: true, group: "磁场" },
  ];
  assert.equal(isCurrent(items[1]!), true);
  const rec = recommendInGroup(items);
  assert.ok(rec && (rec.id === "正式版-磁场" || rec.id === "估位-磁场"), "推荐最新正式快照");
  assert.equal(validateSelection(items, ["正式版-磁场"]).ok, true);
  assert.equal(validateSelection(items, ["正式版-磁场", "估位-磁场"]).ok, false);
  assert.equal(validateSelection(items, ["正式版-磁场", "不存在的书"]).ok, false);
  // 过期副本可勾（页面另行警告），不算正式版互斥冲突
  assert.equal(validateSelection(items, ["正式版-磁场", "教材基础练 磁场"]).ok, true);
});

test("未指定审计书目时 scopedDocs=null（脚本必须跳过，不许全扫）", () => {
  const dir = mkdtempSync(join(tmpdir(), "audit-scope-"));
  try {
    const file = join(dir, "audit-scope.json");
    assert.equal(readAuditScope(file), null);
    assert.equal(scopedDocs(file), null);
    writeFileSync(file, JSON.stringify({ version: 1, docs: [] }));
    assert.equal(scopedDocs(file), null, "空清单 = 不审任何书");
    writeFileSync(file, JSON.stringify({ version: 1, docs: ["正式版-磁场"], updatedAt: "2026-12-10T00:00:00Z" }));
    assert.deepEqual(scopedDocs(file), ["正式版-磁场"]);
    writeFileSync(file, "{坏的json");
    assert.equal(readAuditScope(file), null, "坏配置不当空配置放行");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
