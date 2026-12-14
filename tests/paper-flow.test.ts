// tests/paper-flow.test.ts — 组卷页「行式」分页纯逻辑（B-103 2026-12-14）。
//
// 行 = 左右双栏（单向通道：右栏开启后不再回左栏）或一个跨栏片段（占满整行）。
// 旧 paginateQuestions（左满进右、右满翻页）已删；无跨栏片段时两者必须逐项
// bit 级等价（I8：参考实现内联在下方，固定种子随机 ≥10,000 组比对）。
// 比较口径 eps=0 严格不等式（与被删参考实现逐 bit 一致，不用 ±eps 容差掩盖
// 浮点边界差异，见「反例 4 浮点边界」）。
import assert from "node:assert/strict";
import { test } from "node:test";

import { BAND_GAP_PT, paginateFlow } from "../picked/paper-flow.js";

/** 单条分页输入（key 片段唯一键；questionId 同题多段可重复） */
type Item = { key: string; questionId: string; heightPt: number; wide: boolean };
/** 结果行（与实现 FlowRow 同形） */
type Row = { wide: string[]; left: string[]; right: string[]; overflow: boolean };

const it = (key: string, h: number, questionId = key, wide = false): Item => ({
  key,
  questionId,
  heightPt: h,
  wide,
});

/** 按「每页每行 wide→left→right」展平全部 key */
function flatten(res: { pages: { pageNo: number; rows: Row[] }[] }): string[] {
  return res.pages.flatMap((p) => p.rows.flatMap((row) => [...row.wide, ...row.left, ...row.right]));
}

/** 参考实现：被删的 paginateQuestions 原样内联（eps=0 严格比较），I8 等价性基准。 */
function refPaginateQuestions(inputs: { questionId: string; heightPt: number }[], columnCapPt: number) {
  const pos = (v: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  const GAP = 10;
  const cap = pos(columnCapPt) || 842 - 2 * 42;
  const pages: { pageNo: number; left: string[]; right: string[] }[] = [];
  let page = { pageNo: 1, left: [] as string[], right: [] as string[] };
  let col: "left" | "right" = "left";
  let used = 0;
  const advance = () => {
    if (col === "left") {
      col = "right";
      used = 0;
    } else {
      pages.push(page);
      page = { pageNo: pages.length + 1, left: [], right: [] };
      col = "left";
      used = 0;
    }
  };
  for (const item of inputs) {
    if (!item || !item.questionId) continue;
    const h = pos(item.heightPt) || 1;
    const need = used > 0 ? h + GAP : h;
    if (used > 0 && used + need > cap) advance();
    page[col].push(item.questionId);
    used += (used > 0 ? GAP : 0) + h;
  }
  pages.push(page);
  return { pages };
}

/** mulberry32 固定种子伪随机（可复现：失败时用同一 seed 重放） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 九条不变式的外部可观测检查（I5/I9 是内部机制，由 I1/I8 间接锁定，见实现注释）：
 * I1 题序守恒；I2 无空页/空行；I3 页高不变式；I7 同题分段按序；页码连续；
 * overflow 契约：行超高 ⇔ overflow=true。
 */
function checkInvariants(items: Item[], res: { pages: { pageNo: number; rows: Row[] }[] }, cap: number, gap: number) {
  const valid = items.filter((x) => !!x.key && !!x.questionId);
  const hOf = (k: string) => {
    const raw = valid.find((x) => x.key === k)?.heightPt;
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 1;
  };
  const out = flatten(res);
  // I1 + I7：key 序与 questionId 序同时与输入一致（不丢、不重、不乱）
  assert.deepEqual(out, valid.map((x) => x.key), "I1: 展平 key 序 == 输入序");
  const qidOf = new Map(valid.map((x) => [x.key, x.questionId]));
  assert.deepEqual(
    out.map((k) => qidOf.get(k)),
    valid.map((x) => x.questionId),
    "I7: 同 questionId 各段按输入序出现",
  );
  // I2：空输入恰好 1 页且行列表为空；非空输入无空页、无空行；页码连续
  if (valid.length === 0) {
    assert.equal(res.pages.length, 1, "I2: 空输入恰好 1 页");
    assert.deepEqual(res.pages[0]!.rows, [], "I2: 空输入该页行列表为空");
    return;
  }
  res.pages.forEach((p, i) => {
    assert.equal(p.pageNo, i + 1, "页码连续");
    assert.ok(p.rows.length > 0, "I2: 非空输入无空页");
    for (const row of p.rows) {
      assert.ok(row.wide.length > 0 || row.left.length > 0 || row.right.length > 0, "I2: 无空行");
      if (row.wide.length > 0) {
        assert.equal(row.wide.length, 1, "wide 行恰一个片段");
        assert.equal(row.left.length + row.right.length, 0, "wide 行不混窄片段");
      }
    }
  });
  // I3：所有有效高 ≤ cap 时，每页 Σ行高 + (行数−1)×gap ≤ cap（按同一 gap 口径重算）
  const allHeightsOk = valid.every((x) => hOf(x.key) <= cap);
  if (allHeightsOk) {
    for (const p of res.pages) {
      let used = 0;
      p.rows.forEach((row, ri) => {
        const colH = (keys: string[]) => keys.reduce((acc, k, i) => acc + (i > 0 ? gap : 0) + hOf(k), 0);
        const rh = Math.max(row.wide.length ? hOf(row.wide[0]!) : 0, colH(row.left), colH(row.right));
        const budget = cap - used - (ri > 0 ? gap : 0);
        assert.equal(row.overflow, rh > budget, `overflow 契约：行高 ${rh} vs 预算 ${budget}`);
        used += (ri > 0 ? gap : 0) + rh;
      });
      assert.ok(used <= cap + 1e-6, `I3: 页高 ${used} ≤ cap ${cap}（重算口径同实现）`);
    }
  }
}

test("BAND_GAP_PT=10：与旧 QUESTION_GAP_PT 同值（I8 等价性基准的 gap 口径）", () => {
  assert.equal(BAND_GAP_PT, 10);
});

// ── 旧用例语义迁移（形状 pages[].rows[]；无 wide ⇒ 每页恰一个双栏行） ──────────

test("短题按序填左栏（同页同栏），顺序不乱、不丢（语义迁移）", () => {
  const items = [it("q1", 80), it("q2", 60), it("q3", 50)];
  const r = paginateFlow(items, { pageHeightPt: 758 });
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0]!.rows.length, 1, "无 wide ⇒ 每页恰一个双栏行");
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["q1", "q2", "q3"]);
  assert.deepEqual(r.pages[0]!.rows[0]!.right, []);
});

test("段不可拆：当前栏剩余不足该段时整段移下一栏（语义迁移）", () => {
  // cap=200：左栏 q1(120)+gap10+q2(60)=190，再放 q3(60) 超 → q3 进右栏
  const r = paginateFlow([it("q1", 120), it("q2", 60), it("q3", 60)], { pageHeightPt: 200 });
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["q1", "q2"]);
  assert.deepEqual(r.pages[0]!.rows[0]!.right, ["q3"], "q3 整段进右栏，不被切成两半");
});

test("同 questionId 两段分落连续栏位、段序保持、无丢失（语义迁移）", () => {
  // 跨页题 X 两段高 100/190，栏容量 300：左栏被 Y(170)+X#0(100) 占到 280，
  // X#1(190) 进右栏，Z(50) 跟进右栏——段序 Y,X#0,X#1,Z 连续。
  const r = paginateFlow([it("Y", 170), it("X#0", 100, "X"), it("X#1", 190, "X"), it("Z", 50)], {
    pageHeightPt: 300,
  });
  assert.equal(r.pages.length, 1);
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["Y", "X#0"]);
  assert.deepEqual(r.pages[0]!.rows[0]!.right, ["X#1", "Z"]);
  assert.deepEqual(flatten(r), ["Y", "X#0", "X#1", "Z"]);
});

test("右栏满翻页、页码连续、题序全局连续（语义迁移）", () => {
  const items = Array.from({ length: 20 }, (_, i) => it(`q${i}`, 200));
  const r = paginateFlow(items, { pageHeightPt: 758 });
  assert.ok(r.pages.length >= 2, "20×200pt 必超一页");
  assert.deepEqual(flatten(r), items.map((x) => x.key));
  r.pages.forEach((p, i) => assert.equal(p.pageNo, i + 1));
  // 无 wide ⇒ 每页恰好一个双栏行，left/right 即原左右栏
  r.pages.forEach((p) => assert.equal(p.rows.length, 1));
});

test("边距越大单栏容量越小、每页能放的题越少（marginY 语义迁移）", () => {
  const items = Array.from({ length: 6 }, (_, i) => it(`q${i}`, 100));
  const small = paginateFlow(items, { pageHeightPt: 842 - 2 * 20 - 24 });
  const large = paginateFlow(items, { pageHeightPt: 842 - 2 * 80 - 24 });
  assert.ok(large.pages.length >= small.pages.length, "大边距页数不少于小边距");
});

test("坏数据不崩：空输入给一页空行列表；零高/NaN 高不丢（语义迁移）", () => {
  const empty = paginateFlow([], { pageHeightPt: 758 });
  assert.equal(empty.pages.length, 1);
  assert.deepEqual(empty.pages[0]!.rows, []);
  const r = paginateFlow([it("z", 0), it("w", Number.NaN)], { pageHeightPt: 758 });
  assert.deepEqual(flatten(r), ["z", "w"], "坏高度按 1 计，内容不丢");
  // 缺 key / 缺 questionId 的项跳过（与旧口径一致）
  const skipped = paginateFlow(
    [it("a", 50), { key: "", questionId: "b", heightPt: 50, wide: false }, { key: "c", questionId: "", heightPt: 50, wide: false }, it("d", 50)],
    { pageHeightPt: 758 },
  );
  assert.deepEqual(flatten(skipped), ["a", "d"]);
});

// ── 修正版算法定向回归（2026-12-14 对抗性评审反例，期望值按算法手算） ──────────

test("反例1 单向通道：矮题不倒灌回左栏（朴素先左后右写法 61.5% 乱序的反例）", () => {
  const r = paginateFlow([it("A", 180), it("B", 150), it("C", 80)], { pageHeightPt: 300 });
  assert.equal(r.pages.length, 1);
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["A"], "B 放不进左栏 ⇒ 右栏开启，C 不再回左");
  assert.deepEqual(r.pages[0]!.rows[0]!.right, ["B", "C"]);
});

test("反例2 超高项终止且不丢：照放不丢并标 overflow，下一项进右栏", () => {
  const r = paginateFlow([it("big", 500), it("next", 50)], { pageHeightPt: 200 });
  assert.equal(r.pages.length, 1, "页首项无条件收容，不翻页（终止性）");
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["big"]);
  assert.deepEqual(r.pages[0]!.rows[0]!.right, ["next"], "空右栏无条件收容（现行 advance 语义）");
  assert.equal(r.pages[0]!.rows[0]!.overflow, true, "行高超预算 ⇒ overflow 标记");
  // 反例 2b：浮点级超高同样终止、不丢
  const r2 = paginateFlow([it("big", 200.000002)], { pageHeightPt: 200 });
  assert.deepEqual(flatten(r2), ["big"]);
  assert.equal(r2.pages[0]!.rows[0]!.overflow, true);
});

test("反例3 wide 首项超页高：独占一页不丢，随后正常双栏页，不得出现空页", () => {
  const r = paginateFlow([it("W1", 200.00001, "W1", true), it("A", 50)], { pageHeightPt: 200 });
  assert.equal(r.pages.length, 2);
  assert.deepEqual(r.pages[0]!.rows[0]!.wide, ["W1"], "页首 wide 直接放（独占页）");
  assert.deepEqual(flatten(r), ["W1", "A"]);
  assert.ok(r.pages.every((p) => p.rows.length > 0), "无空页");
});

test("反例4 浮点边界 eps=0：h1+gap+h2 超 cap 一个舍入位也严格判不放（与参考实现逐 bit 一致）", () => {
  const cap = 10 + 2 / 3;
  const items = [it("h1", 1 / 3), it("h2", 1 / 3)];
  const got = paginateFlow(items, { pageHeightPt: cap });
  const ref = refPaginateQuestions(items, cap);
  assert.deepEqual(got.pages[0]!.rows[0]!.left, ref.pages[0]!.left, "h1+gap+h2 = cap+1.78e-15 > cap ⇒ h2 进右栏");
  assert.deepEqual(got.pages[0]!.rows[0]!.right, ref.pages[0]!.right);
});

test("反例5 坏 pageHeightPt（0/NaN/负/缺省）走兜底 758，终止且结果与显式 758 一致", () => {
  const items = [it("a", 300), it("b", 300), it("c", 300)];
  const base = paginateFlow(items, { pageHeightPt: 758 });
  for (const bad of [0, Number.NaN, -5, undefined]) {
    const r = paginateFlow(items, { pageHeightPt: bad as number });
    assert.deepEqual(r, base, `pageHeightPt=${String(bad)} ⇒ 兜底 758`);
  }
});

test("反例6 同题两段不被拆页：wide 行后 X#0/X#1 同页同段不拆", () => {
  const r = paginateFlow([it("q", 300), it("W", 100, "W", true), it("X#0", 20, "X"), it("X#1", 30, "X")], {
    pageHeightPt: 758,
  });
  assert.equal(r.pages.length, 1, "X#1 留在同一页（不被推去新页）");
  assert.deepEqual(flatten(r), ["q", "W", "X#0", "X#1"]);
  const last = r.pages[0]!.rows[2]!;
  assert.deepEqual(last.left, ["X#0", "X#1"], "按算法两个小段同落新行左栏（同页不拆是关键语义）");
});

test("rebalance：遇 wide 关行时把已收窄项保序二分，行高取 min-max，展平序不变", () => {
  const r = paginateFlow([it("A", 300), it("B", 290), it("W", 100, "W", true), it("C", 50)], {
    pageHeightPt: 758,
  });
  assert.equal(r.pages.length, 1);
  const rows = r.pages[0]!.rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0]!.left, ["A"], "A/B 原同在左栏（600pt），遇 W 关行时重分为左右各一");
  assert.deepEqual(rows[0]!.right, ["B"]);
  assert.equal(rows[0]!.overflow, false, "行高 300 而非 600（rebalance 生效）");
  assert.deepEqual(rows[1]!.wide, ["W"]);
  assert.deepEqual(rows[2]!.left, ["C"]);
  assert.deepEqual(flatten(r), ["A", "B", "W", "C"], "展平序仍 A,B,W,C（rebalance 保序）");
});

// ── wide 行为补充 ──────────────────────────────────────────────────────────────

test("wide 行前关闭双栏行：wide 独占整行，前后双栏行各自成立", () => {
  const r = paginateFlow([it("A", 100), it("W", 50, "W", true), it("B", 80)], { pageHeightPt: 758 });
  assert.equal(r.pages.length, 1);
  const rows = r.pages[0]!.rows;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { wide: [], left: ["A"], right: [], overflow: false });
  assert.deepEqual(rows[1], { wide: ["W"], left: [], right: [], overflow: false });
  assert.deepEqual(rows[2], { wide: [], left: ["B"], right: [], overflow: false });
});

test("wide 放不下翻页：页码连续，wide 行不与前页双栏行混排", () => {
  const r = paginateFlow([it("A", 150), it("W", 180, "W", true)], { pageHeightPt: 200 });
  assert.equal(r.pages.length, 2);
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["A"]);
  assert.deepEqual(r.pages[1]!.rows[0]!.wide, ["W"]);
  assert.deepEqual(r.pages.map((p) => p.pageNo), [1, 2]);
});

test("连续 wide 同页堆叠：行间 gap 计一次，页高不变式保持", () => {
  const r = paginateFlow([it("W1", 100, "W1", true), it("W2", 100, "W2", true)], { pageHeightPt: 300 });
  assert.equal(r.pages.length, 1);
  assert.deepEqual(r.pages[0]!.rows.map((row) => row.wide), [["W1"], ["W2"]]);
  // used = 100 + gap10 + 100 = 210 ≤ 300（I6：行间 gap 只计一次）
  checkInvariants([it("W1", 100, "W1", true), it("W2", 100, "W2", true)], r, 300, BAND_GAP_PT);
});

test("wide 之后同页继续双栏：剩余够放 ⇒ 新双栏行不开新页", () => {
  const r = paginateFlow([it("W", 100, "W", true), it("A", 50)], { pageHeightPt: 300 });
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0]!.rows.length, 2);
  assert.deepEqual(r.pages[0]!.rows[1]!.left, ["A"]);
});

test("I5 单向通道：右栏开启后只进右栏；右栏放不下翻页也不回前页左栏", () => {
  const r = paginateFlow([it("A", 150), it("B", 160), it("C", 100)], { pageHeightPt: 300 });
  assert.deepEqual(r.pages[0]!.rows[0]!.left, ["A"]);
  assert.deepEqual(r.pages[0]!.rows[0]!.right, ["B", "C"], "C 只试右栏（不回左栏）");
  const r2 = paginateFlow([it("A", 150), it("B", 160), it("C", 250)], { pageHeightPt: 300 });
  assert.equal(r2.pages.length, 2);
  assert.deepEqual(flatten(r2), ["A", "B", "C"]);
  assert.deepEqual(r2.pages[1]!.rows[0]!.left, ["C"], "右栏满 ⇒ 翻页进新页左栏，不回前页");
});

test("I4 终止性：大输入（含超高/坏高/坏页高）O(n) 返回且内容守恒", () => {
  const rnd = mulberry32(20261214);
  const items: Item[] = Array.from({ length: 5000 }, (_, i) => {
    const roll = rnd();
    const h = roll < 0.02 ? Number.NaN : 1 + rnd() * 1600; // 2% 坏高，其余可超 cap
    return it(`k${i}`, h);
  });
  const r = paginateFlow(items, { pageHeightPt: 0 }); // 坏页高 ⇒ 兜底 758
  assert.deepEqual(flatten(r), items.map((x) => x.key), "全部内容保留（测试本身跑完即终止性证明）");
  const overflowRows = r.pages.flatMap((p) => p.rows).filter((row) => row.overflow);
  assert.ok(overflowRows.length > 0, "含超高输入必有 overflow 行");
});

test("gapPt 口径生效：调大片段间距 → 容量变小、页数变多", () => {
  const items = [it("a", 45), it("b", 45), it("c", 45)];
  const tight = paginateFlow(items, { pageHeightPt: 100, gapPt: 10 });
  const loose = paginateFlow(items, { pageHeightPt: 100, gapPt: 20 });
  assert.equal(tight.pages.length, 1, "gap10：a+b 占满左栏（45+10+45=100），c 进右栏");
  assert.deepEqual(tight.pages[0]!.rows[0]!.left, ["a", "b"]);
  assert.deepEqual(tight.pages[0]!.rows[0]!.right, ["c"]);
  assert.ok(loose.pages.length > tight.pages.length, "gap20：b 进右栏、c 翻页 ⇒ 2 页");
});

// ── 随机性质测试（固定种子可复现） ────────────────────────────────────────────

test("I8 等价性（≥10,000 组固定种子随机）：无 wide 时与被删 paginateQuestions 逐项 bit 级相等", () => {
  const rnd = mulberry32(0xb103);
  const N = 10000;
  for (let g = 0; g < N; g++) {
    const cap = 200 + Math.floor(rnd() * 700); // 200..899
    const n = Math.floor(rnd() * 41); // 0..40
    const items: Item[] = Array.from({ length: n }, (_, j) => it(`k${g}-${j}`, 1 + rnd() * (cap - 1)));
    const ref = refPaginateQuestions(items, cap);
    const got = paginateFlow(items, { pageHeightPt: cap });
    if (n === 0) {
      // 空输入：1 页、行列表为空（I2 口径），参考实现此时给 1 页空左右栏——形状不同源，不做栏级比对
      assert.equal(got.pages.length, 1);
      assert.deepEqual(got.pages[0]!.rows, []);
      continue;
    }
    assert.equal(got.pages.length, ref.pages.length, `组 ${g}：页数一致（cap=${cap}, n=${n}）`);
    got.pages.forEach((p, i) => {
      const rp = ref.pages[i]!;
      assert.equal(p.pageNo, rp.pageNo, `组 ${g} 页 ${i}：页码一致`);
      assert.equal(p.rows.length, 1, `组 ${g} 页 ${i}：无 wide ⇒ 每页恰一个双栏行`);
      assert.deepEqual(p.rows[0]!.left, rp.left, `组 ${g} 页 ${i}：左栏逐项相等`);
      assert.deepEqual(p.rows[0]!.right, rp.right, `组 ${g} 页 ${i}：右栏逐项相等`);
      assert.equal(p.rows[0]!.overflow, false, `组 ${g} 页 ${i}：h ≤ cap ⇒ 无 overflow`);
    });
    if (g % 500 === 0) checkInvariants(items, got, cap, BAND_GAP_PT); // 抽样跑全不变式，控制总时长
  }
});

test("I1/I2/I3/I7 混合性质（≥2,000 组固定种子随机：wide + 同题多段 + 偶发坏高）", () => {
  const rnd = mulberry32(1030);
  const N = 2000;
  for (let g = 0; g < N; g++) {
    const cap = 200 + Math.floor(rnd() * 700);
    const n = Math.floor(rnd() * 41);
    const items: Item[] = Array.from({ length: n }, (_, j) => {
      const roll = rnd();
      const h = roll < 0.05 ? (roll < 0.025 ? Number.NaN : 0) : 1 + rnd() * (cap - 1); // 5% 坏高（→1 ≤ cap）
      return it(`k${g}-${j}-${Math.floor(rnd() * 1e6)}`, h, `q${j % 4}`, rnd() < 0.15); // 15% wide、同题多段
    });
    const got = paginateFlow(items, { pageHeightPt: cap });
    checkInvariants(items, got, cap, BAND_GAP_PT);
  }
});
