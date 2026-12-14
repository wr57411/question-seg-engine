// tests/picked-store.test.ts
/**
 * 组卷预览纯逻辑：题池构建、三维筛选叠加、双分组键、组卷序增删/拖排序、
 * 跨页片段定位、localStorage 形状序列化往返；B-103（2026-12-14）成品页对齐口径：
 * paneWidthOf（与 final.js paperWidth 源码防漂移）、bandsOf（续排题拆段）、
 * fitScale（单一倍数只缩不放）、needsWide（跨栏决策）、stripQuestionNumber（剥行首题号）。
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
  bandsOf,
  columnInfoOf,
  fitScale,
  groupPool,
  needsWide,
  PANE_W,
  paneWidthOf,
  poolFromIndex,
  removeFromOrder,
  reorder,
  SCALE_FLOOR,
  segmentsOf,
  serializeState,
  parseState,
  sortByColumnKind,
  stripQuestionNumber,
  SLOT_MIN,
  SLOT_MAX,
  stepSlotWidth,
  stepMarginY,
  clampMarginYPt,
  MARGIN_MIN,
  MARGIN_MAX,
  splitSheetColumns,
  WIDE_CROSS_PT,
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

test("纸面宽度口径与成品页同式：paneWidthOf 夹取 + 读 final.js paperWidth 源码防漂移", () => {
  assert.equal(PANE_W.min, 320);
  assert.equal(PANE_W.max, 760);
  assert.equal(PANE_W.viewportPad, 110);
  assert.equal(paneWidthOf(2000), 760, "宽屏夹到 760");
  assert.equal(paneWidthOf(830), 720, "窄屏 = innerWidth−110");
  assert.equal(paneWidthOf(400), 320, "下限 320");
  assert.equal(paneWidthOf(Number.NaN), 760, "坏值按宽屏处理 ⇒ 760");
  assert.equal(paneWidthOf(undefined as unknown as number), 760, "缺值按宽屏处理 ⇒ 760");
  // 防漂移（同「导出按钮在成品页挑题托盘」的源码扫描写法）：final/final.js 的
  // paperWidth() 那一行的三个数字必须与 PANE_W 逐一相等，两页宽度口径不许再分叉。
  const finalJs = readFileSync(join(import.meta.dirname, "..", "final", "final.js"), "utf8");
  const line = finalJs.split("\n").find((l) => l.includes("function paperWidth()"));
  assert.ok(line, "final/final.js 须有 paperWidth() 定义");
  const m = line!.match(/Math\.max\((\d+),\s*Math\.min\(([A-Za-z_$][\w$]*),\s*window\.innerWidth\s*-\s*(\d+)\)/);
  assert.ok(m, `paperWidth 形状变了，须同步 PANE_W：${line!.trim()}`);
  assert.equal(Number(m[1]), PANE_W.min, "paperWidth 下限 == PANE_W.min");
  const reconstruct = readFileSync(join(import.meta.dirname, "..", "stages", "reconstruct.js"), "utf8");
  const canvasW = reconstruct.match(new RegExp(`export const ${m[2]!}\\s*=\\s*(\\d+)`));
  assert.ok(canvasW, `stages/reconstruct.js 须定义 ${m[2]}（成品页画布宽上限）`);
  assert.equal(Number(canvasW![1]), PANE_W.max, "画布宽常量 == PANE_W.max");
  assert.equal(Number(m[3]), PANE_W.viewportPad, "paperWidth 视口减数 == PANE_W.viewportPad");
});

test("bandsOf 续排题拆段：单栏不拆、同侧不拆、真宽块不拆、交错不拆、续排拆两段首块段在前", () => {
  // 双栏页夹具：columnInfoOf 口径 midPt = 右栏块起点最小 x（≥ 页宽/2 的 x0 最小值）。
  // 垫块含两个右栏起点（305/310）⇒ mid = 305、页判成 double。
  const page = (blks: unknown[]) => ({
    width: 596,
    columns: 2,
    blocks: blks,
    questions: [{ id: "q1", blocks: blks.map((_: unknown, i: number) => i) }],
  });
  const filler = [
    { bbox: [37, 700, 280, 780] },
    { bbox: [305, 700, 545, 780] },
    { bbox: [310, 720, 540, 790] },
  ];
  // 规则 1：单栏页（columns=1）⇒ 一段全收；坏页兜底单栏 ⇒ 一段
  const single = { width: 596, columns: 1, blocks: [{ bbox: [40, 10, 550, 30] }], questions: [] };
  assert.deepEqual(bandsOf(single as never, [0]), [[0]]);
  assert.deepEqual(bandsOf(null as never, [0, 1]), [[0, 1]]);
  // 规则 4：全部块同侧 ⇒ 一段
  assert.deepEqual(
    bandsOf(page([{ bbox: [37, 10, 280, 30] }, { bbox: [40, 40, 275, 60] }, ...filler]) as never, [0, 1]),
    [[0, 1]],
    "全在左栏 ⇒ 一段",
  );
  // 规则 2+3：真宽块（x0 < mid−12 且 x1 > mid+12）⇒ 不拆一段收
  assert.equal(WIDE_CROSS_PT, 12);
  assert.deepEqual(
    bandsOf(page([{ bbox: [37, 10, 545, 30] }, ...filler]) as never, [0]),
    [[0]],
    "单块横跨中线（37→545 越过 305±12）⇒ 真宽不拆（是否跨栏由窗口宽决定）",
  );
  // 真宽判定的余量边界：贴中线（越线 ≤12）不算真宽 ⇒ 按 L/R 普通判定拆两段
  assert.deepEqual(
    bandsOf(
      page([
        { bbox: [37, 10, 280, 30] },
        { bbox: [290, 20, 314, 40] }, // x0=290 不小于 mid−12=293 ⇒ 非真宽；中心 302 < 305 ⇒ 归左
        { bbox: [305, 30, 545, 50] },
        ...filler,
      ]) as never,
      [0, 1, 2],
    ),
    [[0, 1], [2]],
    "贴中线块非真宽：L,L,R 一次切换 ⇒ 拆两段",
  );
  assert.deepEqual(
    bandsOf(
      page([
        { bbox: [37, 10, 280, 30] },
        { bbox: [289, 20, 318, 40] }, // x0=289 < 293 且 x1=318 > 317 ⇒ 真宽
        { bbox: [305, 30, 545, 50] },
        ...filler,
      ]) as never,
      [0, 1, 2],
    ),
    [[0, 1, 2]],
    "越过余量（289/318）才算真宽 ⇒ 一段不拆",
  );
  // 规则 5：图文交错（L,R,L）切换 ≥2 ⇒ 不拆
  assert.deepEqual(
    bandsOf(
      page([{ bbox: [37, 10, 280, 30] }, { bbox: [305, 30, 545, 50] }, { bbox: [40, 60, 280, 80] }, ...filler]) as never,
      [0, 1, 2],
    ),
    [[0, 1, 2]],
    "左右交错切换 2 次 ⇒ 一段不拆",
  );
  // 规则 6：续排（左栏底 → 右栏顶）⇒ 拆两段，含 blocks[0] 的段在前
  assert.deepEqual(
    bandsOf(
      page([
        { bbox: [37, 500, 280, 780] }, { bbox: [40, 510, 270, 700] },
        { bbox: [305, 10, 545, 200] }, { bbox: [310, 30, 540, 120] },
        ...filler,
      ]) as never,
      [0, 1, 2, 3],
    ),
    [[0, 1], [2, 3]],
    "左两块 + 右两块（续排）⇒ 两段，左段在前",
  );
  // blocks[0] 在右 ⇒ 右段在前
  assert.deepEqual(
    bandsOf(
      page([{ bbox: [305, 10, 545, 200] }, { bbox: [37, 500, 280, 780] }, ...filler]) as never,
      [0, 1],
    ),
    [[0], [1]],
    "blocks[0] 在右栏 ⇒ 右段在前、左段在后",
  );
});

test("bandsOf 无 bbox 块不丢：并入第一段；空输入 ⇒ []；越界下标保全", () => {
  const page = {
    width: 596,
    columns: 2,
    blocks: [
      { bbox: [37, 500, 280, 780] },
      { text: "无 bbox 块" },
      { bbox: [305, 10, 545, 200] },
      { bbox: [310, 30, 540, 120] },
      { bbox: [40, 20, 270, 60] },
    ],
    questions: [{ id: "q1", blocks: [0, 1, 2, 3] }],
  };
  // 侧别 [L, null, R, R]：1 次切换 ⇒ 拆两段；无 bbox 的块 1 并入第一段
  assert.deepEqual(bandsOf(page as never, [0, 1, 2, 3]), [[0, 1], [2, 3]]);
  // 全无 bbox ⇒ 一段保全
  const noBbox = { width: 596, columns: 2, blocks: [{ text: "a" }, { text: "b" }], questions: [] };
  assert.deepEqual(bandsOf(noBbox as never, [0, 1]), [[0, 1]]);
  // 下标越界/坏值：不丢、并一段
  assert.deepEqual(bandsOf(page as never, [99]), [[99]]);
  assert.deepEqual(bandsOf(page as never, []), []);
});

test("fitScale 保真缩放回归（V2 口径迁移）：只缩不放、单一倍数只缩一次、坏维度不约束", () => {
  // 放得下 ⇒ 1（迁移自「并集宽 244 < 槽 275 ⇒ effective=1，与成品页逐字同 px」）
  assert.equal(fitScale(300, 244, 400, 244), 1);
  // 宽度约束：一次等比 275/341，禁止双口径（不再乘窗口比得 (341/596)×0.81 ≈ 0.46）
  const eff = fitScale(275, 341, 9999, 100);
  assert.ok(Math.abs(eff - 275 / 341) < 1e-12);
  assert.ok(eff > (341 / 596) * 0.81, "禁止双口径：只缩一次、不乘窗口比");
  // 默认可用宽 275 对最宽左栏 287 ⇒ 275/287≈0.958（≥90% 下限）
  const eff287 = fitScale(275, 287, 9999, 100);
  assert.ok(Math.abs(eff287 - 275 / 287) < 1e-12 && eff287 >= 0.9);
  // 高度约束
  assert.ok(Math.abs(fitScale(9999, 100, 275, 341) - 275 / 341) < 1e-12);
  // 二维同时 ⇒ 取更紧的一维
  assert.ok(Math.abs(fitScale(100, 200, 25, 100) - 0.25) < 1e-12);
  // 坏维度（缺省/≤0/NaN）不约束（迁移自「窗口宽/高 ≤0 或 NaN ⇒ 该维度不约束」）
  assert.equal(fitScale(Number.NaN, 100, Number.NaN, 100), 1, "全坏 ⇒ 1");
  assert.equal(fitScale(0, 100, 500, 100), 1, "availW ≤ 0 ⇒ 宽维不约束");
  assert.equal(fitScale(9999, 100, -3, 100), 1, "availH ≤ 0 ⇒ 高维不约束");
  assert.ok(Math.abs(fitScale(122, 244, Number.NaN, 100) - 0.5) < 1e-12, "高维坏 ⇒ 只按宽缩");
  // 恒 ≤ 1（只缩不放）
  assert.ok(fitScale(9999, 1, 9999, 1) <= 1);
  assert.ok(fitScale(0.5, 0.1, 9999, 1) <= 1);
});

test("needsWide 跨栏决策：跌破 0.9 下限且跨栏更大才跨（实现口径 a<0.9 && b>a）；坏值 false", () => {
  assert.equal(SCALE_FLOOR, 0.9, "90% 下限（2026-12-14 用户补正）");
  assert.equal(needsWide(0.95, 1), false, "单栏只缩一点（≥0.9）⇒ 不跨栏");
  assert.equal(needsWide(0.85, 1), true, "单栏跌破下限且跨栏明显更大 ⇒ 跨");
  // 实现语义 a < SCALE_FLOOR && b > a：0.86 > 0.85 即算「更大」——无「明显好处」阈值，
  // 跨栏只要不更差就交给窗口宽自由放（2026-12-14 对抗性审查确认按实现锁语义）。
  assert.equal(needsWide(0.85, 0.86), true, "跨栏倍数略大也算更大（b>a 无幅度阈值）");
  assert.equal(needsWide(0.85, 0.85), false, "跨栏没更好 ⇒ 不跨");
  assert.equal(needsWide(1, 1), false, "单栏放得下 ⇒ 不跨");
  assert.equal(needsWide(Number.NaN, 1), false, "坏值 false");
  assert.equal(needsWide(0.85, Number.NaN), false, "坏值 false");
  assert.equal(needsWide(undefined as unknown as number, 1), false, "坏值 false");
});

test("stripQuestionNumber：剥行首原题号；小数/不符前缀不剥；正则特殊字符按字面；空文本不剥", () => {
  assert.deepEqual(stripQuestionNumber("17. [山东] 如图", "17"), { text: "[山东] 如图", stripped: true });
  assert.deepEqual(stripQuestionNumber("2022 年…", "17"), { text: "2022 年…", stripped: false }, "前缀不符不剥");
  assert.deepEqual(
    stripQuestionNumber("1.2 m/s", "1"),
    { text: "1.2 m/s", stripped: false },
    "「1」后是「.」但紧跟数字 2 ⇒ 小数不是题号",
  );
  assert.deepEqual(stripQuestionNumber("3、下列说法正确的是", "3"), { text: "下列说法正确的是", stripped: true });
  assert.deepEqual(stripQuestionNumber("12．如图所示", "12"), { text: "如图所示", stripped: true }, "全角句点也剥");
  assert.deepEqual(
    stripQuestionNumber("实验10. 如图", "实验10"),
    { text: "如图", stripped: true },
    "number 含非 ASCII 字符按字面匹配",
  );
  assert.deepEqual(
    stripQuestionNumber("11. 如图", "1+1"),
    { text: "11. 如图", stripped: false },
    "正则特殊字符转义后按字面匹配，不误伤",
  );
  assert.deepEqual(stripQuestionNumber("", "17"), { text: "", stripped: false }, "空文本不剥");
  assert.deepEqual(stripQuestionNumber("17.", "17"), { text: "", stripped: true }, "标点在串尾也剥（尾后无数字）");
  assert.deepEqual(stripQuestionNumber("17", "17"), { text: "17", stripped: false }, "只有号没有标点不剥");
  assert.deepEqual(stripQuestionNumber("17.5 m", "17"), { text: "17.5 m", stripped: false }, "标点后是数字不剥");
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
    showAnswers: true,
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
    showAnswers: false,
  });
  // 答案開關：默認關，只有嚴格 true 才開（B-105 grill 定案）
  assert.equal(parseState(JSON.stringify({ showAnswers: true })).showAnswers, true);
  assert.equal(parseState(JSON.stringify({})).showAnswers, false);
  assert.equal(parseState(JSON.stringify({ showAnswers: "yes" })).showAnswers, false);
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

