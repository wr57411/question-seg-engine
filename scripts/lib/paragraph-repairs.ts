/**
 * paragraph-repairs.ts —— 转换后段落修复（纯函数，不依赖 DOM / 文件）
 *
 * 两类 OXR 上游缺陷在「逐行成块」后表现为可见错位：
 *  1) 行首题号被上游漏识别（白字/红色徽章题号）→ 该块左侧留了题号位，文本却从 `[2025…` 开始；
 *     若不补，题号不仅看不见，引擎也切不出这道题（题量少、题号重复）。
 *  2) 公式尾巴/选项字母串行：`$v$D.`（上一行 C 的 v 粘到 D 前）、`$5v$B.`、
 *     或 `C.` 单独成块与正文分开。
 *
 * 修复只动 block 文本与必要 bbox，不猜内容：每处 mutation 都可由同页几何/相邻块复现。
 */
import { emWidthOf, renderedTextOf } from "../../stages/font-metrics.js";

export interface RepairLine {
  bbox?: [number, number, number, number];
  font_size?: number;
  spans?: { content?: string; font_size?: number; image_path?: string; html?: string }[];
}
export interface RepairBlock {
  type?: string;
  bbox?: [number, number, number, number];
  lines?: RepairLine[];
  blocks?: { lines?: { spans?: { content?: string; image_path?: string; html?: string }[] }[] }[];
}
export interface RepairPage {
  page_size?: [number, number] | { w?: number; h?: number };
  para_blocks?: RepairBlock[];
  [k: string]: unknown;
}

function pageWidthOf(page: RepairPage): number {
  const ps = page.page_size;
  if (Array.isArray(ps)) return Number(ps[0]) || 596;
  return Number(ps?.w) || 596;
}

export function blockText(b: RepairBlock): string {
  if (!b.lines?.length) return "";
  return b.lines
    .map((l) => (l.spans ?? []).map((s) => String(s.content ?? "")).join(""))
    .join("\n");
}

export function setBlockText(b: RepairBlock, text: string): void {
  if (!b.lines?.length) return;
  const first = b.lines[0]!;
  if (!first.spans?.length) {
    first.spans = [{ content: text, font_size: first.font_size ?? 11 }];
    return;
  }
  first.spans[0]!.content = text;
  // 转换器产出的段落行只有 1 个 span；若外部测试/数据带多 span，清掉余项避免重复显示
  if (first.spans.length > 1) first.spans.splice(1);
  if (b.lines.length > 1) b.lines.length = 1;
}

function fontOf(b: RepairBlock): number {
  return Number(b.lines?.[0]?.font_size ?? 11) || 11;
}

/** 把行首的 `$公式$` 片段并回上一块文本末尾（相邻数学段合并成一个 `$...$`） */
export function mergeMathTail(prevText: string, frag: string): string {
  const fm = /^\$([^$\n]+)\$$/.exec(frag.trim());
  if (!fm) return prevText + frag;
  const inner = fm[1]!;
  const pm = /^(.*?)\$([^$\n]+)\$$/s.exec(prevText);
  if (pm) return `${pm[1]}$${pm[2]}${inner}$`;
  return `${prevText}$${inner}$`;
}

function isOptionMarker(s: string): boolean {
  return /^[A-D][.．、]$/.test(s.trim());
}

/**
 * 修复选项串行/分离。
 * 返回 { movedTail, loneMerged }（供统计与测试）。
 */
export function repairOptionMarkers(pages: RepairPage[]): { movedTail: number; loneMerged: number } {
  let movedTail = 0;
  let loneMerged = 0;
  for (const page of pages) {
    const blocks = page.para_blocks ?? [];
    const W = pageWidthOf(page);
    for (let i = 0; i < blocks.length; i++) {
      const cur = blocks[i]!;
      if (cur.type !== "text" || !cur.bbox) continue;
      const text = blockText(cur);
      const trimmed = text.trim();
      if (!trimmed) continue;

      // ① 行首 `$公式$` 紧贴 B./C./D. → 把公式还给上一块，当前块保留选项字母
      const m = /^\s*(\$[^$\n]+\$)\s*([A-D][.．、])\s*/s.exec(text);
      if (m) {
        const prev = blocks[i - 1];
        if (prev && prev.type === "text" && prev.bbox) {
          const sameColumn = (prev.bbox[0] + prev.bbox[2]) / 2 < W / 2 === (cur.bbox[0] + cur.bbox[2]) / 2 < W / 2;
          const gap = cur.bbox[1] - prev.bbox[3];
          if (sameColumn && gap >= -6 && gap <= 28) {
            const frag = m[1]!;
            const marker = m[2]!;
            const rest = text.slice(m[0].length);
            const prevText = blockText(prev);
            setBlockText(prev, mergeMathTail(prevText, frag));
            // 给上一块补出公式并入后的右边界，避免展示层按旧 bbox 收窄又把字缩回去
            const addW = emWidthOf(renderedTextOf(frag)) * fontOf(prev);
            prev.bbox[2] = Math.min(W - 4, Math.max(prev.bbox[2], prev.bbox[2] + addW));
            setBlockText(cur, `${marker}${rest.startsWith(" ") ? "" : " "}${rest}`.replace(/\s+$/, ""));
            movedTail++;
            continue;
          }
        }
      }

      // ② 选项字母单独成块 `C.` → 并到下一行正文前
      if (isOptionMarker(trimmed)) {
        const next = blocks[i + 1];
        if (next && next.type === "text" && next.bbox) {
          const sameColumn = (next.bbox[0] + next.bbox[2]) / 2 < W / 2 === (cur.bbox[0] + cur.bbox[2]) / 2 < W / 2;
          const gap = next.bbox[1] - cur.bbox[3];
          const nextText = blockText(next).trimStart();
          if (sameColumn && gap >= -4 && gap <= 26 && nextText && !isOptionMarker(nextText)) {
            setBlockText(next, `${trimmed} ${nextText}`);
            blocks.splice(i, 1);
            i--;
            loneMerged++;
          }
        }
      }
    }
  }
  return { movedTail, loneMerged };
}

const QUESTION_AT_START = /^(\d{1,2})(?!\d)\s*(?:[.．、]\s*)?(?=\[|【|多选|20\d{2}|新[考情题模课设角]|易错|情境)/;
const MISSING_START = /^(\[|【|多选|20\d{2}|新[考情题模课设角]|情境)/;
const SECTION_HEAD = /^(考点|专题|题型|基础双练|高考考向练|新模型|新趋势|创新1\+1)/;
const VARIANT_LABEL = /^(条件变式|模型变式|图像变式|情境变式|设问变式|命题变式|方法总结|规律总结)$/;
const OPTION_LINE = /^[A-D][.．、]/;
const SUB_QUESTION = /^[（(]\d+[)）④]/;

function median(xs: number[]): number {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)] ?? NaN;
}

/**
 * 补回被 OXR 漏掉的题号（只补「题首几何位 + 文本以题源括号开头」的块）。
 * 编号从同一小节里前后的强题号反推；不连续/推断不出的位置不猜。
 */
export function repairMissingQuestionNumbers(pages: RepairPage[]): { fixed: { page: number; number: number; text: string }[] } {
  const fixed: { page: number; number: number; text: string }[] = [];
  // 每页左右栏「已带题号的题首 x0」中位数 = 题号块应有的左边界
  const refs: { L: number[]; R: number[] }[] = pages.map((page) => {
    const r: { L: number[]; R: number[] } = { L: [], R: [] };
    const W = pageWidthOf(page);
    for (const b of page.para_blocks ?? []) {
      if (b.type !== "text" || !b.bbox) continue;
      const t = blockText(b).trim();
      if (!QUESTION_AT_START.test(t)) continue;
      ((b.bbox[0] + b.bbox[2]) / 2 < W / 2 ? r.L : r.R).push(b.bbox[0]);
    }
    return r;
  });

  interface Entry {
    page: number;
    block: RepairBlock;
    kind: "section" | "rec" | "cand";
    value?: number;
  }
  const flat: Entry[] = [];
  pages.forEach((page, pi) => {
    const W = pageWidthOf(page);
    const medL = median(refs[pi]!.L);
    const medR = median(refs[pi]!.R);
    let prevText = "";
    let prevLine: { bbox: [number, number, number, number]; font: number } | null = null;
    for (const b of page.para_blocks ?? []) {
      if (b.type !== "text" || !b.bbox) continue;
      const t = blockText(b).trim();
      if (!t) continue;
      if (SECTION_HEAD.test(t)) {
        prevLine = null;
        prevText = t;
        flat.push({ page: pi + 1, block: b, kind: "section" });
        continue;
      }
      const qm = QUESTION_AT_START.exec(t);
      if (qm) {
        flat.push({ page: pi + 1, block: b, kind: "rec", value: Number(qm[1]) });
        prevLine = { bbox: b.bbox, font: fontOf(b) };
        prevText = t;
        continue;
      }
      if (/^\[限时/.test(t) || VARIANT_LABEL.test(t) || OPTION_LINE.test(t) || SUB_QUESTION.test(t) || !MISSING_START.test(t)) {
        prevText = t;
        prevLine = { bbox: b.bbox, font: fontOf(b) };
        continue;
      }
      // 紧跟在「条件变式/模型变式」等变式标签下的题干：原卷本来就不编号，不补
      if (/变式\s*$/.test(prevText) || VARIANT_LABEL.test(prevText)) {
        prevText = t;
        prevLine = { bbox: b.bbox, font: fontOf(b) };
        continue;
      }
      const bb = b.bbox;
      const med = (bb[0] + bb[2]) / 2 < W / 2 ? medL : medR;
      // 同一栏上方紧邻「设问变式/模型变式…」标签：整块是变式框内的题，不编号
      const inVariantBox = (page.para_blocks ?? []).some((lb) => {
        if (lb.type !== "text" || !lb.bbox) return false;
        const lt = blockText(lb).trim();
        if (!/变式\s*$/.test(lt) && !VARIANT_LABEL.test(lt)) return false;
        const sameCol = ((lb.bbox[0] + lb.bbox[2]) / 2 < W / 2) === ((bb[0] + bb[2]) / 2 < W / 2);
        const gap = bb[1] - lb.bbox[3];
        return sameCol && gap >= -3 && gap <= 24;
      });
      if (inVariantBox) { prevText = t; prevLine = { bbox: bb, font: fontOf(b) }; continue; }
      if (Number.isFinite(med) && Math.abs(bb[0] - med) <= 28) {
        // 紧接在上一行正文下方的同栏块是题干/出处续行，不是新题；
        // 但上一块是选项行（D. …）时说明上一题已结束，本块是新题首（p30 #2）
        if (prevLine) {
          const sameCol = ((prevLine.bbox[0] + prevLine.bbox[2]) / 2 < W / 2) === ((bb[0] + bb[2]) / 2 < W / 2);
          const gap = bb[1] - prevLine.bbox[3];
          const prevIsOption = OPTION_LINE.test(prevText) || /^[A-D][.．、]\s*\S/.test(prevText);
          if (sameCol && !prevIsOption && Math.abs(bb[0] - prevLine.bbox[0]) <= 28 && gap >= -3 && gap <= Math.max(18, prevLine.font * 1.5)) {
            prevText = t;
            prevLine = { bbox: b.bbox, font: fontOf(b) };
            continue;
          }
        }
        flat.push({ page: pi + 1, block: b, kind: "cand" });
      }
      prevText = t;
      prevLine = { bbox: b.bbox, font: fontOf(b) };
    }
  });

  // 按小节切段后统一编号：强题号是锚点，候选按顺序填在锚点之间/前后
  let segStart = 0;
  const flush = (end: number): void => {
    const seg = flat.slice(segStart, end);
    const recs = seg.map((e, i) => ({ e, i })).filter((x) => x.e.kind === "rec" && Number.isFinite(x.e.value));
    const cands = seg.map((e, i) => ({ e, i })).filter((x) => x.e.kind === "cand");
    if (!cands.length) return;
    if (!recs.length) {
      // 没有强题号可参照：只能按该节第 1 题起编号（教材题册均从 1 起）
      cands.forEach((c, k) => assign(c.e, k + 1));
      return;
    }
    // 候选 → 下一个强题号（含中间候选数）反推
    for (const c of cands) {
      let val: number | null = null;
      const nextRec = recs.find((r) => r.i > c.i);
      if (nextRec && typeof nextRec.e.value === "number") {
        const between = cands.filter((x) => x.i > c.i && x.i < nextRec.i).length;
        const v = nextRec.e.value - between - 1;
        if (v >= 1) val = v;
      }
      if (val === null) {
        const prevRec = [...recs].reverse().find((r) => r.i < c.i);
        if (prevRec && typeof prevRec.e.value === "number") {
          const between = cands.filter((x) => x.i > prevRec.i && x.i < c.i).length;
          val = prevRec.e.value + between + 1;
        }
      }
      if (val !== null) assign(c.e, val);
    }
    function assign(e: Entry, n: number): void {
      const old = blockText(e.block).trim();
      setBlockText(e.block, `${n} ${old}`);
      fixed.push({ page: e.page, number: n, text: old.slice(0, 32) });
    }
  };
  for (let i = 0; i < flat.length; i++) {
    if (flat[i]!.kind === "section") {
      flush(i);
      segStart = i + 1;
    }
  }
  flush(flat.length);
  return { fixed };
}
