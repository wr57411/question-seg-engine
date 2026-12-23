// scripts/build-bank.ts
/**
 * 题目—答案仓库构建（**同章题级单调对齐 + 守恒校验**）。
 *
 * ## 数据来源
 * - **题册**（`23必刷题 2相互作用`）：题目（题干 + 选项），每节题号 1..N；
 * - **答案册**（`第二章相互作用-答案与解析`）：答案条目（选项字母 + 【解析】），同样按题号排。
 *
 * ## 为什么不能用 `(chapter, sectionSeq, number)` 直接 join（旧实现的做法）
 * `sectionSeq` 是**每份文档内部**的编号组计数器（「题号回到 1 就开新组」），
 * 两册的分组个数天然不同 —— 实测题册组 6（第5节）对上答案册组 6（第4节），一错到底。
 *
 * ## 为什么从「块级对齐」改成「题级单调对齐」（2026-12-15）
 * 块级对齐（旧实现，按 `(chapter, sectionSeq)` 切块后 DP 配块、块内按题号配）
 * 要求两册块边界基本一致，实测 `2026《高考必刷题•》新高考版 × 深度解析` 未配 96/1049：
 *  - 答案册第 6 章章标题被 OCR 整行漏识 ⇒ 整章（74 条）被归到第 5 章（数据缺陷，已在数据侧修，见 README/DECISIONS）；
 *  - 两册小节标题各有漏读 ⇒ 一侧并块、另一侧拆块，块尺寸失配 ⇒ DP 宁可不配；
 *  - 个别长题跨栏/跨页被上游拆成两段（碎片）⇒ 块内按题号配时整块错位。
 * 第一性事实：**同章内两册题序一致**（同一套书的题册/答案册按同一顺序编排）。
 * 对齐直接作用在**题序列**上：同章内对两册题序列做全局单调 DP（`scripts/lib/bank-align.ts`），
 * 得分 = 内容重合×1（仅破平）+ 题号一致 2 + 节标题一致 2/包含 1 − 匹配成本 4.5；
 * 跳过一条扣 2.0（匹配成本 > 两侧跳过的 4.0 ⇒ 零证据残余不会互相硬配）。
 * 答案侧先按 `(页, 题号)` 归一组内微序（修上游页内颠倒 #13 在 #12 前）。
 *
 * ## 校验（本脚本的退出码）
 *  - **保序**：题册侧顺序递增 ⇒ 答案册侧配对位置必须递增（不允许交叉）；
 *  - **守恒**：题册题数 = 已配对 + 有记录的未配对；答案册（题册覆盖的章内）同理；
 *  - **唯一键** 与 **图片守恒**（答案有图 ⇒ bank 条目一张不少）；
 *  - **每条未配对都要有分类原因**（章节不在片段内 / 同章对齐跳过），**不允许没有原因的缺口**。
 *
 * 用法：`node --import tsx scripts/build-bank.ts`（有违规 → 退出码 1）
 *
 * ⚠️ **单册模式**：只配一对（默认那对，或 `--quiz/--answer` 指定），输出覆盖 `bank/bank.json`。
 * 正式产出请用 `npm run bank:all`（多册，`check` 用的就是它）—— 单册命令留作调试与局部复算。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alignQuestionSequence, orderAnswerQuestions, pairResidualByContent, pairResidualByStructure } from "./lib/bank-align.js";
import { buildReviewQueue, type ReviewNote } from "./lib/review-queue.js";

/**
 * 参数（都可省略，默认值 = 2026-10-14 定案的那一对，保持向后兼容）：
 *   `--quiz <docId>`   题册
 *   `--answer <docId>` 答案册
 *   `--out <path>`     输出 json（默认 `data/out/bank/bank.json`）
 *
 * 为什么加这三个：`scripts/bank-all.ts` 要按「一章一对」逐次调用本脚本（配对逻辑只此一份），
 * 再把各次结果合并 —— 而不是在第二个脚本里重写一遍对齐逻辑。
 */
function argOf(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const QUIZ_DOC = argOf("quiz") ?? "23必刷题 2相互作用";
const ANSWER_DOC = argOf("answer") ?? "第二章相互作用-答案与解析";
const OUT_JSON = argOf("out") ?? join("data", "out", "bank", "bank.json");

interface Q {
  id: string;
  number: string;
  chapter?: string;
  chapterTitle?: string;
  sectionNo?: string;
  section?: string;
  sectionSeq?: number;
  /** 引擎质检标记：`needs_review` 的题也进人工核查清单，避免只配不上才被看见 */
  status?: string;
  stem: string;
  options?: { key: string; text: string }[];
  subQuestions?: string[];
  source?: { pageIndex?: number; blockIndexes?: number[] };
  /** 引擎侧的题目图片（裸文件名 + 原卷 bbox）——bank 必须把它带下来，
   *  否则题册面板看答案时**图就没了**（2026-10-15 用户当场指出：第3节第3题答案有受力图，面板里没有）。 */
  images?: { path: string; bbox?: number[] }[];
}

const load = (doc: string): Q[] =>
  JSON.parse(readFileSync(join("data", "out", doc, "questions.json"), "utf8"));

/** 从答案条目里抽选项字母：`C必刷知识·重力的方向…` → "C"；`AD必刷知识…` → "AD" */
function answerKeyOf(text: string): string {
  const m = /^\s*([A-H]{1,4})\b/.exec(text.replace(/\s+/g, " "));
  if (!m) return "";
  return [...new Set(m[1]!.split(""))].sort().join("");
}

// ---------- 题册块（仅用于配对键与 T 行核验，不参与对齐） ----------

interface Block {
  doc: string;
  chapter: string;
  chapterTitle: string;
  sectionSeq: number;
  sectionNo: string;
  section: string;
  items: Q[];
}

function toBlocks(qs: Q[], doc: string): Block[] {
  const out: Block[] = [];
  let prevNumber: number | null = null;
  for (const q of qs) {
    const chapter = q.chapter ?? "";
    const sectionSeq = q.sectionSeq ?? -1;
    const n = Number.parseInt(String(q.number ?? ""), 10);
    // 上游小节标题漏读时，两个小节会并进同一个 sectionSeq 块。
    // 题号大幅回跳（≥5）是「新小节」的强结构信号；小回跳（错切碎片，如 6→3）不拆。
    const restarted =
      Number.isInteger(n) && prevNumber !== null && Math.abs(prevNumber - n) >= 5;
    const last = out[out.length - 1];
    if (last && last.chapter === chapter && last.sectionSeq === sectionSeq && !restarted) {
      last.items.push(q);
      prevNumber = Number.isInteger(n) ? n : null;
      continue;
    }
    out.push({
      doc,
      chapter,
      chapterTitle: q.chapterTitle ?? "",
      sectionSeq,
      sectionNo: q.sectionNo ?? "",
      section: q.section ?? "",
      items: [q],
    });
    prevNumber = Number.isInteger(n) ? n : null;
  }
  return out;
}

// ---------- T 行交叉核验（独立证据，提示项） ----------
//
// 题册每个块的**块头 T 行**（`必刷知识T1~2、4~5…` / `必刷方法T3` / `必刷考点T6、9、11`）
// 印的是「这个块里哪几道题属于必刷知识 / 方法 / 考点」；答案册每条答案也自带同样的标签
// （`5. AC 必刷考点·…`）。**两者分别印在两本书的不同位置** ⇒ 相互独立。
// 若配对错位（例如整块错开一位），标签一致率会立刻掉下来 —— 见下面的**对照组**。
//
// ⚠️ 没有对照组的「100% 一致」没有意义：标签分布本身不均匀（一个块里多数题同为「必刷知识」），
// 随机错位也能撞上不少。所以这里同时算「同块内答案错位一位」的一致率作为**判别力标定**。
// 只作**提示项**（不进退出码）：覆盖受限于「块头 T 行是否被上游读到」。

interface TLineData {
  /** pageIndex → (题号 → 标签集合) */
  byPage: Map<number, Map<string, string[]>>;
}

function loadTLineTags(doc: string): TLineData {
  const p = join("data", "out", doc, "stages.json");
  const byPage = new Map<number, Map<string, string[]>>();
  if (!existsSync(p)) return { byPage };
  const snap = JSON.parse(readFileSync(p, "utf8")) as {
    pages: { index: number; order: number[]; blocks: { i: number; kind?: string; text?: string }[] }[];
  };
  const RE = /必刷(知识|方法|考点)\s*T([\d、~～\-&\s]+)/g;
  for (const pg of snap.pages) {
    const byI = new Map(pg.blocks.map((b) => [b.i, b]));
    for (const k of pg.order) {
      const b = byI.get(k);
      if (!b || b.kind !== "text") continue;
      const t = (b.text ?? "").trim();
      if (!/必刷(知识|方法|考点)\s*T/.test(t)) continue;
      const map = byPage.get(pg.index) ?? new Map<string, string[]>();
      for (const m of t.matchAll(RE)) {
        const tag = m[1]!;
        for (const part of (m[2] ?? "").split(/[、&,，\s]+/)) {
          const r = /^(\d+)\s*[~～\-]\s*(\d+)$/.exec(part);
          if (r) {
            for (let i = Number(r[1]); i <= Number(r[2]); i++) {
              const kk = String(i);
              map.set(kk, [...(map.get(kk) ?? []), tag]);
            }
            continue;
          }
          const o = /^(\d+)$/.exec(part);
          if (o) map.set(o[1]!, [...(map.get(o[1]!) ?? []), tag]);
        }
      }
      byPage.set(pg.index, map);
    }
  }
  return { byPage };
}

/** 答案文本自带的标签：`5. AC 必刷考点·…` → "考点" */
const answerTagOf = (s: string): string => /必刷(知识|方法|考点|模型|真题)/.exec(s ?? "")?.[1] ?? "";

/** 读题册 `stages.json.reviews`（读不到/坏了按空处理：清单仍生成，只是质检项没有具体原因） */
function loadQuizReviewReasons(doc: string): ReviewNote[] {
  const p = join("data", "out", doc, "stages.json");
  if (!existsSync(p)) return [];
  try {
    const snap = JSON.parse(readFileSync(p, "utf8")) as { reviews?: ReviewNote[] };
    return Array.isArray(snap.reviews) ? snap.reviews : [];
  } catch {
    return [];
  }
}

// ---------- 主流程 ----------

/**
 * **题册侧显式章号**（`DECISIONS §81`）：有的题册 PDF 本身没有章标题
 * （`23必刷题 光学` 是夸克拍的 8 页手工节选，首块即「解答题」），引擎据此把 `chapter` 留空。
 * 章号参与配对键 ⇒ 这类册永远进不了任何章、一条都配不上。
 * 对策：**在绑定表里显式声明**，不信推断（§6-24 的结论就是「补章号必须显式绑定」）。
 * 只补空章号的题 —— 已经有章号的题一个都不动。
 */
const QUIZ_CHAPTER = argOf("quiz-chapter") ?? "";
const quiz = (() => {
  const rows = load(QUIZ_DOC);
  if (!QUIZ_CHAPTER) return rows;
  return rows.map((q) => (q.chapter ? q : { ...q, chapter: QUIZ_CHAPTER }));
})();
const ans = load(ANSWER_DOC);
const quizBlocks = toBlocks(quiz, QUIZ_DOC);
const pageOfQuiz = new Map(quiz.map((q) => [q.id, q.source?.pageIndex ?? -1]));
/** 题册题 id → 所在块序号（1 起；仅作配对键与 T 行核验） */
const blockOrdinal = new Map<string, number>();
quizBlocks.forEach((b, bi) => {
  for (const q of b.items) blockOrdinal.set(q.id, bi + 1);
});
const chapters = [...new Set(quiz.map((q) => q.chapter ?? ""))].sort();

interface Entry {
  chapter: string;
  chapterTitle: string;
  sectionNo: string;
  section: string;
  sectionSeq: number;
  /** 题册侧**块序号**（同 chapter+sectionSeq 连续题，1 起）—— 只作配对键与 T 行核验，不是对齐依据 */
  blockIndex: number;
  number: string;
  key: string;
  stem: string;
  options: { key: string; text: string }[];
  subQuestions: string[];
  answerKey: string;
  answerText: string;
  /** 答案侧的图片（来自**答案册**，路径要配 `data/out/<答案册>/images/` 拼） */
  answerImages: { path: string; bbox?: number[] }[];
  quizId: string;
  answerId: string;
}

const bank: Entry[] = [];
/**
 * 未配对记录：每一条都必须有分类原因（否则校验失败）。
 * 2026-12-15 起额外带 quizId/页码/题号 —— 供 viewer 的「无答案」人工审核入口一键定位，
 * 不再只躺在 Markdown 报告里（用户要求：难处理的边界情况自动进人工审核）。
 */
interface UnmatchedQuiz {
  at: string;
  reason: string;
  quizId: string;
  number: string;
  page: number;
  sectionSeq: number;
  /** 题干摘录：人工核查面板不额外 fetch 2MB questions.json */
  stem: string;
  /** 跨书籍跳转：答案册 docId + 目标页（1-based）+ 同题号候选条目 id+题号；无候选为 null */
  answerDoc: string;
  answerPage: number | null;
  answerId: string | null;
  answerNumber: string | null;
}
const unmatchedQuiz: UnmatchedQuiz[] = [];
const unmatchedAns: { at: string; reason: string }[] = [];

/**
 * 跨书籍人工核查的候选落点（不是配对结果）：同章 + 同节 + 同题号。
 * 找不到同节同题号时，落到**同节上一题**的答案页（人工翻页一页即可对照）；
 * 节内没有上一题（首题）或同节根本没有答案条目时才给 null，UI 显示「没有对应条目」。
 */
function crossBookCandidate(q: Q): { page: number | null; id: string | null; number: string | null } {
  const norm = (s?: string) =>
    String(s ?? "")
      .replace(/\s+/g, "") // 题册写「第 3 节」，答案册写「第3节」——先去空格再去前缀
      .replace(/^第\d+节/, "")
      .replace(/[·．()（）\-—:：、]/g, "");
  const sec = norm(q.section);
  const sameSec = (x: Q) => x.chapter === q.chapter && norm(x.section) === sec;
  const piOf = (x?: Q): number | null => {
    const pi = x?.source?.pageIndex;
    return typeof pi === "number" && pi >= 0 ? pi + 1 : null;
  };
  const exact = ans.find((x) => sameSec(x) && x.number === q.number);
  const page = piOf(exact);
  if (page !== null) return { page, id: exact!.id, number: String(exact!.number) };
  const n = Number.parseInt(String(q.number), 10);
  if (Number.isInteger(n)) {
    for (let k = n - 1; k >= 1; k--) {
      const prev = ans.find((x) => sameSec(x) && x.number === String(k));
      const pp = piOf(prev);
      if (pp !== null) return { page: pp, id: prev!.id, number: String(prev!.number) };
    }
  }
  // 节标题缺失（如题册碎片落在无小节头的残块里）时，退到「同章 + 同题号」；
  // 只作人工翻页的候选落点，不冒充配对（同题号可能已被相邻题用掉）。
  const sameChapter = ans.find((x) => x.chapter === q.chapter && x.number === q.number);
  return { page: piOf(sameChapter), id: sameChapter?.id ?? null, number: sameChapter ? String(sameChapter.number) : null };
}
const alignmentRows: string[] = [];
const orderViolations: string[] = [];
const pairOrder: { quizIdx: number; ansIdx: number; label: string }[] = [];

/**
 * 答案侧**顺序索引归一**（2026-12-15）。
 *
 * 原来直接拿 `questions.json` 的数组下标当「答案位置」做单调校验，但数组顺序
 * 在**同一页内**可能被上游提取颠倒 —— 实测 `2026《高考必刷题•》深度解析` p119：
 * #13 排在 #12 之前，于是保序校验报「#13 的答案位置 787 未超过上一对 788」，
 * 而两题内容配对其实完全正确。
 *
 * 修法：**只归一页内微序** —— 在同一 (chapter, sectionSeq) 内按 `(页码, 题号)` 定序；
 * 组与组的先后仍按它们在原数组里首次出现的次序。⇒ 宏序不变，全局「配对位置必须
 * 严格递增」的判据**不放宽**，只是把测量尺子从「数组下标」换成「版面的真实阅读顺序」。
 * 与 `scripts/lib/bank-align.ts#orderAnswerQuestions` 同口径（对齐输入也用它）。
 */
function normalizedAnsIndex(rows: Q[]): Map<string, number> {
  const idx = new Map<string, number>();
  orderAnswerQuestions(rows).forEach((q, i) => idx.set(q.id, i));
  return idx;
}

const ansIndex = normalizedAnsIndex(ans);
const quizIndex = new Map<string, number>();
quiz.forEach((q, i) => quizIndex.set(q.id, i));

const pushUnmatchedQuiz = (q: Q, reason: string): void => {
  const cand = crossBookCandidate(q);
  unmatchedQuiz.push({
    at: `${QUIZ_DOC} 章${q.chapter || "?"} 组${q.sectionSeq ?? -1} #${q.number}`,
    reason,
    quizId: q.id,
    number: String(q.number),
    page: q.source?.pageIndex ?? -1,
    sectionSeq: q.sectionSeq ?? -1,
    stem: String(q.stem ?? "").slice(0, 240),
    answerDoc: ANSWER_DOC,
    answerPage: cand.page,
    answerId: cand.id,
    answerNumber: cand.number,
  });
};

/** 唯一键去重计数（同块内同题号重复时加 `~2` 后缀，保证 key 唯一） */
const keyUse = new Map<string, number>();

// 答案侧按阅读顺序（组内修页内颠倒）输入对齐
const ansOrdered = orderAnswerQuestions(ans);

for (const ch of chapters) {
  const qs = quiz.filter((q) => (q.chapter ?? "") === ch);
  const as = ansOrdered.filter((a) => (a.chapter ?? "") === ch);
  if (!as.length) {
    for (const q of qs) pushUnmatchedQuiz(q, `答案册里没有章 ${ch || "?"}（章标题漏识别或答案册缺该章）`);
    alignmentRows.push(`| 章${ch || "?"} | ${qs.length} | 0 | 0 | ${qs.length}/0 | 答案册无该章，全部未配 |`);
    continue;
  }
  const r0 = alignQuestionSequence(qs, as);
  const qPos = new Map(qs.map((q, i) => [q.id, i]));
  const aPos = new Map(as.map((a, i) => [a.id, i]));
  const basePairs = r0.pairs.map((p) => ({ q: qPos.get(p.quiz.id) ?? -1, a: aPos.get(p.ans.id) ?? -1 }));
  const keepMonotonic = <T extends { quiz: { id: string }; ans: { id: string } }>(pairs: T[], anchors: { q: number; a: number }[]) => {
    const kept: T[] = [];
    const skipped: T[] = [];
    for (const p of pairs) {
      const qi = qPos.get(p.quiz.id) ?? -1;
      const ai = aPos.get(p.ans.id) ?? -1;
      let bad = qi < 0 || ai < 0;
      if (!bad) {
        for (const bp of anchors) {
          if (bp.q < qi && bp.a >= ai) { bad = true; break; }
          if (bp.q > qi && bp.a <= ai) { bad = true; break; }
        }
      }
      if (bad) skipped.push(p);
      else kept.push(p);
    }
    return { kept, skipped };
  };
  // 先做「同题号 + 节兼容」结构兜底，再做内容残余兜底：同题号优先，避免合并答案块被相邻题抢走
  const s1 = pairResidualByStructure(r0.skippedQuiz, r0.skippedAns);
  // 结构兜底自带「同号唯一 + 节兼容 + 内容达标」三重证据，不需要再用数组下标做单调校验
  // （答案侧同页题号复位会让数组顺序不等于阅读顺序，用下标会误杀 p8#5 ↔ 答案 p4#5）
  const keptS1 = { kept: s1.pairs, skipped: [] as typeof s1.pairs };
  const anchors1 = [...basePairs, ...keptS1.kept.map((p) => ({ q: qPos.get(p.quiz.id) ?? -1, a: aPos.get(p.ans.id) ?? -1 }))];
  const c1 = pairResidualByContent(s1.skippedQuiz, s1.skippedAns);
  const keptC1 = keepMonotonic(c1.pairs, anchors1);
  const r = {
    pairs: [...r0.pairs, ...keptS1.kept, ...keptC1.kept],
    skippedQuiz: [
      ...s1.skippedQuiz.filter((q) => !keptC1.kept.some((p) => p.quiz.id === q.id) && !keptC1.skipped.some((p) => p.quiz.id === q.id)),
      ...s1.skippedQuiz.filter((q) => keptC1.skipped.some((p) => p.quiz.id === q.id)),
    ],
    skippedAns: s1.skippedAns.filter((a) => !keptC1.kept.some((p) => p.ans.id === a.id)),
  };
  const ansNumbers = new Set(as.map((a) => String(a.number)));

  for (const { quiz: q, ans: a } of r.pairs) {
    const bi = blockOrdinal.get(q.id) ?? 0;
    const base = `${q.chapter ?? ""}|${bi}|${q.number}`;
    const used = keyUse.get(base) ?? 0;
    keyUse.set(base, used + 1);
    const key = used === 0 ? base : `${base}~${used + 1}`;
    pairOrder.push({
      quizIdx: quizIndex.get(q.id) ?? -1,
      ansIdx: ansIndex.get(a.id) ?? -1,
      label: `#${q.number}`,
    });
    bank.push({
      chapter: q.chapter ?? "",
      chapterTitle: q.chapterTitle ?? "",
      sectionNo: q.sectionNo ?? "",
      section: q.section ?? "",
      sectionSeq: q.sectionSeq ?? -1,
      blockIndex: bi,
      number: q.number,
      key,
      stem: q.stem,
      options: q.options ?? [],
      subQuestions: q.subQuestions ?? [],
      answerKey: answerKeyOf(a.stem),
      answerText: a.stem,
      answerImages: a.images ?? [],
      quizId: q.id,
      answerId: a.id,
    });
  }
  for (const q of r.skippedQuiz) {
    const reason = ansNumbers.has(String(q.number))
      ? "同章内同题号答案已配给相邻题（疑似题册一题被拆成多段/重复编号）"
      : "同章内按序对齐无对应答案（可能是答案册漏识别该题，或题册碎片）";
    pushUnmatchedQuiz(q, reason);
  }
  for (const a of r.skippedAns) {
    unmatchedAns.push({
      at: `${ANSWER_DOC} 章${ch} 组${a.sectionSeq ?? -1} #${a.number}`,
      reason: "同章内按序对齐无对应题（可能是题册漏识别该题，或答案册多出碎片/重复编号）",
    });
  }
  alignmentRows.push(
    `| 章${ch || "?"} | ${qs.length} | ${as.length} | **${r.pairs.length}** | ${r.skippedQuiz.length}/${r.skippedAns.length} | — |`,
  );
}

// 只出现在答案册的章（含无章号的卷首答案速查表）：逐条记录原因，不算违规
for (const ch of [...new Set(ans.map((a) => a.chapter ?? ""))]) {
  if (chapters.includes(ch)) continue;
  for (const a of ans.filter((x) => (x.chapter ?? "") === ch)) {
    unmatchedAns.push({
      at: `${ANSWER_DOC} 章${ch || "?"} 组${a.sectionSeq ?? -1} #${a.number}`,
      reason: `题册片段不含该章（${a.chapterTitle || ch || "无章号"}）`,
    });
  }
}

// ---------- 校验（本脚本的退出码） ----------

// 0) T 行交叉核验（独立证据，**提示项**，不进退出码；判据与对照见函数区注释）
const tline = loadTLineTags(QUIZ_DOC);
const firstPageOfBlock = new Map<number, number>();
for (const e of bank) {
  const p = pageOfQuiz.get(e.quizId) ?? -1;
  if (!firstPageOfBlock.has(e.blockIndex) || p < firstPageOfBlock.get(e.blockIndex)!) firstPageOfBlock.set(e.blockIndex, p);
}
const blockByFirstPage = new Map<number, number>();
for (const [bi, p] of [...firstPageOfBlock].sort((a, b) => a[0] - b[0])) {
  if (!blockByFirstPage.has(p)) blockByFirstPage.set(p, bi);
}
const tagsByBlock = new Map<number, Map<string, string[]>>();
for (const [p, map] of tline.byPage) {
  const bi = blockByFirstPage.get(p);
  if (bi !== undefined) tagsByBlock.set(bi, map);
}
let tTotal = 0;
let tAgree = 0;
let tSkipped = 0;
for (const e of bank) {
  const expect = tagsByBlock.get(e.blockIndex)?.get(e.number);
  const got = answerTagOf(e.answerText);
  if (!expect || !got) {
    tSkipped++;
    continue;
  }
  tTotal++;
  if (expect.includes(got)) tAgree++;
}
// 对照组：同块内答案错位一位（标定判别力；没有对照组的一致率没有意义）
const bankByBlock = new Map<number, Entry[]>();
for (const e of bank) bankByBlock.set(e.blockIndex, [...(bankByBlock.get(e.blockIndex) ?? []), e]);
let cTotal = 0;
let cAgree = 0;
for (const list of bankByBlock.values()) {
  const map = tagsByBlock.get(list[0]!.blockIndex);
  if (!map) continue;
  for (let i = 0; i < list.length; i++) {
    const expect = map.get(list[i]!.number);
    const got = answerTagOf(list[(i + 1) % list.length]!.answerText);
    if (!expect || !got) continue;
    cTotal++;
    if (expect.includes(got)) cAgree++;
  }
}
const pct = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(1)}%`;
const tlineLine =
  `T 行交叉核验（独立证据）：可核验 ${tTotal} 条（${tSkipped} 条块头 T 行未读到 ⇒ 无法核验），` +
  `一致 **${tAgree}（${pct(tAgree, tTotal)}）**；对照组（同块内答案错位一位）一致 ${cAgree}（${pct(cAgree, cTotal)}）`;

// 1) 保序：配对必须在两册上同时单调递增
pairOrder.sort((a, b) => a.quizIdx - b.quizIdx);
for (let i = 1; i < pairOrder.length; i++) {
  const p = pairOrder[i - 1]!;
  const c = pairOrder[i]!;
  if (c.ansIdx <= p.ansIdx) {
    orderViolations.push(`题册第 ${c.quizIdx} 题(${c.label}) 的答案位置 ${c.ansIdx} 未超过上一对 ${p.ansIdx}`);
  }
}

// 2) 守恒：题册 = 配对 + 有记录未配对；答案册（片段章内）同理
const ansInChapters = ans.filter((a) => chapters.includes(a.chapter ?? "")).length;
const unmatchedAnsInAligned = unmatchedAns.filter((x) => !x.reason.startsWith("题册片段不含该章")).length;
const conserved = bank.length + unmatchedQuiz.length === quiz.length && bank.length + unmatchedAnsInAligned === ansInChapters;

const dupKeys = bank.map((b) => b.key).filter((k, i, a) => a.indexOf(k) !== i);

// 3) 图片守恒（2026-10-15，用户当场指出「答案有图，面板里没有」）：
//    配对条目**一张图都不许丢**。判据取被检对象之外的独立来源——直接拿引擎 questions.json
//    的 `images` 数量与 bank 条目比，不看 bank 自己算的数（同源就抓不到自己的漏）。
const ansById = new Map(ans.map((a) => [a.id, a]));
const lostImages = bank.filter(
  (e) => (ansById.get(e.answerId)?.images?.length ?? 0) !== e.answerImages.length,
);
const imgOnQuizSide = bank.filter((e) => e.answerImages.length > 0).length;
const imgInSource = bank.filter((e) => (ansById.get(e.answerId)?.images?.length ?? 0) > 0).length;

const violations: string[] = [
  ...orderViolations.map((s) => `保序失败：${s}`),
  ...(conserved
    ? []
    : [
        `守恒失败：题册 ${quiz.length} ≠ 配对 ${bank.length} + 未配对 ${unmatchedQuiz.length}；` +
          `或答案册（片段章内 ${ansInChapters}）≠ 配对 ${bank.length} + 未配对 ${unmatchedAnsInAligned}`,
      ]),
  ...(dupKeys.length ? [`唯一键重复 ${dupKeys.length} 个：${[...new Set(dupKeys)].slice(0, 5).join(", ")}`] : []),
  ...(lostImages.length
    ? [
        `图片丢失 ${lostImages.length} 条：答案册原题有图，bank 条目却没带上` +
          `（例：${lostImages.slice(0, 3).map((e) => e.key).join(", ")}）`,
      ]
    : []),
];

const outDir = join("data", "out", "bank");
mkdirSync(outDir, { recursive: true });
mkdirSync(join(OUT_JSON, ".."), { recursive: true });
writeFileSync(OUT_JSON, JSON.stringify(bank, null, 1));

const report = [
  "# 题目—答案仓库构建报告",
  "",
  `- 题册：${quiz.length} 题（${quizBlocks.length} 块）；答案册：${ans.length} 条`,
  `- **配对成功：${bank.length} 条**；题册未配对 ${unmatchedQuiz.length} 题；答案册未配对 ${unmatchedAns.length} 条`,
  "- 对齐方法：**同章内题级单调动态规划**（按两册题序对齐；题号一致 +2、节标题一致 +2/包含 +1；",
  "  内容二元组重合 ×1 只作平局破平；匹配 −4.5、跳过一条 −2.0 ⇒ 零证据残余必跳过不硬配）；答案侧先归一组内页内微序",
  "- 配对键：`(chapter, blockIndex, number)` —— blockIndex 是**题册侧块序号**（只作键与 T 行核验，不是对齐依据）",
  `- 唯一性：重复键 ${dupKeys.length} 个`,
  "",
  "## 章级对齐表（证据）",
  "",
  "| 章 | 题册题数 | 答案册条数 | 配对 | 未配（题/答） | 备注 |",
  "|---|---:|---:|---:|---:|---|",
  ...alignmentRows,
  "",
  "## 题册里没配上答案的题（每条都带原因）",
  "",
  ...(unmatchedQuiz.length ? unmatchedQuiz.map((x) => `- ${x.at} —— ${x.reason}`) : ["（无）"]),
  "",
  "## 答案册里没被配走的条目（每条都带原因）",
  "",
  ...(unmatchedAns.length ? unmatchedAns.map((x) => `- ${x.at} —— ${x.reason}`) : ["（无）"]),
  "",
  "## 校验结果",
  "",
  ...(violations.length ? violations.map((s) => `- ✗ ${s}`) : ["- ✅ 保序 + 守恒 + 唯一键 全部通过"]),
  "",
  "## 配对正确性的独立证据（提示项，不进退出码）",
  "",
  `- ${tlineLine}`,
  "- 为什么这条有意义：题册的块头 T 行与答案册的答案标签**分别印在两本书上**，相互独立；",
  "  配对一旦错位，一致率会掉向对照组水平。对照组本身说明「标签分布不均匀」⇒ 不看对照组的一致率不可信。",
  `- 覆盖缺口：只有块头 T 行被上游读到、且答案带标签的条目可核验（本次 ${tTotal} 条）。`,
  "",
].join("\n");
// 默认路径写 bank/report.md；`--out` 指定时写同名 .report.md（多册合并时互不覆盖）
writeFileSync(
  OUT_JSON === join(outDir, "bank.json") ? join(outDir, "report.md") : OUT_JSON.replace(/\.json$/, ".report.md"),
  report,
);

// 人工审核清单（机器可读）：viewer 的「无答案」按钮直接读它，逐条定位 + 显示原因。
// 除未配对外，还收集 `status=needs_review` 的质检待复核题（同一份清单、`kind` 区分）——
// 原因集中取两处落盘产物，不在这里重新判质；与 report.md 的未配对计数同源。
const review = buildReviewQueue({
  unmatchedQuiz,
  quiz,
  pairs: bank.map((e) => ({ quizId: e.quizId, answerId: e.answerId })),
  answers: ans,
  reviews: loadQuizReviewReasons(QUIZ_DOC),
  answerDoc: ANSWER_DOC,
  fallbackCandidate: (q) => crossBookCandidate(q as Q),
});
const unpairedPath = OUT_JSON.replace(/\.json$/, ".unpaired.json");
writeFileSync(
  unpairedPath,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      quiz: QUIZ_DOC,
      answer: ANSWER_DOC,
      total: quiz.length,
      matched: bank.length,
      counts: { ...review.counts, unmatchedAns: unmatchedAns.length },
      unmatched: review.items.map((x) => ({
        quizId: x.quizId,
        number: x.number,
        page: x.page,
        sectionSeq: x.sectionSeq,
        reason: x.reason,
        stem: x.stem,
        answerDoc: x.answerDoc,
        answerPage: x.answerPage,
        answerId: x.answerId,
        answerNumber: x.answerNumber,
        kind: x.kind,
      })),
      unmatchedAns: unmatchedAns.map((x) => ({ at: x.at, reason: x.reason })),
    },
    null,
    1,
  ),
);

console.log(`题册 ${quiz.length} 题 / 答案册 ${ans.length} 条`);
console.log(`配对成功 ${bank.length} 条；未配对：题册 ${unmatchedQuiz.length} 题 / 答案册 ${unmatchedAns.length} 条`);
console.log(`  ${tlineLine}`);
for (const s of violations) console.log(`  ✗ ${s}`);
if (violations.length) {
  console.log("  ⇒ 校验失败（报告已落盘，供人工核对）");
  process.exit(1);
}
console.log(`  答案侧图片：源里有图 ${imgInSource} 条 ⇒ bank 带图 ${imgOnQuizSide} 条（逐条数量相等才算过）`);
console.log("  ✅ 保序 + 守恒 + 唯一键 + 图片守恒 全部通过");
console.log(`落盘 ${OUT_JSON} 与同名 .report.md / .unpaired.json`);
