/**
 * 选择题缺失选项自动补回（2026-12-17，反馈 fb-20261217T041926-o6hu）
 *
 * ## 为什么需要
 * OXR/上游会整行漏掉某个选项（实测 2023 合订本 p16 第5题只切出 B/C/D，A 行在原卷与
 * 整页 OCR `fullText` 里都清晰存在）⇒ 引擎已标 `选项缺键/选项组数量异常` 待人审。
 * 用户要求「脚本能发现并补上，而不是让我人工审查中发现」。
 *
 * ## 判据（宁可漏，不补错）
 * 只处理 `type === "choice"` 且 `options` 里出现 A–D 部分键的题（键必须是 A–D，至少已见 2 个）；
 * 缺哪个键就只找以该键开头（`^\\s*A[.．、)）]`）的整行：
 *   1. **整页 OCR 候选**（`ocr-page-fill.json` / `ocr-fill.json`）按 `raw` 原行分组、几何并集；
 *      用 `ocr-fill-guard` 同样的内容判重（该行已在本页块里就跳过）+ 题内现有选项块几何邻近
 *      （同栏、距选项组 bbox 最近）匹配；命中即注入块（bbox 取组并集）。
 *   2. 没有候选时退回 `fullText`：仅当同页存在**唯一**未覆盖的同键行才用，几何按相邻
 *      选项块的位置放置（缺 A 放 B 上方；缺中间键放后一键上方；缺尾键放前一键下方）。
 * 注入块带 `fromOcr: true` + `ocrRepair: true`（来源可追溯；展示层即使关闭 OCR 补行提示
 * 也保留该内容，避免「关掉补行选项就丢」）。是否真正采用由调用方重跑切题决定。
 *
 * 本模块不 import 引擎（结构与谓词由调用方传入），主链/profile 导出器共用同一实现。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PageContentIndex, normOcrContent, type OcrFillCandidate } from "./ocr-fill-guard.js";

export interface RepairBlockLike {
  kind: string;
  bbox: number[];
  text?: string;
  firstLine?: string;
  lineCount?: number;
  maxFontSize?: number;
  fromOcr?: boolean;
  ocrRepair?: boolean;
  [key: string]: unknown;
}

export interface RepairPageLike {
  index: number;
  width?: number;
  height?: number;
  blocks: RepairBlockLike[];
}

export interface RepairDocLike {
  pages: RepairPageLike[];
}

export interface RepairQuestionLike {
  id: string;
  type: string;
  options?: { key?: string; text?: string }[];
}

export interface RepairResultLike {
  questions: RepairQuestionLike[];
}

export interface OptionRepairItem {
  page: number;
  pageNo: number;
  questionId: string;
  key: string;
  text: string;
  bbox: number[];
  source: "candidate" | "fulltext";
}

export interface OptionRepairReport {
  repaired: number;
  skipped: number;
  errors: string[];
  items: OptionRepairItem[];
}

interface OcrPageRecord {
  page: number;
  fullText?: string;
  items?: OcrFillCandidate[];
}

const EXPECTED_KEYS = ["A", "B", "C", "D"] as const;
const OPTION_LINE_RE = /^\s*([A-H])\s*[.．、)）]\s*(\S[\s\S]*)$/;
const OTHER_OPTION_MARK_RE = /(?:^|\s)[B-H]\s*[.．、)）]\s*\S/;

export function parseOptionLine(text: string): { key: string; line: string; body: string } | null {
  const first = String(text ?? "").split("\n")[0]?.trim() ?? "";
  if (!first || first.length > 160) return null;
  const m = OPTION_LINE_RE.exec(first);
  if (!m) return null;
  const key = m[1]!;
  const body = (m[2] ?? "").trim();
  if (normOcrContent(body).length < 2) return null;
  if (OTHER_OPTION_MARK_RE.test(body)) return null;
  return { key, line: first, body };
}

function isBox(v: unknown): v is [number, number, number, number] {
  return Array.isArray(v) && v.length >= 4 && v.every((x) => typeof x === "number" && Number.isFinite(x));
}

function unionBox(boxes: number[][]): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    if (!isBox(b)) continue;
    const [bx0, by0, bx1, by1] = b;
    x0 = Math.min(x0, bx0);
    y0 = Math.min(y0, by0);
    x1 = Math.max(x1, bx1);
    y1 = Math.max(y1, by1);
  }
  return Number.isFinite(x0) && x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

function verticalDistance(a: number[], b: number[]): number {
  const a0 = a[0] ?? 0, a1 = a[1] ?? 0, a2 = a[2] ?? 0, a3 = a[3] ?? 0;
  const b0 = b[0] ?? 0, b1 = b[1] ?? 0, b2 = b[2] ?? 0, b3 = b[3] ?? 0;
  if (a3 < b1) return b1 - a3;
  if (b3 < a1) return a1 - b3;
  return 0;
}

function xOverlaps(a: number[], b: number[]): boolean {
  return Math.min(a[2] ?? 0, b[2] ?? 0) - Math.max(a[0] ?? 0, b[0] ?? 0) > 0;
}

function readOcrRecords(outDir: string, errors: string[]): OcrPageRecord[] {
  const pages: OcrPageRecord[] = [];
  for (const name of ["ocr-fill.json", "ocr-page-fill.json"]) {
    const path = join(outDir, name);
    if (!existsSync(path)) continue;
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(path, "utf8"));
    } catch (e) {
      errors.push(`${name} 读不动：${(e as Error).message}`);
      continue;
    }
    const rawPages = (data as { pages?: unknown })?.pages;
    if (!Array.isArray(rawPages)) {
      errors.push(`${name} 结构异常：pages 不是数组`);
      continue;
    }
    for (const p of rawPages as OcrPageRecord[]) {
      if (!p || typeof p.page !== "number") continue;
      if (Array.isArray(p.items)) {
        for (const it of p.items) {
          if (!it || typeof it !== "object" || !isBox(it.bbox)) continue;
          if (typeof it.text !== "string" && typeof it.raw !== "string") continue;
          const hit = pages.find((x) => x.page === p.page);
          if (hit) hit.items!.push(it);
          else pages.push({ page: p.page, items: [it], fullText: p.fullText });
        }
      }
      if (typeof p.fullText === "string" && p.fullText) {
        const hit = pages.find((x) => x.page === p.page);
        if (hit) hit.fullText = hit.fullText || p.fullText;
        else pages.push({ page: p.page, fullText: p.fullText, items: [] });
      }
    }
  }
  return pages;
}

interface CandidateGroup {
  raw: string;
  text: string;
  key: string;
  body: string;
  bbox: [number, number, number, number];
  used: boolean;
}

interface QuestionInfo {
  q: RepairQuestionLike;
  page: RepairPageLike;
  pageNo: number;
  pageIndex: number;
  present: Map<string, { key: string; text: string; block: RepairBlockLike | null }>;
  missing: string[];
}

function findOptionBlock(page: RepairPageLike, key: string, optionText: string): RepairBlockLike | null {
  const want = normOcrContent(optionText).slice(0, 12);
  if (!want) return null;
  const keyRe = new RegExp(`^\\s*${key}\\s*[.．、)）]`);
  for (const b of page.blocks) {
    if (b.kind !== "text" || !b.text || !isBox(b.bbox)) continue;
    if (!keyRe.test(b.text.trim())) continue;
    if (normOcrContent(b.text).includes(want)) return b;
  }
  return null;
}

function injectBlock(page: RepairPageLike, bbox: number[], text: string): void {
  page.blocks.push({
    kind: "text",
    bbox,
    text,
    firstLine: text.split("\n")[0] ?? text,
    lineCount: 1,
    maxFontSize: 0,
    fromOcr: true,
    ocrRepair: true,
  });
}

/** 原地修复 doc.pages[].blocks；返回可审计报告。 */
export function repairMissingChoiceOptions(
  doc: RepairDocLike,
  outDir: string,
  result: RepairResultLike,
): OptionRepairReport {
  const report: OptionRepairReport = { repaired: 0, skipped: 0, errors: [], items: [] };
  const records = readOcrRecords(outDir, report.errors);
  const recordByPage = new Map<number, OcrPageRecord>();
  for (const r of records) {
    const hit = recordByPage.get(r.page);
    if (hit) {
      if (Array.isArray(r.items)) hit.items = [...(hit.items ?? []), ...r.items];
      if (r.fullText && !hit.fullText) hit.fullText = r.fullText;
    } else recordByPage.set(r.page, { ...r, items: [...(r.items ?? [])] });
  }

  const pageByIndex = new Map(doc.pages.map((p) => [p.index, p]));
  /** 每页的候选组（延迟构建） */
  const groupsByPage = new Map<number, { groups: CandidateGroup[]; index: PageContentIndex }>();
  const questionInfos: QuestionInfo[] = [];

  for (const q of result.questions ?? []) {
    if (q.type !== "choice") continue;
    const m = /:p(\d+):q\d+$/.exec(q.id);
    if (!m) continue;
    const pageIndex = Number(m[1]);
    const page = pageByIndex.get(pageIndex);
    if (!page) continue;
    const opts = Array.isArray(q.options) ? q.options : [];
    if (opts.length < 2) continue;
    const present = new Map<string, { key: string; text: string; block: RepairBlockLike | null }>();
    let foreignKey = false;
    for (const o of opts) {
      const key = String(o.key ?? "").trim();
      if (!EXPECTED_KEYS.includes(key as (typeof EXPECTED_KEYS)[number])) {
        foreignKey = true;
        break;
      }
      present.set(key, { key, text: String(o.text ?? ""), block: null });
    }
    if (foreignKey || present.size < 2 || present.size >= EXPECTED_KEYS.length) continue;
    const missing = EXPECTED_KEYS.filter((k) => !present.has(k));
    if (!missing.length) continue;
    for (const [key, info] of present) info.block = findOptionBlock(page, key, info.text);
    questionInfos.push({ q, page, pageNo: page.index + 1, pageIndex, present, missing });
  }

  for (const info of questionInfos) {
    const { page, pageIndex } = info;
    const rec = recordByPage.get(pageIndex);
    if (!rec && !info.missing.length) continue;

    // 逐页初始化候选组（用当前页块内容判重；已注入的块也参与判重）
    let built = groupsByPage.get(pageIndex);
    if (!built) {
      const contentIdx = new PageContentIndex(page.blocks.map((b) => String(b.text ?? "")).join(""));
      const byRaw = new Map<string, CandidateGroup>();
      for (const it of rec?.items ?? []) {
        if (!it.accepted || !isBox(it.bbox)) continue;
        const raw = (String(it.raw ?? "").trim() || String(it.text ?? "").trim()).split("\n")[0]?.trim() ?? "";
        const parsed = parseOptionLine(raw);
        if (!parsed || !EXPECTED_KEYS.includes(parsed.key as (typeof EXPECTED_KEYS)[number])) continue;
        if (contentIdx.isCovered(raw, 0.68, 4)) continue;
        const cur = byRaw.get(raw);
        if (cur) {
          const ub = unionBox([cur.bbox, it.bbox]);
          if (ub) cur.bbox = ub;
        } else {
          byRaw.set(raw, {
            raw,
            text: raw,
            key: parsed.key,
            body: parsed.body,
            bbox: [it.bbox[0]!, it.bbox[1]!, it.bbox[2]!, it.bbox[3]!],
            used: false,
          });
        }
      }
      built = { groups: [...byRaw.values()], index: contentIdx };
      groupsByPage.set(pageIndex, built);
    }

    const siblingBoxes = [...info.present.values()]
      .map((x) => x.block?.bbox)
      .filter((x): x is number[] => isBox(x));
    const qBox = unionBox(siblingBoxes);

    for (const missingKey of info.missing) {
      const allSiblingBlocks = [...info.present.values()]
        .map((x) => ({ key: x.key, block: x.block }))
        .filter((x): x is { key: string; block: RepairBlockLike } => !!x.block && isBox(x.block.bbox));
      if (!qBox || !allSiblingBlocks.length) {
        report.skipped++;
        continue;
      }
      // ① 候选组：同栏 + 几何邻近 + 未被占用
      const candidates = built.groups.filter((g) => {
        if (g.used || g.key !== missingKey) return false;
        if (
          !xOverlaps(g.bbox, qBox) &&
          Math.abs((g.bbox[0]! + g.bbox[2]!) / 2 - (qBox[0]! + qBox[2]!) / 2) > 80
        ) {
          return false;
        }
        const dist = verticalDistance(g.bbox, qBox);
        return dist <= 120;
      });
      candidates.sort((a, b) => verticalDistance(a.bbox, qBox) - verticalDistance(b.bbox, qBox));
      const chosen = candidates[0];
      if (chosen) {
        chosen.used = true;
        injectBlock(page, chosen.bbox, chosen.text);
        report.repaired++;
        report.items.push({
          page: pageIndex,
          pageNo: page.index + 1,
          questionId: info.q.id,
          key: missingKey,
          text: chosen.text,
          bbox: [...chosen.bbox],
          source: "candidate",
        });
        continue;
      }

      // ② fullText 兜底：同页唯一未覆盖的同键行 + 相邻选项块几何。
      // 必须按 OCR 全文**行序**验证归属：缺失键的行要紧挨该题相邻选项行
      // （缺 A 在 B 行前、缺 D 在最后选项行后、缺中间键夹在前后选项行之间，间隔 ≤3 行）。
      // 反例（2026-12-17 实测 p89 q5）：原书该题只有 A/B/C 三选项，同页 q2 的 D 行在
      // q5 之前十几行——不验行序就会把别题的 D 贴到 q5 上（造假选项）。
      const lines = String(rec?.fullText ?? "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const optionLineIndex = (key: string, optText: string): number => {
        const want = normOcrContent(optText).slice(0, 12);
        if (!want) return -1;
        return lines.findIndex((line) => {
          const p = parseOptionLine(line);
          return !!p && p.key === key && normOcrContent(p.body).includes(want);
        });
      };
      const prevKey = [...EXPECTED_KEYS].reverse().find((k) => k < missingKey && info.present.has(k));
      const nextKey = EXPECTED_KEYS.find((k) => k > missingKey && info.present.has(k));
      const prevIdx = prevKey ? optionLineIndex(prevKey, info.present.get(prevKey)!.text) : -1;
      const nextIdx = nextKey ? optionLineIndex(nextKey, info.present.get(nextKey)!.text) : -1;
      if (prevIdx < 0 && nextIdx < 0) {
        report.skipped++;
        continue;
      }
      const usable = lines.filter((line, idx) => {
        const p = parseOptionLine(line);
        if (!p || p.key !== missingKey) return false;
        if (built!.index.isCovered(line, 0.68, 4) || normOcrContent(line).length < 4) return false;
        if (prevIdx >= 0 && !(idx > prevIdx && idx - prevIdx <= 3)) return false;
        if (nextIdx >= 0 && !(idx < nextIdx && nextIdx - idx <= 3)) return false;
        return true;
      });
      if (usable.length !== 1) {
        report.skipped++;
        continue;
      }
      const line = usable[0]!;
      const nextBlock = nextKey ? info.present.get(nextKey)?.block : null;
      const prevBlock = prevKey ? info.present.get(prevKey)?.block : null;
      let bbox: number[] | null = null;
      if (nextBlock && isBox(nextBlock.bbox)) {
        const h = Math.max(8, nextBlock.bbox[3] - nextBlock.bbox[1]);
        const y0 = Math.max(0, nextBlock.bbox[1] - h - 1);
        bbox = [nextBlock.bbox[0], y0, nextBlock.bbox[2], y0 + h];
      } else if (prevBlock && isBox(prevBlock.bbox)) {
        const h = Math.max(8, prevBlock.bbox[3] - prevBlock.bbox[1]);
        bbox = [prevBlock.bbox[0], prevBlock.bbox[3] + 1, prevBlock.bbox[2], prevBlock.bbox[3] + 1 + h];
      }
      if (!bbox) {
        report.skipped++;
        continue;
      }
      injectBlock(page, bbox, line);
      report.repaired++;
      report.items.push({
        page: pageIndex,
        pageNo: page.index + 1,
        questionId: info.q.id,
        key: missingKey,
        text: line,
        bbox: [...bbox],
        source: "fulltext",
      });
    }
  }
  return report;
}
