// 受控差异（2026-12-22）：同步主仓 `src/rule-engine.ts` 的章时间线修正 —— ① OCR 拆块章标题
// （「第一」+「章」+「题名」）在页顶按 x 拼回再匹配；② 处理块时用 (页,y) 章时间线校正，
// 防止目录页最后一章带进正文页。原因：profile 闭包默认不与主仓共享引擎，但教材基础练
// p9 章标题拆块导致 chapter 为空、配对 80 条失配，主仓修了 profile 必须同口径。
/**
 * rule-engine.ts —— 组合决策层（正式接口的默认实现）
 *
 * 双层规则的粘合点：版面层给出阅读顺序，语言层给出模式标签，
 * 这里用有限状态机做切割裁决，并产出置信度与 needs_review 标记——
 * 规则允许失败，但不允许静默失败：所有低置信度节点都进 ReviewNote。
 *
 * 演进点：后续 LLM 切分器替换的是「读模式」的方式，本状态机的
 * 结构决策（题/选项/答案区归属）语义保持不变。
 */
import { layoutPage } from "./layout.js";
import {
  bandOrdinal,
  hasTextbookSource,
  isBandSubheading,
  isPageFurniture,
  isPageNoiseLine,
  TOC_PAGE_ANCHOR,
  looksLikeAnswerEntry,
  matchAnswerEntry,
  matchBoxListItem,
  matchFirstLine,
  matchGluedQuestionNumber,
  matchLabelFragmentQuestionLine,
  matchStrongQuestionNumber,
  matchUnnumberedQuestionLine,
  isNumberingRestartHeader,
  nextKey,
  splitConjoinedOptions,
  startsWithQuestionNumber,
  stripOptionPrefix,
  stripQuestionPrefix,
} from "./patterns.js";
import type {
  Band,
  BBox,
  ImageRef,
  IndexedBlock,
  Option,
  ParsedBlock,
  ParsedDocument,
  Question,
  ReviewNote,
  SegmentationResult,
} from "./types.js";

/** 置信度低于该值视为 needs_review（校准点：跑真实样卷后可调） */
export const REVIEW_THRESHOLD = 0.75;

/** 选择题默认 4 个选项；多选题后续扩展 */
const EXPECTED_OPTION_COUNT = 4;

/**
 * 方框内编号列表状态的**存活上限**（块数）。见 Ctx.boxList。
 * 实测该方框内条目间的最大间隔为 5 个块（含跨页与三幅插图），取 12 留 2.4 倍余量。
 */
const BOX_LIST_MAX_IDLE = 12;

interface Draft {
  seq: number;
  number: string;
  chapter: string;
  chapterTitle: string;
  sectionNo: string;
  section: string;
  /** 本节内的小问标记（只记录，不切题） */
  subQuestions: string[];
  /** **编号组序号**（全局单调）：同一节内题号重启即新组，见 Ctx.openDraft */
  sectionSeq: number;
  stemParts: string[];
  options: Option[];
  /** 是否见过选项块（区分「无选项题」与「选项收集失败」） */
  optEvidence: boolean;
  /** 选项键前向断裂（期待 A/B 却先出现 C/D）：组不完整，多半是上游漏检 */
  optGap: boolean;
  images: ImageRef[];
  /** 本题目区域内出现的表格（`kind:"table"` 块归属而来，DECISIONS §76） */
  tables: { html: string; bbox: BBox; pageIndex: number }[];
  blockIndexes: number[];
  pageIndex: number;
  firstLineOfQuestion: string;
}

/**
 * **教材知识萃取参考区**（B-50，2026-11-20）：按 `(页, y)` 时间线预先划出的区间。
 *
 * 为什么不能只靠块流状态 `extractBand`：切源（MinerU→OXR）后行级框在栏间略有重叠，
 * `estimateGutter` 可能估不出栏间 ⇒ 阅读顺序退化为「左栏整列在前、右栏整列在后」，
 * 跨栏栏目头被分给右栏、**排到左栏正文之后**；等块流走到它时，参考框内的
 * 编号散文（`1. 提出了惯性的概念…`）早已被切成空题（实测《运动和力》p1、
 * 《机械能守恒》p7）。标题一定在内容上方 ⇒ 按 y 传播与分栏无关，
 * 与 `buildHeadingTimeline` 同思路。
 */
interface ExtractRegion {
  startPage: number;
  startY: number;
  endPage: number;
  endY: number;
}

/**
 * 从骨架预扫「教材知识萃取」板块区间：板块头本身是其起点，
 * 之后**任意**章/节/板块头或答案区标题都是它的终点（与块流语义一致）。
 * 跨页延续（参考框翻到下一页而没有重复栏目头）由区间自然覆盖。
 */
function buildExtractRegions(doc: ParsedDocument): ExtractRegion[] {
  const events: { page: number; y: number; kind: string; band: boolean; text: string }[] = [];
  for (const page of doc.pages) {
    for (const b of page.blocks) {
      if (b.kind !== "text") continue;
      const m = matchFirstLine(b.firstLine);
      if (!m.ok) continue;
      if (m.kind === "chapter" || m.kind === "section" || m.kind === "answer_zone") {
        events.push({ page: page.index, y: b.bbox[1], kind: m.kind, band: Boolean(m.band), text: b.text });
      }
    }
  }
  events.sort((a, b) => a.page - b.page || a.y - b.y);
  const regions: ExtractRegion[] = [];
  let open: { page: number; y: number } | null = null;
  const close = (endPage: number, endY: number): void => {
    if (!open) return;
    regions.push({ startPage: open.page, startY: open.y, endPage, endY });
    open = null;
  };
  for (const ev of events) {
    if (open && (ev.page > open.page || ev.y > open.y)) close(ev.page, ev.y);
    if (ev.kind === "section" && ev.band && /^\s*教材知识萃取/.test(ev.text)) {
      open = { page: ev.page, y: ev.y };
    }
  }
  if (open) close(doc.pages.length, 0);
  return regions;
}

interface AnswerDraft {
  number: string;
  text: string;
  /** 答案条目所属节号（同号跨节时用于对号入座） */
  sectionNo: string;
}

export function segmentWithRules(doc: ParsedDocument): SegmentationResult {
  const ctx = new Ctx(doc);

  // 逐页布局并按阅读顺序展平为全局块流（序号跨页连续）
  // ⚠️ 先**全量**登记 `entries` 再处理：B-56 的「无题号真题块」要看后方题号块反推，
  // 边处理边登记会看不到尚未处理的块（实测 next 恒为 null）。
  let globalIndex = 0;
  const laidOut: { page: (typeof doc.pages)[number]; layout: ReturnType<typeof layoutPage> }[] = [];
  for (const page of doc.pages.slice().sort((a, b) => a.index - b.index)) {
    const layout = layoutPage(page);
    ctx.stats.columnsPerPage.push(layout.columns);
    for (const entry of layout.ordered) {
      entry.index = globalIndex++;
      ctx.registerEntry(entry.index, entry);
    }
    laidOut.push({ page, layout });
  }
  for (const { page, layout } of laidOut) {
    ctx.pageHeight = page.height;
    ctx.settleAtPageBoundary();
    for (const entry of layout.ordered) ctx.process(entry);
  }
  ctx.finish();

  const questions = ctx.questions.map((d) => buildQuestion(d, ctx));
  ctx.questionMap = new Map();
  for (const q of questions) {
    ctx.questionMap.set(q.number, [...(ctx.questionMap.get(q.number) ?? []), q]);
  }
  mergeAnswers(ctx);
  flagDuplicateNumbers(ctx);
  flagSectionContinuity(ctx, questions);
  return ctx.result(questions);
}

/** 状态机上下文 */
class Ctx {
  doc: ParsedDocument;
  /** 当前处理页的页高（页顶带判定用） */
  pageHeight = 2339;
  questions: Draft[] = [];
  answers: AnswerDraft[] = [];
  reviews: ReviewNote[] = [];
  /** 题号 → Question（答案对号与去重用） */
  questionMap = new Map<string, Question[]>();
  stats = {
    totalBlocks: 0,
    questions: 0,
    optionGroups: 0,
    imagesAttached: 0,
    answersMatched: 0,
    reviewCount: 0,
    /** 独立公式块数（公式召回率的分母，配合人工抽检核分子） */
    formulaBlocks: 0,
    /** 行内公式对数（$...$ 出现对数，同样纳入抽检分母） */
    inlineFormulas: 0,
    /** 按「题号黏正文」规则切出的题数（DECISIONS §77；0 表示本册没有这种形态） */
    gluedQuestions: 0,
    /** 按「无题号真题块」恢复的题数（B-56；0 表示本册没有这种形态） */
    unnumberedQuestions: 0,
    columnsPerPage: [] as number[],
  };
  /** 全局块流（序号 → 块），供「无题号真题块」向后反推题号（B-56） */
  private entries = new Map<number, IndexedBlock>();

  /** 预登记全局块（`segmentWithRules` 在处理前全量登记，反推才看得到后方的块） */
  registerEntry(index: number, entry: IndexedBlock): void {
    this.entries.set(index, entry);
  }

  /** 当前块之后第一个文本块的首行（供数字答案新组首题的「次行【解析】」结构信号看） */
  private nextTextFirstLine(fromIndex: number): string | null {
    for (let i = fromIndex + 1; i < this.entries.size; i++) {
      const e = this.entries.get(i);
      if (!e || e.block.kind !== "text") continue;
      return e.block.firstLine ?? "";
    }
    return null;
  }

  /** 当前块之后第一个强信号题号（供新组首题的「后方紧跟 2」结构信号看）；遇重启头即停（判据见 inferQuestionNumber） */
  private followingStrongQuestionNumber(fromIndex: number): number | null {
    for (let i = fromIndex + 1; i < this.entries.size; i++) {
      const e = this.entries.get(i);
      if (!e || e.block.kind !== "text") continue;
      const fl = (e.block.firstLine ?? "").trimStart();
      if (isNumberingRestartHeader(fl)) return null;
      const strong = matchStrongQuestionNumber(fl);
      if (strong !== null) return strong;
    }
    return null;
  }

  private mode: "questions" | "answers" = "questions";
  private current: Draft | null = null;
  private pendingOptions: Option[] = [];
  private expectOptionKey = "A";
  /**
   * **编号组序号**（全局单调）。为什么需要它：
   * 教辅里「节内题号从 1 重新开始」**不止发生在节边界** —— 实测题册第 5 节里
   * 还并进了「专题」「全章综合测试」「真题自测」三个块，各自也从 1 开始；
   * 答案册第 5 节同样并进 3 组。只靠节号做键，同一节里会出现多个 `1`，唯一键失效。
   * ⇒ 题号**回到 1** 就开新组（确定性信号，不依赖标题是否被 OCR 到）。
   */
  private sectionSeq = 0;
  /** 当前编号组里是否已收过题（用于「题号回到 1 ⇒ 新组」的判定） */
  private groupHasQuestions = false;
  /**
   * **方框内编号列表**状态（见 patterns.ts 的 BOX_LIST_BULLET）。
   * `anchor` = 列表起始编号（`▶N.` 的 N，诊断文案用）；`last` = 最近一条方框条目的编号；
   * `idle` = 距上次方框条目的块数（防状态滞留）。
   * 只在「见过 `▶N.` 锚点」时建立，且只吞**序号恰好 +1** 的行 —— 判据最严，
   * 无编号方框完全不受影响。
   */
  private boxList: { anchor: number; last: number; idle: number } | null = null;
  private chapter = "";
  private chapterTitle = "";
  private sectionNo = "";
  private section = "";
  /** 教材知识萃取参考区：区内「1./2./3.」是表格/参考内容，不是题目（2026-10-29 新书实测）。
   *  ⚠️ 只表示「块流已走过栏目头」；判定优先用 `extractRegions`（与分栏/阅读顺序无关）。 */
  private extractBand = false;
  /** 按 (页, y) 预先划好的教材知识萃取区间（B-50；见 buildExtractRegions） */
  private extractRegions: ExtractRegion[] = [];
  /**
   * 当前所处的**教辅栏目板块**标题（`教材实验 10 …` / `教材素材变式 …` / `教材知识 N …`）；
   * 空串 = 不在板块内。用于抑制板块内的知识编号被当成题号（`DECISIONS §78`）。
   * 遇到章/节标题或卷尾即清空。
   */
  private bandTitle = "";
  /** 教辅栏目板块条目（`DECISIONS §78`）；由 `buildBands()` 在收尾时统一生成 */
  private bands: Band[] = [];
  /** 板块边界标记（按全局块序）：`band` 开板块、`end` 关板块 */
  private bandMarks: { index: number; type: "band" | "end"; title?: string }[] = [];
  /** 全局块索引 → (页, 页内下标, 文本)，供板块条目按页归组 */
  private blockSlots = new Map<number, { page: number; within: number; text: string }>();
  /** 每页已处理块数（算页内下标用） */
  private pageSeen = new Map<number, number>();
  /** 目录页集合（B-62 页级抑制）：constructor 预扫描 CONTENTS/目录锚。 */
  private frontMatterPages = new Set<number>();

  /**
   * 板块头**待开题**（`DECISIONS §79`）：`教材实验 10 …` 这类栏目，整块可能本身就是一道大题
   * （题号印在栏目名里），也可能栏目内还有自己的 `1. 2.` 编号。
   *
   * 为什么延迟开题、而不是见到栏目头就开：机械能守恒 p13 的「教材实验7」下面紧跟真题
   * `1小天同学用如图1所示的实验装置进行实验。`（`§77` 切出来的）。若栏目头先开一道「第 7 题」，
   * 就会多出一道空题、题号序列变成 7 → 1（同组不连续，N4 报红）。
   * ⇒ 收集到第一个**真实题号**时放弃开题；整块都没有题号时，才用栏目序号开题。
   */
  private pendingBand: {
    title: string;
    ordinal: string | null;
    entry: IndexedBlock;
    blockIndexes: number[];
    texts: string[];
  } | null = null;
  /** 章/节标题时间线（按 (页, y) 排序）—— 见 buildHeadingTimeline */
  private headings: {
    page: number;
    y: number;
    chapter?: string;
    chapterTitle?: string;
    sectionNo?: string;
    section?: string;
  }[] = [];
  private seq = 0;
  private answerEntry: AnswerDraft | null = null;

  constructor(doc: ParsedDocument) {
    this.doc = doc;
    this.buildHeadingTimeline();
    this.extractRegions = buildExtractRegions(doc);
    // **目录页预扫描**（B-62，2026-11-22）：页内含 CONTENTS/目录标题锚 ⇒ 目录页，
    // takeBlock 对这些页整页抑制开题。全库实测该锚仅书A p1-p4、其余 36 册 0 命中。
    for (const page of doc.pages) {
      for (const b of page.blocks) {
        if (b.kind === "text" && TOC_PAGE_ANCHOR.test(b.text.trim())) {
          this.frontMatterPages.add(page.index);
          break;
        }
      }
    }
  }

  /** 该 (页, y) 是否落在某个「教材知识萃取」参考区内（B-50） */
  private inExtractRegion(page: number, y: number): boolean {
    for (const r of this.extractRegions) {
      const afterStart = page > r.startPage || (page === r.startPage && y >= r.startY);
      const beforeEnd = page < r.endPage || (page === r.endPage && y < r.endY);
      if (afterStart && beforeEnd) return true;
    }
    return false;
  }

  /**
   * 预扫描全部块，抽出章/节标题，按 **(页, y)** 排序。
   *
   * ⚠️ 为什么不用「阅读顺序」：实测题册 p1 的 `第二章 相互作用` 与题目**不在同一栏**，
   * 按阅读顺序它被排到了题目之后 ⇒ 前 4 道题拿不到章上下文（`chapter` 为空）。
   * 标题永远在页面顶部、内容在其下方 ⇒ 按 (页, y) 传播是**确定且与分栏无关**的。
   */
  private buildHeadingTimeline(): void {
    for (const page of this.doc.pages) {
      let pageChapter = false;
      for (const b of page.blocks) {
        if (b.kind !== "text") continue;
        const m = matchFirstLine(b.firstLine);
        if (m.kind === "chapter") {
          pageChapter = true;
          this.headings.push({ page: page.index, y: b.bbox[1], chapter: m.captured, chapterTitle: m.title ?? "" });
        } else if (m.kind === "section") {
          this.headings.push({
            page: page.index,
            y: b.bbox[1],
            sectionNo: m.captured || (m.indexNumeral ?? ""),
            section: b.text.trim(),
          });
        }
      }
      // 章标题被 OCR 拆成同一行的多个短块（如「第一」+「章」+「质点的直线运动」）时，
      // 单块都不匹配 CHAPTER_HEAD ⇒ 把页顶同带短块按 x 排序拼回再试一次。
      if (!pageChapter) {
        const texts: Array<{ bbox: [number, number, number, number]; text: string }> = [];
        for (const b of page.blocks) if (b.kind === "text") texts.push({ bbox: [b.bbox[0] ?? 0, b.bbox[1] ?? 0, b.bbox[2] ?? 0, b.bbox[3] ?? 0], text: b.text });
        if (texts.length) {
          const topY = Math.min(...texts.map((b) => b.bbox[1]));
          const band = texts
            .filter((b) => b.bbox[1] <= topY + 24 && b.text.trim().length > 0 && b.text.trim().length <= 16)
            .sort((a, b) => a.bbox[0] - b.bbox[0] || a.bbox[1] - b.bbox[1]);
          if (band.length >= 2) {
            const joined = band.map((b) => b.text.trim()).join("");
            const m = matchFirstLine(joined.slice(0, 40));
            if (m.kind === "chapter") {
              this.headings.push({ page: page.index, y: topY, chapter: m.captured, chapterTitle: m.title ?? "" });
            }
          }
        }
      }
    }
    this.headings.sort((a, b) => a.page - b.page || a.y - b.y);
  }

  /** (page, y) 处生效的章/节上下文（章标题会清空节上下文） */
  private contextAt(page: number, y: number): { chapter: string; chapterTitle: string; sectionNo: string; section: string } {
    let chapter = "";
    let chapterTitle = "";
    let sectionNo = "";
    let section = "";
    for (const h of this.headings) {
      if (h.page > page || (h.page === page && h.y > y)) break;
      if (h.chapter !== undefined) {
        chapter = h.chapter;
        chapterTitle = h.chapterTitle ?? "";
        sectionNo = "";
        section = "";
      } else {
        sectionNo = h.sectionNo ?? "";
        section = h.section ?? "";
      }
    }
    return { chapter, chapterTitle, sectionNo, section };
  }

  /**
   * 该块是不是「无题号真题开头」：行首出处标注，或标签折行残片（B-56 / B-50③）。
   * `prevFl` 用于排除「正常折行」的残片（其前半段是题号块，残片只是续行）。
   */
  private isUnnumberedOpening(fl: string, prevFl: string | null): boolean {
    return matchUnnumberedQuestionLine(fl) || matchLabelFragmentQuestionLine(fl, prevFl);
  }

  /**
   * 向后反推**本块应得的题号**，供「无题号真题块」恢复（B-56 / B-50③）。
   *
   * 为什么向后而不是向前：号数在节内连续，但**跨页/跨栏时 `current` 可能已被
   * 页界结算清空**（`settleAtPageBoundary`），向前会退化成 1；而「下一题号」是
   * 已印在卷面上的确定信号，与阅读顺序无关。
   *
   * 号数 = `下一个强信号题号 − 1 − 其后连续的无题号真题块数`：
   * 一列无题号块（实测《运动和力》p8：#1、#2 都丢了，下一题是 #3）要按
   * `N−k … N−1` 降序分，不能一律 `N−1`（否则两块都叫 #2）。
   *
   * 判据最严（AND）：只认**强信号**题号（`N.` / `N[` / `N`+年份…），
   * 弱信号（`1 被踢出后…`）不算；遇到**题号重启头**（章/节/栏目）即停 ⇒ 返回 null，
   * 调用方退回原行为，不猜、不造假题。
   */
  private inferQuestionNumber(fromIndex: number): number | null {
    let runAfter = 0;
    for (let i = fromIndex + 1; i < this.entries.size; i++) {
      const e = this.entries.get(i);
      if (!e || e.block.kind !== "text") continue;
      const fl = (e.block.firstLine ?? "").trimStart();
      if (isNumberingRestartHeader(fl)) return null;
      const strong = matchStrongQuestionNumber(fl);
      if (strong !== null) {
        const num = strong - runAfter - 1;
        return num > 0 ? num : null;
      }
      const prev = this.entries.get(i - 1);
      const prevFl = prev && prev.block.kind === "text" ? (prev.block.firstLine ?? "").trimStart() : null;
      if (this.isUnnumberedOpening(fl, prevFl)) runAfter++;
    }
    return null;
  }

  process(entry: IndexedBlock): void {
    this.stats.totalBlocks++;
    const { block, index: blockIndex } = entry;
    // 章上下文以 (页, y) 时间线为准校正：章标题被 OCR 拆块/目录页提前出现章标题时，
    // 纯阅读顺序会把上一章状态带进正文页（实测教材 p9 沿用了目录最后一章「原子物理」）。
    const spatial = this.contextAt(entry.pageIndex, block.bbox[1]);
    if (spatial.chapter) {
      this.chapter = spatial.chapter;
      this.chapterTitle = spatial.chapterTitle;
    }

    if (this.mode === "answers") {
      this.processAnswerBlock(block, blockIndex);
      return;
    }

    // **板块归组记账**（`DECISIONS §78`）：只记录 (页, 页内下标, 文本)，不改任何切题判定。
    // 页内下标按「本页已处理块数」递增 —— 与 `stages.json` 的 `pages[].blocks` 同序
    // （两者都走 `layoutPage()` 的阅读顺序）。答案区块不记账：板块不会跨进答案区。
    const withinPage = this.pageSeen.get(entry.pageIndex) ?? 0;
    this.pageSeen.set(entry.pageIndex, withinPage + 1);
    this.blockSlots.set(blockIndex, {
      page: entry.pageIndex,
      within: withinPage,
      text: block.kind === "text" || block.kind === "table" ? block.text : "",
    });

    // **目录页整页抑制**（B-62，2026-11-22）：页内含 CONTENTS/目录标题锚 ⇒ 目录页，
    // 整页不开题、不并入题干（全库实测：CONTENTS 锚仅书A p1-p4，正文页 0 命中 ⇒ 零误伤）。
    // 块已记账进 blockSlots（stages 展示可见，不静默）；image/table 同样跳过（目录页无题）。
    if (this.frontMatterPages.has(entry.pageIndex)) return;
    // 待开题的板块头：把它之后的块先攒起来（开题时一次性归给题目；放弃开题时块仍在快照里）
    if (this.pendingBand) {
      this.pendingBand.blockIndexes.push(blockIndex);
      if (block.kind === "text") this.pendingBand.texts.push(block.text);
    }

    /**
     * **表格块**（`DECISIONS §76`）：只归属当前题，**不参与任何题号/选项判定**。
     * 为什么必须在这里提前 return：表格块有 `firstLine`，若落到下面的 `matchFirstLine`
     * 就会被当正文甚至切出新题 —— 切题结果必须与改动前逐字节一致，这是本特性的硬约束。
     * 归属不到题时**不静默**：记 ReviewNote（实验题黏连题号导致整页 0 题时会出现，
     * 见 HANDOFF §6-26）。
     */
    if (block.kind === "table") {
      const html = block.html ?? "";
      if (!this.current) {
        this.review(blockIndex, "悬空表格：归属不到任何题目（本页无进行中的题）", null);
        return;
      }
      this.current.tables.push({ html, bbox: block.bbox, pageIndex: this.current.pageIndex });
      this.current.blockIndexes = [...this.current.blockIndexes, blockIndex];
      return;
    }

    // 页内噪声块：答案标记（如 `[答案 P014]`）与被拆出的孤立括号 `()`。
    // 它们不是正文，但可能出现在页面中部（顶部家具守卫管不到），会粘进题干/选项。
    // 只跳过**整块恰好是**这些形态的块，不做子串删除，避免误伤正文。
    if (block.kind === "text" && isPageNoiseLine(block.text)) return;

    // 方框列表状态防滞留：距上次方框条目超过 BOX_LIST_MAX_IDLE 个块即失效。
    // 为什么需要：状态要跨页存活（实测该方框从 p15 底跨到 p16 顶），所以不能用页界清；
    // 上限取「实测最大间隔 5 个块」的 2.4 倍，既容得下真实间隔，又不会长期滞留。
    if (this.boxList && ++this.boxList.idle > BOX_LIST_MAX_IDLE) this.boxList = null;

    // 页面家具跳过：页顶带的页眉装饰行（计划用时/必刷知识/单字"刷"logo）。
    // MinerU 对它们的去留不稳定，留在正文时会被上一页跨页未关的题吞进
    // 题干/选项（2026-10-07 p4 假第5题实证）——不归属任何题，也不进题干。
    // ⚠️ **题号优先**：页眉家具守卫不得吃掉题号行。
    // 实测（2026-10-12）：答案册题号行天然带「必刷知识/方法/考点」标签
    // （`7. CD 必刷知识·摩擦力`），同时命中「页顶带」与家具模式 ⇒ 整块被丢，
    // **连题号一起扔掉**（162 个题号里漏了 16 个）。题号是显式结构信号，优先级更高。
    if (
      block.kind === "text" &&
      block.bbox[3] <= this.pageHeight * 0.2 &&
      isPageFurniture(block.text) &&
      !startsWithQuestionNumber(block.firstLine)
    ) {
      return;
    }

    if (block.kind === "image") {
      this.attachImage(block, blockIndex);
      return;
    }
    if (block.kind === "formula") {
      this.stats.formulaBlocks++;
      this.appendToCurrent(`\n$$${block.latex}$$\n`, blockIndex, /*countInline=*/ false);
      return;
    }

    /**
     * 期望题号（供「徽标题号」弱信号守卫用，`DECISIONS §97`）：
     * 有当前题 ⇒ 上一题 + 1；无当前题（首题 / 刚过年节标题）⇒ null（不施加守卫）。
     * 注意与下方「黏连通道」的期望值**不同**：那里无当前题时取 `1`（节内题号重启），
     * 属于"主动认题"；这里取 null 属于"不拦"，两者语义不同，故不合并。
     */
    const expectedNext =
      this.current && /^\d{1,2}$/.test(this.current.number)
        ? Number(this.current.number) + 1
        : null;
    const m = matchFirstLine(block.firstLine, expectedNext, {
      nextLine: this.nextTextFirstLine(blockIndex),
      followingStrongNumber: this.followingStrongQuestionNumber(blockIndex),
    });

    /**
     * **题号黏正文**（`DECISIONS §77`）：`2为了减少阻力…` —— 数字紧跟汉字，无分隔符。
     * 只在「形状完全没匹配上 + 序号恰好接上一题」时才认，判据见
     * `patterns.ts` 的 `matchGluedQuestionNumber`。
     * 为什么要在这里补：实验题整类切不出来（含实验标记 8 页里 5 页 0 题），
     * 而实验题的题号常常就长这样。
     */
    // 萃取区内默认关掉黏连通道（知识条目 `1小天同学…` 会被误认）；
    // 但**带教材出处标注的块是真题**，与 `§84` 同一口径放行 ——
    // 实测《机械能守恒》p7 #3「3人教版必修二P82图8.2-6拓展变式…撑杆跳高」：
    // 判据本身认得出（exp=3 → 3），却因这道门禁整题丢失（`§99` 审计 X2）。
    // 判据用「出现教材版本词」而不是 `hasTextbookSource`（后者要求 `[人教…版`，带方括号）：
    // 本例原文是 `3人教版必修二P82图8.2-6…`，无方括号，用严格版会继续漏掉。
    const bandBlocksGlued =
      (this.extractBand || this.inExtractRegion(entry.pageIndex, block.bbox[1])) &&
      !/(人教|鲁科|粤教|沪科|教科|苏教|北师大|外研|冀教|湘教)版/.test(block.text);
    if (m.kind === "other" && !bandBlocksGlued && !this.boxList) {
      /**
       * 期望题号：
       * - 有当前题 ⇒ 上一题 + 1（序号连续，最强的信号）；
       * - **无当前题**（刚过章/节标题，或本册首题）⇒ 只认 `1`（节内题号从 1 重启）。
       *   少了这条，节边界上的黏连题号（`1小天同学用如图1所示…`）永远切不出来。
       */
      const expected = this.current
        ? /^\d{1,2}$/.test(this.current.number)
          ? Number(this.current.number) + 1
          : null
        : 1;
      // 板块内的知识小标题不能走黏连通道（`DECISIONS §78`）：
      // `1伏安法测电源电动势和内阻` 与真题 `1小天同学用如图1所示…` 形状同族，
      // 靠 isBandSubheading 的「有句读即不是小标题」区分 —— 后者带句号，仍然切题。
      const glued =
        this.bandTitle && isBandSubheading(block.text)
          ? null
          : matchGluedQuestionNumber(block.firstLine, expected);
      if (glued !== null) {
        this.settleOptions(null);
        // 黏连通道也是**真实题号**：板块内有它 ⇒ 放弃用栏目序号开题（机械能 p13 `1小天同学…`）
        this.pendingBand = null;
        // 剥掉行首题号（`2为了…` → `为了…`），其余文本原样进题干
        const stripped = block.firstLine.trimStart().replace(/^\d{1,2}/, "");
        const restText = block.text.trimStart().replace(/^\d{1,2}/, "");
        this.openDraft(glued, { text: restText }, entry);
        this.stats.gluedQuestions = (this.stats.gluedQuestions ?? 0) + 1;
        this.review(blockIndex, `题号黏正文：按「第 ${glued} 题」切分（原行「${stripped.slice(0, 24)}…」）`, this.current);
        return;
      }
      /**
       * **无题号真题块**（B-56 / B-50③）：行首直接是出处标注（`2023 北京卷 [人教版…` /
       * `[人教版必修二 P94 第 5 题设`），或标签折行残片（`第4题情境变式]…`），
       * 题号被上游（OXR）逐块丢掉。号数由**后一个强信号题号反推**，与页界/分栏无关；
       * 记 review 便于人工复核。判据最严：形态匹配 + 后方确有强信号题号，否则退回原行为
       * （不猜、不造假题）。
       */
      const prevEntry = blockIndex > 0 ? this.entries.get(blockIndex - 1) : undefined;
      const prevFl =
        prevEntry && prevEntry.block.kind === "text" ? (prevEntry.block.firstLine ?? "").trimStart() : null;
      if (this.isUnnumberedOpening(block.firstLine, prevFl)) {
        const num = this.inferQuestionNumber(blockIndex);
        if (num !== null) {
          const numStr = String(num);
          this.settleOptions(null);
          this.pendingBand = null;
          this.openDraft(numStr, block, entry);
          this.stats.unnumberedQuestions = (this.stats.unnumberedQuestions ?? 0) + 1;
          this.review(
            blockIndex,
            `无题号真题块：按「第 ${numStr} 题」切分（由后一个强信号题号反推；原行「${block.firstLine.trim().slice(0, 24)}…」）`,
            this.current,
          );
          return;
        }
      }
    }

    // 方框内编号列表的锚点 `▶1. …`（方法技巧/易错警示方框）：记下起始编号，
    // 后续「序号恰好 +1」的行按方框条目处理（见 patterns.ts 的 BOX_LIST_BULLET）。
    // 放在这里而不是函数开头：`firstLine` 只对文本块存在（图/公式块没有）。
    const boxAnchor = matchBoxListItem(block.firstLine);
    if (boxAnchor !== null) this.boxList = { anchor: boxAnchor, last: boxAnchor, idle: 0 };

    switch (m.kind) {
      case "answer_zone": {
        // 参考答案区：试题流终止，之后只解析答案条目。
        //
        // 试题流终止 = 板块终止（`DECISIONS §79`）：挂着待开题的板块必须在此结算，
        // 否则它会一路攒到 finish()，把整个答案区文本吞进假题干。
        this.settlePendingBand();
        // **位置守卫（2026-10-29）**：切进 answers 模式是**不可逆**的破坏性状态变化，
        // 而「答案及解析」这类词形在**封面/扉页/页脚**上同样出现（本册页脚就是它）。
        // 没有已收题目就切换，等于把整册正文判成答案续行 —— 实测《答案册-合订本》
        // p0 封面标题一命中就 0 题（A/B 实测：503→0）。
        // ⇒ 要求「已有题目」才允许切换；否则只记 review，不改状态。
        if (this.questions.length === 0 && !this.current) {
          this.review(
            blockIndex,
            `答案区标题出现在首题之前（疑似封面/扉页），不切换状态：「${block.firstLine.trim()}」`,
            null,
          );
          return;
        }
        this.settleOptions(null);
        this.current = null;
        this.boxList = null;
        this.mode = "answers";
        return;
      }
      case "chapter": {
        // 章标题：如 "第二章 相互作用" —— 更新章上下文，并**清空节上下文**
        // （题号会在新章里从 1 重新开始，旧节号留着会造出错误的唯一键）
        this.settleOptions(null);
        this.current = null;
        this.boxList = null;
        this.chapter = m.captured;
        this.chapterTitle = m.title ?? "";
        this.sectionNo = "";
        this.section = "";
        this.extractBand = false;
        this.bandTitle = "";
        this.settlePendingBand();
        this.bandMarks.push({ index: blockIndex, type: "end" });
        return;
      }
      case "section": {
        // 节/大题标题：如 "第2节 牛顿第三定律" / "专题 …" / "一、选择题" —— 更新节上下文
        this.settleOptions(null);
        this.current = null;
        this.boxList = null;
        // **教辅栏目板块头**（`教材实验 10 …` 等）不是节：它没有节号，
        // 若照节处理会把 sectionNo 清成空串、把 section 覆盖成栏目名，
        // 而节号参与「题号唯一键」⇒ 后面同号题会跨节错配（`DECISIONS §78`）。
        if (m.band) {
          this.settlePendingBand();
          this.bandTitle = (m.title ?? block.text).trim();
          this.bandMarks.push({ index: blockIndex, type: "band", title: this.bandTitle });
          this.extractBand = /^教材知识萃取/.test(block.text.trim());
          // 挂起：先不开题，等这个板块里出现第一个真实题号（有则放弃）或板块结束（无则开题）
          this.pendingBand = {
            title: this.bandTitle,
            ordinal: bandOrdinal(this.bandTitle),
            entry,
            blockIndexes: [blockIndex],
            texts: block.kind === "text" ? [block.text] : [],
          };
          return;
        }
        this.bandTitle = "";
        this.settlePendingBand();
        this.bandMarks.push({ index: blockIndex, type: "end" });
        this.sectionNo = m.captured || (m.indexNumeral ?? "");
        this.section = block.text.trim();
        this.extractBand = /^教材知识萃取/.test(block.text.trim());
        return;
      }
      case "sub_question": {
        // **小问不是题**：并入当前题题干并记录标记，绝不新开一道题（见 patterns.ts）。
        this.settleOptions(this.current);
        if (!this.current) {
          this.review(blockIndex, `孤立小问「（${m.captured}）」：无当前题目可归属`, null);
          return;
        }
        this.appendToCurrent(block.text.trim(), blockIndex);
        this.current.subQuestions.push(m.captured);
        return;
      }
      case "question_no": {
        if (
          (this.extractBand || this.inExtractRegion(entry.pageIndex, block.bbox[1])) &&
          !hasTextbookSource(block.text)
        ) {
          // 萃取区内**带教材出处标注**的是真题（`DECISIONS §84`）：
          // 一刀切抑制会把真题一起丢掉（实测机械能 p7 丢 2 道），所以按标注放行。
          this.review(blockIndex, `教材知识萃取栏内的编号条目「${m.captured}.」不是题目（参考表格内容）`, this.current);
          return;
        }
        // **教辅栏目板块内的知识编号**不是题号（`DECISIONS §78`）：
        // 原卷上 `1. 游标卡尺` / `2. 螺旋测微器` 是讲解条目（后跟【工作原理】【读数方法】），
        // 被切成题会让题库混进假题、同组题号重号，且最后一道假题会跨页吞掉 p7/p9/p10 的正文。
        // 判据见 `patterns.isBandSubheading`（最严 AND，宁可漏判）。
        // 不丢内容：块照常并入当前题；无当前题时块仍在快照 blocks 里（成品页照旧按块渲染）。
        if (this.bandTitle && isBandSubheading(block.text)) {
          this.settleOptions(null);
          this.appendToCurrent(block.text, blockIndex);
          this.review(
            blockIndex,
            `教辅栏目「${this.bandTitle}」内的编号条目「${m.captured}.」不是题目（知识小标题，非题干）`,
            this.current,
          );
          return;
        }
        // **方框守卫**：`▶N.` 锚点之后、序号恰好 +1、且**不像答案条目**的行，
        // 是方框内的编号条目（不是题）。判据最严（AND 三条件），且**不静默**：
        // 记 ReviewNote，文本并入当前题（不丢内容）。
        // 第三条件是防「静默误吞真题」——见 patterns.ts 的 ANSWER_SHAPE。
        // 任一条件不满足 ⇒ 方框列表结束，该行按正常题号处理。
        if (
          this.boxList &&
          Number(m.captured) === this.boxList.last + 1 &&
          !looksLikeAnswerEntry(block.firstLine)
        ) {
          const anchor = this.boxList.anchor;
          this.boxList = { anchor, last: Number(m.captured), idle: 0 };
          this.settleOptions(null);
          this.appendToCurrent(block.text, blockIndex);
          this.review(
            blockIndex,
            `方框内编号条目「${m.captured}.」未作为题目（方法技巧/易错警示方框的编号列表，锚点 ▶${anchor}.）`,
            this.current,
          );
          return;
        }
        this.boxList = null;
        this.settleOptions(null);
        // 板块内出现了真实题号 ⇒ 该板块本来就有自己的编号，**放弃**用栏目序号开题
        this.pendingBand = null;
        this.openDraft(m.captured, block, entry);
        return;
      }
      case "option": {
        // 选项行结构化拆分（含粘连多选项一行：layout 行级未覆盖时的兜底）。
        // 门控 >=1：单段结果（含「连续同键合并」后的上游重复行）同样走结构化路径，
        // 与 onOption 的 stripOptionPrefix 全文回退相比，段文本已去过重复噪声。
        const splits = splitConjoinedOptions(block.text);
        if (splits.length >= 1 && splits[0]!.key === this.expectOptionKey) {
          // 不连续分支已调 appendToCurrent（其内部自带 blockIndex 登记），尾部登记需跳过避免重复
          let preservedToStem = false;
          for (const s of splits) {
            if (s.key === this.expectOptionKey) {
              this.pendingOptions.push(s);
              this.expectOptionKey = nextKey(s.key);
              if (this.current) this.current.optEvidence = true;
            } else {
              // 先捕获再 settle：settleOptions 会把 expectOptionKey 重置回 "A"
              const expected = this.expectOptionKey;
              this.settleOptions(this.current);
              this.review(blockIndex, `粘连选项键不连续：期待 ${expected}，实际 ${s.key}`, this.current);
              // 宁错审不错放：当前块（含断裂点之后的文本）整体回退题干，与既有 onOption 乱序路径一致
              this.appendToCurrent(block.text, blockIndex);
              preservedToStem = true;
              break;
            }
          }
          if (this.current && !preservedToStem) {
            this.current.blockIndexes = [...this.current.blockIndexes, blockIndex];
          }
          return;
        }
        this.onOption(block, m.optionKey ?? "", blockIndex);
        return;
      }
      default: {
        // 选项续行：选项组收集中，非选项行是最后一个已收选项的续行
        // （如 "B. 设 AP 长度为 L" 的下一行 "的变化量，∆L表示L的变"）。
        // 旧实现一律并进题干 → 选项文本残缺、题干被碎片污染
        // （2026-10-07 真实回归 p9 第11题）。题干期（无悬挂选项）行为不变。
        const last = this.pendingOptions[this.pendingOptions.length - 1];
        if (last) {
          last.text += `\n${block.text}`;
          if (this.current) {
            this.current.blockIndexes = [...this.current.blockIndexes, blockIndex];
          }
        } else {
          this.appendToCurrent(block.text, blockIndex);
        }
      }
    }
  }

  /** 答案区：题号条目不匹配任何试题（这里是答案自身的切口），其余行累积 */
  private processAnswerBlock(block: ParsedBlock, blockIndex: number): void {
    if (block.kind !== "text" && block.kind !== "table") return; // 图/公式暂不处理
    // 答案区里也有章/节标题 —— 同号跨节是常态，必须记下节号才能对号入座
    const entry = matchAnswerEntry(block.text);
    if (entry) {
      this.answerEntry = { number: entry.number, text: entry.text, sectionNo: this.sectionNo };
      this.answers.push(this.answerEntry);
    } else if (this.answerEntry) {
      this.answerEntry.text += "\n" + block.text;
    }
    // 无当前条目的零散文本（卷尾说明）直接忽略
  }

  private onOption(block: { text: string }, key: string, blockIndex: number): void {
    const cur = this.current;
    if (!cur) return; // 未进入题目：孤立选项忽略

    if (key === this.expectOptionKey) {
      this.pendingOptions.push({ key, text: stripOptionPrefix(block.text) });
      this.expectOptionKey = nextKey(key);
      cur.optEvidence = true;
      cur.blockIndexes = [...cur.blockIndexes, blockIndex];
      return;
    }

    // 前向缺键（期待 A/B 却直接出现 C/D）：收下该选项段并标记缺键，
    // 让缺键+数量扣分把题送进人工校对。典型成因是上游漏检纯公式选项
    // （2026-10-07 真实回归：热狗题 A/B 为 {5/8}G 类公式，layout.json 无字母前缀）。
    // 旧实现整块回退题干 → 选项组静默消失且置信度不降，违反「不静默失败」。
    if (key > this.expectOptionKey) {
      const expected = this.expectOptionKey;
      this.pendingOptions.push({ key, text: stripOptionPrefix(block.text) });
      this.expectOptionKey = nextKey(key);
      cur.optEvidence = true;
      cur.optGap = true;
      cur.blockIndexes = [...cur.blockIndexes, blockIndex];
      this.review(blockIndex, `选项缺键：期待 ${expected}，实际 ${key}（疑似上游漏检）`, cur);
      return;
    }

    // 键回退/重复（乱序噪声）：结算已收集的选项组，该块按普通文本处理。
    // 期望键须在 settle 前捕获——settleOptions 会把 expectOptionKey 重置回 "A"，
    // 否则评审文案永远显示「期待 A」，误导质检（2026-10-07 修复）。
    const expected = this.expectOptionKey;
    if (this.pendingOptions.length > 0) {
      this.settleOptions(cur);
    }
    this.review(blockIndex, `选项乱序：期待 ${expected}，实际 ${key}`, cur);
    this.appendToCurrent(block.text, blockIndex);
  }

  /** 结算悬挂选项组：>=2 挂为正式选项；仅 1 个回退为题干文本并标记 */
  private settleOptions(cur: Draft | null): void {
    const pending = this.pendingOptions;
    this.pendingOptions = [];
    this.expectOptionKey = "A";
    if (pending.length === 0) return;

    const target = cur ?? this.current;
    if (pending.length >= 2 && target) {
      target.options = pending;
      this.stats.optionGroups++;
      if (pending.length !== EXPECTED_OPTION_COUNT) {
        this.review(-1, `选项组数量异常：${pending.length} 个选项`, target);
      }
      return;
    }

    // 单选项孤悬（常见于 OCR 把 "A．" 断成独立块）：回退文本，不静默丢弃
    if (target) {
      target.stemParts.push(stripOptionPrefix(pending[0]!.text));
      this.review(-1, "选项组中断：仅收集到 1 个选项，已回退为题干文本", target);
    }
  }

  private attachImage(block: Extract<ParsedBlock, { kind: "image" }>, blockIndex: number): void {
    if (!this.current) {
      this.review(blockIndex, "悬空图片：归属不到任何题目", null);
      return;
    }
    this.current.images.push({ path: block.path, bbox: block.bbox });
    this.current.blockIndexes = [...this.current.blockIndexes, blockIndex];
    this.stats.imagesAttached++;
  }

  private openDraft(number: string, block: { text: string }, entry: IndexedBlock): void {
    // **题号回到 1 ⇒ 新的编号组**（确定性信号：不依赖标题有没有被 OCR 到）。
    // 节/章标题也会开新组（见 switch），这里兜住「标题缺失但题号重启」的情况。
    if (number === "1" && this.groupHasQuestions) this.sectionSeq++;
    this.groupHasQuestions = true;
    // 章/节上下文：**阅读顺序为主**（它懂分栏：答案册的节标题在页中部、栏内向下传播），
    // **（页,y）兜底**（题册 p1 的 `第二章` 与题目不在同一栏，阅读顺序把它排到了题目之后）。
    let hctx = { chapter: this.chapter, chapterTitle: this.chapterTitle, sectionNo: this.sectionNo, section: this.section };
    if (!hctx.chapter) hctx = this.contextAt(entry.pageIndex, entry.block.bbox[1]);
    const stem = stripQuestionPrefix(block.text);
    this.stats.inlineFormulas += Math.floor((stem.split("$").length - 1) / 2);
    this.current = {
      seq: this.seq++,
      number,
      chapter: hctx.chapter,
      chapterTitle: hctx.chapterTitle,
      sectionNo: hctx.sectionNo,
      section: hctx.section,
      subQuestions: [],
      sectionSeq: this.sectionSeq,
      stemParts: stem ? [stem] : [],
      options: [],
      optEvidence: false,
      optGap: false,
      images: [],
      tables: [],
      blockIndexes: [entry.index],
      pageIndex: entry.pageIndex,
      firstLineOfQuestion: block.text.trim().slice(0, 60),
    };
    this.questions.push(this.current);
  }

  private appendToCurrent(text: string, blockIndex: number, countInline = true): void {
    if (!this.current) return;
    if (countInline) {
      this.stats.inlineFormulas += Math.floor((text.split("$").length - 1) / 2);
    }
    this.current.stemParts.push(text);
    this.current.blockIndexes = [...this.current.blockIndexes, blockIndex];
  }

  private review(blockIndex: number, reason: string, cur: Draft | null): void {
    const questionId = cur ? idOf(this.doc, cur) : undefined;
    this.reviews.push({
      questionId,
      reason,
      blockIndex,
      snippet: cur?.firstLineOfQuestion ?? "",
    });
  }

  finish(): void {
    this.settleOptions(null);
    this.settlePendingBand();
  }

  /**
   * 页界结算：翻页时若上一页残留悬挂选项组，就地定稿并关闭草稿。
   * 跨页题的「题干期」续行（q7/q6 案例，草稿尚无选项）不受影响；
   * 但选项已收齐的题若保持打开，会吞掉下一页的页眉/标题块
   * （2026-10-07 p5 页首标题被上一页第5题吞掉实证）。
   */
  settleAtPageBoundary(): void {
    if (this.pendingOptions.length > 0) {
      this.settleOptions(this.current);
      this.current = null;
    }
  }

  /**
   * 板块结束：整块没有出现过真实题号 ⇒ 把栏目本身开成一道题（`DECISIONS §79`）。
   * 题号取「实验 + 栏目序号」（`教材实验 10` → `"实验10"`，`B-20` 2026-11-02 定案），
   * 并**强制新编号组** —— 它不是同册的「第 10 题」，不该排在前面真题号序列里，
   * 也不该看起来像真题号（否则 N4「组内不连续」报红、读者也会误认）。
   */
  private settlePendingBand(): void {
    const p = this.pendingBand;
    this.pendingBand = null;
    if (!p || !p.ordinal) return;

    // **不切小问**（`DECISIONS §103` 定案）：一道大题天然带 `(1)(2)…` 小问，
    // 同背景的小问属于同一道题 —— 整块仍按一道题开，不按小问拆。

    const ordinal = p.ordinal;
    const experimentNumber = `实验${ordinal}`;
    this.sectionSeq++;
    this.groupHasQuestions = false;
    this.openDraft(experimentNumber, { text: p.title }, p.entry);
    const cur = this.current;
    if (!cur) return;
    this.settleOptions(null);
    cur.blockIndexes = [...new Set([...p.blockIndexes, ...cur.blockIndexes])];
    // 噪声块（`答案 P049]` 之类）不进题干 —— 走的是与 process() 同一份判据
    const extra = p.texts.filter((t) => t.trim() && t.trim() !== p.title.trim() && !isPageNoiseLine(t));
    if (extra.length) cur.stemParts = [p.title, ...extra];
    this.review(
      p.entry.index,
      `栏目「${p.title}」整块无可识别题号 ⇒ 按栏目序号开为「${experimentNumber}」（自成一组，不占同册真题号序）`,
      cur,
    );
  }

  /**
   * 由 `bandMarks` 切出板块区间并生成 `Band`（`DECISIONS §78`）。
   *
   * 区间 = [本板块头块, 下一个结构头块)。区间内的块**全部**归本板块 —— 包括被题目
   * 认领的块：板块只回答「这一段属于哪个栏目」，不与题目争所有权。
   * 跨页的板块按页拆成多条、共享 `bandKey`（快照与 viewer 都按页消费）。
   */
  private buildBands(): Band[] {
    const out: Band[] = [];
    let seq = 0;
    for (let i = 0; i < this.bandMarks.length; i++) {
      const m = this.bandMarks[i]!;
      if (m.type !== "band") continue;
      // 上界：下一个结构头；没有后继标记时用「本册块总数」收口
      // （不能用 MAX_SAFE_INTEGER —— 那会让循环从板块头一路跑到无穷大，实测直接把进程跑死）
      const stop = this.bandMarks[i + 1]?.index ?? this.stats.totalBlocks;
      const bandKey = `${this.doc.docId}:band${++seq}`;
      const byPage = new Map<number, { idx: number[]; text: string[] }>();
      for (let g = m.index; g < stop; g++) {
        const slot = this.blockSlots.get(g);
        if (!slot) continue;
        const bucket = byPage.get(slot.page) ?? { idx: [], text: [] };
        bucket.idx.push(slot.within);
        if (slot.text) bucket.text.push(slot.text);
        byPage.set(slot.page, bucket);
      }
      for (const [page, b] of [...byPage.entries()].sort((a, z) => a[0] - z[0])) {
        out.push({
          id: `${bandKey}:p${page}`,
          bandKey,
          title: m.title ?? "",
          pageIndex: page,
          blockIndexes: b.idx,
          text: b.text.join("\n"),
          status: "needs_review",
        });
      }
    }
    return out;
  }

  result(questions: Question[]): SegmentationResult {
    this.stats.questions = questions.length;
    this.stats.reviewCount = this.reviews.length;
    return {
      docId: this.doc.docId,
      questions,
      bands: this.buildBands(),
      reviews: this.reviews,
      stats: this.stats,
      answerEntries: this.answers,
    };
  }
}

function idOf(doc: ParsedDocument, d: Draft): string {
  return `${doc.docId}:p${d.pageIndex}:q${d.seq}`;
}

function buildQuestion(d: Draft, ctx: Ctx): Question {
  const confidence = confidenceOf(d);
  return {
    id: idOf(ctx.doc, d),
    type: d.options.length >= 2 ? "choice" : "subjective",
    number: d.number,
    chapter: d.chapter,
    chapterTitle: d.chapterTitle,
    sectionNo: d.sectionNo,
    section: d.section,
    subQuestions: d.subQuestions,
    sectionSeq: d.sectionSeq,
    stem: d.stemParts.join("\n").trim(),
    options: d.options,
    images: d.images,
    ...(d.tables.length ? { tables: d.tables } : {}),
    source: {
      file: ctx.doc.docId,
      pageIndex: d.pageIndex,
      blockIndexes: d.blockIndexes,
    },
    confidence,
    status: confidence < REVIEW_THRESHOLD ? "needs_review" : "ok",
  };
}

/** 置信度评估：每项扣分对应一种可诊断的失败模式（答案匹配在 merge 后复核由 flagDuplicateNumbers 补扣） */
function confidenceOf(d: Draft): number {
  let c = 1.0;
  if (!d.stemParts.join("").trim()) c -= 0.6; // 空题干：误切高发
  if (d.optEvidence && d.options.length === 0) c -= 0.4; // 有选项痕迹但收集失败
  if (d.optGap) c -= 0.3; // 缺键：选项组不完整（上游漏检/误切）
  if (d.options.length > 0 && d.options.length !== EXPECTED_OPTION_COUNT) c -= 0.1;
  return Math.max(0.2, Math.min(1, c));
}

/** 答案区条目按题号对号入座（题号去括号比较） */
function mergeAnswers(ctx: Ctx): void {
  for (const entry of ctx.answers) {
    const qs = ctx.questionMap.get(entry.number) ?? [];
    if (qs.length > 0) {
      // 同号跨节是常态（每节题号从 1 开始）⇒ 先按节号收窄，再取首个未配答案的
      const sameSection = qs.filter((q) => !entry.sectionNo || q.sectionNo === entry.sectionNo);
      const pool = sameSection.length ? sameSection : qs;
      const target = pool.find((q) => !q.answer) ?? pool[0]!;
      target.answer = entry.text;
      ctx.stats.answersMatched++;
    } else {
      ctx.reviews.push({
        reason: `答案条目 ${entry.number} 未匹配到任何题目`,
        blockIndex: -1,
        snippet: entry.text.slice(0, 40),
      });
    }
  }
}

/**
 * 题号断档判定结果（纯数据，供测试直接断言）。
 */
export interface NumberGap {
  sectionSeq: number;
  questionId: string;
  /** 按「节内应从 1 递增」推得的期望题号 */
  expected: number;
  /** 实际题号 */
  actual: number;
  /** skip = 跳号（疑似漏切 N 题）；back = 回退（疑似漏切或误切） */
  kind: "skip" | "back";
  /** 题干前缀，便于人工按清单回查 */
  snippet: string;
}

/**
 * **节内题号断档判定**（纯函数：不读 Ctx、不产生副作用，测试可直接调）。
 *
 * 判据：同一 `sectionSeq` 内，题号必须 `1,2,3,…` 严格递增。
 * 为什么这条成立而不与「每页重排题号」冲突：
 * 题号回到 `1` 时 `Ctx.openDraft` 已经 `sectionSeq++`（`rule-engine.ts` 约 663 行），
 * 所以**同一 sectionSeq 内出现非 +1 即为异常**，不需要再判"是不是小节重启"。
 *
 * 为什么需要它：`flagDuplicateNumbers` **按页**查重（理由是每页重排题号），
 * 但漏题常发生在跨页处 —— 实测《电路》p4→p5 序列 `1,2,3,4,2,3`，
 * 两道重复题分处两页 ⇒ 按页查重看不见，而漏题本身也无人发现
 * （`tmp/docx-probe/电路-比对报告.md`，三源确证该题整题丢失）。
 *
 * 每组只报**第一处**断档：一处断档之后整段序列位移，逐条报会刷屏。
 */
export function sectionNumberGaps(questions: Question[]): NumberGap[] {
  const groups = new Map<number, Question[]>();
  for (const q of questions) {
    const list = groups.get(q.sectionSeq) ?? [];
    list.push(q);
    groups.set(q.sectionSeq, list);
  }
  const out: NumberGap[] = [];
  for (const [sectionSeq, group] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const ordered = [...group].sort(
      (a, b) => (a.source.blockIndexes[0] ?? 0) - (b.source.blockIndexes[0] ?? 0),
    );
    // 基准 = **组内首题**，不从 1 起：夹具/片段可能从任意题号开始
    // （实测既有 6 个端到端用例的首题不是 1，从 1 起判会直接误报 6 条）。
    // 代价：组内**首题**被漏切时查不出（首题 2 与"从 2 开始的片段"不可区分）。
    // 按 L2 纪律「宁可漏判也不能误判」，取此口径。
    let prev: number | null = null;
    for (const q of ordered) {
      const n = Number.parseInt(q.number, 10);
      if (!Number.isInteger(n)) continue; // 汉字大题（一、二、）等非数字题号，另行判据
      if (prev !== null && n !== prev + 1) {
        out.push({
          sectionSeq,
          questionId: q.id,
          expected: prev + 1,
          actual: n,
          kind: n > prev + 1 ? "skip" : "back",
          snippet: q.stem.slice(0, 40) || q.number,
        });
        break;
      }
      prev = n;
    }
  }
  return out;
}

/**
 * 把题号断档写成 `ReviewNote`。
 *
 * **只报警，不扣分、不改 status**：该信号是新增的检测层，先看清单规模再决定是否纳入置信度。
 * 一旦扣分（−0.3 ⇒ 1.0→0.7 < 0.75）会让全库数十道题直接落 `needs_review`，
 * 在清单未经人工校核前，那是把"漏题"换成"噪声"，属换一种静默。
 */
function flagSectionContinuity(ctx: Ctx, questions: Question[]): void {
  for (const g of sectionNumberGaps(questions)) {
    const kindText = g.kind === "skip" ? "跳号" : "回退";
    const hint = g.kind === "skip" ? `，疑似漏切 ${g.actual - g.expected} 题` : "，疑似漏切或误切";
    ctx.reviews.push({
      questionId: g.questionId,
      reason: `题号断档（${kindText}）：第 ${g.sectionSeq} 号组内期望 #${g.expected}，实际 #${g.actual}${hint}`,
      blockIndex: -1,
      snippet: g.snippet,
    });
  }
}

/**
 * 题号唯一性检查：**同一页内**同号多题 → 大概率误切，全部降置信度。
 * 只按 pageIndex 分组统计：教辅/试卷每页重排题号（页 0:1-7、页 1:1-12…），
 * 跨页同号是正常现象（question.id 已含页码，不构成歧义），不惩罚、不产生 review。
 */
function flagDuplicateNumbers(ctx: Ctx): void {
  for (const [num, qs] of ctx.questionMap) {
    const byPage = new Map<number, Question[]>();
    for (const q of qs) {
      const list = byPage.get(q.source.pageIndex) ?? [];
      list.push(q);
      byPage.set(q.source.pageIndex, list);
    }
    for (const pageQs of byPage.values()) {
      if (pageQs.length <= 1) continue;
      for (const q of pageQs) {
        q.confidence = Math.max(0.2, q.confidence - 0.3);
        if (q.confidence < REVIEW_THRESHOLD) q.status = "needs_review";
        ctx.reviews.push({
          questionId: q.id,
          reason: `重复题号「${num}」：第 ${q.source.pageIndex} 页 ${pageQs.length} 道题共享，存在误切风险`,
          blockIndex: -1,
          snippet: q.stem.slice(0, 40) || q.number,
        });
      }
    }
  }
}