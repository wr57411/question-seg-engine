// tests/picked-store.test.ts
/**
 * 组卷预览纯逻辑：题池构建、三维筛选叠加、双分组键、组卷序增删/拖排序、
 * 跨页片段定位、localStorage 形状序列化往返。
 * 红先行（evidence-first-dev 路径 A）：本文件在实现前必须红，红因只能是
 * 「模块不存在」以外的断言失败或模块缺失 —— 夹具自证见 spec §5。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  addToOrder,
  applyFilters,
  columnInfoOf,
  groupPool,
  poolFromIndex,
  removeFromOrder,
  reorder,
  segmentsOf,
  serializeState,
  parseState,
  sortByColumnKind,
  scaleContract,
  effectiveScaleForWindow,
  SLOT_WIDTH_PT,
  SLOT_MIN,
  SLOT_MAX,
  stepSlotWidth,
  stepMarginY,
  clampMarginYPt,
  MARGIN_MIN,
  MARGIN_MAX,
  RIGHT_INSET_PT,
  splitSheetColumns,
} from "../picked/picked-store.js";

/** topics/index.json 的最小夹具：2 专题 × 2 书，含一跨页题（q3 同 id 两页各一段） */
function fakeIndex() {
  const item = (over: Record<string, unknown>) => ({
    doc: "书A",
    number: "1",
    page: 1,
    questionId: "书A:p0:q0",
    categories: [{ id: "ct1", name: "基础" }],
    stem: "题干",
    options: [{ key: "A", text: "甲" }],
    images: [],
    answerKey: "",
    answerText: "",
    answerDoc: "",
    answerImages: [],
    status: "ok",
    confidence: 1,
    reviewFlags: [],
    sources: ["teach"],
    ...over,
  });
  return {
    version: 2,
    generatedAt: "2026-12-10T00:00:00Z",
    topics: [
      {
        id: "tp1",
        slug: "s1",
        name: "专题甲",
        items: [
          item({ questionId: "书A:p0:q0", doc: "书A", page: 1, number: "1" }),
          item({ questionId: "书B:p2:q1", doc: "书B", page: 3, number: "2", categories: [] }),
        ],
      },
      {
        id: "tp2",
        slug: "s2",
        name: "专题乙",
        items: [
          item({
            questionId: "书A:p4:q2",
            doc: "书A",
            page: 5,
            number: "3",
            categories: [],
            status: "needs_review",
            reviewFlags: ["切分存疑"],
          }),
          // 同题进两专题：题池里只应出现一次，专题归属两个
          item({ questionId: "书A:p0:q0", doc: "书A", page: 1, number: "1" }),
        ],
      },
    ],
    stats: { topics: 2, items: 4, needsReview: 1, byCategory: {} },
  };
}

test("题池：跨专题同题只一份，归属合并，doc/topic 清单齐全", () => {
  const pool = poolFromIndex(fakeIndex() as never);
  assert.equal(pool.items.length, 3, "同题进两专题，题池只一份");
  const q0 = pool.items.find((x) => x.questionId === "书A:p0:q0");
  assert.equal(q0?.topics.length, 2);
  assert.deepEqual(
    pool.topics.map((t) => t.name).sort(),
    ["专题乙", "专题甲"],
  );
  assert.deepEqual(pool.docs.sort(), ["书A", "书B"]);
  assert.equal(q0?.status, "ok");
  const q2 = pool.items.find((x) => x.questionId === "书A:p4:q2");
  assert.equal(q2?.status, "needs_review");
});

test("三维筛选叠加：空 = 不限；组合相交；不丢成员只藏", () => {
  const pool = poolFromIndex(fakeIndex() as never);
  const all = applyFilters(pool.items, { doc: "", topicId: "", categoryId: "" });
  assert.equal(all.length, 3);
  const byDoc = applyFilters(pool.items, { doc: "书B", topicId: "", categoryId: "" });
  assert.deepEqual(
    byDoc.map((x) => x.questionId),
    ["书B:p2:q1"],
  );
  const combo = applyFilters(pool.items, { doc: "书A", topicId: "tp2", categoryId: "ct1" });
  assert.deepEqual(
    combo.map((x) => x.questionId),
    ["书A:p0:q0"],
    "书A ∩ 专题乙 ∩ 基础类别，只剩 q0（q2 无类别被类别维滤掉）",
  );
  const hidden = pool.items.length - combo.length;
  assert.equal(hidden, 2, "隐藏计数 = 总池 - 可见（不静默丢）");
});

test("双分组键：按专题与按原册组标题/计数正确，组内保组卷序", () => {
  const pool = poolFromIndex(fakeIndex() as never);
  const order = ["书B:p2:q1", "书A:p0:q0", "书A:p4:q2"];
  const byTopic = groupPool(pool.items, order, "topic");
  assert.deepEqual(
    byTopic.map((g) => g.key),
    ["专题甲", "专题乙"],
  );
  // q0 属两专题：在两个组里各出现一次
  const q0Groups = byTopic.filter((g) => g.items.some((x) => x.questionId === "书A:p0:q0"));
  assert.equal(q0Groups.length, 2);
  const byDoc = groupPool(pool.items, order, "doc");
  assert.deepEqual(
    byDoc.map((g) => g.key),
    ["书A", "书B"],
  );
  assert.deepEqual(
    byDoc[0]?.items.map((x) => x.questionId),
    ["书A:p0:q0", "书A:p4:q2"],
    "组内按组卷序（去重后在 order 中的相对序）",
  );
});

test("组卷序：增删不丢、拖排序稳定、序号随序", () => {
  const a = reorder(["a", "b", "c"], "a", 2);
  assert.deepEqual(a, ["b", "c", "a"]);
  assert.deepEqual(reorder(["a", "b", "c"], "c", 0), ["c", "a", "b"]);
  assert.deepEqual(reorder(["a", "b"], "x", 0), ["a", "b"], "不在序中的 id 原样返回不崩");
  assert.deepEqual(removeFromOrder(["a", "b", "c"], "b"), ["a", "c"]);
  assert.deepEqual(addToOrder(["a", "c"], "b", 1), ["a", "b", "c"]);
  assert.deepEqual(addToOrder(["a", "c"], "b"), ["a", "c", "b"], "缺省插到末尾");
  assert.deepEqual(addToOrder(["a", "b"], "a"), ["a", "b"], "重复添加不重复");
});

test("跨页片段：同 id 多页各一段，startsHere 标记起始段", () => {
  const snap = {
    pages: [
      {
        index: 0,
        width: 595,
        height: 842,
        blocks: [{ i: 0, bbox: [0, 0, 10, 10] }, { i: 1, bbox: [0, 20, 10, 30] }],
        questions: [{ id: "书A:p0:q0", number: "1", blocks: [0] }],
      },
      {
        index: 1,
        width: 595,
        height: 842,
        blocks: [{ i: 0, bbox: [0, 0, 10, 10] }],
        questions: [
          { id: "书A:p0:q0", number: "1", blocks: [0], startsHere: false },
          { id: "书A:p1:q1", number: "2", blocks: [0] },
        ],
      },
    ],
  };
  const segs = segmentsOf(snap as never, "书A:p0:q0");
  assert.equal(segs.length, 2);
  assert.equal(segs[0]?.pageIndex, 0);
  assert.equal(segs[0]?.startsHere, true);
  assert.equal(segs[1]?.pageIndex, 1);
  assert.equal(segs[1]?.startsHere, false);
  assert.deepEqual(segs[0]?.blocks, [0]);
  assert.deepEqual(segmentsOf(snap as never, "不存在"), []);
  assert.deepEqual(segmentsOf(null as never, "x"), []);
});

test("导出按钮在成品页挑题托盘（挑完立刻点），组卷页只留刷新", () => {
  const finalHtml = readFileSync(join(import.meta.dirname, "..", "final", "index.html"), "utf8");
  assert.match(finalHtml, /id="pick-export"/, "成品页托盘须有导出题池按钮");
  const finalJs = readFileSync(join(import.meta.dirname, "..", "final", "final.js"), "utf8");
  assert.match(finalJs, /\/api\/topic-export/, "成品页须调用导出路由");
  const pickedHtml = readFileSync(join(import.meta.dirname, "..", "picked", "index.html"), "utf8");
  assert.doesNotMatch(pickedHtml, /id="pk-export"/, "组卷页不再放导出按钮（动线在成品页）");
  assert.match(pickedHtml, /id="pk-refresh"/, "组卷页保留刷新数据");
});

test("无答案拦截 + 本册已加入清单可删（成品页防线）", () => {
  const js = readFileSync(join(import.meta.dirname, "..", "final", "final.js"), "utf8");
  assert.match(js, /hasAnswerFor/, "成品页须有答案判定");
  assert.match(js, /NO_ANSWER_MSG/, "拦截须有统一文案");
  // 四条加题路径都过拦截（togglePick 之外：组合/同上题/新建打标不能绕）
  const guards = js.match(/hasAnswerFor\(q\.id\) === false/g) || [];
  assert.ok(guards.length >= 3, `加题路径拦截应至少 3 处，实际 ${guards.length}`);
  const html = readFileSync(join(import.meta.dirname, "..", "final", "index.html"), "utf8");
  assert.match(html, /id="pick-bound-list"/, "托盘须有已加入清单挂载点");
  assert.match(js, /renderBoundList/, "须有清单渲染（已加入可一处删）");
  assert.match(js, /replaceBinding\(before, b\.questionId, null\)/, "删除须走整条归类删除");
});

test("双栏版式分栏：左栏先满、按高切分、单题不空左栏", () => {
  // 高度 [100,100,100,100] → 左 [前2] 右 [后2]（累计达一半即切）
  const items = [1, 2, 3, 4].map((id) => ({ id, h: 100 }));
  const [l, r] = splitSheetColumns(items, (x) => x.h);
  assert.deepEqual(l.map((x) => x.id), [1, 2]);
  assert.deepEqual(r.map((x) => x.id), [3, 4]);
  // 首题独大过半 → 左栏只有它（不硬凑题数）
  const big = splitSheetColumns([{ id: 1, h: 500 }, { id: 2, h: 10 }, { id: 3, h: 10 }], (x) => x.h);
  assert.deepEqual(big[0].map((x) => x.id), [1]);
  assert.deepEqual(big[1].map((x) => x.id), [2, 3]);
  // 高度全坏 → 按题数中分；空 → 空；单题 → 左栏
  const bad = splitSheetColumns([{ id: 1, h: NaN }, { id: 2, h: 0 }, { id: 3, h: -1 }], (x) => x.h);
  assert.deepEqual(bad[0].map((x) => x.id), [1, 2]);
  assert.deepEqual(splitSheetColumns([], (x) => 1), [[], []]);
  assert.deepEqual(splitSheetColumns([{ id: 9, h: 10 }], (x) => x.h)[0].map((x) => x.id), [9]);
});

test("缩放契约：只缩小不放大、右留白0.5cm、数值与实测栏宽对齐", () => {
  assert.equal(SLOT_WIDTH_PT.double, 275);
  assert.equal(SLOT_WIDTH_PT.single, 540);
  assert.ok(Math.abs(RIGHT_INSET_PT - 14.17) < 0.01, "右留白 0.5cm");
  // 原栏比槽宽 → scale=1 原样；原栏宽于槽 → 按比缩小，永不 >1
  assert.equal(scaleContract("double", 198).scale, 1, "新高考版右栏198pt 窄于槽，原样");
  assert.ok(Math.abs(scaleContract("double", 341).scale - 275 / 341) < 1e-9, "新高考版左栏341pt 缩小");
  assert.equal(scaleContract("double", 275).scale, 1);
  assert.ok(scaleContract("double", 287).scale < 1);
  assert.equal(scaleContract("single", 540).scale, 1);
  assert.ok(scaleContract("single", 596).scale < 1);
  // 坏输入不崩不放大
  assert.equal(scaleContract("double", 0).scale, 1);
  assert.equal(scaleContract("double", NaN).scale, 1);
});

test("单一有效倍数：effective=min(1,槽/并集宽)，与成品页同源只缩一次（保真缩放回归）", () => {
  // 有窗（并集宽 244 < 槽 275）⇒ effective=1，字号/画布倍数皆 1（与成品页逐字同 px，
  // 不再是旧双口径的 (244/596)×contract ≈ 0.37）
  assert.equal(effectiveScaleForWindow(244, 596, 0.9, 275), 1);
  // 有窗并集宽于槽（341 > 275）⇒ effective=275/341 一次等比，不再叠加窗口比
  const eff = effectiveScaleForWindow(341, 596, 0.81, 275);
  assert.ok(Math.abs(eff - 275 / 341) < 1e-12);
  assert.ok(eff > (341 / 596) * 0.81, "禁止双口径：只缩一次、不乘窗口比");
  // 默认槽 275 对最宽左栏 287 ⇒ 275/287≈0.958（≥90% 下限）
  const eff287 = effectiveScaleForWindow(287, 596, 1, 275);
  assert.ok(Math.abs(eff287 - 275 / 287) < 1e-12 && eff287 >= 0.9);
  // 无窗退化：整页宽/null/坏窗 ⇒ effective == contract.scale（旧行为不变）
  assert.ok(Math.abs(effectiveScaleForWindow(596, 596, 0.8, 275) - 0.8) < 1e-12);
  assert.ok(Math.abs(effectiveScaleForWindow(null, 596, 0.8, 275) - 0.8) < 1e-12);
  assert.ok(Math.abs(effectiveScaleForWindow(undefined, 596, 0.7) - 0.7) < 1e-12);
  // 坏输入回 contract.scale（坏值回 1），不放大
  assert.ok(Math.abs(effectiveScaleForWindow(0, 596, 0.7, 275) - 0.7) < 1e-12);
  assert.ok(Math.abs(effectiveScaleForWindow(244, NaN, 0.7, 275) - Math.min(1, 275 / 244)) < 1e-12);
  assert.equal(effectiveScaleForWindow(244, 596, 0, 275), 1, "坏契约倍数回 1 且有窗按槽/并集取min");
});

test("一键导出入口真实存在且与页面按钮接线一致", () => {
  // （ESM 测试：顶部静态 import，同目录既有测试口径）
  const root = join(import.meta.dirname, "..");
  const server = readFileSync(join(root, "scripts", "view-server.ts"), "utf8");
  assert.match(server, /\/api\/topic-export/, "服务端须有导出路由");
  assert.match(server, /runTopicExport/, "导出须走 topic-export 的 runTopicExport（同一口径）");
  const html = readFileSync(join(root, "final", "index.html"), "utf8");
  assert.match(html, /id="pick-export"/, "成品页托盘须有导出按钮（动线：挑完立刻点）");
  const js = readFileSync(join(root, "final", "final.js"), "utf8");
  assert.match(js, /\/api\/topic-export/, "成品页须调用导出路由");
});

test("栏判定：双栏书三书栏宽各异、单栏页归单栏、坏数据不崩", () => {
  // columnInfoOf / sortByColumnKind 已在文件顶部静态 import（ESM 无 require）
  // 双栏页：左缘/中线/右缘由块 x 推断（与 option-columns.columnBounds 同口径）
  const twoCol = {
    width: 596, columns: 2,
    blocks: [
      { bbox: [37, 10, 250, 30] }, { bbox: [40, 40, 280, 60] },
      { bbox: [302, 10, 545, 30] }, { bbox: [305, 40, 540, 60] },
    ],
    questions: [{ id: "q1", blocks: [0, 1] }],
  };
  const info = columnInfoOf(twoCol as never);
  assert.equal(info.kind, "double");
  assert.equal(info.midPt, 302);
  assert.equal(info.leftPt, 37);
  assert.equal(info.rightPt, 545);
  // 单栏页：columns=1 或推不出右栏 → single
  const oneCol = { width: 596, columns: 1, blocks: [{ bbox: [40, 10, 550, 30] }], questions: [] };
  assert.equal(columnInfoOf(oneCol as never).kind, "single");
  assert.equal(columnInfoOf(null as never).kind, "single");
  assert.equal(columnInfoOf({} as never).kind, "single");
  // 混排排序：双栏在前、单栏在后，组内保原序（稳定）
  const mixed = [
    { questionId: "s1", _kind: "single" },
    { questionId: "d1", _kind: "double" },
    { questionId: "s2", _kind: "single" },
    { questionId: "d2", _kind: "double" },
  ];
  const sorted = sortByColumnKind(mixed, (x) => x._kind as "single" | "double");
  assert.deepEqual(sorted.map((x) => x.questionId), ["d1", "d2", "s1", "s2"]);
});

test("状态序列化往返：坏数据回缺省不崩，隐藏成员不丢", () => {
  const state = {
    order: ["书A:p0:q0", "书B:p2:q1"],
    removed: ["书A:p4:q2"],
    filters: { doc: "书A", topicId: "tp1", categoryId: "" },
    groupBy: "doc" as const,
    slotWidthPt: 275,
    marginTopPt: 42, marginBottomPt: 42, marginLeftPt: 42, marginRightPt: 42,
  };
  const round = parseState(serializeState(state));
  assert.deepEqual(round, state);
  assert.deepEqual(parseState("不是json"), {
    order: [],
    removed: [],
    filters: { doc: "", topicId: "", categoryId: "" },
    groupBy: "topic",
    slotWidthPt: 275,
    marginTopPt: 42, marginBottomPt: 42, marginLeftPt: 42, marginRightPt: 42,
  });
  // 槽宽坏值回缺省、越界钳制（与服务端 preferences 守卫同口径）
  assert.equal(parseState(JSON.stringify({ slotWidthPt: "bad" })).slotWidthPt, 275);
  assert.equal(parseState(JSON.stringify({ slotWidthPt: 9999 })).slotWidthPt, 320);
  assert.equal(parseState(JSON.stringify({ slotWidthPt: 10 })).slotWidthPt, 180);
  // 四向边距往返 + 坏值回缺省 42、越界钳制（与服务端 preferences 守卫同口径）
  assert.equal(parseState(JSON.stringify({ marginTopPt: 60 })).marginTopPt, 60);
  assert.equal(parseState(JSON.stringify({ marginTopPt: "bad" })).marginTopPt, 42);
  assert.equal(parseState(JSON.stringify({ marginBottomPt: 9999 })).marginBottomPt, 80);
  assert.equal(parseState(JSON.stringify({ marginLeftPt: 1 })).marginLeftPt, 20);
  assert.equal(parseState(JSON.stringify({ marginRightPt: 30 })).marginRightPt, 30);
  // 旧存档（只有 marginYPt）：上下迁移同值，左右取默认
  const migrated = parseState(JSON.stringify({ marginYPt: 55 }));
  assert.equal(migrated.marginTopPt, 55);
  assert.equal(migrated.marginBottomPt, 55);
  assert.equal(migrated.marginLeftPt, 42);
  assert.equal(migrated.marginRightPt, 42);
  assert.deepEqual(parseState("{}").order, []);
  assert.equal(parseState("{}").groupBy, "topic");
});

test("槽宽/边距步进限幅：每点 5pt/2pt，到限停住（工具按钮 disabled 同口径）", () => {
  assert.equal(stepSlotWidth(275, 1), 280);
  assert.equal(stepSlotWidth(275, -1), 270);
  assert.equal(stepSlotWidth(SLOT_MAX, 1), SLOT_MAX);
  assert.equal(stepSlotWidth(SLOT_MIN, -1), SLOT_MIN);
  assert.equal(stepSlotWidth(318, 1), SLOT_MAX);
  assert.equal(stepMarginY(42, 1), 44);
  assert.equal(stepMarginY(42, -1), 40);
  assert.equal(stepMarginY(MARGIN_MAX, 1), MARGIN_MAX);
  assert.equal(stepMarginY(MARGIN_MIN, -1), MARGIN_MIN);
  assert.equal(clampMarginYPt(undefined as unknown as number), 42);
});
