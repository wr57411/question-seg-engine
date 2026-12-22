// tests/table-render.test.ts
//
// 表格渲染的**结构断言**（`stages/reconstruct.js` 的 tableNode + 覆盖隐藏，`DECISIONS §76`）。
//
// ⚠️ 这条门只覆盖 **DOM 结构层**：能证明「产出了 <table>、行/列/合并对不对、
// 被表格覆盖的行块有没有被跳过」。CSS 层面（框线粗细、溢出、字号观感）它看不见
// —— 那一层仍由人工截图审板负责（与 tests/layout-invariant.test.ts 同一条边界）。
//
// 为什么用假 DOM：项目零运行时依赖、无 jsdom，`npm run check` 必须能在任何机器上跑。

import assert from "node:assert/strict";
import { test } from "node:test";

interface Stub {
  tagName: string;
  children: Stub[];
  style: Record<string, string>;
  className: string;
  textContent: string;
  innerHTML: string;
  title: string;
  rowSpan?: number;
  colSpan?: number;
  src?: string;
  alt?: string;
  dataset: Record<string, string>;
  classList: { add: (c: string) => void; contains: (c: string) => boolean };
  append: (...n: Stub[]) => void;
  addEventListener: () => void;
}

function makeNode(tagName: string): Stub {
  const n: Stub = {
    tagName,
    children: [],
    style: {},
    className: "",
    textContent: "",
    innerHTML: "",
    title: "",
    dataset: {},
    classList: {
      add: (c: string) => {
        if (!n.className.split(" ").includes(c)) n.className = `${n.className} ${c}`.trim();
      },
      contains: (c: string) => n.className.split(" ").includes(c),
    },
    append: (...kids: Stub[]) => {
      n.children.push(...kids);
    },
    addEventListener: () => {},
  };
  return n;
}

/** 递归收集指定 tagName 的后代 */
function findAll(node: Stub, tagName: string, out: Stub[] = []): Stub[] {
  for (const c of node.children) {
    if (c.tagName === tagName) out.push(c);
    findAll(c, tagName, out);
  }
  return out;
}

const g = globalThis as unknown as { document?: unknown };
g.document = { createElement: (t: string) => makeNode(t) };

const { appendBlockNodes, tableNode } = await import("../stages/reconstruct.js");

/** 一页两栏的假页面（够 tableNode/posStyle 用） */
const page = {
  index: 0,
  width: 1000,
  height: 1400,
  columns: 1,
  /** 页内题目（渲染器要求字段存在；表格测试只关心块，故留空） */
  questions: [] as { id: string; number: string; blocks: number[] }[],
  blocks: [] as { i: number; kind?: string; bbox: number[]; text?: string; html?: string }[],
};

const tableBlock = (i: number, html: string, bbox: number[]) => ({
  i,
  kind: "table",
  bbox,
  text: "甲\t乙",
  html,
});

test("tableNode：产出 <table>，行/单元格数量与 rowspan/colspan 正确", () => {
  const b = tableBlock(
    0,
    '<table><tr><td rowspan=2 colspan=1>甲</td><td colspan=2>乙丙</td></tr><tr><td>丁</td><td>戊</td></tr></table>',
    [0, 0, 400, 200],
  );
  const p = { ...page, blocks: [b] };
  const node = tableNode(b, p, 760, 12) as Stub;
  assert.ok(node, "应返回节点");
  const tables = findAll(node, "table");
  assert.equal(tables.length, 1, "应有一个 <table>");
  const trs = findAll(node, "tr");
  assert.equal(trs.length, 2, "两行");
  const tds = findAll(node, "td");
  assert.equal(tds.length, 4, "四个单元格");
  assert.equal(tds[0]!.rowSpan, 2, "第一个单元格 rowspan=2");
  assert.equal(tds[1]!.colSpan, 2, "第二个单元格 colspan=2");
});

test("tableNode：解析不出行时退回原卷页图裁切（B⑦ 表格保底，不丢内容）", () => {
  const b = tableBlock(0, "<p>不是表格</p>", [0, 0, 100, 50]);
  const p = { ...page, index: 0, blocks: [b] };
  const node = tableNode(b, p, 760, 12, "doc-id") as Stub;
  assert.ok(node, "解析失败必须退回原卷裁图节点，而不是返回 null 丢表格");
  assert.match(node.className, /blk-table-img/);
  const imgs = findAll(node, "img");
  assert.equal(imgs.length, 1, "退回节点用原卷页图裁切");
  assert.equal(String(imgs[0]!.src), "/data/out/doc-id/pages/page-001.png");
});

test("appendBlockNodes：表格块画网格，被它覆盖的行块被跳过（不叠压平文字）", () => {
  const table = tableBlock(0, "<table><tr><td>格1</td><td>格2</td></tr></table>", [0, 100, 400, 300]);
  const inside = { i: 1, kind: "text", bbox: [10, 120, 390, 140], text: "压平的第一行" };
  const outside = { i: 2, kind: "text", bbox: [10, 400, 390, 420], text: "表格外的正文" };
  const p = { ...page, blocks: [table, inside, outside] };
  const c = makeNode("div");
  const nodes = appendBlockNodes(c, p, 760, 12, null, "d", true) as (Stub | null)[];
  assert.equal(nodes[1], null, "被表格覆盖的行块必须不渲染");
  assert.ok(nodes[2], "表格外的正文照常渲染");
  assert.equal(findAll(c, "table").length, 1, "画布里有且仅有一个表格");
});

test("appendBlockNodes：表格外的正文块不受影响（几何包含判据不误伤）", () => {
  // 只部分重叠（右边界越出）的块**不应**被隐藏 —— 判据要求完整包含
  const table = tableBlock(0, "<table><tr><td>格</td></tr></table>", [0, 100, 400, 300]);
  const partial = { i: 1, kind: "text", bbox: [10, 120, 500, 140], text: "越出右边界的行" };
  const p = { ...page, blocks: [table, partial] };
  const c = makeNode("div");
  const nodes = appendBlockNodes(c, p, 760, 12, null, "d", true) as (Stub | null)[];
  assert.ok(nodes[1], "只部分重叠的块必须保留（否则会丢内容）");
});

test("tableNode：单元格含插图 ⇒ 整表保底原卷裁图（B⑦：网格挤坏图/列宽时对照原卷不失真）", () => {
  const b = tableBlock(0, '<table><tr><td>图<img src="curve.jpg"/></td></tr></table>', [0, 0, 200, 100]);
  const p = { ...page, index: 0, blocks: [b] };
  const node = tableNode(b, p, 760, 12, "doc-id") as Stub;
  assert.match(node.className, /blk-table-img/);
  const imgs = findAll(node, "img");
  assert.equal(imgs.length, 1, "整表裁图必须画出原卷内容（图与文字都在原图里）");
  assert.equal(String(imgs[0]!.src), "/data/out/doc-id/pages/page-001.png");
});

test("appendBlockNodes：图片型整表渲染裁图并抑制框内行文本（fb-20261126T022222-cxkb）", () => {
  // 复刻 新高考版 p50：整表块 kind=table/tableClass=image/crop 无 html，
  // 压平台行 bbox 在横向溢出框约 2.6pt（V3 框与 OXR 行框同源误差）⇒ 图片型容差 5pt；
  // 横向溢出 20pt 的块只部分重叠，仍须保留。
  const table = {
    i: 60,
    kind: "table",
    tableClass: "image",
    tableSource: "v3",
    crop: "table-crops/p050-t0.png",
    cropSize: [391, 347],
    bbox: [60.8, 585.7, 290.3, 788.8],
    text: "",
  };
  const row = { i: 20, kind: "text", bbox: [59.6, 585.3, 292.8, 599.6], text: "序号 | 1 | 2" };
  const row2 = { i: 21, kind: "text", bbox: [70, 620, 280, 634], text: "1.20 | …… | 3.92" };
  const partial = { i: 22, kind: "text", bbox: [70, 800, 310, 814], text: "部分越界行" };
  const p = { ...page, blocks: [table, row, row2, partial] };
  const c = makeNode("div");
  const doc = "2026《高考必刷题•》新高考版";
  const nodes = appendBlockNodes(c, p, 760, 12, null, doc, true) as (Stub | null)[];
  assert.equal(nodes[1], null, "整表裁图框内首行必须抑制（否则与裁图重叠）");
  assert.equal(nodes[2], null, "整表裁图框内次行必须抑制");
  assert.ok(nodes[3], "只部分重叠的行必须保留");
  const node = nodes[0] as Stub;
  assert.ok(node, "图片型整表块必须渲染节点");
  assert.match(node.className, /blk-table/, "整表节点须带 blk-table（与 html 表同类）");
  assert.equal(node.style.left, `${(60.8 / 1000) * 100}%`, "节点须按整表 bbox 落位");
  const imgs = findAll(node, "img");
  assert.equal(imgs.length, 1, "整表块必须渲染裁图 <img>");
  assert.equal(String(imgs[0]!.src), `/data/out/${encodeURIComponent(doc)}/table-crops/p050-t0.png`);
  const css = String(imgs[0]!.style.cssText ?? "");
  assert.match(css, /width:\s*100%/, "裁图须填满节点宽");
  assert.match(css, /height:\s*100%/, "裁图须填满节点高");
  assert.match(css, /object-fit:\s*contain/, "裁图须 contain 不拉伸");
});

test("appendBlockNodes：html 与 crop 并存时 crop 优先（exporter 既定口径）", () => {
  const t = {
    i: 0,
    kind: "table",
    tableClass: "image",
    crop: "table-crops/p-x-t0.png",
    cropSize: [10, 10],
    bbox: [0, 100, 400, 300],
    text: "格",
    html: "<table><tr><td>格</td></tr></table>",
  };
  const inside = { i: 1, kind: "text", bbox: [10, 120, 390, 140], text: "行" };
  const p = { ...page, blocks: [t, inside] };
  const c = makeNode("div");
  const nodes = appendBlockNodes(c, p, 760, 12, null, "d", true) as (Stub | null)[];
  assert.equal(nodes[1], null, "框内行仍须抑制");
  assert.equal(findAll(nodes[0]!, "table").length, 0, "crop 优先时不得再画 html 网格");
  const imgs = findAll(nodes[0]!, "img");
  assert.equal(imgs.length, 1);
  assert.equal(String(imgs[0]!.src), "/data/out/d/table-crops/p-x-t0.png");
});

test("appendBlockNodes：整表框内的独立插图块不抑制（fb-20261126T022222-cxkb fix-loop）", () => {
  // 独立插图 kind=image 只经自身路径渲染、不在整表裁图里；框外 2pt 溢出落入 5pt 容差带 ⇒
  // 旧判据（不分 kind）会误抑制静默丢图。kind='text' 才可被整表覆盖抑制。
  const table = {
    i: 60,
    kind: "table",
    tableClass: "image",
    crop: "table-crops/p050-t0.png",
    cropSize: [391, 347],
    bbox: [60.8, 585.7, 290.3, 788.8],
    text: "",
  };
  const img = { i: 30, kind: "image", img: "fig1.png", bbox: [58.8, 583.7, 292.3, 599.6], text: "" };
  const p = { ...page, blocks: [table, img] };
  const c = makeNode("div");
  const doc = "2026《高考必刷题•》新高考版";
  const nodes = appendBlockNodes(c, p, 760, 12, null, doc, true) as (Stub | null)[];
  assert.ok(nodes[1], "框内/容差带内独立插图必须渲染（否则静默丢图）");
  const imgs = findAll(nodes[1]!, "img");
  assert.equal(imgs.length, 1, "插图块须画出自身 <img>");
  assert.equal(String(imgs[0]!.src), `/data/out/${encodeURIComponent(doc)}/images/fig1.png`);
});

test("appendBlockNodes：框内嵌套表块不互相抑制（fb-20261126T022222-cxkb fix-loop）", () => {
  const outer = {
    i: 60,
    kind: "table",
    tableClass: "image",
    crop: "table-crops/p050-t0.png",
    cropSize: [391, 347],
    bbox: [60.8, 585.7, 290.3, 788.8],
    text: "",
  };
  const inner = tableBlock(61, "<table><tr><td>嵌套格</td></tr></table>", [70, 620, 280, 700]);
  const txt = { i: 62, kind: "text", bbox: [75, 640, 200, 654], text: "嵌套表内行" };
  const p = { ...page, blocks: [outer, inner, txt] };
  const c = makeNode("div");
  const nodes = appendBlockNodes(c, p, 760, 12, null, "d", true) as (Stub | null)[];
  assert.ok(nodes[1], "嵌套表块不得被外层整表抑制（两表互相覆盖会整表消失）");
  assert.equal(findAll(nodes[1]!, "table").length, 1, "嵌套表须走自身网格路径");
  assert.equal(nodes[2], null, "框内文本行仍须抑制");
});

test("appendBlockNodes：图片型整表 5pt 容差边界（越框 3pt 抑制 / 8pt 保留）", () => {
  const table = {
    i: 60,
    kind: "table",
    tableClass: "image",
    crop: "table-crops/p050-t0.png",
    cropSize: [391, 347],
    bbox: [60.8, 585.7, 290.3, 788.8],
    text: "",
  };
  const by3 = { i: 40, kind: "text", bbox: [57.8, 620, 280, 634], text: "左越框 3pt 行" };
  const by8 = { i: 41, kind: "text", bbox: [52.8, 640, 280, 654], text: "左越框 8pt 行" };
  const p = { ...page, blocks: [table, by3, by8] };
  const c = makeNode("div");
  const nodes = appendBlockNodes(c, p, 760, 12, null, "d", true) as (Stub | null)[];
  assert.equal(nodes[1], null, "越框 3pt（≤5pt 容差）文本行须抑制");
  assert.ok(nodes[2], "越框 8pt（>5pt 容差）文本行须保留（只部分重叠不丢内容）");
});

test("tableNode：字号用页面字号，不因「整表压平文本很长」被 clampByWidth 夹小", () => {
  // 2026-10-29 实测：表格块 text 是整表压平文本（几十上百字），clampByWidth 会当超长单行
  // 把字号夹到 3–7px（表9 只剩 3.4px）。表格的宽度约束由列宽+换行负责。
  const longText = "甲乙丙丁".repeat(60);
  const b = { ...tableBlock(0, "<table><tr><td>格</td></tr></table>", [0, 0, 600, 300]), text: longText };
  const p = { ...page, blocks: [b] };
  const node = tableNode(b, p, 760, 14, "d") as Stub;
  const table = findAll(node, "table")[0]!;
  // 桩里的 style 是普通对象，内联样式走 cssText（真实 DOM 里两者等价）
  const m = /font-size:\s*([\d.]+)px/.exec(String(table.style.cssText ?? ""));
  const fs = m ? parseFloat(m[1]!) : NaN;
  assert.ok(fs >= 12, `表格字号不应被压到 12px 以下（实测 ${fs}）`);
});
