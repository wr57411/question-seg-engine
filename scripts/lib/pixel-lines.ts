/**
 * pixel-lines.ts —— **像素真值行**：原卷灰度页 → 段落框内「行带 / 字块 / 实测字号 / 折行对齐」。
 *
 * 为什么需要（2026-12-21 保真体检 + 用户焦点「OXR 没有行级坐标，框内对齐/折行跟原卷不一样」）：
 *   OXR 只给段落级 bbox，`content` 没有换行；快照里「每行一块」是 `oxr-convert.ts#wrapByWidth`
 *   按估算字宽贪心模拟折出来的（2023 合订本 p20 题 7 题干 5 行断点全错，原卷题号悬挂缩进也没还原）。
 *   原卷 PDF 内嵌 255–300dpi 扫描图里，**行与行之间的白缝、字与字之间的白缝就是真值**：
 *   在段落 bbox 内做水平投影切行带、列投影切字块，不需要任何新模型，也不需要调其它 OCR。
 *
 * 不触 `BACKLOG N-11` 否决：N-11 否的是「换 PP-StructureV3 模型行框混入补行」（另一模型的框），
 * 这里读的是**原卷图像素本身**；§110 的「V3 行框不可校准」亦不相关。
 *
 * 解耦：只 import 展示层纯函数 `stages/font-metrics.js`（宽度/渲染文本口径与展示层同一把尺子），
 * 不 import 引擎 `src/`。纯函数，无 DOM、无文件 IO，单测见 `tests/pixel-lines.test.ts`。
 */
import { emWidthOf, renderedTextOf } from "../../stages/font-metrics.js";

/** 灰度图（结构兼容 `export-stages.ts#GrayImage`，不反向依赖导出器） */
export interface GrayImg {
  width: number;
  height: number;
  /** 行优先灰度字节（长度 = width×height） */
  data: Uint8Array;
}

/** 快照 pt 坐标框 [x0, y0, x1, y1] */
export type PtBox = [number, number, number, number];

/** 行内的一个字块（列投影连续墨迹，pt） */
export interface InkCluster {
  x0: number;
  x1: number;
  /** 宽（pt） */
  w: number;
}

/** 一条像素行带（pt，快照坐标系） */
export interface InkLine {
  y0: number;
  y1: number;
  x0: number;
  x1: number;
  clusters: InkCluster[];
  /** 行带内墨迹像素总数（用于过滤噪点/标尺线） */
  inkPx: number;
}

export interface ExtractOptions {
  /** 灰度 < 该值算墨（默认 160；121dpi 页图偏淡，300dpi 原卷清晰） */
  inkThreshold?: number;
  /** 行带内/带间白缝 ≤ 该值（pt）合并：治上下标、分式横线把一行切成多条（默认 0.7） */
  bandMergePt?: number;
  /** 同一行内字块间白缝 ≤ 该值（pt）合并为一块：英文字符间距小、汉字字距 ≥1pt（默认 0.45） */
  clusterGapPt?: number;
  /** 一行至少多少墨迹像素才保留（默认 24） */
  minLineInkPx?: number;
  /** 段落框外扩（pt），防 OXR 框偏紧裁掉墨迹边缘（默认 1.0） */
  padPt?: number;
}

export const DEFAULT_EXTRACT: Required<ExtractOptions> = {
  inkThreshold: 160,
  bandMergePt: 0.7,
  clusterGapPt: 0.45,
  minLineInkPx: 24,
  padPt: 1.0,
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * 段落框内按墨迹投影切行带 + 字块（纯函数）。
 *
 * @param img 灰度页图（任意 dpi；由 img.width ÷ pageW 自动换算）
 * @param pageW 页面宽（快照 pt）
 * @param pageH 页面高（快照 pt）
 * @param bbox 段落框（快照 pt）
 */
export function extractInkLines(
  img: GrayImg,
  pageW: number,
  pageH: number,
  bbox: PtBox,
  opts: ExtractOptions = {},
): InkLine[] {
  const o = { ...DEFAULT_EXTRACT, ...opts };
  if (!(pageW > 0) || !(pageH > 0) || img.width <= 0 || img.height <= 0) return [];
  const sx = img.width / pageW;
  const sy = img.height / pageH;
  const X0 = clamp(Math.floor((bbox[0] - o.padPt) * sx), 0, img.width - 1);
  const X1 = clamp(Math.ceil((bbox[2] + o.padPt) * sx), 0, img.width - 1);
  const Y0 = clamp(Math.floor((bbox[1] - o.padPt) * sy), 0, img.height - 1);
  const Y1 = clamp(Math.ceil((bbox[3] + o.padPt) * sy), 0, img.height - 1);
  if (X1 <= X0 || Y1 <= Y0) return [];

  const W = img.width;
  const data = img.data;
  const thr = o.inkThreshold;

  // ── 1. 水平投影：每行墨迹像素数 → 行带（白缝合并 bandMergePt 以内）──
  const rowInk: number[] = new Array(Y1 - Y0 + 1).fill(0);
  for (let y = Y0; y <= Y1; y++) {
    let c = 0;
    const base = y * W;
    for (let x = X0; x <= X1; x++) if (data[base + x]! < thr) c++;
    rowInk[y - Y0] = c;
  }
  const rawBands: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= rowInk.length; i++) {
    const on = i < rowInk.length && rowInk[i]! > 0;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      rawBands.push([start, i - 1]);
      start = -1;
    }
  }
  const mergeGapPx = Math.max(0, o.bandMergePt * sy);
  const bands: [number, number][] = [];
  for (const b of rawBands) {
    const last = bands.at(-1);
    if (last && b[0] - last[1] - 1 <= mergeGapPx) last[1] = b[1];
    else bands.push([b[0], b[1]]);
  }

  // 不退行：单行里的二维公式会让带变高，但答案册实测带高≠两行（342–365pt 是一条含 \frac 的正文行），
  // 故不做「高带硬切」，避免把一行公式行切碎。
  const finalBands = bands;

  // ── 2. 每条行带内列投影切字块 ──
  const out: InkLine[] = [];
  const clusterGapPx = Math.max(0, o.clusterGapPt * sx);
  for (const [ba, bb] of finalBands) {
    const ry0 = Y0 + ba;
    const ry1 = Y0 + bb;
    const colInk: number[] = new Array(X1 - X0 + 1).fill(0);
    let inkPx = 0;
    for (let y = ry0; y <= ry1; y++) {
      const base = y * W;
      for (let x = X0; x <= X1; x++) {
        if (data[base + x]! < thr) {
          colInk[x - X0]!++;
          inkPx++;
        }
      }
    }
    if (inkPx < o.minLineInkPx) continue;
    const runs: [number, number][] = [];
    let cs = -1;
    for (let i = 0; i <= colInk.length; i++) {
      const on = i < colInk.length && colInk[i]! > 0;
      if (on && cs < 0) cs = i;
      if (!on && cs >= 0) {
        runs.push([cs, i - 1]);
        cs = -1;
      }
    }
    const merged: [number, number][] = [];
    for (const r of runs) {
      const last = merged.at(-1);
      if (last && r[0] - last[1] - 1 <= clusterGapPx) last[1] = r[1];
      else merged.push([r[0], r[1]]);
    }
    if (!merged.length) continue;
    // 字形碎片合并：有些汉字/数字在 300dpi 下会被竖白缝切成两块（如「刚」=5.8+3.1、数字 0.48pt 字距），
    // 但只要「白缝 ≤ 0.8pt 且 合并宽 ≤ 1.15×本行中位字块宽」，两块就是同一个字/同一个数的碎片，
    // 合并回去；两个完整 CJK 字（2×10.3pt）永远超过阈值，不会被误并。
    let clusters: InkCluster[] = merged.map(([a, b]) => {
      const x0 = (X0 + a) / sx;
      const x1 = (X0 + b + 1) / sx;
      return { x0, x1, w: x1 - x0 };
    });
    if (clusters.length >= 3) {
      const ws = clusters.map((c) => c.w).filter((w) => w >= 4).sort((a, b) => a - b);
      const med = ws.length ? ws[Math.floor(ws.length / 2)]! : 0;
      if (med >= 5) {
        const limit = 1.15 * med;
        const done: InkCluster[] = [];
        for (const c of clusters) {
          const last = done.at(-1);
          if (last && c.x0 - last.x1 <= 0.8 && last.w + c.w <= limit) {
            last.x1 = c.x1;
            last.w = last.x1 - last.x0;
          } else {
            done.push({ ...c });
          }
        }
        clusters = done;
      }
    }
    out.push({
      y0: ry0 / sy,
      y1: (ry1 + 1) / sy,
      x0: clusters[0]!.x0,
      x1: clusters[clusters.length - 1]!.x1,
      clusters,
      inkPx,
    });
  }
  return out;
}

export interface FontEstimate {
  /** 正文单字宽（pt）≈ 字号（CJK 全角 1em） */
  fontPt: number;
  /** 参与统计的字块数 */
  samples: number;
}

/**
 * 由字块宽实测字号：CJK 单字块宽 ≈ 1em（300dpi 实测 10.1–10.8pt ⇒ 原卷五号 10.5pt）。
 * 做法：取 [5, 22]pt 的字块宽入 0.25pt 直方图找峰（词/数字串大块、标点窄块落入旁瓣），
 * 再取峰 ±0.6pt 内样本的中位数。
 */
export function estimateFontPt(lines: InkLine[], clusterWidthRange: [number, number] = [5, 22]): FontEstimate | null {
  const ws: number[] = [];
  for (const l of lines) for (const c of l.clusters) if (c.w >= clusterWidthRange[0] && c.w <= clusterWidthRange[1]) ws.push(c.w);
  if (ws.length < 3) return null;
  const BIN = 0.25;
  const bins = new Map<number, number>();
  for (const w of ws) {
    const k = Math.round(w / BIN);
    bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  let bestK = -1;
  let bestN = -1;
  for (const [k, n] of [...bins.entries()].sort((a, b) => a[0] - b[0])) {
    // 峰优先取样本多者；同票取较小字宽（汉字块比数字串稳）
    if (n > bestN) {
      bestN = n;
      bestK = k;
    }
  }
  if (bestK < 0) return null;
  const center = bestK * BIN;
  const near = ws.filter((w) => Math.abs(w - center) <= 0.6).sort((a, b) => a - b);
  if (!near.length) return null;
  return { fontPt: near[Math.floor(near.length / 2)]!, samples: near.length };
}

/* ────────────────────────── 文本 → 对齐单元 ────────────────────────── */

export interface AlignUnit {
  /** 原始文本片段（拼回行文本用；公式片段拼回时外面要补 `$`） */
  s: string;
  /** 等效宽（em），与展示层 `emWidthOf(renderedTextOf(...))` 同一把尺子 */
  em: number;
  /** 该片段来自 `$...$` 公式（拼行文本时需成对包 `$`） */
  math?: boolean;
  /** 强制换行（来自 content 里的 `\n`） */
  hardBreak?: boolean;
  /** 行首禁则（不能放在新行行首的标点，DP 断在它前面会加罚） */
  noStart?: boolean;
  /** 空白（对齐时不消耗字块；只参与拼行文本） */
  space?: boolean;
}

const NO_START = new Set(Array.from("、。，；：？！）】》」』〉.,;:?!)]}%°′″”’…·"));
const TWO_D = /\\(?:d|t)?frac(?![A-Za-z])|\\sqrt(?![A-Za-z])|\\begin\{/;

/**
 * 拆分公式内部为可断行单元（只对**线性**公式）：
 * `x-v^{2}` → `x` / `-` / `v^{2}`；`v^{2}` 这类上下标、命令与花括号参数**粘在前一个单元上**。
 * 拼回原片段：所有单元 `s` 顺序拼接 = 原 inner。
 */
function splitLinearTex(inner: string): string[] {
  const out: string[] = [];
  let i = 0;
  const readGroup = (j: number): number => {
    // j 指向 `{` 或单字符；返回消费后的下标
    if (inner[j] === "{") {
      let depth = 0;
      for (let k = j; k < inner.length; k++) {
        if (inner[k] === "\\") {
          k++;
          continue;
        }
        if (inner[k] === "{") depth++;
        else if (inner[k] === "}") {
          depth--;
          if (depth === 0) return k + 1;
        }
      }
      return inner.length;
    }
    if (inner[j] === "\\") {
      let k = j + 1;
      while (k < inner.length && /[A-Za-z]/.test(inner[k]!)) k++;
      if (inner[k] === "{") return readGroup(k);
      return k;
    }
    return Math.min(inner.length, j + 1);
  };
  while (i < inner.length) {
    let frag = "";
    // 先读一个基元（命令或单字符）
    if (inner[i] === "\\") {
      let k = i + 1;
      while (k < inner.length && /[A-Za-z]/.test(inner[k]!)) k++;
      frag = inner.slice(i, k);
      i = k;
    } else {
      frag = inner[i]!;
      i++;
    }
    // 后续紧跟的 `^`/`_` + 参数整体粘上
    while (i < inner.length && (inner[i] === "^" || inner[i] === "_")) {
      const op = inner[i]!;
      const s = i;
      i++;
      if (i < inner.length) i = readGroup(i);
      frag += inner.slice(s, i);
    }
    // 花括号分组无上下标（如 `\mathrm{...}` 已在命令后）：把紧随的 `{...}` 也粘上
    while (i < inner.length && inner[i] === "{") {
      const e = readGroup(i);
      frag += inner.slice(i, e);
      i = e;
    }
    if (frag.length) out.push(frag);
  }
  return out;
}

/**
 * 文本 → 对齐单元（CJK 单字 / 英文数字串 / 单标点 / 公式原子或线性公式子单元）。
 * 空格并入前一单元（不计独立字块，`em` 记 0.3 供宽度估算）。
 */
export function tokenizeAlign(text: string): AlignUnit[] {
  const out: AlignUnit[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      out.push({ s: "\n", em: 0, hardBreak: true });
      i++;
      continue;
    }
    if (ch === " " || ch === "　" || ch === "\t") {
      // 连续空白压成一个（不消耗字块）
      let j = i;
      while (j < text.length && /[ \t　]/.test(text[j]!)) j++;
      out.push({ s: " ", em: 0.3, space: true });
      i = j;
      continue;
    }
    if (ch === "$") {
      // `$$...$$` 行间公式（答案册常把它当行内大公式用）：整段作一个二维公式单元
      if (text[i + 1] === "$") {
        const jj = text.indexOf("$$", i + 2);
        if (jj > i + 1) {
          const seg = text.slice(i, jj + 2);
          const rendered = renderedTextOf(seg);
          out.push({ s: seg, em: Math.max(1.6, emWidthOf(rendered)), math: true });
          i = jj + 2;
          continue;
        }
      }
      const j = text.indexOf("$", i + 1);
      if (j > i) {
        const seg = text.slice(i, j + 1);
        const inner = text.slice(i + 1, j);
        if (TWO_D.test(inner)) {
          const rendered = renderedTextOf(seg);
          out.push({ s: seg, em: Math.max(1, emWidthOf(rendered)), math: true });
        } else {
          for (const frag of splitLinearTex(inner)) {
            if (/^(?:\\[ ,;:!]|\s|\\q?quad)$/.test(frag)) {
              out.push({ s: " ", em: 0.3, math: true, space: true });
              continue;
            }
            const em = Math.max(0.25, emWidthOf(renderedTextOf(`$${frag}$`)));
            out.push({ s: frag, em, math: true });
          }
        }
        i = j + 1;
        continue;
      }
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9]/.test(text[j]!)) j++;
      // 小数点/冒号粘住的数字串（2.5 / 3:00）
      while (j + 1 < text.length && /[.:]/.test(text[j]!) && /[0-9]/.test(text[j + 1]!)) {
        j++;
        while (j < text.length && /[A-Za-z0-9]/.test(text[j]!)) j++;
      }
      const seg = text.slice(i, j);
      out.push({ s: seg, em: Math.max(0.25, emWidthOf(seg)) });
      i = j;
      continue;
    }
    // 单字符（CJK / 标点 / 符号）
    out.push({ s: ch, em: Math.max(0.25, emWidthOf(ch)), noStart: NO_START.has(ch) });
    i++;
  }
  return out;
}

export interface AlignedLine {
  /** 该行文本（公式片段已补 `$` 成对） */
  text: string;
  /** 像素行带（pt） */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** 字块数（像素实测） */
  clusterCount: number;
}

export interface AlignResult {
  lines: AlignedLine[];
  /** 对齐总代价（越小越可信）；null 表示无法对齐 */
  cost: number | null;
  /** 供调试：每行估算宽 / 像素宽（pt） */
  estWidths: number[];
  inkWidths: number[];
}

/** 全角标点（印刷体实测宽度约为 0.3em，不是 1em：emWidthOf 一律按 1em 会把标点多的行高估） */
const WIDE_PUNCT = /[\u3000-\u303f\uff00-\uffef、。，；：？！（）【】《》〈〉「」『』“”‘’…—·]/;
/** 宽标点里接近 1em 的（破折号/省略号） */
const WIDE_FULL = /[…—]/;

/**
 * 单个对齐单元的**印刷体墨迹宽**（pt）。
 * `fontPt` 是 CJK 单字块实测宽（≈ 字号），故 CJK 记 1.0×；数字实测约 0.49×；
 * ASCII 字母按 emWidthOf 逐字实测比例；全角标点按印刷体实测约 0.32×（`__` 除外）。
 */
export function unitInkPt(u: AlignUnit, fontPt: number): number {
  if (u.hardBreak || u.space) return 0;
  const measure = (s: string, math: boolean): number => {
    let w = 0;
    for (const ch of s) {
      const c = ch.codePointAt(0) ?? 0;
      if (c === 0x20 || c === 0xa0) {
        w += 0.3;
      } else if (c >= 0x30 && c <= 0x39) {
        w += ch === "1" ? 0.33 : 0.49;
      } else if (c <= 0x7e) {
        w += emWidthOf(ch);
      } else if (WIDE_FULL.test(ch)) {
        w += 1;
      } else if (WIDE_PUNCT.test(ch)) {
        w += math ? 0.5 : 0.32;
      } else if (c < 0x2e80) {
        w += 0.5; // × ÷ ± ° Ω α 等非 CJK 符号：半角宽
      } else {
        w += 1; // CJK 表意文字
      }
    }
    return w * fontPt;
  };
  const t = u.s;
  if (!t) return 0;
  if (u.math) {
    const inner = t.replace(/^\$+|\$+$/g, "");
    if (TWO_D.test(inner)) {
      // 二维公式（分式/根号）：高而窄，宽度经验取渲染文本宽与 1.6em 的较大者
      const rendered = renderedTextOf(`$${inner}$`);
      const w = Math.max(measure(rendered, true), 1.6 * fontPt);
      return w;
    }
    return measure(renderedTextOf(`$${inner}$`), true);
  }
  // 普通文本：汉字 1em、数字 0.49em、ASCII 逐字实测、全角标点 0.32em
  return measure(t.trim(), false) + (/[ \t　]+$/.test(t) ? 0.3 * fontPt : 0);
}

/**
 * 把文本对齐到像素行带：**单元↔字块序列对齐 DP**（v2）。
 *
 * 行宽估算本身不够（原卷每行都有两端对齐拉伸，且印刷体标点宽度≠浏览器 emWidthOf）——
 * 真正硬的信息是**每行实测的字块序列**：行带内每个字块的宽（pt）按顺序列出，
 * 行与行的分界就是字块序列上的断点。把「文本单元序列」与「字块序列」逐一对齐：
 *   · CJK 字/标点 ↔ 1 个字块（比宽，误差小者优）；
 *   · 数字串/英文词/公式 ↔ 1..k 个字块（逐位/逐字拆）；
 *   · 相邻两个窄单元（如 `7.`、`()`）可合并 ↔ 1 个字块；
 *   · 换行只能落在字块序列的行边界上；不在行边界的 `\n` 是死路（强制 content 换行与像素行一致）。
 * 代价 = Σ 宽度相对误差 + 少量拆分/合并罚 + 行首禁则罚。
 *
 * 输出每行：行带 x0/x1/y0/y1（原卷真值）+ 对齐出的该行文本（公式片段补 `$` 成对）。
 *
 * @param text OXR 段落原文（可含 `\n`）
 * @param lines 像素行带（extractInkLines 结果，按 y 升序）
 * @param fontPt 实测字号（pt，= CJK 单字块宽）
 */
export function alignLinesToText(text: string, lines: InkLine[], fontPt: number): AlignResult {
  const inkWidths = lines.map((l) => Math.max(1, l.x1 - l.x0));
  const units = tokenizeAlign(text);
  while (units.length && units[0]!.hardBreak) units.shift();
  while (units.length && units[units.length - 1]!.hardBreak) units.pop();
  const L = lines.length;
  if (!L || !units.length || !(fontPt > 0)) return { lines: [], cost: null, estWidths: [], inkWidths };

  // 展平字块：每个字块记所属行与宽（pt）
  const cl: { line: number; w: number }[] = [];
  const lineEnd: number[] = []; // 每行结束后已消费字块数（= 前缀和）
  for (let i = 0; i < L; i++) {
    for (const c of lines[i]!.clusters) cl.push({ line: i, w: c.w });
    lineEnd.push(cl.length);
  }
  const C = cl.length;
  if (!C) return { lines: [], cost: null, estWidths: [], inkWidths };
  const n = units.length;
  const isLineEnd = (c: number): boolean => lineEnd.includes(c); // c = 已消费字块数；落在行边界
  const lineStartSet = new Set<number>([0, ...lineEnd.slice(0, -1)]);

  interface Opt {
    k: number; // 消耗单元数
    m: number; // 消耗字块数
    cost: (c0: number) => number | null;
  }
  const widthCost = (wU: number, wC: number): number => Math.abs(wU - wC) / Math.max(wU, wC, 1);

  /** 从状态 (u,c) 出发的候选转移（不跨行边界） */
  const options = (u: number, c: number): Opt[] => {
    const out: Opt[] = [];
    const curLine = cl[c]?.line ?? -1;
    const unit = units[u]!;
    if (unit.hardBreak) return out;
    const w = unitInkPt(unit, fontPt);
    const t = unit.s.trim();
    // ① 1 单元 ↔ 1 字块
    out.push({
      k: 1,
      m: 1,
      cost: (c0) => (cl[c0] && cl[c0]!.line === curLine ? widthCost(w, cl[c0]!.w) + 0.02 : null),
    });
    // ② 1 单元 ↔ m 字块（数字串逐位 / 英文词逐字 / 公式 / 二维公式）
    let maxM = 0;
    let mPenalty = 0.1;
    if (/^[0-9]+$/.test(t) && t.length >= 2) {
      maxM = Math.min(t.length, 4);
      mPenalty = 0.12;
    } else if (/^[A-Za-z0-9]+$/.test(t) && t.length >= 2) {
      maxM = Math.min(t.length, 4);
      mPenalty = 0.1;
    } else if (unit.math) {
      maxM = 5;
      mPenalty = 0.06;
    }
    for (let m = 2; m <= maxM; m++) {
      out.push({
        k: 1,
        m,
        cost: (c0) => {
          if (c0 + m > C) return null;
          let s = mPenalty * (m - 1);
          let sum = 0;
          for (let j = 0; j < m; j++) {
            if (cl[c0 + j]!.line !== curLine) return null;
            sum += cl[c0 + j]!.w;
          }
          // 多字块共用 1 个单元（数字串/英文词/二维公式）：对总宽，不要求各块均分
          s += widthCost(w, sum);
          return s;
        },
      });
    }
    // ③ 2 个窄单元 ↔ 1 字块（如 `7.` `()` 连成一个墨团）
    if (u + 1 < n && cl[c] && cl[c]!.line === curLine) {
      const u2 = units[u + 1]!;
      if (!u2.hardBreak) {
        const w1 = w;
        const w2 = unitInkPt(u2, fontPt);
        if (w1 + w2 <= 1.6 * fontPt && w1 <= 1.0 * fontPt && w2 <= 1.0 * fontPt) {
          const cw = cl[c]!.w;
          const sum = w1 + w2;
          if (Math.abs(sum - cw) / Math.max(sum, cw, 1) <= 0.35) {
            out.push({ k: 2, m: 1, cost: () => widthCost(sum, cw) + 0.08 });
          }
        }
      }
    }
    return out;
  };

  const INF = Infinity;
  // dp[u][c]：已产出前 u 个单元、前 c 个字块
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(C + 1).fill(INF));
  const prev: ({ u: number; c: number; m: number; k: number } | null)[][] = Array.from({ length: n + 1 }, () => new Array(C + 1).fill(null));
  dp[0]![0] = 0;
  const hardBreakPenalty = (u: number, c: number): number => {
    // 到达 (u,c) 之后：若下一个单元是 hardBreak，必须 c 落在行边界
    return 0;
  };
  void hardBreakPenalty;
  for (let u = 0; u <= n; u++) {
    for (let c = 0; c <= C; c++) {
      const base = dp[u]![c]!;
      if (!Number.isFinite(base)) continue;
      // 空白单元：不消耗字块，零代价透传
      if (u < n && units[u]!.space) {
        if (base < dp[u + 1]![c]!) {
          dp[u + 1]![c] = base;
          prev[u + 1]![c] = { u, c, m: 0, k: 1 };
        }
        continue;
      }
      // 吞掉 hardBreak：仅当当前在行边界（即一行的结束位置）
      if (u < n && units[u]!.hardBreak) {
        if (isLineEnd(c) && c > 0) {
          const cand = base;
          if (cand < dp[u + 1]![c]!) {
            dp[u + 1]![c] = cand;
            prev[u + 1]![c] = { u, c, m: 0, k: 1 };
          }
        }
        continue;
      }
      if (c >= C || u >= n) continue;
      // 行边界检查：若 c 是行结束位置，检查「新行行首」罚（下一单元）
      let breakPen = 0;
      if (isLineEnd(c) && c > 0) {
        if (u < n && !units[u]!.hardBreak && units[u]!.noStart) breakPen += 0.3;
        const pu = units[u - 1];
        if (pu && !pu.hardBreak && /([（【《「『〈(\[{"“‘])$/.test(pu.s)) breakPen += 0.05;
      }
      for (const opt of options(u, c)) {
        if (u + opt.k > n) continue;
        // 不跨越行边界：transition 的最后一个字块必须不越过当前行的末尾
        if (c + opt.m > C) continue;
        const endLine = cl[c + opt.m - 1]!.line;
        // 若中间跨行（字块属于不同行）不允许
        let cross = false;
        for (let j = 0; j < opt.m; j++) if (cl[c + j]!.line !== cl[c]!.line) cross = true;
        if (cross) continue;
        // 若结束位置不在一行的末尾，允许（同帧多步）；若恰好等于行末尾则允许换行
        const add = opt.cost(c);
        if (add === null) continue;
        void endLine;
        const nc = c + opt.m;
        // 如果下一个单元是 hardBreak，则必须落在行边界
        if (u + opt.k < n && units[u + opt.k]!.hardBreak && !isLineEnd(nc)) continue;
        const cand = base + add + breakPen;
        if (cand < dp[u + opt.k]![nc]!) {
          dp[u + opt.k]![nc] = cand;
          prev[u + opt.k]![nc] = { u, c, m: opt.m, k: opt.k };
        }
      }
    }
  }
  // 终止：消费完全部单元与字块（末尾 hardBreak 已剥除）
  const finalCost = dp[n]![C]!;
  if (!Number.isFinite(finalCost)) return { lines: [], cost: null, estWidths: [], inkWidths };

  // 回溯：每个单元归属的行号 = 它第一个字块的行号（hardBreak 记为 -1）
  const unitLine: number[] = new Array(n).fill(-1);
  let cu = n;
  let cc = C;
  const path: { fromU: number; fromC: number; k: number; m: number }[] = [];
  while (cu > 0 || cc > 0) {
    const p = prev[cu]![cc]!;
    if (!p) break;
    path.push({ fromU: p.u, fromC: p.c, k: p.k, m: p.m });
    cu = p.u;
    cc = p.c;
  }
  path.reverse();
  for (const step of path) {
    const ln = step.m > 0 ? cl[step.fromC]?.line ?? -1 : cl[step.fromC]?.line ?? L - 1;
    for (let k = 0; k < step.k; k++) {
      const uu = step.fromU + k;
      const un = units[uu]!;
      unitLine[uu] = un.hardBreak ? -1 : un.space && ln < 0 ? -1 : ln;
    }
  }
  // 拼每行文本
  const outLines: AlignedLine[] = [];
  const estWidths: number[] = [];
  for (let i = 0; i < L; i++) {
    let s = "";
    let inMath = false;
    let firstU = -1;
    let lastU = -1;
    for (let k = 0; k < n; k++) {
      if (unitLine[k] !== i) continue;
      if (firstU < 0) firstU = k;
      lastU = k;
      const u = units[k]!;
      if (u.math) {
        if (!inMath) {
          s += "$";
          inMath = true;
        }
        s += u.s;
      } else {
        if (inMath) {
          s += "$";
          inMath = false;
        }
        s += u.s;
      }
    }
    if (inMath) s += "$";
    const l = lines[i]!;
    outLines.push({
      text: s.trim(),
      x0: l.x0,
      x1: l.x1,
      y0: l.y0,
      y1: l.y1,
      clusterCount: l.clusters.length,
    });
    estWidths.push(firstU >= 0 ? unitInkPtRange(units, firstU, lastU + 1, fontPt) : 0);
  }
  return { lines: outLines, cost: finalCost, estWidths, inkWidths };
}

/** 一段单元的墨迹宽和（pt） */
function unitInkPtRange(units: AlignUnit[], a: number, b: number, fontPt: number): number {
  let w = 0;
  for (let i = a; i < b; i++) w += unitInkPt(units[i]!, fontPt);
  return w;
}

/** 统计一行文本的「字块数」估计（与 spike_pagestat 的 units_of 同口径，仅用于核对）。 */
export function clustersOfText(text: string): number {
  const units = tokenizeAlign(text);
  let n = 0;
  for (const u of units) {
    if (u.hardBreak) continue;
    if (u.math) {
      // 线性公式按子单元数计；二维公式整体算 1
      const inner = u.s.replace(/^\$+|\$+$/g, "");
      n += TWO_D.test(inner) ? 1 : splitLinearTex(inner).length;
    } else if (u.s.trim()) n += /^[0-9]+$/.test(u.s.trim()) ? u.s.trim().length : 1;
  }
  return n;
}