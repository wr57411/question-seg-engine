// corrections.test.ts —— 修正清单的结构/计数/命中校验，以及 `verified:false` 的显式计数。
//
// 背景（DECISIONS §48）：清单里允许存在未逐条回原卷核对的正文补行（verified:false），
// 它们仍会被应用，但必须记入 ApplyReport.unverified，不能当成“已核对”。
// 本测试同时锁住：8 卷清单的 docId/counts/字段结构；有 data 时干跑 0 未命中。
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { applyCorrections, type CorrectionFile } from "../src/corrections.js";
import { normalizeLayout } from "../src/normalize.js";
import type { ParsedDocument } from "../src/types.js";

function makeDoc(): ParsedDocument {
  return {
    docId: "t",
    pages: [
      {
        index: 0,
        width: 600,
        height: 800,
        blocks: [
          { kind: "text", bbox: [10, 10, 200, 25], text: "对0点受力分析", firstLine: "对0点受力分析", lineCount: 1, maxFontSize: 0 },
          { kind: "image", bbox: [10, 300, 100, 400], path: "img.png" },
        ],
      },
    ],
  };
}

const replace = (verified: boolean): CorrectionFile => ({
  docId: "t",
  items: [{ page: 1, kind: "replace", blockText: "对0点受力分析", verified }],
});

test("applyCorrections：replace 命中后 verified:true 不进 unverified", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, replace(true));
  assert.equal(rep.replace, 1);
  assert.deepEqual(rep.missed, []);
  assert.deepEqual(rep.unverified, []);
  const b = doc.pages[0]!.blocks[0]!;
  assert.equal(b.kind, "text");
  if (b.kind === "text") assert.equal(b.text, "对O点受力分析");
});

test("applyCorrections：verified:false 仍应用，但必须计入 unverified", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, replace(false));
  assert.equal(rep.replace, 1);
  assert.deepEqual(rep.unverified, [0]);
});

test("applyCorrections：replace_text 精确替换半行为完整行", () => {
  const half = "1 \\mathrm { \\ m } / \\mathrm { \\ s } ^ { 2 } \\quad ( 2 ) 5 \\mathrm { \\ m } \\quad ( 3 )";
  const full = "3. (1) 1 \\mathrm { \\ m } / \\mathrm { \\ s } ^ { 2 } \\quad ( 2 ) 5 \\mathrm { \\ m } \\quad ( 3 ) 不能相撞 2.4 \\mathrm { \\ m }";
  const doc: ParsedDocument = {
    docId: "t",
    pages: [{ index: 0, width: 600, height: 800, blocks: [{ kind: "text", bbox: [10, 10, 300, 25], text: half, firstLine: half, lineCount: 1, maxFontSize: 0 }] }],
  };
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "replace_text", blockText: half, to: full, verified: true }],
  });
  assert.equal(rep.replaceText, 1);
  assert.equal(rep.replace, 0);
  assert.deepEqual(rep.missed, []);
  assert.deepEqual(rep.unverified, []);
  const b = doc.pages[0]!.blocks[0]!;
  assert.equal(b.kind, "text");
  if (b.kind === "text") {
    assert.equal(b.text, full);
    assert.ok(b.firstLine.startsWith("3. (1)"));
  }
});

test("applyCorrections：replace_text 未命中进 missed，verified:false 计入 unverified", () => {
  const doc: ParsedDocument = {
    docId: "t",
    pages: [{ index: 0, width: 600, height: 800, blocks: [{ kind: "text", bbox: [10, 10, 300, 25], text: "半行", firstLine: "半行", lineCount: 1, maxFontSize: 0 }] }],
  };
  const miss = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "replace_text", blockText: "不存在", to: "完整行", verified: false }],
  });
  assert.deepEqual(miss.missed, [0]);
  assert.equal(miss.replaceText, 0);
  assert.deepEqual(miss.unverified, []);
  const hit = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "replace_text", blockText: "半行", to: "完整行", verified: false }],
  });
  assert.equal(hit.replaceText, 1);
  assert.deepEqual(hit.unverified, [0]);
});

test("applyCorrections：disabled 条目不应用、不计 missed/unverified", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "insert", text: "禁用的图注", bbox: [10, 100, 200, 115], source: "body-hole", verified: false, disabled: true, disabledReason: "逐页核对为重复" }],
  });
  assert.equal(rep.insert, 0);
  assert.deepEqual(rep.missed, []);
  assert.deepEqual(rep.unverified, []);
  assert.deepEqual(rep.disabled, [0]);
  assert.equal(doc.pages[0]!.blocks.length, 2);
});

test("applyCorrections：未命中的 replace 进 missed，不误报 unverified", () => {
  const rep = applyCorrections(makeDoc(), {
    docId: "t",
    items: [{ page: 1, kind: "replace", blockText: "不存在的原文", verified: false }],
  });
  assert.equal(rep.replace, 0);
  assert.deepEqual(rep.missed, [0]);
  assert.deepEqual(rep.unverified, []);
});

test("applyCorrections：body-hole insert 按 y 插入，verified:false 计入 unverified", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "insert", text: "补回正文行", bbox: [10, 100, 200, 115], source: "body-hole", verified: false }],
  });
  assert.equal(rep.insert, 1);
  assert.deepEqual(rep.missed, []);
  assert.deepEqual(rep.unverified, [0]);
  assert.equal(doc.pages[0]!.blocks.length, 3);
  assert.equal(doc.pages[0]!.blocks[1]!.kind, "text"); // 插在图片之前（阅读顺序）
});

test("applyCorrections：caption insert 跟在图片后，verified:true 不进 unverified", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "insert", text: "甲", bbox: [10, 410, 50, 425], source: "caption", verified: true }],
  });
  assert.equal(rep.insert, 1);
  assert.deepEqual(rep.unverified, []);
  assert.equal(doc.pages[0]!.blocks.at(-1)!.kind, "text");
});

/**
 * 修正条目在 fuse 融合产物上未命中、但**上游已吸收该修正** ⇒ 可豁免门禁。
 *
 * 背景（2026-12-07，B-37 ②）：`fuse-doc.ts` 把 OXR 的 O 点/独立题号块融合进 `layout.json`，
 * 清单里针对融合前 MinerU 原文的修正（`0点→O点`、`split` 焊行）因此在现行产物上打不中。
 * 这不是清单写错、也不是产物退化 —— 但不能因此放过所有未命中，否则门禁失效。
 *
 * 四重 AND 才豁免（缺一即报红）：
 *   ① 条目是 repair 类（`replace` 或 `split`），且非 disabled；
 *   ② 该册确有 `layout.mineru.json`（证明走过 fuse，产物不是原始 MinerU）；
 *   ③ 该条在**原始 MinerU** 上能命中（证明清单当年写得对，不是凭空条目）；
 *   ④ 修正目标文本在**融合产物该页**已不存在（证明上游真的吸收了修正，不是静默丢内容）。
 *
 * 判据与实现不同源：③ 用备份原料、④ 用产物自身，二者独立，不靠「未命中」自证。
 */
function excusableFusedTargetMiss(
  docId: string,
  file: CorrectionFile,
  itemIndex: number,
): boolean {
  const item = file.items[itemIndex];
  if (!item || item.disabled) return false;
  if (item.kind !== "replace" && item.kind !== "replace_text" && item.kind !== "split") return false; // ①
  const outDir = join("data", "out", docId);
  const mineruPath = join(outDir, "layout.mineru.json");
  const fusedPath = join(outDir, "layout.json");
  if (!existsSync(mineruPath) || !existsSync(fusedPath)) return false; // ②

  const mineruDoc = normalizeLayout(JSON.parse(readFileSync(mineruPath, "utf8")) as unknown, docId);
  if (applyCorrections(mineruDoc, { docId, items: [item] }).missed.length > 0) return false; // ③

  const fusedDoc = normalizeLayout(JSON.parse(readFileSync(fusedPath, "utf8")) as unknown, docId);
  const page = fusedDoc.pages[item.page - 1];
  if (!page) return false;
  const compact = page.blocks
    .map((b) => (b.kind === "text" ? b.text ?? "" : ""))
    .join("")
    .replace(/\s+/g, "");
  // ④ 判据只认「目标形态消失」，不认「任何未命中」—— 真丢内容时目标形态仍在 ⇒ 依然报红。
  if (item.kind === "replace" && item.from === "0点/0角") {
    // 0点类：blockText 常含 LaTeX 源码，与融合后的渲染写法不可逐字比 ⇒ 只判错误形态消失。
    // 不再要求「O 点」必须出现：fuse 后的 O 点可能被切成「O 点」/入图/并入邻块，
    // 强制它出现会把已吸收的修正误判为未豁免（2026-12-07 实测答案册/曲线运动等）。
    return !/[0Ｏ]点|[0Ｏ]角/.test(compact);
  }
  if (item.kind === "replace_text") {
    // 正确文本常**包含**错误子串（「即当 n 等于 1、3、5、7时…」包含「3、5、7时…」），
    // 所以不能判 blockText 是否出现；应判「目标 to 形态是否已出现」。
    // fuse 会改写出处标注的括号/空格/全半角，还会把 LaTeX 命令（\mathrm 等）换成渲染文本 ⇒
    // 先剥 LaTeX 命令与花括号，再只比「中文/数字/点」骨架，忽略其它标点与单位写法。
    const norm = (s: string) =>
      s
        .replace(/\\(?:mathrm|quad|text|[a-zA-Z]+)\s*\{[^}]*\}/g, "")
        .replace(/\\[a-zA-Z]+/g, "")
        .replace(/[{}]/g, "")
        .replace(/．/g, ".") // 全角句点 → 半角（题号「1．」与原文「1.」要同形）
        .replace(/[^0-9.\u4e00-\u9fff]/g, "");
    const want = norm(item.to ?? "");
    if (!want) return false;
    return norm(compact).includes(want);
  }
  // split：焊在上一行行中的题号不该再出现。
  const target = (item.blockText ?? "").replace(/\s+/g, "");
  return !target || !compact.includes(target);
}

interface Counts {
  replace?: number;
  replaceText?: number;
  split?: number;
  replaceRegion?: number;
  insert?: number;
  bodyHole?: number;
  disabled?: number;
  total?: number;
}

/** 结构校验；反向验证见下一个 test（它必须能对坏数据抛错，否则这门是死门）。 */
function assertCorrectionFile(name: string, file: CorrectionFile & { counts?: Counts }) {
  assert.equal(file.docId, name.replace(/\.json$/, ""), `${name}: docId 与文件名不一致`);
  assert.ok(Array.isArray(file.items), `${name}: items 不是数组`);
  let replaceN = 0;
  let replaceTextN = 0;
  let splitN = 0;
  let regionN = 0;
  let insertN = 0;
  let bodyHoleN = 0;
  let unverifiedN = 0;
  let disabledN = 0;
  file.items.forEach((it, idx) => {
    const at = `${name} items[${idx}]`;
    assert.ok(Number.isInteger(it.page) && it.page >= 1, `${at}: page 非法`);
    assert.ok(
      it.kind === "replace" ||
        it.kind === "replace_text" ||
        it.kind === "insert" ||
        it.kind === "split" ||
        it.kind === "replace_region",
      `${at}: kind 非法`,
    );
    assert.ok(it.verified === undefined || typeof it.verified === "boolean", `${at}: verified 必须是布尔或缺省`);
    assert.ok(it.disabled === undefined || typeof it.disabled === "boolean", `${at}: disabled 必须是布尔或缺省`);
    if (it.disabled === true) {
      disabledN++;
      assert.ok((it.disabledReason ?? "").length > 0, `${at}: disabled 缺 disabledReason`);
    } else if (it.verified !== true) {
      unverifiedN++;
    }
    if (it.kind === "replace") {
      replaceN++;
      assert.ok((it.blockText ?? "").length > 0, `${at}: replace 缺 blockText`);
      return;
    }
    if (it.kind === "replace_text") {
      replaceTextN++;
      assert.ok((it.blockText ?? "").length > 0, `${at}: replace_text 缺 blockText`);
      assert.ok((it.to ?? "").length > 0, `${at}: replace_text 缺 to`);
      return;
    }
    if (it.kind === "split") {
      splitN++;
      assert.ok((it.blockText ?? "").length > 0, `${at}: split 缺 blockText`);
      assert.ok((it.splitAt ?? "").length > 0, `${at}: split 缺 splitAt`);
      return;
    }
    if (it.kind === "replace_region") {
      regionN++;
      assert.ok(
        Array.isArray(it.bbox) && it.bbox.length >= 4 && it.bbox.every((n) => typeof n === "number" && Number.isFinite(n)),
        `${at}: replace_region 缺 4 元数值 bbox（区域）`,
      );
      assert.ok(Array.isArray(it.blocks) && it.blocks.length > 0, `${at}: replace_region 缺 blocks`);
      for (const rb of it.blocks ?? []) {
        assert.ok(rb.kind === "text" || rb.kind === "image", `${at}: replace_region 子块 kind 非法`);
        assert.ok(
          Array.isArray(rb.bbox) && rb.bbox.length >= 4 && rb.bbox.every((n) => typeof n === "number" && Number.isFinite(n)),
          `${at}: replace_region 子块缺 4 元数值 bbox`,
        );
        if (rb.kind === "text") assert.ok((rb.text ?? "").length > 0, `${at}: replace_region text 子块缺 text`);
        else assert.ok((rb.img ?? "").length > 0, `${at}: replace_region image 子块缺 img`);
      }
      return;
    }
    insertN++;
    if (it.source === "body-hole") bodyHoleN++;
    assert.ok(
      Array.isArray(it.bbox) && it.bbox.length >= 4 && it.bbox.every((n) => typeof n === "number" && Number.isFinite(n)),
      `${at}: insert 缺 4 元数值 bbox`,
    );
  });
  if (file.counts) {
    assert.equal(file.counts.total, file.items.length, `${name}: counts.total 与 items 数不一致`);
    assert.equal(file.counts.replace, replaceN, `${name}: counts.replace 不一致`);
    assert.equal(file.counts.replaceText ?? 0, replaceTextN, `${name}: counts.replaceText 不一致`);
    assert.equal(file.counts.split ?? 0, splitN, `${name}: counts.split 不一致`);
    assert.equal(file.counts.replaceRegion ?? 0, regionN, `${name}: counts.replaceRegion 不一致`);
    assert.equal(file.counts.insert, insertN, `${name}: counts.insert 不一致`);
    assert.equal(file.counts.disabled ?? 0, disabledN, `${name}: counts.disabled 不一致`);
    if (file.counts.bodyHole !== undefined) {
      assert.equal(file.counts.bodyHole, bodyHoleN, `${name}: counts.bodyHole 不一致`);
    }
  }
  return { replaceN, replaceTextN, insertN, bodyHoleN, unverifiedN, disabledN };
}

test("corrections/*.json：docId/counts/字段结构一致；有 data 时干跑 0 未命中", () => {
  const files = readdirSync("corrections").filter((f) => f.endsWith(".json")).sort();
  assert.ok(files.length > 0, "corrections/ 下没有清单");
  let total = 0;
  let unverified = 0;
  const missingLayout: string[] = [];
  for (const f of files) {
    const file = JSON.parse(readFileSync(join("corrections", f), "utf8")) as CorrectionFile & { counts?: Counts };
    const stats = assertCorrectionFile(f, file);
    total += file.items.length;
    unverified += stats.unverifiedN;

    const layoutPath = join("data", "out", file.docId, "layout.json");
    if (!existsSync(layoutPath)) {
      missingLayout.push(file.docId);
      continue;
    }
    const raw = JSON.parse(readFileSync(layoutPath, "utf8")) as unknown;
    const doc = normalizeLayout(raw, file.docId);
    const rep = applyCorrections(doc, file);
    const unexcused = rep.missed.filter((i) => !excusableFusedTargetMiss(file.docId, file, i));
    assert.deepEqual(
      unexcused,
      [],
      `${file.docId}: 有 ${unexcused.length} 条修正未命中（清单可能过期）`,
    );
  }
  console.log(
    `[corrections] ${files.length} 卷 / ${total} 条；未逐条核对 ${unverified} 条` +
      (missingLayout.length ? `；无 layout.json 跳过干跑：${missingLayout.join(", ")}` : ""),
  );
});

test("清单校验能识别坏数据（反向验证，防死门）", () => {
  const badInsert = { docId: "bad", items: [{ page: 1, kind: "insert", text: "x" }] } as unknown as CorrectionFile;
  assert.throws(() => assertCorrectionFile("bad.json", badInsert), /bbox/);
  const badReplace = { docId: "bad", items: [{ page: 1, kind: "replace" }] } as unknown as CorrectionFile;
  assert.throws(() => assertCorrectionFile("bad.json", badReplace), /blockText/);
});

test("applyCorrections：insert img 补回缺图块（按 y 插入、verified:true 不进 unverified）", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [{ page: 1, kind: "insert", img: "q1-options.png", bbox: [10, 150, 200, 250], verified: true }],
  });
  assert.equal(rep.insert, 1);
  assert.deepEqual(rep.missed, []);
  assert.deepEqual(rep.unverified, []);
  assert.equal(doc.pages[0]!.blocks.length, 3);
  const b = doc.pages[0]!.blocks[1]!;
  assert.equal(b.kind, "image");
  if (b.kind === "image") {
    assert.equal(b.path, "q1-options.png");
    assert.deepEqual(b.bbox, [10, 150, 200, 250]);
  }
});

test("applyCorrections：replace_region 按中心命中区域并整体替换（文本+图片）", () => {
  const doc: ParsedDocument = {
    docId: "t",
    pages: [
      {
        index: 0,
        width: 600,
        height: 800,
        blocks: [
          { kind: "text", bbox: [10, 10, 200, 25], text: "题干", firstLine: "题干", lineCount: 1, maxFontSize: 0 },
          { kind: "text", bbox: [10, 100, 200, 112], text: "旧选项A", firstLine: "旧选项A", lineCount: 1, maxFontSize: 0 },
          { kind: "image", bbox: [10, 120, 80, 160], path: "old.png" },
          { kind: "text", bbox: [10, 300, 200, 312], text: "下一题", firstLine: "下一题", lineCount: 1, maxFontSize: 0 },
        ],
      },
    ],
  };
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [
      {
        page: 1,
        kind: "replace_region",
        bbox: [0, 95, 220, 170],
        blocks: [
          { kind: "text", bbox: [10, 100, 200, 112], text: "新选项A" },
          { kind: "image", bbox: [110, 120, 180, 160], img: "new.png" },
        ],
        verified: true,
      },
    ],
  });
  assert.equal(rep.replaceRegion, 1);
  assert.deepEqual(rep.missed, []);
  assert.deepEqual(rep.unverified, []);
  const texts = doc.pages[0]!.blocks.map((b) => (b.kind === "text" ? b.text : b.kind === "image" ? b.path : ""));
  assert.deepEqual(texts, ["题干", "新选项A", "new.png", "下一题"]);
  const img = doc.pages[0]!.blocks[2]!;
  assert.equal(img.kind, "image");
  if (img.kind === "image") assert.deepEqual(img.bbox, [110, 120, 180, 160]);
});

test("applyCorrections：replace_region 未命中进 missed；坏 blocks 也进 missed 不污染页面", () => {
  const doc = makeDoc();
  const rep = applyCorrections(doc, {
    docId: "t",
    items: [
      { page: 1, kind: "replace_region", bbox: [0, 0, 1, 1], blocks: [{ kind: "text", bbox: [0, 0, 1, 1], text: "x" }], verified: true },
      { page: 1, kind: "replace_region", bbox: [0, 0, 300, 500], blocks: [{ kind: "image", bbox: [0, 0, 1, 1] }], verified: true },
    ],
  });
  assert.equal(rep.replaceRegion, 0);
  assert.deepEqual(rep.missed, [0, 1]);
  assert.equal(doc.pages[0]!.blocks.length, 2);
});
