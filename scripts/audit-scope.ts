// scripts/audit-scope.ts — 审计选书配置（用户在网页上显式指定，落盘唯一真相）。
// 规则: 审计只扫配置里勾选的 docId; 配置不存在或为空 => 不审任何书, 并响亮提示去网页选,
//        绝不自动全扫 data/out (2026-12-10 教训: 过期快照与工作副本混报、全量登记失效)。
// 本文件只管「哪几本」; 同书副本归并/新鲜度比较在展示层目录列表里做, 这里不猜。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const AUDIT_SCOPE_PATH = join("scripts", "audit-scope.json");
export const AUDIT_SCOPE_HINT =
  "尚未在网页指定审计书目（/audit/ 页面勾选后会自动落盘）。为避免误审过期快照/工作副本，本次跳过审计。";

export interface AuditScope {
  version: 1;
  /** data/out 下的 docId 目录名（与目录名逐字一致） */
  docs: string[];
  updatedAt?: string;
}

export function readAuditScope(file = AUDIT_SCOPE_PATH): AuditScope | null {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<AuditScope>;
    if (!Array.isArray(raw.docs)) return null;
    const docs = raw.docs.filter((d): d is string => typeof d === "string" && d.length > 0);
    return { version: 1, docs, updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined };
  } catch {
    return null;
  }
}

/** 审计实际要扫的目录名集合；配置缺失/为空 => null（不审）。 */
export function scopedDocs(file = AUDIT_SCOPE_PATH): string[] | null {
  const s = readAuditScope(file);
  if (!s || s.docs.length === 0) return null;
  return s.docs;
}

/** 校验：所选 docId 必须在 data/out 真实存在（防手改路径穿越/把脚本目录写进来）。 */
export function validateScopeDocs(docs: unknown, outRoot: string): string[] {
  if (!Array.isArray(docs)) throw new Error("docs 必须是数组");
  const out: string[] = [];
  for (const d of docs) {
    if (typeof d !== "string" || !d || d.includes("/") || d.includes("\\") || d.includes("..")) {
      throw new Error(`非法 docId: ${JSON.stringify(d)}`);
    }
    if (!existsSync(join(outRoot, d))) throw new Error(`docId 不存在: ${d}`);
    if (!out.includes(d)) out.push(d);
  }
  return out;
}
