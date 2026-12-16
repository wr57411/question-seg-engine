// tests/review-queue.test.ts —— 人工核查清单合并规则（未配对 + 质检待复核）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReviewQueue, reviewReasonsByQuestion } from "../scripts/lib/review-queue.js";

const baseUnmatched = {
  quizId: "doc:p3:q1",
  number: "1",
  page: 2,
  sectionSeq: 4,
  reason: "同章内按序对齐无对应答案",
  stem: "题干一",
  answerDoc: "ans",
  answerPage: 5,
  answerId: "a1",
  answerNumber: "1",
};

test("reviewReason 映射：同题多条原因去重且忽略空值", () => {
  const m = reviewReasonsByQuestion([
    { questionId: "q1", reason: "选项组中断" },
    { questionId: "q1", reason: "选项组中断" },
    { questionId: "q1", reason: "空题干" },
    { questionId: "q2", reason: "" },
    { reason: "无 id" },
  ]);
  assert.deepEqual(m.get("q1"), ["选项组中断", "空题干"]);
  assert.equal(m.has("q2"), false);
});

test("未配对题：kind=unmatched，保留原因与候选位置", () => {
  const r = buildReviewQueue({
    unmatchedQuiz: [baseUnmatched],
    quiz: [{ id: "doc:p3:q1", number: "1", status: "ok" }],
    pairs: [],
    answers: [],
    reviews: [],
    answerDoc: "ans",
  });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]!.kind, "unmatched");
  assert.equal(r.items[0]!.reason, baseUnmatched.reason);
  assert.deepEqual(r.counts, { unmatchedQuiz: 1, needsReview: 0, reviewItems: 1 });
});

test("质检待复核且已配对：答案位置取实际配对结果（pageIndex 转 1-based）", () => {
  const r = buildReviewQueue({
    unmatchedQuiz: [],
    quiz: [{ id: "doc:p7:q2", number: "2", status: "needs_review", stem: "题干二", sectionSeq: 1, source: { pageIndex: 6 } }],
    pairs: [{ quizId: "doc:p7:q2", answerId: "ansq" }],
    answers: [{ id: "ansq", number: "2", source: { pageIndex: 9 } }],
    reviews: [{ questionId: "doc:p7:q2", reason: "选项组数量异常：3 个选项" }],
    answerDoc: "ans",
  });
  assert.equal(r.items.length, 1);
  const it = r.items[0]!;
  assert.equal(it.kind, "needs_review");
  assert.equal(it.page, 6);
  assert.equal(it.answerPage, 10);
  assert.equal(it.answerId, "ansq");
  assert.equal(it.answerNumber, "2");
  assert.match(it.reason, /质检待复核：选项组数量异常：3 个选项/);
  assert.deepEqual(r.counts, { unmatchedQuiz: 0, needsReview: 1, reviewItems: 1 });
});

test("同一题既未配又待复核：合并成一条、原因拼接、不重复", () => {
  const r = buildReviewQueue({
    unmatchedQuiz: [baseUnmatched],
    quiz: [{ id: baseUnmatched.quizId, number: "1", status: "needs_review" }],
    pairs: [],
    answers: [],
    reviews: [{ questionId: baseUnmatched.quizId, reason: "空题干" }],
    answerDoc: "ans",
  });
  assert.equal(r.items.length, 1);
  const it = r.items[0]!;
  assert.equal(it.kind, "unmatched+needs_review");
  assert.equal(it.reason, `${baseUnmatched.reason}；质检待复核：空题干`);
  assert.deepEqual(r.counts, { unmatchedQuiz: 1, needsReview: 1, reviewItems: 1 });
});

test("质检待复核但没有配对记录：走调用方候选落点（不冒充已配对）", () => {
  const r = buildReviewQueue({
    unmatchedQuiz: [],
    quiz: [{ id: "doc:p1:q9", number: "9", status: "needs_review", source: { pageIndex: 0 } }],
    pairs: [],
    answers: [],
    reviews: [],
    answerDoc: "ans",
    fallbackCandidate: () => ({ page: 3, id: "a9", number: "9" }),
  });
  const it = r.items[0]!;
  assert.equal(it.kind, "needs_review");
  assert.equal(it.answerPage, 3);
  assert.equal(it.answerId, "a9");
  assert.match(it.reason, /无具体原因/);
});
