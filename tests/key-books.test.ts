// tests/key-books.test.ts —— 重点维护书籍清单 + 回归问题检查（2026-12-17）。
// 锁三件事：
//   ① 仓库根 key-books.json 结构合法（id 唯一、pair 指向清单内答案册、10 本齐全）；
//   ② 回归检查能对合成数据里种下的每类问题都命中（防死门）；
//   ③ 基线对比：命中增加=回归、减少=改善、持平=通过；makeBaseline 往返一致。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { keyBookIndex, readKeyBooks } from "../scripts/key-books.js";
import {
  compareToBaseline,
  makeBaseline,
  readBaseline,
  runChecks,
  type BaselineFile,
  type CheckResult,
} from "../scripts/regression-checks.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("key-books.json：清单结构合法（id 唯一、pair 指向清单内答案册）", () => {
  const books = readKeyBooks(ROOT);
  assert.equal(books.length, 10, "重点维护书籍应为 10 本（5 套 × 题册/答案册）");
  const ids = books.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, "id 不得重复");
  const idx = keyBookIndex(books);
  assert.equal(idx.get(ids[0]!)?.order, 0);
  for (const b of books) {
    assert.ok(b.title && b.series, `${b.id}: 缺 title/series`);
    assert.ok(b.role === "quiz" || b.role === "answer");
    if (b.pair) {
      const target = idx.get(b.pair);
      assert.ok(target, `${b.id}: pair 指向不在清单里的 ${b.pair}`);
      assert.equal(target.book.role, "answer", `${b.id}: pair 必须指向答案册`);
    }
  }
  // 每套题册都有配对答案册
  for (const b of books.filter((x) => x.role === "quiz")) {
    assert.ok(b.pair, `${b.id}: 题册缺 pair`);
  }
});

function seedSyntheticRoot(): string {
  mkdirSync(join(ROOT, "tmp"), { recursive: true });
  const root = mkdtempSync(join(ROOT, "tmp", "regression-check-"));
  const doc = "重点册";
  const out = join(root, "data", "out", doc);
  mkdirSync(join(out, "images"), { recursive: true });
  writeFileSync(join(out, "images", "ok.png"), "x");
  writeFileSync(
    join(root, "key-books.json"),
    JSON.stringify({
      version: 1,
      books: [{ id: doc, title: "重点册", series: "测试系列", role: "quiz", pair: "答案册" }],
    }),
  );
  // 未来时间的 builtAt：避免合成数据触发 stale-snapshot（单独用例再种）
  const future = new Date(Date.now() + 86400_000).toISOString();
  writeFileSync(join(out, "meta.json"), JSON.stringify({ build: { builtAt: future } }));
  const page = {
    index: 0,
    width: 596,
    height: 850,
    columns: 2,
    blocks: [
      // 选项文本 + 压在上面的图片（option-image-overlap + inline-image-at-origin 的左上角条件不满足 x0 不同）
      { i: 0, kind: "text", bbox: [40, 100, 260, 112], text: "A. 选项文字很长很长" },
      { i: 1, kind: "image", bbox: [180, 100, 240, 140], img: "ok.png" },
      // 内嵌图被估到文本块左上角（inline-image-at-origin）
      { i: 2, kind: "text", bbox: [300, 200, 560, 212], text: "B. 另一个选项" },
      { i: 3, kind: "image", bbox: [300, 200, 330, 216], img: "ok.png" },
      // 小图标压题号行（marker-icon-overlap）
      { i: 4, kind: "text", bbox: [40, 300, 260, 312], text: "5. 题干开始" },
      { i: 5, kind: "image", bbox: [50, 302, 62, 312], img: "ok.png" },
      // 双栏选项越过中线（option-cross-midline）
      { i: 6, kind: "text", bbox: [40, 400, 420, 412], text: "C. 跨中线长选项" },
      // 缺图（missing-image）
      { i: 7, kind: "image", bbox: [40, 500, 100, 540], img: "missing.png" },
    ],
    ocrFill: [
      // 过时 OCR 候选：证据框被选项块完全覆盖（stale-ocr-fill）
      { accepted: true, bbox: [45, 100, 250, 112], text: "重复候选" },
      // 假阳性：整行已有内容（标点差异）与过短碎片（ocr-fill-false-positive）
      { accepted: true, bbox: [700, 100, 900, 112], text: "微小差异", raw: "A. 选项文字很长很长" },
      { accepted: true, bbox: [700, 200, 720, 202], text: "（）", raw: "（）" },
    ],
  };
  writeFileSync(join(out, "stages.json"), JSON.stringify({ pages: [page] }));
  mkdirSync(join(root, "data", "out", "bank"), { recursive: true });
  writeFileSync(
    join(root, "data", "out", "bank", `${doc}.unpaired.json`),
    JSON.stringify({
      total: 10,
      matched: 8,
      unmatched: [
        { page: 1, number: "7", reason: "测试未配对" },
        { page: 2, number: "8", reason: "测试未配对" },
      ],
    }),
  );
  return root;
}

test("回归检查：合成数据里种下的每类问题都被命中（防死门）", () => {
  const root = seedSyntheticRoot();
  try {
    const checks = runChecks(root);
    const count = (id: string): number => checks.find((c) => c.id === id)?.hits.length ?? 0;
    assert.equal(count("missing-image"), 1, "缺图应命中");
    assert.equal(count("option-image-overlap"), 1, "图片压选项应命中");
    assert.equal(count("inline-image-at-origin"), 1, "内嵌图在左上角应命中");
    assert.equal(count("marker-icon-overlap"), 1, "小图标压题号行应命中");
    assert.equal(count("option-cross-midline"), 1, "选项越中线应命中");
    assert.equal(count("stale-ocr-fill"), 1, "过时 OCR 候选应命中");
    assert.equal(count("ocr-fill-false-positive"), 2, "内容重复 + 过短碎片应各命中 1");
    assert.equal(count("unpaired"), 2, "未配对 10-8=2 应命中");
    assert.equal(count("stale-snapshot"), 0, "未来 builtAt 不应触发过期");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("回归检查：快照早于数据管线源文件 ⇒ stale-snapshot 命中", () => {
  const root = seedSyntheticRoot();
  try {
    const doc = "重点册";
    mkdirSync(join(root, "corrections"), { recursive: true });
    const f = join(root, "corrections", `${doc}.json`);
    writeFileSync(f, "{}");
    // 把 meta builtAt 改到过去，corrections mtime 改到未来 ⇒ 必须命中 stale-snapshot
    writeFileSync(join(root, "data", "out", doc, "meta.json"), JSON.stringify({ build: { builtAt: "2020-01-01T00:00:00.000Z" } }));
    const future = new Date(Date.now() + 86400_000);
    utimesSync(f, future, future);
    const checks = runChecks(root);
    const hits = checks.find((c) => c.id === "stale-snapshot")?.hits ?? [];
    assert.equal(hits.length, 1);
    assert.match(hits[0]!.detail, /corrections/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("基线对比：增加=回归、减少=改善、持平=通过；makeBaseline 往返一致", () => {
  const checks: CheckResult[] = [
    {
      id: "a",
      title: "A",
      description: "",
      hits: [
        { doc: "d1", page: 1, detail: "x" },
        { doc: "d2", page: 2, detail: "y" },
        { doc: "d2", page: 3, detail: "z" },
      ],
    },
    { id: "b", title: "B", description: "", hits: [] },
  ];
  const base: BaselineFile = { version: 1, perDoc: { a: { d1: 1, d2: 1 } } };
  const res = compareToBaseline(checks, base);
  const a = res.find((r) => r.id === "a")!;
  assert.equal(a.status, "regressed", "d2 1→2 是回归");
  assert.match(a.regressedDocs.join(""), /d2（1→2）/);
  const b = res.find((r) => r.id === "b")!;
  assert.equal(b.status, "ok");

  const improved = compareToBaseline(
    [{ id: "a", title: "A", description: "", hits: [{ doc: "d1", page: 1, detail: "x" }] }],
    base,
  )[0]!;
  assert.equal(improved.status, "improved");
  assert.match(improved.improvedDocs.join(""), /d2（1→0）/);

  const made = makeBaseline(checks, "2026-12-17T00:00:00.000Z");
  assert.deepEqual(made.perDoc, { a: { d1: 1, d2: 2 } });
  const file = join(ROOT, "tmp", `regression-baseline-${process.pid}.json`);
  mkdirSync(join(ROOT, "tmp"), { recursive: true });
  writeFileSync(file, JSON.stringify(made));
  try {
    const back = readBaseline(file);
    assert.deepEqual(back?.perDoc, made.perDoc);
  } finally {
    rmSync(file, { force: true });
  }
  assert.ok(readFileSync(join(ROOT, "key-books.json"), "utf8").includes("books"));
});
