// audit/audit-scope.js — 审计选书页（纯逻辑部分：分组与新鲜度，供 node:test 复用）。
// 规则: 同一物理书的多个副本只算一本书; 每组默认只推荐最新正式快照; 过期/预览副本只许查看、
//       勾选时明确警告将审过期快照。分组键由 meta.label 派生（见 groupKey）。

/** 从 label 派生“同一本书”分组键：去掉 题册·/答案册· 前缀与 -OXR/-MinerU 及预览后缀。 */
export function groupKey(label, id) {
  let s = String(label || id || "");
  s = s.replace(/^(题册|答案册)\s*·\s*/, "");
  s = s.replace(/-OXR$/, "").replace(/-MinerU$/, "").replace(/-cfbce09预览$/, "").replace(/-早期OXR预览$/, "");
  s = s.replace(/^正式版-/, "").replace(/^原方案-/, "").replace(/^(api补行|估位|参数验证|补行验证)-/, "");
  return s.trim() || String(id);
}

/** 判定是否“正式快照”：有构建戳且带完整 ocr-page（cross 审计需要）或正式版前缀。
 *  这只是展示侧推荐，不写进审计脚本（脚本只认配置里勾选的 id）。 */
export function isCurrent(item) {
  if (!item) return false;
  if (item.builtAt && item.hasOcrPage) return true;
  return /^正式版-/.test(String(item.id || ""));
}

/** 同组只保留 builtAt 最新者为推荐；无 builtAt 的排最后。 */
export function recommendInGroup(items) {
  if (!items.length) return null;
  return items.reduce((best, it) => {
    const a = String(best.builtAt || "");
    const b = String(it.builtAt || "");
    return b > a ? it : best;
  }, items[0]);
}

/** 校验多选集合：同组至多一本正式版可勾（过期副本允许勾但需调用方确认；这里只做同组正式版互斥）。 */
export function validateSelection(items, selectedIds) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const perGroup = new Map();
  for (const id of selectedIds) {
    const it = byId.get(id);
    if (!it) return { ok: false, error: `未知 docId: ${id}` };
    if (isCurrent(it)) {
      const g = it.group;
      if (perGroup.has(g)) return { ok: false, error: `同一本书「${g}」已勾了《${perGroup.get(g)}》，请只勾一本正式版` };
      perGroup.set(g, id);
    }
  }
  return { ok: true };
}
