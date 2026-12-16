/**
 * OCR 整页全文补「章标题」（2026-12-16，主链/profile 导出器共用）
 *
 * ## 为什么需要
 * 答案册的章标题印成**装饰字体横幅**，OXR 有时只返回一个 `image` 块（无文字），
 * 规则引擎读不到 `第N章 …` ⇒ 该章之后的题**沿用上一章章号** ⇒ 配对按章门控全灭。
 * 实测《27版答案解析》：16 章里 layout 只认出 6 个章标题（1/5/6/8/12/13），
 * 其余 10 章的题全部并进前一章（章1 挤了 250 条 vs 题册 72 题）⇒ 配对 342/967。
 * 而 `ocr-page-fill.json` 的整页 OCR 全文里读到了其中 7 个（2/4/7/9/10/11/14），
 * 但既有注入只补「题号行」（`injectOcrQuestionLines` / `injectOcrFullTextLines`），
 * 章标题不在其列 ⇒ 文本在缓存里躺着却没进切题流。
 * 同型问题：《6维解析册》缺 `第八章 静电场`（p41 首行），导致题册第 8 章 57 题全未配对。
 *
 * ## 判据（宁可漏，不补错）
 * 1. 只认**页首 1–2 行**里的 `第N章 …`（`matchFirstLine` 判为 `chapter`）；
 *    正文里偶发的同形句（「第3章讲过…」）不在页首 ⇒ 不认。
 * 2. 行长 ≤ 30 字符（章标题短；长句不是标题）。
 * 3. **文档内按章号去重**：该章号在已有块（layout / corrections / 先前注入）里出现过 ⇒ 跳过。
 *    同页已有同文块 ⇒ 跳过。
 * 4. 位置不猜：取**同文档已有章标题块的几何中位数**（x0/x1/y/高 相对页宽高的比例）——
 *    同一本书的章标题版式一致；文档内一个章标题都没有时才退回页面等比默认。
 *    这样注入块的 bbox 跨栏（`isSpanningBlock`），阅读顺序排在正文之前、上下文对同页题生效。
 * 5. 注入块带 `fromOcr: true`（展示层候选样式；不静默替换，与既有 OCR 补行同口径）。
 *
 * 不进：`ocr-page-fill.json` 缺失/坏掉 → 返回 errors，导出器按既有 OCR 输入异常展示（不静默）。
 *
 * 注意：本模块**不 import 引擎**（匹配谓词由调用方传入），避免主链与 profile 的
 * patterns 差异被单方面覆盖。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type HeadingBBox = [number, number, number, number];

interface HeadingBlockLike {
  kind: string;
  bbox: HeadingBBox;
  text?: string;
  firstLine?: string;
  fromOcr?: boolean;
  lineCount?: number;
  maxFontSize?: number;
  fromCorrection?: boolean;
}

interface HeadingPageLike {
  index: number;
  width?: number;
  height?: number;
  blocks: HeadingBlockLike[];
}

export interface HeadingDocLike {
  pages: HeadingPageLike[];
}

export interface ChapterLineMatch {
  kind: string;
  captured?: string;
}

export interface OcrHeadingInjectReport {
  /** 实际注入的章标题块数 */
  injected: number;
  /** 判为章标题但文档已有该章号（或同页已有同文块）而跳过的次数 */
  skipped: number;
  /** OCR 输入异常（文件缺失不算错，结构坏/读不动才报） */
  errors: string[];
  /** 注入明细（页号 1 基、章号、原行） */
  items: { page: number; chapter: string; text: string }[];
}

/** 章标题行长上限（字符） */
const MAX_HEADING_CHARS = 30;
/** 只认页首几行（滤掉空行后的序号，1 基） */
const TOP_LINES = 2;
/** 无同文档章标题可参照时的等比默认 */
const DEFAULT_GEOM = { x0: 0.2, x1: 0.8, y: 0.06, h: 0.016 };

function median(xs: number[], fallback: number): number {
  const s = xs.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return fallback;
  return s[Math.floor(s.length / 2)]!;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * 注入缺失的章标题块（原地修改 doc.pages[].blocks）。
 *
 * @param matchFirstLine 引擎的行首分类器（`src/patterns.ts` 的 `matchFirstLine`）
 */
export function injectOcrChapterHeadings(
  doc: HeadingDocLike,
  outDir: string,
  matchFirstLine: (line: string) => ChapterLineMatch,
): OcrHeadingInjectReport {
  const report: OcrHeadingInjectReport = { injected: 0, skipped: 0, errors: [], items: [] };
  const path = join(outDir, "ocr-page-fill.json");
  if (!existsSync(path)) return report;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    report.errors.push(`ocr-page-fill.json 读不动：${(e as Error).message}`);
    return report;
  }
  const pages = (data as { pages?: unknown })?.pages;
  if (!Array.isArray(pages)) {
    report.errors.push("ocr-page-fill.json 结构异常：pages 不是数组");
    return report;
  }

  // ① 文档已有章号 + 同文档章标题几何（相对页宽高）
  const have = new Set<string>();
  const xs0: number[] = [];
  const xs1: number[] = [];
  const ys: number[] = [];
  const hs: number[] = [];
  for (const pg of doc.pages) {
    const W = num(pg.width) ?? 0;
    const H = num(pg.height) ?? 0;
    for (const b of pg.blocks) {
      if (b.kind !== "text") continue;
      const first = (b.firstLine ?? b.text ?? "").split("\n")[0] ?? "";
      const m = matchFirstLine(first.trim());
      if (m.kind !== "chapter" || !m.captured) continue;
      have.add(String(m.captured));
      if (W > 0 && H > 0) {
        xs0.push(b.bbox[0] / W);
        xs1.push(b.bbox[2] / W);
        ys.push(b.bbox[1] / H);
        hs.push(Math.max(1, b.bbox[3] - b.bbox[1]) / H);
      }
    }
  }
  const geom = {
    x0: median(xs0, DEFAULT_GEOM.x0),
    x1: median(xs1, DEFAULT_GEOM.x1),
    y: median(ys, DEFAULT_GEOM.y),
    h: median(hs, DEFAULT_GEOM.h),
  };

  // ② 逐页扫 OCR 全文的页首行
  for (const rawPg of pages as { page?: unknown; fullText?: unknown }[]) {
    if (!rawPg || typeof rawPg.fullText !== "string" || !rawPg.fullText || typeof rawPg.page !== "number") continue;
    const page = doc.pages.find((p) => p.index === rawPg.page);
    if (!page) continue;
    const lines = rawPg.fullText.split("\n").map((s) => s.trim()).filter(Boolean);
    const top = Math.min(lines.length, TOP_LINES);
    for (let i = 0; i < top; i++) {
      const line = lines[i]!;
      if (line.length > MAX_HEADING_CHARS) continue;
      const m = matchFirstLine(line);
      if (m.kind !== "chapter" || !m.captured) continue;
      const chapter = String(m.captured);
      if (have.has(chapter)) {
        report.skipped++;
        continue;
      }
      const dup = page.blocks.some((b) => b.kind === "text" && (b.text ?? "").trim() === line);
      if (dup) {
        report.skipped++;
        continue;
      }
      const W = num(page.width) ?? 596;
      const H = num(page.height) ?? 842;
      const h = Math.max(8, Math.round(H * geom.h));
      const y0 = Math.round(H * geom.y);
      const block: HeadingBlockLike = {
        kind: "text",
        bbox: [Math.round(W * geom.x0), y0, Math.round(W * geom.x1), y0 + h],
        text: line,
        firstLine: line,
        lineCount: 1,
        maxFontSize: h,
        fromOcr: true,
      };
      page.blocks.push(block);
      have.add(chapter);
      report.injected++;
      report.items.push({ page: page.index, chapter, text: line });
    }
  }
  return report;
}
