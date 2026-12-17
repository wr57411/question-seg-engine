/**
 * OCR 整页全文补「答案条目题号前缀 / 页尾标题行」（2026-12-16，主链/profile 导出器共用）
 *
 * ## 为什么需要（B-112）
 * 答案册的题目标题行（`4. A 考查点·…`）有两个上游缺陷：
 * 1. **题号+答案字母前缀丢失**：`layout.json` 的文本块只剩 `A 考查点·…` / `突破点▶…`，
 *    引擎看不到题号 ⇒ 这道答案条目不存在，它的解析被并进上一题 ⇒ 配对缺一条。
 *    OCR 整页全文 `fullText` 里这行是完整的，但既有 `injectOcrFullTextLines` 按
 *    「下一行锚点」找落点（实测常是 `题图剖析` / 数学公式，找不到）⇒ 被跳过。
 * 2. **页尾标题行整行丢失**：标题印在页底最后一行时，`layout` 经常整行漏掉（OCR 有时也漏）。
 *    OCR 全文最后一行有完整标题 ⇒ 按「页尾」几何补到本页最后一个文本块之后。
 *
 * ## 判据（宁可漏，不补错）
 * - 只认**答案条目形态**：`N.`/`N` + 答案字母 A–H + 紧跟标签词（突破点/考查点/命题点/
 *   创新点/情境解读/题图剖析/学霸说/必刷…）。普通题号行、正文数字不认。
 * - 前缀修复：同页找**原生文本块**（非 OCR 注入、非题号开头），把 OCR 行与块文本都去掉
 *   「答案字母 + 标签词」后归一化比对，要求前缀关系且短边覆盖率 ≥0.65（短于 6 字必须完全相等）；
 *   同页已有同题号且内容吻合的块 ⇒ 不修（避免重复造题）。
 * - 页尾补行：只处理 OCR 全文**最后一行**；同页已有同题号且内容吻合的块 ⇒ 不补。
 *   若同页存在该题的**截断幽灵块**（`4. A 考查点·整体法` 只是完整标题的前缀），
 *   删掉幽灵块、把完整标题补到页尾（内容不丢，且阅读顺序正确）。
 * - 注入块带 `fromOcr: true`；前缀修复只改原块的 text/firstLine，不改 bbox，并写入
 *   `stages.json` 的 `ocrAnswerRepairs` 报告（逐条可审计）。
 *
 * 本模块不 import 引擎（匹配谓词由调用方传入），与 `ocr-headings.ts` 同纪律。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface AnswerRepairBlock {
  kind: string;
  bbox: number[];
  text?: string;
  firstLine?: string;
  lineCount?: number;
  maxFontSize?: number;
  fromOcr?: boolean;
  fromCorrection?: boolean;
}

export interface AnswerRepairPage {
  index: number;
  width?: number;
  height?: number;
  blocks: AnswerRepairBlock[];
}

export interface AnswerRepairDoc {
  pages: AnswerRepairPage[];
}

export interface AnswerRepairItem {
  page: number;
  /** 1 基物理页号（与 corrections / 人工核对口径一致） */
  pageNo: number;
  kind: "prefix" | "prefix-replace-ghost" | "prefix-structural" | "title-line" | "tail-line" | "tail-replace-ghost";
  /** 原块序号（注入行无原块时为 -1） */
  blockIndex: number;
  from: string;
  to: string;
  source: string;
}

export interface AnswerRepairReport {
  prefixRepaired: number;
  titleInjected: number;
  tailInjected: number;
  skipped: number;
  errors: string[];
  items: AnswerRepairItem[];
}

const ENTRY_RE = /^(\d{1,2})\s*[.．、)）]?\s*([A-H]{1,4})(?=\s|[·•▶►\-—:：、]|$)\s*(.*)$/;
const LABEL_RE =
  /^(?:[突实]破点|考查点|命题点|创新点|情境解读|题图剖析|学霸说|必刷(?:知识|方法|考点|模型|真题)|易错警示|关键点拨|一题多解|快解)/;
const LEAD_PUNCT_RE = /^[\s·•▶►\-—:：、.]+/;
const LEAD_LETTERS_RE = /^([A-H]{1,4})(?=[\s·•▶►\-—:：、]|$)/;
const NUM_START_RE = /^\s*[1-9]\d{0,2}\s*[.．、)）]/;

/** 归一化：去空白/数学记号/标点，只留字面（两侧同口径） */
function normCore(s: string): string {
  return s
    .replace(/[\s\u3000]+/g, "")
    .replace(/[\s$\\{}_^]/g, "")
    .replace(/[·•▶►→←↑↓↗↘＞＜<>\-—:：、,，。.;；()（）\[\]【】]/g, "");
}

/** 保留题号/字母的全串归一（用于识别「10. BD」「2.」这类截断幽灵块） */
function normFull(s: string): string {
  return s
    .replace(/[\s\u3000]+/g, "")
    .replace(/[·•▶►→←↑↓↗↘＞＜<>\-—:：、,，。.;；()（）\[\]【】]/g, "")
    .toLowerCase();
}

/** 去掉「答案字母 + 标签词」后的正文核心 */
function coreOf(text: string): string {
  let s = text.trim();
  // 题号前缀（带号块也要能参与「已有同号同内容」判重）
  s = s.replace(/^[1-9]\d{0,2}\s*[.．、)）]\s*/, "");
  s = s.replace(LEAD_PUNCT_RE, "");
  s = s.replace(LEAD_LETTERS_RE, "");
  s = s.replace(LEAD_PUNCT_RE, "");
  s = s.replace(LABEL_RE, "");
  s = s.replace(LEAD_PUNCT_RE, "");
  return normCore(s);
}

/** 解析答案条目标题行；不是标题形态返回 null */
function parseAnswerTitle(line: string): { num: string; letters: string; content: string; core: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 160) return null;
  const m = ENTRY_RE.exec(trimmed);
  if (!m) return null;
  const num = m[1]!;
  const letters = m[2]!;
  const rest = (m[3] ?? "").trim();
  // 答案条目标题不都带「突破点/考查点」标签（如 6维解析册/高考基础练答案：`2. D 力的平衡条件 + …`）；
  // 题号 + 答案字母 + 非空主题短语即认，核心长度 ≥4 防短碎片。
  if (rest.length < 2) return null;
  const core = coreOf(rest);
  if (core.length < 4) return null;
  return { num, letters, content: rest, core };
}

function prefixMatchScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1000 + a.length;
  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;
  if (short.length < 4) return 0;
  if (!long.startsWith(short)) return 0;
  const ratio = short.length / long.length;
  if (short.length < 6 && ratio < 1) return 0;
  if (ratio < 0.65) return 0;
  return short.length * ratio;
}

function startsWithNum(text: string, num?: string): boolean {
  if (!NUM_START_RE.test(text)) return false;
  if (!num) return true;
  return new RegExp(`^\\s*${num}\\s*[.．、)）]`).test(text);
}

/** 同页是否已有「该题号的块且内容吻合」 */
function hasNumberedBlock(blocks: AnswerRepairBlock[], num: string, core: string): boolean {
  return blocks.some((b) => {
    if (b.kind !== "text" || !b.text || !startsWithNum(b.text, num)) return false;
    const bc = coreOf(b.text);
    if (!bc) return false;
    return prefixMatchScore(bc, core) > 0 || bc.includes(core.slice(0, Math.min(10, core.length)));
  });
}

/** 同页是否已有内容吻合的块（任意题号/无题号） */
function hasContentBlock(blocks: AnswerRepairBlock[], core: string): boolean {
  return blocks.some((b) => {
    if (b.kind !== "text" || !b.text) return false;
    const bc = coreOf(b.text);
    if (!bc) return false;
    return prefixMatchScore(bc, core) > 0;
  });
}

function readOcrPages(outDir: string, report: AnswerRepairReport): { page: number; fullText?: string }[] {
  const path = join(outDir, "ocr-page-fill.json");
  if (!existsSync(path)) return [];
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    report.errors.push(`ocr-page-fill.json 读不动：${(e as Error).message}`);
    return [];
  }
  const pages = (data as { pages?: unknown })?.pages;
  if (!Array.isArray(pages)) {
    report.errors.push("ocr-page-fill.json 结构异常：pages 不是数组");
    return [];
  }
  return pages as { page: number; fullText?: string }[];
}

const FURNITURE_RE = /^(?:众望教育|Join\s*\/\s*Win Education|包学习APP)/i;

function lastTextBlock(page: AnswerRepairPage): AnswerRepairBlock | null {
  // 只认正文文本块：排除页眉家具（众望教育/包学习APP 在 x≥半页处，会被「最右栏」误当正文末尾）
  const texts = page.blocks.filter(
    (b): b is AnswerRepairBlock =>
      (b.kind === "text" || b.kind === "table") &&
      !!b.text &&
      !FURNITURE_RE.test(b.text.trim()) &&
      (b.bbox[3] ?? 0) > 60,
  );
  if (!texts.length) return null;
  // 页尾 = 全页 y 最大的正文块（单栏/双栏都成立；双栏时右栏底通常也是最大 y）
  let last = texts[0]!;
  for (const t of texts) if ((t.bbox[3] ?? 0) > (last.bbox[3] ?? 0)) last = t;
  return last;
}

/**
 * 原地修复 doc.pages[].blocks：
 * ① OCR 行补回缺失的题号前缀（改原块文本）；
 * ② OCR 页尾最后一行补回整行标题（注入块 / 替换截断幽灵块）。
 */
export function repairOcrAnswerEntries(
  doc: AnswerRepairDoc,
  outDir: string,
): AnswerRepairReport {
  const report: AnswerRepairReport = { prefixRepaired: 0, titleInjected: 0, tailInjected: 0, skipped: 0, errors: [], items: [] };
  const ocrPages = readOcrPages(outDir, report);
  if (!ocrPages.length) return report;
  const pageMap = new Map(doc.pages.map((p) => [p.index, p]));
  const claimed = new Set<AnswerRepairBlock>();

  // ① 前缀修复（逐页 OCR 行）
  for (const rawPg of ocrPages) {
    if (typeof rawPg?.page !== "number" || typeof rawPg.fullText !== "string" || !rawPg.fullText) continue;
    const page = pageMap.get(rawPg.page);
    if (!page) continue;
    const lines = rawPg.fullText.split("\n").map((s) => s.trim()).filter(Boolean);
    for (const line of lines) {
      const parsed = parseAnswerTitle(line);
      if (!parsed) continue;
      const canonical = `${parsed.num}. ${parsed.letters} ${parsed.content}`;
      const lineNorm = normFull(line);
      // 截断幽灵块：`10. BD` / `4. D` / `2.` 这类只剩题号+字母的块（常来自 OCR items 补行）
      // 是完整标题的前缀 ⇒ 不能让它抢先把同一题切成碎片；优先删掉，用完整标题修复原生块。
      const ghost =
        page.blocks.find((b) => {
          if (b.kind !== "text" || !b.text || b.fromCorrection) return false;
          if (!startsWithNum(b.text, parsed.num)) return false;
          if (b.text.includes("【解析】")) return false;
          const bn = normFull(b.text);
          return bn.length >= 2 && bn.length / lineNorm.length < 0.5 && lineNorm.startsWith(bn);
        }) ?? null;

      let best: { block: AnswerRepairBlock; score: number; leadLetters: boolean } | null = null;
      for (const b of page.blocks) {
        if (b.kind !== "text" || !b.text || b.fromOcr || b.fromCorrection) continue;
        if (claimed.has(b)) continue;
        if (startsWithNum(b.text)) continue;
        if (b.text.includes("【解析】")) continue;
        const bc = coreOf(b.text);
        if (bc.length < 4) continue;
        const score = prefixMatchScore(bc, parsed.core);
        if (score <= 0) continue;
        const lead = LEAD_LETTERS_RE.exec(b.text.trim());
        const leadLetters = !!lead && lead[1] === parsed.letters;
        const bonus = (leadLetters ? 8 : 0) + (LABEL_RE.test(b.text.trim().replace(LEAD_PUNCT_RE, "")) ? 2 : 0);
        const total = score + bonus;
        if (!best || total > best.score) best = { block: b, score: total, leadLetters };
      }

      if (ghost) {
        const gi = page.blocks.indexOf(ghost);
        const ghostText = ghost.text ?? "";
        if (gi >= 0) page.blocks.splice(gi, 1);
        report.items.push({
          page: page.index,
          pageNo: page.index + 1,
          kind: "prefix-replace-ghost",
          blockIndex: (ghost as { i?: number }).i ?? -1,
          from: ghostText.slice(0, 120),
          to: canonical.slice(0, 120),
          source: line.slice(0, 120),
        });
        if (!best) {
          // 没有可修复的原生块：原地换成完整标题（保留 bbox / 来源标记），不丢题
          const replacement: AnswerRepairBlock = { ...ghost, text: canonical, firstLine: canonical };
          page.blocks.splice(gi >= 0 ? gi : page.blocks.length, 0, replacement);
          report.prefixRepaired++;
          report.items.push({
            page: page.index,
            pageNo: page.index + 1,
            kind: "prefix",
            blockIndex: (ghost as { i?: number }).i ?? -1,
            from: ghostText.slice(0, 120),
            to: canonical.slice(0, 120),
            source: line.slice(0, 120),
          });
          continue;
        }
      }

      if (hasNumberedBlock(page.blocks, parsed.num, parsed.core)) continue;
      if (!best) {
        report.skipped++;
        continue;
      }
      const b = best.block;
      const oldText = b.text ?? "";
      const prefix = best.leadLetters ? `${parsed.num}. ` : `${parsed.num}. ${parsed.letters} `;
      const newText = prefix + oldText.trimStart();
      b.text = newText;
      b.firstLine = prefix + ((b.firstLine ?? oldText).trimStart());
      claimed.add(b);
      report.prefixRepaired++;
      report.items.push({
        page: page.index,
        pageNo: page.index + 1,
        kind: "prefix",
        blockIndex: (b as { i?: number }).i ?? -1,
        from: oldText.slice(0, 120),
        to: newText.slice(0, 120),
        source: line.slice(0, 120),
      });
    }
  }

  // ①b OCR 标题行整行缺失补回（有下一行锚点）：同页已有同号但内容不同的块时，
  // 旧 injectOcrFullTextLines 的「同页同号即存在」判重会误跳过（如 高考基础练答案 p27 的 #2 与后面 #2 撞号）；
  // 这里按内容判重 + 下一行归一化锚点定位，把缺失的标题行插到解析块正上方。
  const anchorNorm = (t: string) =>
    t
      .replace(/[\s\u3000]+/g, "")
      .replace(/[\s$\\{}_^]/g, "")
      .replace(/[·•▶►\-—:：、,，。.;；()（）\[\]【】]/g, "");
  for (const rawPg of ocrPages) {
    if (typeof rawPg?.page !== "number" || typeof rawPg.fullText !== "string" || !rawPg.fullText) continue;
    const page = pageMap.get(rawPg.page);
    if (!page) continue;
    const lines = rawPg.fullText.split("\n").map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const parsed = parseAnswerTitle(line);
      if (!parsed) continue;
      if (hasNumberedBlock(page.blocks, parsed.num, parsed.core)) continue;
      if (hasContentBlock(page.blocks, parsed.core)) continue;
      const canonical = `${parsed.num}. ${parsed.letters} ${parsed.content}`;
      // 找下一行锚点（跳过空行/极短行）
      let key = "";
      for (let j = i + 1; j < lines.length && j <= i + 2; j++) {
        const k = anchorNorm(lines[j]!).slice(0, 12);
        if (k.length >= 6) {
          key = k;
          break;
        }
      }
      if (!key) continue;
      const target = page.blocks.find((b) => {
        if (b.kind !== "text" && b.kind !== "table") return false;
        if (!b.text) return false;
        return anchorNorm(b.text).includes(key);
      });
      if (!target) continue;
      const t = target.bbox[3] ?? 0;
      const y0 = target.bbox[1] ?? 0;
      const h = Math.max(6, (t - y0) / Math.max(1, target.lineCount ?? 1));
      page.blocks.push({
        kind: "text",
        bbox: [target.bbox[0] ?? 0, y0 - h - 1, target.bbox[2] ?? 0, y0 - 1],
        text: canonical,
        firstLine: canonical,
        lineCount: 1,
        maxFontSize: 0,
        fromOcr: true,
      });
      report.titleInjected++;
      report.items.push({
        page: page.index,
        pageNo: page.index + 1,
        kind: "title-line",
        blockIndex: -1,
        from: "",
        to: canonical.slice(0, 120),
        source: line.slice(0, 120),
      });
    }
  }

  // ② 页尾标题行补回（OCR 每页最后一行）
  for (const rawPg of ocrPages) {
    if (typeof rawPg?.page !== "number" || typeof rawPg.fullText !== "string" || !rawPg.fullText) continue;
    const page = pageMap.get(rawPg.page);
    if (!page) continue;
    const lines = rawPg.fullText.split("\n").map((s) => s.trim()).filter(Boolean);
    // 页尾标题不一定恰好是最后一行：解析第一行可能跟在同一页（如 p250 #5 标题后紧跟「设正方形…」）。
    // 扫最后 3 行，逐条按答案条目形态判断；已存在/已补的跳过。
    for (const lastLine of lines.slice(-3)) {
      const parsed = parseAnswerTitle(lastLine);
      if (!parsed) continue;
      const canonical = `${parsed.num}. ${parsed.letters} ${parsed.content}`;
      const lineNorm = normFull(lastLine);

      // 先处理截断幽灵块（`4. D` / `4. A 考查点·整体法` 等，可能是 OCR 注入的碎片）
      const ghost =
        page.blocks.find((b) => {
          if (b.kind !== "text" || !b.text || b.fromCorrection) return false;
          if (!startsWithNum(b.text, parsed.num)) return false;
          if (b.text.includes("【解析】")) return false;
          const bn = normFull(b.text);
          return bn.length >= 2 && bn.length / lineNorm.length < 0.5 && lineNorm.startsWith(bn);
        }) ?? null;
      if (ghost) {
        const gi = page.blocks.indexOf(ghost);
        if (gi >= 0) page.blocks.splice(gi, 1);
        report.items.push({
          page: page.index,
          pageNo: page.index + 1,
          kind: "tail-replace-ghost",
          blockIndex: (ghost as { i?: number }).i ?? -1,
          from: (ghost.text ?? "").slice(0, 120),
          to: canonical.slice(0, 120),
          source: lastLine.slice(0, 120),
        });
      }
      if (hasNumberedBlock(page.blocks, parsed.num, parsed.core)) continue;
      if (hasContentBlock(page.blocks, parsed.core)) continue;

      const last = lastTextBlock(page);
      if (!last) {
        report.skipped++;
        continue;
      }
      const lx0 = last.bbox[0] ?? 0;
      const ly0 = last.bbox[1] ?? 0;
      const lx1 = last.bbox[2] ?? 0;
      const ly1 = last.bbox[3] ?? 0;
      const h = Math.max(6, (ly1 - ly0) / Math.max(1, last.lineCount ?? 1));
      const block: AnswerRepairBlock = {
        kind: "text",
        bbox: [lx0, ly1 + 1, lx1, ly1 + 1 + h],
        text: canonical,
        firstLine: canonical,
        lineCount: 1,
        maxFontSize: 0,
        fromOcr: true,
      };
      page.blocks.push(block);
      report.tailInjected++;
      report.items.push({
        page: page.index,
        pageNo: page.index + 1,
        kind: "tail-line",
        blockIndex: -1,
        from: ghost?.text ?? "",
        to: canonical.slice(0, 120),
        source: lastLine.slice(0, 120),
      });
    }
  }

  // ③ 结构兜底（仅当本册确实出现「答案标题丢前缀」形态时启用）：
  //    OCR 也漏读的页首/页中标题块（只剩 `突破点·…` / `ACD 考查点·…`），
  //    用阅读顺序里前后最近题号推断缺号（prev+1；下一题号恰为 prev+1 ⇒ 不缺号，跳过），
  //    并写回原块。宁可漏：必须紧跟 题图剖析/情境解析/【解析】、且与上一题之间已有【解析】。
  if (report.prefixRepaired + report.tailInjected > 0) {
    const seq: { page: AnswerRepairPage; block: AnswerRepairBlock }[] = [];
    for (const page of doc.pages) {
      for (const b of page.blocks) if (b.kind === "text" && b.text && b.text.trim()) seq.push({ page, block: b });
    }
    const SECTION_RE = /^(?:第\s*\d+\s*[章节]|专题\s*\d+)/;
    const FOLLOW_RE = /^(?:题图剖析|情境解读|【解析】|学霸说)/;
    for (let idx = 0; idx < seq.length; idx++) {
      const { page, block } = seq[idx]!;
      const t = (block.text ?? "").trim();
      if (!t || startsWithNum(t) || block.fromOcr || block.fromCorrection) continue;
      if (t.includes("【解析】") || t.length > 90) continue;
      if (claimed.has(block)) continue;
      const stripped = t.replace(LEAD_PUNCT_RE, "").replace(LEAD_LETTERS_RE, "").replace(LEAD_PUNCT_RE, "");
      if (!LABEL_RE.test(stripped)) continue;
      // 后面 1–3 个文本块内必须出现解析/题图剖析类标记（标题块特征）
      let followed = false;
      let seen = 0;
      for (let j = idx + 1; j < seq.length && seen < 3; j++) {
        const nt = (seq[j]!.block.text ?? "").trim();
        if (!nt) continue;
        seen++;
        if (FOLLOW_RE.test(nt)) {
          followed = true;
          break;
        }
      }
      if (!followed) continue;
      // 向后找上一题号；同时确认上一题已经有【解析】（否则本块可能是上一题标题续行）
      let prev: number | null = null;
      let hasJiexi = false;
      for (let j = idx - 1; j >= 0; j--) {
        const pt = (seq[j]!.block.text ?? "").trim();
        if (!pt) continue;
        if (SECTION_RE.test(pt)) break;
        if (pt.includes("【解析】")) hasJiexi = true;
        const m = /^\s*([1-9]\d{0,1})\s*[.．、)）]/.exec(pt);
        if (m) {
          prev = Number(m[1]);
          break;
        }
      }
      if (prev === null || !hasJiexi) continue;
      // 向前找下一题号（遇到新章节/专题即停）
      let next: number | null = null;
      for (let j = idx + 1; j < seq.length; j++) {
        const nt = (seq[j]!.block.text ?? "").trim();
        if (!nt) continue;
        if (SECTION_RE.test(nt)) break;
        const m = /^\s*([1-9]\d{0,1})\s*[.．、)）]/.exec(nt);
        if (m) {
          next = Number(m[1]);
          break;
        }
      }
      if (next !== null && next === prev + 1) continue; // 无缺号
      const expected = prev + 1;
      if (expected > 99) continue;
      if (hasNumberedBlock(page.blocks, String(expected), coreOf(t))) continue;
      const prefix = `${expected}. `;
      const newText = prefix + t;
      const oldText = block.text ?? "";
      block.text = newText;
      block.firstLine = prefix + ((block.firstLine ?? oldText).trimStart());
      claimed.add(block);
      report.prefixRepaired++;
      report.items.push({
        page: page.index,
        pageNo: page.index + 1,
        kind: "prefix-structural",
        blockIndex: (block as { i?: number }).i ?? -1,
        from: oldText.slice(0, 120),
        to: newText.slice(0, 120),
        source: `结构推断：上一题 #${prev}${next !== null ? `，下一题 #${next}` : ""}`,
      });
    }
  }

  return report;
}
