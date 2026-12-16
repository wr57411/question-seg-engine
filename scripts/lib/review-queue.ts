// scripts/lib/review-queue.ts
/**
 * 人工核查清单的纯函数：把「未配对题」与「质检待复核题（needs_review）」合成
 * 对比页人工核查面板消费的条目（面板「无答案」页签读 `data/out/bank/<quiz>.unpaired.json`）。
 *
 * 为什么不改面板的读取形状：面板的 `loadList("unpaired")` 只认 `unmatched[]` 的既有字段；
 * 在本层合并并在每条上加 `kind` 与原因，面板零改动即可逐条显示「匹配失败 / 质检待复核」。
 *
 * 语义边界：
 * - `unmatchedQuiz` 是 build-bank 真正的未配对记录（守恒校验用）；
 * - 返回的 `items` 是**待人工核查条目**（未配对 + 质检待复核），两者都带原因；
 * - 同一题既未配又待复核 ⇒ 合并成一条、原因相加，`kind = "unmatched+needs_review"`。
 */

export interface ReviewQuizQuestion {
  id: string;
  number: string;
  chapter?: string;
  chapterTitle?: string;
  section?: string;
  sectionSeq?: number;
  stem?: string;
  status?: string;
  source?: { pageIndex?: number };
}

export interface UnmatchedQuizRecord {
  quizId: string;
  number: string;
  page: number;
  sectionSeq: number;
  reason: string;
  stem: string;
  answerDoc: string;
  answerPage: number | null;
  answerId: string | null;
  answerNumber: string | null;
}

export interface PairedRecord {
  quizId: string;
  answerId: string;
}

export interface AnswerLocation {
  id: string;
  number?: string;
  source?: { pageIndex?: number };
}

export interface ReviewNote {
  questionId?: string;
  reason?: string;
}

export interface ReviewCandidate {
  page: number | null;
  id: string | null;
  number: string | null;
}

export type ReviewKind = "unmatched" | "needs_review" | "unmatched+needs_review";

export interface ReviewQueueItem extends UnmatchedQuizRecord {
  kind: ReviewKind;
}

export interface ReviewQueueCounts {
  unmatchedQuiz: number;
  needsReview: number;
  reviewItems: number;
}

export interface ReviewQueueInput {
  unmatchedQuiz: UnmatchedQuizRecord[];
  quiz: ReviewQuizQuestion[];
  pairs: PairedRecord[];
  answers: AnswerLocation[];
  reviews: ReviewNote[];
  answerDoc: string;
  /** 质检题没有配对记录时的候选落点（同章/同节上一题），由调用方提供 */
  fallbackCandidate?: (q: ReviewQuizQuestion) => ReviewCandidate;
}

const EMPTY_CANDIDATE: ReviewCandidate = { page: null, id: null, number: null };

/** `stages.json.reviews[]` → questionId → 去重后的原因列表 */
export function reviewReasonsByQuestion(reviews: ReviewNote[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of reviews) {
    const id = String(r.questionId ?? "");
    const reason = String(r.reason ?? "").trim();
    if (!id || !reason) continue;
    const list = out.get(id) ?? [];
    if (!list.includes(reason)) list.push(reason);
    out.set(id, list);
  }
  return out;
}

function answerPageOf(a: AnswerLocation | undefined): number | null {
  const pi = a?.source?.pageIndex;
  return typeof pi === "number" && pi >= 0 ? pi + 1 : null;
}

/** 质检待复核的可读原因（与未配对原因拼接时保留来源区分） */
export function needsReviewReasonText(reasons: string[]): string {
  return reasons.length
    ? `质检待复核：${reasons.join("；")}`
    : "质检待复核（引擎标记 needs_review，无具体原因）";
}

export function buildReviewQueue(input: ReviewQueueInput): {
  items: ReviewQueueItem[];
  counts: ReviewQueueCounts;
  trueUnmatched: UnmatchedQuizRecord[];
} {
  const reasonsMap = reviewReasonsByQuestion(input.reviews);
  const paired = new Map(input.pairs.map((p) => [p.quizId, p.answerId]));
  const ansById = new Map(input.answers.map((a) => [a.id, a]));
  const needsReviewIds = new Set(
    input.quiz.filter((q) => q.status === "needs_review").map((q) => q.id),
  );

  const start: ReviewQueueItem[] = input.unmatchedQuiz.map((x) => ({
    ...x,
    kind: needsReviewIds.has(x.quizId) ? "unmatched+needs_review" : "unmatched",
    reason: needsReviewIds.has(x.quizId)
      ? `${x.reason}；${needsReviewReasonText(reasonsMap.get(x.quizId) ?? [])}`
      : x.reason,
  }));
  const seen = new Set(start.map((x) => x.quizId));
  const extra: ReviewQueueItem[] = [];

  for (const q of input.quiz) {
    if (q.status !== "needs_review" || seen.has(q.id)) continue;
    const answerId = paired.get(q.id);
    let cand: ReviewCandidate = EMPTY_CANDIDATE;
    if (answerId) {
      const a = ansById.get(answerId);
      cand = {
        page: answerPageOf(a),
        id: a?.id ?? answerId,
        number: a?.number != null ? String(a.number) : null,
      };
    } else if (input.fallbackCandidate) {
      cand = input.fallbackCandidate(q);
    }
    extra.push({
      quizId: q.id,
      number: String(q.number ?? ""),
      page: typeof q.source?.pageIndex === "number" ? q.source.pageIndex : -1,
      sectionSeq: typeof q.sectionSeq === "number" ? q.sectionSeq : -1,
      reason: needsReviewReasonText(reasonsMap.get(q.id) ?? []),
      stem: String(q.stem ?? "").slice(0, 240),
      answerDoc: input.answerDoc,
      answerPage: cand.page,
      answerId: cand.id,
      answerNumber: cand.number,
      kind: "needs_review",
    });
  }

  const items = [...start, ...extra];
  return {
    items,
    counts: {
      unmatchedQuiz: input.unmatchedQuiz.length,
      needsReview: needsReviewIds.size,
      reviewItems: items.length,
    },
    trueUnmatched: input.unmatchedQuiz,
  };
}
