// tests/bank-align.test.ts
//
// 题级单调对齐（`scripts/lib/bank-align.ts`）的回归测试。
// 背景（2026-12-15）：2026《高考必刷题•》新高考版 × 深度解析 用块级对齐只配上 953/1049
// （答案册第 6 章章标题漏读 + 两册小节块边界不一致 + 长题被拆成碎片）。
// 改成同章内题级单调 DP 后：1041/1049 配上，剩余 8 条全是「一题被拆成多段」的碎片。

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alignQuestionSequence,
  pairResidualByContent,
  pairResidualByStructure,
  contentOverlap,
  normalizeSection,
  orderAnswerQuestions,
  stemBigrams,
  type AlignQuestion,
} from "../scripts/lib/bank-align.js";

const q = (id: string, number: string, stem: string, extra: Partial<AlignQuestion> = {}): AlignQuestion => ({
  id,
  number,
  stem,
  chapter: "1",
  section: "第1节 测试节",
  sectionSeq: 0,
  source: { pageIndex: 0 },
  ...extra,
});

test("normalizeSection：去空白/去第N节前缀/去标点", () => {
  assert.equal(normalizeSection("第 3 节 碰撞"), "碰撞");
  assert.equal(normalizeSection("专题 7 功能关系"), "专题7功能关系");
  assert.equal(normalizeSection("第1节 功和功率"), "功和功率");
});

test("contentOverlap：公式/数字不参与，中文二元组 containment", () => {
  const a = stemBigrams("如图所示，质量为 $m$ 的物块沿斜面下滑");
  const b = stemBigrams("质量为物块沿斜面下滑解析");
  assert.ok(contentOverlap(a, b) > 0.6);
  assert.equal(contentOverlap(a, stemBigrams("完全无关的另一道题")), 0);
});

test("orderAnswerQuestions：同一页内 #13 在 #12 前 → 归一为 #12 在前（修上游提取颠倒）", () => {
  const rows = [
    q("p12", "12", "十二", { source: { pageIndex: 5 } }),
    q("p13", "13", "十三", { source: { pageIndex: 5 } }),
    q("p12b", "12", "十二b", { source: { pageIndex: 5 } }),
  ];
  const order = orderAnswerQuestions([rows[1]!, rows[0]!, rows[2]!]).map((x) => x.id);
  // 同页按题号（稳定排序）：12 → 12b → 13
  assert.deepEqual(order, ["p12", "p12b", "p13"]);
});

test("orderAnswerQuestions：跨页不按题号重排（OCR 碎片 #5 落在后面页不被搬前）", () => {
  const rows = [
    q("a1", "1", "", { source: { pageIndex: 1 } }),
    q("a10", "10", "", { source: { pageIndex: 1 } }),
    q("frag5", "5", "", { source: { pageIndex: 9 } }),
  ];
  assert.deepEqual(orderAnswerQuestions(rows).map((x) => x.id), ["a1", "a10", "frag5"]);
});

test("对齐：题号+节标题一致 → 一一配对；答案侧页内颠倒不影响配对", () => {
  const quiz = [1, 2, 3, 4].map((n) => q(`q${n}`, String(n), `题目${n}`));
  // 答案册 side：同节但 #4 排在 #3 前（模拟上游页内颠倒）
  const ans = [q("a1", "1", "题目1解析"), q("a2", "2", "题目2解析"), q("a4", "4", "题目4解析"), q("a3", "3", "题目3解析")];
  const r = alignQuestionSequence(quiz, orderAnswerQuestions(ans));
  assert.deepEqual(r.pairs.map((p) => [p.quiz.id, p.ans.id]), [["q1", "a1"], ["q2", "a2"], ["q3", "a3"], ["q4", "a4"]]);
  assert.equal(r.skippedQuiz.length, 0);
  assert.equal(r.skippedAns.length, 0);
});

test("对齐：题册多出一段碎片（题号回到 1）→ 碎片跳过，其余仍正确配对", () => {
  const quiz = [
    q("q1", "1", "第一题题干"),
    q("q2", "2", "第二题题干"),
    q("frag1", "1", "续行文字 与答案无关的内容"),
    q("q3", "3", "第三题题干"),
  ];
  const ans = [q("a1", "1", "第一题解析"), q("a2", "2", "第二题解析"), q("a3", "3", "第三题解析")];
  const r = alignQuestionSequence(quiz, ans);
  assert.deepEqual(r.skippedQuiz.map((x) => x.id), ["frag1"]);
  assert.deepEqual(r.pairs.map((p) => [p.quiz.id, p.ans.id]), [["q1", "a1"], ["q2", "a2"], ["q3", "a3"]]);
  assert.equal(r.skippedAns.length, 0);
});

test("对齐：两侧各剩一条零证据残余（题号/节/内容全不同）→ 跳过而不是硬配", () => {
  // 2026-12-15 实测反面：题册碎片 p238:q980（#1，无节标题、内容无关）
  // vs 答案册多出的原子结构 #5 → matchCost 2.5 时会硬配（sim=0.00 也配）
  const quiz = [q("q1", "1", "第一题题干", { section: "", sectionSeq: 0 })];
  const ans = [q("a5", "5", "完全无关的另一题解析内容", { section: "第2节 原子结构", sectionSeq: 1 })];
  const r = alignQuestionSequence(quiz, ans);
  assert.equal(r.pairs.length, 0, "零证据的两条残余不应配对");
  assert.deepEqual(r.skippedQuiz.map((x) => x.id), ["q1"]);
  assert.deepEqual(r.skippedAns.map((x) => x.id), ["a5"]);
});

test("对齐：题册缺小节标题（section 空）时仍能靠题号+顺序配上", () => {
  const quiz = [q("q1", "1", "甲题"), q("q2", "2", "乙题"), q("q3", "3", "丙题", { sectionSeq: 1 })];
  const ans = [
    q("a1", "1", "甲题答案解析", { section: "第1节" }),
    q("a2", "2", "乙题答案解析", { section: "第1节" }),
    q("a3", "1", "丙题答案解析", { section: "第2节", sectionSeq: 1 }),
  ];
  const r = alignQuestionSequence(quiz, ans);
  assert.deepEqual(r.pairs.map((p) => [p.quiz.id, p.ans.id]), [["q1", "a1"], ["q2", "a2"], ["q3", "a3"]]);
});

test("对齐：结构（题号+节+顺序）一致时按序配对，内容不改变结果", () => {
  // q#1 与 a#1 解析用词差异大也不影响配对：内容权重 ≤1，盖不过题号/节标题差异
  const quiz = [q("q1", "1", "滑块沿斜面下滑的加速度"), q("q2", "2", "弹簧振子的周期")];
  const ans = [
    q("a1", "1", "该题考查受力分析与运动学公式", { section: "第1节", sectionSeq: 0 }),
    q("a2", "2", "该题考查简谐振动规律", { section: "第1节", sectionSeq: 0 }),
  ];
  const r = alignQuestionSequence(quiz, ans);
  assert.deepEqual(r.pairs.map((p) => [p.quiz.id, p.ans.id]), [["q1", "a1"], ["q2", "a2"]]);
});


test("残余内容配对：题号/节失配但互为最佳且内容重合 ≥0.25 时配对；不交叉", () => {
  const quiz = [
    q("q1", "14", "某同学用图甲所示装置做探究弹力和弹簧伸长量的关系实验钩码质量三十克"),
    q("q2", "15", "另一个完全不同的题目关于光电效应和遏止电压"),
  ];
  const ans = [
    q("a1", "4", "参考答案 探究弹力和弹簧伸长量的关系 钩码质量三十克 弹簧劲度系数"),
    q("a2", "9", "其他题目的解析"),
  ];
  const r = pairResidualByContent(quiz, ans, 0.25);
  assert.deepEqual(r.pairs.map((p) => [p.quiz.id, p.ans.id]), [["q1", "a1"]]);
  assert.deepEqual(r.skippedQuiz.map((x) => x.id), ["q2"]);
  assert.deepEqual(r.skippedAns.map((x) => x.id), ["a2"]);
});


test("orderAnswerQuestions：同页不同专题题号复位时按原始块号排（#5 在 #2 前）", () => {
  const a = q("a5", "5", "前段最后一题", { chapter: "", source: { pageIndex: 4, blockIndexes: [339] } });
  const b = q("a2", "2", "后段第二题", { chapter: "", source: { pageIndex: 4, blockIndexes: [391] } });
  assert.deepEqual(orderAnswerQuestions([b, a]).map((x) => x.id), ["a5", "a2"]);
});

test("pairResidualByStructure：同号唯一 + 节兼容前缀 + 内容达标才配；多候选/节不兼容跳过", () => {
  const quiz = [
    q("q5", "5", "我国高铁技术全球领先，乘高铁节省出行时间", { section: "专题一" }),
    q("q6", "6", "某同学用喷壶给花浇水，打气筒打气", { section: "专题" }),
  ];
  const ans = [
    q("a5", "5", "我国高铁技术全球领先，乘高铁节省出行时间，解析", { section: "专题一 质点的直线运动" }),
    q("a6", "6", "某同学用喷壶给花浇水，打气筒打气，解析", { section: "专题十五 热学" }),
  ];
  const r = pairResidualByStructure(quiz, ans);
  assert.deepEqual(r.pairs.map((p) => [p.quiz.id, p.ans.id]), [["q5", "a5"]]);
  assert.deepEqual(r.skippedQuiz.map((x) => x.id), ["q6"]);
});
