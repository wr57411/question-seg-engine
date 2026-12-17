// scripts/key-books.ts —— 重点维护书籍清单（唯一真相：仓库根 `key-books.json`）。
//
// 用途（2026-12-17 用户需求）：
// 1. `/api/docs` 给每册打 `keyBook/keySeries/keyTitle/keyRole` 标记，成品页清单据此把重点书
//    置顶分组、非重点书收进可折叠的「其他」子目录；
// 2. `npm run key-books:update` 据此把反馈修复/算法更新自动应用到全部重点书（重转+重导+配对）；
// 3. 反馈面板的「卷」下拉同样分组显示。
//
// 约束：id 必须是 `data/out/<id>` 真实存在（目录名即白名单）；读不到清单时返回空表，
// 服务端照常列全部书（不因清单缺失把页面打挂）。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const KEY_BOOKS_FILE = "key-books.json";

export interface KeyBook {
  /** data/out 下的 docId（目录名逐字一致） */
  id: string;
  /** 展示名（跳转清单里给人看） */
  title: string;
  /** 所属系列（同系列的题册/答案册排在一起） */
  series: string;
  /** 角色：题册 / 答案册 */
  role: "quiz" | "answer";
  /** 题册对应的答案册 docId（可选） */
  pair?: string;
}

export interface KeyBooksFile {
  version: 1;
  note?: string;
  books: KeyBook[];
}

/** 读重点维护清单；文件不存在/坏 JSON/无 books 数组 ⇒ 返回空表（不抛，不阻塞页面）。 */
export function readKeyBooks(root: string = process.cwd()): KeyBook[] {
  const file = join(root, KEY_BOOKS_FILE);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<KeyBooksFile>;
    if (!Array.isArray(raw.books)) return [];
    const seen = new Set<string>();
    const out: KeyBook[] = [];
    for (const b of raw.books) {
      if (!b || typeof b.id !== "string" || !b.id) continue;
      if (b.id.includes("/") || b.id.includes("\\") || b.id.includes("..")) continue;
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      out.push({
        id: b.id,
        title: typeof b.title === "string" && b.title ? b.title : b.id,
        series: typeof b.series === "string" && b.series ? b.series : "重点维护",
        role: b.role === "answer" ? "answer" : "quiz",
        ...(typeof b.pair === "string" && b.pair ? { pair: b.pair } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** id → { book, order } 映射（order 从 0 起，保持清单顺序）。 */
export function keyBookIndex(books: readonly KeyBook[]): Map<string, { book: KeyBook; order: number }> {
  const m = new Map<string, { book: KeyBook; order: number }>();
  books.forEach((book, order) => m.set(book.id, { book, order }));
  return m;
}
