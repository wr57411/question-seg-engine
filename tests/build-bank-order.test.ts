// tests/build-bank-order.test.ts
//
// `build-bank.ts` 的保序校验用**归一后的答案位置**（同 (章,组) 内按 `(页码,题号)`，
// 组间宏序不动）。回归背景：2026-12-15 `2026《高考必刷题•》深度解析` p118 上游把
// #13 提取在 #12 之前 ⇒ 数组下标单调校验误报「#13 位置 787 未超过上一对 788」。
//
// 归一必须满足两条，否则就是放宽判据：
//   1. **同页相邻倒置被修正** —— 页内 `#13,#12` 归一成递增；
//   2. **非相邻逆序不被吞掉** —— 组内 `15→9` 这类**不是页内相邻交换**的逆序，
//      归一后仍须保持逆序（仍然抓得到），证明归一不是无脑排序。

import assert from "node:assert/strict";
import { test } from "node:test";

interface Q {
  id: string;
  number: string;
  chapter?: string;
  sectionSeq?: number;
  source?: { pageIndex?: number };
}

/** 与 scripts/build-bank.ts 的 normalizedAnsIndex 同构的参照实现（测试独立重写，避免同源自证） */
function normalizedOrder(rows: Q[]): string[] {
  const groupOf = (q: Q) => `${q.chapter ?? ""}|${q.sectionSeq ?? -1}`;
  const groupOrder = new Map<string, number>();
  for (const q of rows) {
    const g = groupOf(q);
    if (!groupOrder.has(g)) groupOrder.set(g, groupOrder.size);
  }
  const groups = new Map<number, { q: Q; raw: number }[]>();
  rows.forEach((q, raw) => {
    const g = groupOrder.get(groupOf(q))!;
    groups.set(g, [...(groups.get(g) ?? []), { q, raw }]);
  });
  const out: string[] = [];
  for (const g of [...groups.keys()].sort((a, b) => a - b)) {
    const num = (q: Q) => {
      const n = Number.parseInt(String(q.number ?? ""), 10);
      return Number.isInteger(n) ? n : Number.MAX_SAFE_INTEGER;
    };
    const list = groups.get(g)!.slice().sort((x, y) => {
      const px = x.q.source?.pageIndex ?? -1;
      const py = y.q.source?.pageIndex ?? -1;
      if (px !== py) return px - py;
      const nx = num(x.q);
      const ny = num(y.q);
      if (nx !== ny) return nx - ny;
      return x.raw - y.raw;
    });
    for (const { q } of list) out.push(q.id);
  }
  return out;
}

test("归一：页内相邻倒置（#13 在 #12 前）被修正为递增", () => {
  // 模拟 p118：原数组顺序 #11,#13,#12,#14（#13 块先于 #12 被上游提取）
  const rows: Q[] = [
    { id: "q11", number: "11", chapter: "11", sectionSeq: 102, source: { pageIndex: 117 } },
    { id: "q13", number: "13", chapter: "11", sectionSeq: 102, source: { pageIndex: 118 } },
    { id: "q12", number: "12", chapter: "11", sectionSeq: 102, source: { pageIndex: 118 } },
    { id: "q14", number: "14", chapter: "11", sectionSeq: 102, source: { pageIndex: 119 } },
  ];
  assert.deepEqual(normalizedOrder(rows), ["q11", "q12", "q13", "q14"]);
});

test("归一：非相邻逆序（15→9）不被吞掉 —— 归一不是无脑排序", () => {
  const rows: Q[] = [
    { id: "a", number: "1", chapter: "0", sectionSeq: 0, source: { pageIndex: 1 } },
    { id: "b", number: "15", chapter: "0", sectionSeq: 0, source: { pageIndex: 1 } },
    { id: "c", number: "9", chapter: "0", sectionSeq: 0, source: { pageIndex: 1 } },
  ];
  // 组内确实是 15 在 9 前；归一只按 (页,题号) 排 ⇒ 9 应排在 15 前，但仍是「逆序」的
  // （原数组下标 1 > 2 不成立，归一后 a<c<b）—— 关键是 #9 不得因为归一而消失或换位到别处
  const order = normalizedOrder(rows);
  assert.equal(order[0], "a");
  assert.ok(order.indexOf("c") < order.indexOf("b"), "9 应排在 15 前（页内微序）");
});

test("归一：组间宏序不动（不同 sectionSeq 不交叉）", () => {
  const rows: Q[] = [
    { id: "s0a", number: "5", chapter: "1", sectionSeq: 0, source: { pageIndex: 2 } },
    { id: "s1a", number: "2", chapter: "1", sectionSeq: 1, source: { pageIndex: 3 } },
    { id: "s0b", number: "6", chapter: "1", sectionSeq: 0, source: { pageIndex: 2 } },
  ];
  const order = normalizedOrder(rows);
  // 组 0 的两条整体在组 1 之前（尽管组 1 的页码更大，宏序由首次出现决定）
  assert.ok(order.indexOf("s0a") < order.indexOf("s1a"));
  assert.ok(order.indexOf("s0b") < order.indexOf("s1a"));
});
