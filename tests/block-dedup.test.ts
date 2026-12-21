// block-dedup.test.ts —— 同页块级重复「并集合并」的回归锁定（Task 15 + 修复轮 1）。
//
// 为什么需要它：这是「改写渲染文本」类变换（lessons.md L2：判据必须最严），判据一旦被放宽
// （去掉「同一行」或去掉「公共子串」），会误并正文且无人察觉；而合并算法若把重叠部分重复
// 计入或丢掉真实尾部，会**静默改坏内容**。用例锚定：
//   ① 第 9 页第 8 题 D 的**真实 bbox/文本**（目标案例）：命中 → 并集文本 = 完整一行、bbox = 并集；
//   ② 反例：不同行 / 文本无关 / 图片块 / 公共子串过短 / x 不相交 —— 都**不得**命中；
//   ③ 合并守卫：互含取长者、1 字符重叠不算、并集须严格长于任一单块（否则保留原样不处理）。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DUP_MIN_COMMON,
  DUP_Y_OVERLAP_MIN,
  MERGE_MIN_OVERLAP,
  crossBlockMerges,
  ghostDuplicateDrops,
  imageCoveredTextDrops,
  redundantBracketDrops,
  dedupPlainText,
  isCrossBlockDuplicate,
  longestCommonSubstring,
  mergePlan,
  mergeTexts,
  unionBbox,
} from "../stages/block-dedup.js";

// ── 真实案例（data/out/23必刷题 2相互作用/stages.json · pages[8]）────────────────
/** p8 blocks[23]：选项段里被读成 D 行的那块（含上游即时重复前缀，Task 12 已折叠）。 */
const BLK23 = {
  i: 23,
  kind: "text",
  bbox: [49, 448, 204, 462],
  text: "D. 绳a的拉力D. 绳a的拉力$F _ { a }$增大.杆的压",
};
/** p8 blocks[25]：同一物理行的**独立 raw 块**（D 行尾部），bbox 与 blk23 在 y 方向重叠。 */
const BLK25 = {
  i: 25,
  kind: "text",
  bbox: [136, 449, 272, 462],
  text: "增大，杆的压力F大小不变",
};
/** 目标并集文本（块内折叠先做 → 在「增大」处拼接、重叠 2 字符只出现一次）。 */
const TARGET_MERGED = "D. 绳a的拉力$F _ { a }$增大，杆的压力F大小不变";

test("目标案例：p8 第8题 D 的两块判为同页重复", () => {
  assert.equal(isCrossBlockDuplicate(BLK23, BLK25), true);
});

test("目标案例：合并为完整一行、渲染位置取两块 bbox 并集", () => {
  const ms = crossBlockMerges([BLK23, BLK25]);
  assert.equal(ms.length, 1);
  const m = ms[0];
  assert.ok(m); // 收窄类型（node:assert 的 asserts 签名）
  assert.equal(m.keepI, 23); // 承载块 = 文本更长者（信息更全）
  assert.equal(m.dropI, 25);
  assert.equal(m.merged?.text, TARGET_MERGED);
  assert.equal(m.merged?.overlap, 2); // 重叠「增大」只出现一次
  assert.deepEqual(m.bbox, [49, 448, 272, 462]); // 两块 bbox 并集
});

test("目标案例：与传入顺序无关（keepI/dropI/并集文本一致）", () => {
  const [m] = crossBlockMerges([BLK25, BLK23]);
  assert.ok(m);
  assert.equal(m.keepI, 23);
  assert.equal(m.dropI, 25);
  assert.equal(m.text, TARGET_MERGED);
  assert.deepEqual(m.bbox, [49, 448, 272, 462]);
});

test("同页守卫：只比较传入数组内部（单块 → 无命中）", () => {
  assert.equal(crossBlockMerges([BLK23]).length, 0);
  assert.equal(crossBlockMerges([BLK25]).length, 0);
  assert.equal(crossBlockMerges(undefined).length, 0);
});

test("反例：A 选项的两行（bbox 不相交，非同一行）不得命中", () => {
  // p8 blocks[17]/blocks[18]：A 选项第一行与续行，y 区间 [334,349] / [352,367] 不相交
  const a1 = { i: 17, kind: "text", bbox: [49, 334, 203, 349], text: "A. 绳 a的拉力$F _ { a }$减小，杆的压" };
  const a2 = { i: 18, kind: "text", bbox: [61, 352, 135, 367], text: "力F大小不变" };
  assert.equal(isCrossBlockDuplicate(a1, a2), false);
  assert.equal(crossBlockMerges([a1, a2]).length, 0);
});

test("反例：同一行、bbox 重叠但文本无公共内容 → 不命中", () => {
  const a = { i: 1, kind: "text", bbox: [10, 100, 90, 114], text: "完全无关的第一段文字" };
  const b = { i: 2, kind: "text", bbox: [40, 100, 120, 114], text: "另外一句毫无重叠的话" };
  assert.equal(isCrossBlockDuplicate(a, b), false);
});

test("反例：图片块不参与", () => {
  const img = { i: 24, kind: "image", bbox: [212, 334, 278, 420], text: "[图片]" };
  const txt = { i: 25, kind: "text", bbox: [136, 449, 272, 462], text: "增大，杆的压力F大小不变" };
  assert.equal(isCrossBlockDuplicate(img, txt), false);
  assert.equal(isCrossBlockDuplicate(txt, img), false);
});

test("反例：公共子串不足 DUP_MIN_COMMON → 不命中", () => {
  const a = { i: 1, kind: "text", bbox: [10, 100, 90, 114], text: "甲乙丙丁戊己庚辛" };
  const b = { i: 2, kind: "text", bbox: [40, 100, 120, 114], text: "庚辛子丑寅卯辰巳" };
  // 公共子串「庚辛」= 2 < 3
  assert.equal(longestCommonSubstring("甲乙丙丁戊己庚辛", "庚辛子丑寅卯辰巳"), 2);
  assert.ok(DUP_MIN_COMMON === 3);
  assert.equal(isCrossBlockDuplicate(a, b), false);
});

test("边界：y 重叠比 = DUP_Y_OVERLAP_MIN 命中；略小则不命中", () => {
  const mk = (i: number, y0: number) => ({ i, kind: "text", bbox: [10, y0, 90, y0 + 10], text: "测试文本内容" });
  // A: y[0,10]；B: y[4,14] → 重叠 6/10 = 0.6（= 阈值）→ 命中
  assert.equal(DUP_Y_OVERLAP_MIN, 0.6);
  assert.equal(isCrossBlockDuplicate(mk(1, 0), mk(2, 4)), true);
  // B: y[5,15] → 重叠 5/10 = 0.5 < 0.6 → 不命中
  assert.equal(isCrossBlockDuplicate(mk(1, 0), mk(2, 5)), false);
});

test("反例：同一行但 x 不相交 → 不命中（双栏/并排元素）", () => {
  const a = { i: 1, kind: "text", bbox: [10, 100, 90, 114], text: "相同的文本内容" };
  const b = { i: 2, kind: "text", bbox: [100, 100, 180, 114], text: "相同的文本内容" };
  assert.equal(isCrossBlockDuplicate(a, b), false);
});

// ── 合并算法 mergeTexts ─────────────────────────────────────────────────────
test("mergeTexts：目标案例 → A 头 + B 尾，重叠只出现一次（dir=ab）", () => {
  const r = mergeTexts("D. 绳a的拉力$F _ { a }$增大.杆的压", "增大，杆的压力F大小不变");
  assert.equal(r?.text, TARGET_MERGED);
  assert.equal(r?.overlap, 2);
  assert.equal(r?.dir, "ab");
});

test("mergeTexts：互含 → 取长者（dir=contains）", () => {
  assert.deepEqual(mergeTexts("abcdef", "bcd"), { text: "abcdef", overlap: 3, dir: "contains" });
  assert.deepEqual(mergeTexts("bcd", "abcdef"), { text: "abcdef", overlap: 3, dir: "contains" });
});

test("mergeTexts：无重叠 / 1 字符重叠 → null（保留原样不处理）", () => {
  assert.equal(mergeTexts("abc", "xyz"), null);
  assert.equal(MERGE_MIN_OVERLAP, 2);
  // 仅 1 字符重叠（「X」）低于 MERGE_MIN_OVERLAP → 不合并
  assert.equal(mergeTexts("aX", "Xb"), null);
});

test("mergeTexts 守卫：并集必须严格长于任一单块（匹配落在中部 → null）", () => {
  // a 比 b 长，且重叠点太靠前 → 拼接结果「前言甲乙丙戊」不比 a「前言甲乙丙丁」长 → 不合并
  assert.equal(mergeTexts("前言甲乙丙丁", "甲乙丙戊"), null);
});

test("unionBbox：两块 bbox 的并集", () => {
  assert.deepEqual(unionBbox([49, 448, 204, 462], [136, 449, 272, 462]), [49, 448, 272, 462]);
  assert.deepEqual(unionBbox([10, 20, 30, 40], [5, 25, 25, 35]), [5, 20, 30, 40]);
});

test("crossBlockMerges：命中但无法合并 → merged=null（保留原样不处理）", () => {
  // 同一行、横向相交、公共子串「甲乙丙」=3（命中判据），但拼接不严格更长 → 无法合并
  const a = { i: 1, kind: "text", bbox: [10, 100, 90, 114], text: "前言甲乙丙丁" };
  const b = { i: 2, kind: "text", bbox: [40, 100, 120, 114], text: "甲乙丙戊" };
  assert.equal(isCrossBlockDuplicate(a, b), true);
  const ms = crossBlockMerges([a, b]);
  assert.equal(ms.length, 1);
  assert.ok(ms[0]);
  assert.equal(ms[0].merged, null);
});

// ── 渲染上下文 mergePlan（修复轮 2 的 Critical：不可合并时**不得丢弃**）──────────────
test("mergePlan：可合并的命中 → 并入块进 drop、承载块进 keep", () => {
  const plan = mergePlan([BLK23, BLK25]);
  assert.deepEqual([...plan.drop], [25]);
  assert.equal(plan.keep.size, 1);
  assert.equal(plan.keep.get(23)?.text, TARGET_MERGED);
  assert.deepEqual(plan.keep.get(23)?.bbox, [49, 448, 272, 462]);
});

test("mergePlan【Critical 回归】不可合并的命中 → 两块都不被丢弃（drop 为空）", () => {
  // 结构判据命中（同一行 + 横向相交 + 公共子串「甲乙丙」=3），但文本无法拼接 → merged=null
  const a = { i: 1, kind: "text", bbox: [10, 100, 90, 114], text: "前言甲乙丙丁" };
  const b = { i: 2, kind: "text", bbox: [40, 100, 120, 114], text: "甲乙丙戊" };
  assert.equal(isCrossBlockDuplicate(a, b), true); // 命中
  assert.equal(crossBlockMerges([a, b])[0]?.merged, null); // 但不可合并
  const plan = mergePlan([a, b]);
  // 不可合并 ⇒ 两块都原样渲染：drop 不得包含任一方（无条件 drop.add 会在此静默丢块）
  assert.equal(plan.drop.size, 0);
  assert.equal(plan.keep.size, 0);
  assert.equal(plan.drop.has(1), false);
  assert.equal(plan.drop.has(2), false);
});

test("mergePlan：无命中 / undefined → 空上下文", () => {
  assert.equal(mergePlan([BLK23]).drop.size, 0);
  assert.equal(mergePlan(undefined).drop.size, 0);
  assert.equal(mergePlan(undefined).keep.size, 0);
});

test("dedupPlainText：去 LaTeX 命令/定界符/空白（`_`/`^` 保留）", () => {
  assert.equal(dedupPlainText("D. 绳a的拉力$F _ { a }$增大"), "D.绳a的拉力F_a增大");
  assert.equal(dedupPlainText("$\\frac { \\Delta F } { \\Delta L }$"), "FL");
});

test("longestCommonSubstring：基本用例", () => {
  assert.equal(longestCommonSubstring("abcde", "cdefg"), 3);
  assert.equal(longestCommonSubstring("", "abc"), 0);
  assert.equal(longestCommonSubstring("增大", "增大"), 2);
});


// ── 跨两行错位重复块（p59 q9 真实数据）─────────────────────────────────────
test("p59 q9：错位重复短块被识别并跳过渲染，原文两行保留", () => {
  // data/out/2026《高考必刷题•》新高考版/stages.json pages[58] blocks 56/57/58
  const blk56 = { i: 56, kind: "text", bbox: [312.8, 628.7, 556.3, 640.7], text: "的半径为 $R$，引力常量为 $G$。则下列说法正" };
  const blk57 = { i: 57, kind: "text", bbox: [312.8, 646.0, 556.3, 658.0], text: "确的是：（）" };
  const ghost = { i: 58, kind: "text", bbox: [318.6, 655.2, 437.1, 665.2], text: "G，则下列说法正确的是" };
  assert.deepEqual([...ghostDuplicateDrops([blk56, blk57, ghost])], [58]);
  const plan = mergePlan([blk56, blk57, ghost]);
  assert.equal(plan.drop.has(58), true);
  assert.equal(plan.drop.has(56), false);
  assert.equal(plan.drop.has(57), false);
});

test("错位重复块反例：正常续行不得被误判", () => {
  const a = { i: 1, kind: "text", bbox: [10, 100, 200, 112], text: "第一行正常文字内容" };
  const b = { i: 2, kind: "text", bbox: [10, 114, 200, 126], text: "第二行正常文字内容" };
  const c = { i: 3, kind: "text", bbox: [10, 128, 120, 138], text: "第三行正常文字内容" };
  assert.equal(ghostDuplicateDrops([a, b, c]).size, 0);
});


// ── B-120 行尾空括号 + 独立纯括号短块双画 ───────────────────────────────────
test("B-120：行文本尾已有空括号时，同行纯括号短块被跳过", () => {
  const line = { i: 38, kind: "text", bbox: [43, 293, 294, 306], text: "断正确的是 （ ）" };
  const br = { i: 39, kind: "text", bbox: [215, 293, 235, 306], text: "()" };
  assert.deepEqual([...redundantBracketDrops([line, br])], [39]);
  const plan = mergePlan([line, br]);
  assert.equal(plan.drop.has(39), true);
  assert.equal(plan.drop.has(38), false);
});

test("B-120 反例：行文本不含括号或括号块独立成行 → 不丢", () => {
  const line = { i: 1, kind: "text", bbox: [43, 293, 294, 306], text: "普通正文没有括号" };
  const br = { i: 2, kind: "text", bbox: [215, 293, 235, 306], text: "()" };
  assert.equal(redundantBracketDrops([line, br]).size, 0);
  const line2 = { i: 3, kind: "text", bbox: [43, 400, 294, 413], text: "答案为（）" };
  const br2 = { i: 4, kind: "text", bbox: [215, 293, 235, 306], text: "()" };
  assert.equal(redundantBracketDrops([line2, br2]).size, 0);
});


// ── 图内文字叠画（2026 深度解析 p34 题4 图 + \smiles 碎片）─────────────────
test("p34：落在图片块内的公式碎片文本块跳过渲染，图片保留", () => {
  const img = { i: 2, kind: "image", bbox: [37.3, 65.5, 281.0, 153.6], text: "[图片]" };
  const t3 = { i: 3, kind: "text", bbox: [144.0, 77.0, 277.4, 84.0], text: "$\\smiles{$\\uparrow..." };
  const t4 = { i: 4, kind: "text", bbox: [144.0, 87.1, 277.4, 94.2], text: "nd{array}\\Rightarrow B$..." };
  const outside = { i: 12, kind: "text", bbox: [31.3, 166.3, 63.3, 174.0], text: "A 正确." };
  const drops = imageCoveredTextDrops([img, t3, t4, outside]);
  assert.equal(drops.has(3), true);
  assert.equal(drops.has(4), true);
  assert.equal(drops.has(12), false);
  const plan = mergePlan([img, t3, t4, outside]);
  assert.equal(plan.drop.has(3), true);
  assert.equal(plan.drop.has(2), false);
});

test("图内文字叠画反例：内嵌图不吞正文块", () => {
  const img = { i: 1, kind: "image", bbox: [10, 10, 100, 100], text: "[图片]", inline: true };
  const txt = { i: 2, kind: "text", bbox: [20, 20, 80, 32], text: "正文文字" };
  assert.equal(imageCoveredTextDrops([img, txt]).size, 0);
});
