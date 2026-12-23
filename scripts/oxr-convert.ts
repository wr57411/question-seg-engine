/**
 * oxr-convert.ts —— OXR 解析响应 → MinerU layout 同构（纯转换模块）
 *
 * 与 `oxr-adapter.ts`（CLI 薄壳）的分工：本文件只做转换，不读 argv、不打印统计。
 * 这样 `npm run daily -- <pdf> --parser oxr` 能直接复用同一套逻辑，
 * 避免「CLI 一份、daily 一份」两处漂移。
 *
 * 转换规则与踩坑记录（每一条都是实测踩出来的，改之前先读 docs/oxr-evaluation.md §4）：
 *
 *  A 图片：快照契约要求 `images[].path` 是**裸文件名**（展示层无条件拼
 *    `/data/out/<doc>/images/`），而 OXR 给绝对 URL（且会过期）⇒ 必须下载落盘。
 *  B 字号：OXR 只有块级 bbox、没有 line/span 的 `font_size`，引擎取不到字号 ⇒
 *    按「文本填满块宽」与「行高=行高比×字号」联立解出字号。
 *  C bbox 口径：line 的 bbox 是**墨迹框**不是行距框（展示层拿 bbox 高当字号用）。
 *  D 块粒度：展示层字号是**块级**模型（`fontFromLineHeight(h)=h×1.03`，即"块高≈字号"），
 *    而 OXR 整段/整题一块（多行）⇒ 块高被当字高、字号放大数倍。故**每行独立成块**，
 *    且块 bbox 高取字号本身。
 *  E 公式原子：折行不能劈开 `$...$`，否则前导 `$` 被分到上一行、公式失去配对，
 *    `prettifyLatex` 不进数学模式 ⇒ 页面显示 `\theta` 源码（上游响应里 `$` 是全部配对的）。
 *  F 宽度同源：折行宽度必须用展示层的 `emWidthOf(renderedTextOf(...))`，
 *    自估（CJK 1em/ASCII 0.55em）会与 `clampByWidth` 对不齐 ⇒ 文字冲出栏宽压到纸边。
 *
 * 解耦红线：本模块**不 import 引擎 `src/`**；只 import 展示层的纯函数（latex-display /
 * font-metrics），因为「折行与渲染必须同一把尺子」——藏在暗处各写一份才是问题。
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { emWidthOf, renderedTextOf } from "../stages/font-metrics.js";
import { renderPageGray } from "./lib/page-pixels.js";
import {
  alignLinesToText,
  estimateFontPt,
  lineWidthsBalanced,
  extractInkLines,
  pruneNonTextLines,
  type GrayImg,
  type InkLine,
} from "./lib/pixel-lines.js";
import { findFormulaDupImages } from "./lib/formula-image-dup.js";
import { repairMissingQuestionNumbers, repairOptionMarkers, type RepairPage } from "./lib/paragraph-repairs.js";

/** 试卷纸宽（pt）。与 MinerU layout.json 的 page_size[0] 同口径；150dpi 光栅 1243px ⇒ 596pt */
const A4_WIDTH_PT = 596;
/** CJK 行高 / 字号。判遮挡一律用墨迹口径（HANDOFF §5-9），此处只用于反推行高 */
const LINE_HEIGHT_RATIO = 1.45;

/** 装饰性内嵌图的显示尺寸规则（见 scripts/decorative-images.json） */
interface DecoRule {
  id?: string;
  note?: string;
  /** 像素宽区间 */
  w: [number, number];
  /** 像素高区间 */
  h: [number, number];
  /** 显示尺寸上限（pt），按原比例缩放进这个框 */
  box: [number, number];
}

let decoCache: { global: DecoRule[]; byDoc: Record<string, DecoRule[]> } | null = null;

/**
 * 读装饰图规则：本地图优先，其次全局规则。
 * 读不到文件时返回空数组（行为退化为「全部按比例估」，不会报错）。
 */
function decorativeRules(docId: string): DecoRule[] {
  if (!decoCache) {
    let global: DecoRule[] = [];
    let byDoc: Record<string, DecoRule[]> = {};
    try {
      const raw = JSON.parse(
        readFileSync(fileURLToPath(new URL("./decorative-images.json", import.meta.url)), "utf8"),
      ) as { rules?: DecoRule[]; byDoc?: Record<string, DecoRule[]> };
      global = Array.isArray(raw.rules) ? raw.rules : [];
      byDoc = raw.byDoc ?? {};
    } catch {
      /* 无配置 ⇒ 无装饰规则 */
    }
    decoCache = { global, byDoc };
  }
  return [...(decoCache.byDoc[docId] ?? []), ...decoCache.global];
}


interface OxrBlock {
  idx?: number;
  type?: string;
  bbox?: number[];
  content?: string;
  format?: string;
  img_url?: string;
  captions?: string[];
}

interface OxrPage {
  page_num?: number;
  page_size?: { w?: number; h?: number } | number[];
  blocks?: OxrBlock[];
}

export interface OxrResponse {
  data?: { result?: { outputs?: { json?: { pages?: OxrPage[] } } } };
  result?: { outputs?: { json?: { pages?: OxrPage[] } } };
  pages?: OxrPage[];
}

interface OutLine {
  bbox: [number, number, number, number];
  font_size: number;
  spans: { content: string; font_size: number }[];
}

interface OutBlock {
  type: string;
  bbox: [number, number, number, number];
  lines?: OutLine[];
  /** 图片块必须嵌套 blocks→lines→spans（直接放 lines 顶层会「图片归属 0」，实测踩中） */
  /**
   * 嵌套块（`normalize` 的 table 分支读这里）：`spans[].html` 承载**上游表格 HTML**，
   * 展示层据此画真网格与单元格插图（B-97）。普通块用外层 `lines`，不走这里。
   */
  blocks?: { lines: { spans: { image_path?: string; html?: string }[] }[] }[];
  /**
   * 内嵌图（2026-12-17）：上游把图写在正文 markdown `![](url)`，**无图块坐标**；
   * 此处只按「块左上 + 30% 块宽」给出占位估算，并标记 `inline` + 宿主块 bbox
   * （`inline_host`），供导出期用原卷页图模板匹配校准真实位置/尺寸（反馈 #29）。
   */
  inline?: boolean;
  inline_host?: [number, number, number, number];
}

export interface ConvertOptions {
  docId: string;
  /** 图片落盘目录（通常是 data/out/<docId>）；实际写入 `<outDir>/images/` */
  outDir: string;
  /** 跳图片下载（离线对比用；此时 image_path 为 missing.png） */
  noImages?: boolean;
  /** 进度回调（daily 用来打点） */
  onProgress?: (msg: string) => void;
  /** 原卷 PDF（用于像素真值行）；不传/不存在时退回旧的字号折行估算（不静默：stats.pixelFallback 可见） */
  originPdf?: string | null;
}

export interface ConvertStats {
  pages: number;
  blocks: number;
  lines: number;
  imageBlocks: number;
  imageOk: number;
  imageFail: number;
  /** 重叠重复块被合并的数量（明细写 oxr-dedupe.json） */
  dedupeDropped: number;
  /** 被合并块带徽标题号、而保留块没有时补回的次数 */
  dedupeMergedBadge: number;
  fontSize: { p10: number; p50: number; p90: number };
  /** 像素真值行（A）接入统计：成功按原卷墨迹拆行的段落数 / 页数 / 退回旧折行的段落数 */
  pixelLines: { pages: number; blocks: number; fallback: number };
}

/** 取 pages[]，兼容免费版 / 正式版 / 裸结构三种响应形态 */
export function readPages(raw: OxrResponse): OxrPage[] {
  return raw.data?.result?.outputs?.json?.pages ?? raw.result?.outputs?.json?.pages ?? raw.pages ?? [];
}

function readPageSize(page: OxrPage): { w: number; h: number } {
  const ps = page.page_size;
  if (Array.isArray(ps)) return { w: Number(ps[0]) || 0, h: Number(ps[1]) || 0 };
  return { w: Number(ps?.w) || 0, h: Number(ps?.h) || 0 };
}

/** 像素 → pt 缩放系数：以纸宽为锚（同一份卷纸宽恒定，比按 dpi 猜更稳） */
function scaleOf(w: number): number {
  return w > 0 ? A4_WIDTH_PT / w : 1;
}

/** 字符等效宽度（em）：直接复用展示层 `emWidthOf`（逐字实测表），不自己拍系数 */
function emOf(s: string): number {
  return emWidthOf(renderedTextOf(s));
}

/**
 * 切成"不可分割"的折行单元：`$...$` 整体一个 token（缺陷 E）。
 * 公式宽度按**渲染后文本**量（`renderedTextOf` 会剥掉 `\frac` 等命令的源码体积）。
 */
function tokenizeByWidth(text: string): { s: string; em: number }[] {
  const toks: { s: string; em: number }[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    if (ch === "$") {
      const j = text.indexOf("$", i + 1);
      if (j > i) {
        const seg = text.slice(i, j + 1);
        toks.push({ s: seg, em: Math.max(1, emOf(seg)) });
        i = j + 1;
        continue;
      }
    }
    toks.push({ s: ch, em: Math.max(0.1, emOf(ch)) });
    i++;
  }
  return toks;
}

/** 按渲染宽度折成物理行（保留原有 \n 的强制分段；公式整体不可分） */
function wrapByWidth(text: string, widthPt: number, fontSize: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const t = para.trim();
    if (t.length === 0) continue;
    let cur = "";
    let w = 0;
    for (const tok of tokenizeByWidth(t)) {
      const cw = tok.em * fontSize;
      if (w + cw > widthPt && cur.length > 0) {
        out.push(cur);
        cur = "";
        w = 0;
      }
      cur += tok.s;
      w += cw;
    }
    if (cur.length > 0) out.push(cur);
  }
  return out.length > 0 ? out : [text.trim()];
}

/**
 * OXR 会把同一段正文同时返回成「短行块」和「整段块」（bbox 高度重叠、文本前者是后者前缀），
 * 不合并就会把同一题切两次（2026-10-28《教材基础练 磁场》实测：p1/p2/p9 共 5 对）。
 * 合并条件（AND）：bbox 高/宽重叠 ≥0.6 + 长文本前缀相似 ≥0.85；保留文本更长的块。
 * 被合并的短块若带徽标题号（`1 2024年…`），而保留块没有，则把题号补到保留块开头。
 */
const BADGE_PREFIX = /^([1-9]\d{0,2})\s*(?=[\[【]|\d{4}\s*年)/;

function normDedupe(s: string): string {
  return s
    .replace(/\\[A-Za-z]+/g, "")
    .replace(/[\s${}\\]/g, "")
    .replace(/[，。；：、,.;:!?（）()【】《》“”"'']/g, "")
    .toLowerCase();
}

function diceDedupe(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = new Set<string>();
  const B = new Set<string>();
  for (let i = 0; i + 1 < a.length; i++) A.add(a.slice(i, i + 2));
  for (let i = 0; i + 1 < b.length; i++) B.add(b.slice(i, i + 2));
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return (2 * inter) / (A.size + B.size || 1);
}

function textCore(content: string): { text: string; badge: string | null } {
  const t = content.trim();
  const m = BADGE_PREFIX.exec(t);
  const n = normDedupe(t);
  return { text: m ? n.slice(m[1]!.length) : n, badge: m?.[1] ?? null };
}

function isTextish(b: OxrBlock): boolean {
  const t = String(b.type ?? "Text").toLowerCase();
  return t !== "picture" && t !== "figure" && t !== "image" && t !== "footer";
}

/** 页内重叠重复块合并；返回保留块、被合并明细与补回题号次数。 */
function dedupeBlocks(blocks: OxrBlock[]): {
  blocks: OxrBlock[];
  dropped: { type: string; bbox: number[]; content: string }[];
  mergedBadge: number;
} {
  let cur = blocks.map((b) => ({ ...b }));
  const dropped: { type: string; bbox: number[]; content: string }[] = [];
  let mergedBadge = 0;
  for (let pass = 0; pass < 3; pass++) {
    const dead = new Set<number>();
    for (let i = 0; i < cur.length; i++) {
      if (dead.has(i)) continue;
      const A = cur[i]!;
      if (!isTextish(A) || !Array.isArray(A.bbox)) continue;
      for (let j = i + 1; j < cur.length; j++) {
        if (dead.has(j)) continue;
        const B = cur[j]!;
        if (!isTextish(B) || !Array.isArray(B.bbox)) continue;
        const [ax0 = 0, ay0 = 0, ax1 = 0, ay1 = 0] = A.bbox as number[];
        const [bx0 = 0, by0 = 0, bx1 = 0, by1 = 0] = B.bbox as number[];
        const oy = Math.min(ay1, by1) - Math.max(ay0, by0);
        const ox = Math.min(ax1, bx1) - Math.max(ax0, bx0);
        const hRatio = oy / Math.max(1, Math.min(ay1 - ay0, by1 - by0));
        const wRatio = ox / Math.max(1, Math.min(ax1 - ax0, bx1 - bx0));
        if (hRatio < 0.6 || wRatio < 0.6) continue;
        const ca = textCore(String(A.content ?? ""));
        const cb = textCore(String(B.content ?? ""));
        if (ca.text.length < 10 || cb.text.length < 10) continue;
        const shortFirst = ca.text.length <= cb.text.length;
        const shortCore = shortFirst ? ca : cb;
        const longCore = shortFirst ? cb : ca;
        const sim = diceDedupe(shortCore.text, longCore.text.slice(0, shortCore.text.length));
        if (sim < 0.85) continue;
        const keep = shortFirst ? j : i;
        const drop = shortFirst ? i : j;
        const dropCore = shortFirst ? ca : cb;
        const keepCore = shortFirst ? cb : ca;
        if (!keepCore.badge && dropCore.badge) {
          cur[keep] = { ...cur[keep]!, content: `${dropCore.badge} ${cur[keep]!.content ?? ""}` };
          mergedBadge++;
        }
        dropped.push({
          type: String(cur[drop]!.type ?? "Text"),
          bbox: cur[drop]!.bbox as number[],
          content: String(cur[drop]!.content ?? "").slice(0, 500),
        });
        dead.add(drop);
        if (drop === i) break;
      }
    }
    if (dead.size === 0) break;
    cur = cur.filter((_, idx) => !dead.has(idx));
  }
  return { blocks: cur, dropped, mergedBadge };
}

/**
 * OXR 的表格块 content 是 `<table><tr><td>…` HTML；展示层不渲染 HTML，会原样露出标签。
 * 这里扁平化为「单元格 | 单元格」+ 换行，保留全部文字、丢掉不可见的标签结构。
 * 结构信息损失可接受：当前渲染器不消费 HTML 表格，留着只会变成可见噪声。
 */
function htmlTableToText(content: string): string {
  if (!/<\/?(?:table|tr|td|th)\b/i.test(content)) return content;
  return content
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:td|th)>/gi, " | ")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\|\s*\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/**
 * 从块内容里**抽出内嵌图片**，返回 URL 列表与剥掉图片语法后的正文。
 *
 * 背景（2026-12-07 实测，B-96 修正版）：OXR **两个通道都只下发图片 URL，从不下发
 * 图片二进制**——图一直在对象存储上，由我们下载。差别只在 URL 放在哪：
 *
 * | 通道 | 图片块 | 正文内嵌 `![](…)` |
 * |---|---|---|
 * | 免费版《磁场》 | `Picture` 38 块，`img_url` **全空** | **38 张（全部）** |
 * | 正式版《磁场》 | `figure` 33 块，`img_url` **全有** | 20 张，散在 text/table/choice |
 *
 * 旧实现只在 `picture|figure|image` 分支取图，正文里的 20 张落到普通文本块里，
 * 从不下载；再加 URL 清洗后连「这里有图」的痕迹也没了 ⇒ 页面上真的缺图。
 * 现改为：**先把内嵌图抽出来下载成独立图片块，再从正文里剥掉 URL**。
 */
export function extractInlineImages(content: string): { urls: string[]; rest: string } {
  const urls: string[] = [];
  const rest = content.replace(
    /!\[[^\]]*\]\(\s*(https?:\/\/[^)\s]+)\s*\)/g,
    (_m, u: string) => {
      urls.push(u);
      return " ";
    },
  );
  return { urls, rest };
}

/**
 * 剥离正文里残留的裸 URL（内嵌图片已由 `extractInlineImages` 抽出）。
 *
 * 只删 URL 令牌，**不删周围文字**（红线：不丢内容）。
 */
export function stripImageUrls(content: string): string {
  return content
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

/** 从 markdown 图片语法或裸 URL 里剥出纯 URL */
function pickImageUrl(block: OxrBlock): string | null {
  if (block.img_url) return block.img_url;
  const md = /!\[[^\]]*\]\(([^)]+)\)/.exec(String(block.content ?? ""));
  if (md?.[1]) return md[1];
  const bare = /^https?:\/\/\S+$/.exec(String(block.content ?? "").trim());
  return bare ? bare[0] : null;
}

/** 把 OXR 响应转换成 MinerU 同构 layout（同时把图片下载到 outDir/images） */
export async function convertOxrResponse(
  raw: OxrResponse,
  opts: ConvertOptions,
): Promise<{ layout: { pdf_info: unknown[] }; stats: ConvertStats }> {
  const pages = readPages(raw);
  if (pages.length === 0) throw new Error("响应里找不到 pages[]（免费版/正式版路径都试过了）");

  const imagesDir = join(opts.outDir, "images");
  if (!opts.noImages) mkdirSync(imagesDir, { recursive: true });
  let imageOk = 0;
  let imageFail = 0;

  /** 下载时顺手记下的原始像素宽高（按落盘文件名索引）——内嵌图靠它保比例 */
  const imagePx = new Map<string, { w: number; h: number }>();

  /** 读 PNG/JPEG 的像素宽高。不引依赖；解析不出来返回 null（调用方退回缺省比例）。 */
  function imageSize(buf: Buffer): { w: number; h: number } | null {
    // PNG：IHDR 的宽高在第 16/20 字节起（大端）
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    // JPEG：扫 SOF0..SOF3/SOF5..SOF15（排除 DHT/JPG/DAC）取段内高宽
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1] ?? 0;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
    return null;
  }

  /** 下载并按内容哈希命名（同图去重；文件名不含特殊字符，符合「裸文件名」契约） */
  async function fetchImage(url: string): Promise<string | null> {
    // 图片 CDN 偶发单次 fetch 失败（2026 新高考版 1599 张里 1 张偶发失败，重试即 200）；
    // 重试 3 次仍失败才计入 imageFail 并放弃整册（不覆盖旧产物）。
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const resp = await fetch(url, { redirect: "follow" });
        if (resp.ok) {
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length > 0) {
            const name = `${createHash("sha1").update(buf).digest("hex").slice(0, 12)}.png`;
            writeFileSync(join(imagesDir, name), buf);
            const px = imageSize(buf);
            if (px) imagePx.set(name, px);
            imageOk++;
            return name;
          }
        }
      } catch {
        /* 单次失败 → 退避重试 */
      }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
    imageFail++;
    return null;
  }

  const pdfInfo: {
    page_idx: number;
    page_size: [number, number];
    para_blocks: OutBlock[];
    /** 页眉页脚等：**保留可见**（展示层有「已丢弃」样式），不静默丢（红线 G1） */
    discarded_blocks?: OutBlock[];
  }[] = [];
  let lineTotal = 0;
  let blockTotal = 0;
  let imageBlocks = 0;
  /** 公式裁图去重（fb #33）：与文本 LaTeX 重复的 Picture 块在源头（layout.json）即移除 */
  let formulaDupDropped = 0;
  /** 走了 html 网格的表格块数（B-97，用于日志可见） */
  let tableHtmlBlocks = 0;
  let mergedBadgeTotal = 0;
  const droppedTotal: { page: number; type: string; bbox: number[]; content: string }[] = [];
  const fontSamples: number[] = [];
  const originPdf = opts.originPdf && existsSync(opts.originPdf) ? opts.originPdf : null;
  const pixelPages = new Set<number>();
  let pixelBlocks = 0;
  let pixelFallback = 0;
  const grayCache = new Map<number, GrayImg | null>();
  const pixelGrayOf = (pageIdx: number): GrayImg | null => {
    if (grayCache.has(pageIdx)) return grayCache.get(pageIdx) ?? null;
    let img: GrayImg | null = null;
    if (originPdf) {
      try {
        img = renderPageGray(originPdf, pageIdx + 1, 300);
        pixelPages.add(pageIdx);
      } catch {
        img = null;
      }
    }
    grayCache.set(pageIdx, img);
    return img;
  };

  for (const [pageIdx, page] of pages.entries()) {
    const { w, h } = readPageSize(page);
    const k = scaleOf(w);
    const pageWPt = A4_WIDTH_PT;
    const pageHPt = Number(((A4_WIDTH_PT * h) / (w || 1)).toFixed(1));
    // 像素真值行要挖掉的图片框（OXR picture/figure/image；已按 pt 缩放）
    const pixelExcludeBoxes: [number, number, number, number][] = [];
    for (const ob of page.blocks ?? []) {
      if (!/^(picture|figure|image)$/i.test(String(ob.type ?? ""))) continue;
      const o = ob.bbox;
      if (!Array.isArray(o) || o.length < 4) continue;
      pixelExcludeBoxes.push([(o[0] ?? 0) * k, (o[1] ?? 0) * k, (o[2] ?? 0) * k, (o[3] ?? 0) * k]);
    }
    const paraBlocks: OutBlock[] = [];
    const discarded: OutBlock[] = [];
    const deduped = dedupeBlocks(page.blocks ?? []);
    droppedTotal.push(...deduped.dropped.map((d) => ({ page: pageIdx, ...d })));
    mergedBadgeTotal += deduped.mergedBadge;

    // 本页正文基准字号估计（中位数）：只用于识别「单行选项块 bbox 被图/分式撑大」的异常，
    // 不参与正常块的字号推算（正常块仍走下方逐块公式）。
    const pageFontEst: number[] = [];
    for (const ob of deduped.blocks) {
      if (String(ob.type ?? "").toLowerCase() !== "text") continue;
      const obb = ob.bbox;
      if (!Array.isArray(obb) || obb.length < 4) continue;
      const content = String(ob.content ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
      if (!content) continue;
      const oh = Math.max(((obb[3] ?? 0) - (obb[1] ?? 0)) * k, 1);
      const ow = Math.max(((obb[2] ?? 0) - (obb[0] ?? 0)) * k, 1);
      const em = Math.max(emOf(content.replace(/\s+/g, " ")), 1);
      pageFontEst.push(Math.min(36, Math.max(5, Math.sqrt((oh * ow) / (LINE_HEIGHT_RATIO * em)))));
    }
    pageFontEst.sort((a, b) => a - b);
    const pageMedianFont = pageFontEst.length
      ? pageFontEst[Math.floor(pageFontEst.length / 2)] ?? 12
      : 12;

    for (const block of deduped.blocks) {
      const bb = block.bbox;
      if (!Array.isArray(bb) || bb.length < 4) continue;
      const [bx0 = 0, by0 = 0, bx1 = 0, by1 = 0] = bb;
      const bbox = [bx0 * k, by0 * k, bx1 * k, by1 * k] as [number, number, number, number];
      const type = String(block.type ?? "Text");
      blockTotal++;
      const lower = type.toLowerCase();

      // Chemical Structure 是 OXR 对公式的二次识别；当它的 bbox 完全落在同页某个 Text 块内时，
      // 是同一段内容的重复（实测第31页题3：重复读成 `$\smiles{C. ...}$` 的选项 C 碎片，渲染成乱码）。
      // 仅在「被 Text 框包含」时丢弃，保留独立位置的公式型 Chemical Structure（不误删真内容）。
      if (lower === "chemical structure") {
        const contained = deduped.blocks.some((ob) => {
          if (String(ob.type ?? "").toLowerCase() !== "text") return false;
          const o = ob.bbox;
          if (!Array.isArray(o) || o.length < 4) return false;
          const ox0 = (o[0] ?? 0) * k;
          const oy0 = (o[1] ?? 0) * k;
          const ox1 = (o[2] ?? 0) * k;
          const oy1 = (o[3] ?? 0) * k;
          return bbox[0] >= ox0 - 2 && bbox[1] >= oy0 - 2 && bbox[2] <= ox1 + 2 && bbox[3] <= oy1 + 2;
        });
        if (contained) continue;
      }

      // footer 是正式版专有类型（答案册 46 块，如「答案及解析」）。
      // 归入 discarded_blocks：MinerU 同样把页眉页脚放这里；但**必须保留**（不静默删）。
      if (lower === "footer") {
        const t = String(block.content ?? "").trim();
        if (t.length > 0) {
          const fs = 8;
          discarded.push({
            type: "footer",
            bbox,
            lines: [{ bbox, font_size: fs, spans: [{ content: t, font_size: fs }] }],
          });
        }
        continue;
      }

      if (lower === "picture" || lower === "figure" || lower === "image") {
        const url = pickImageUrl(block);
        const name = url && !opts.noImages ? await fetchImage(url) : null;
        imageBlocks++;
        paraBlocks.push({
          type: "image",
          bbox,
          blocks: [{ lines: [{ spans: [{ image_path: name ?? "missing.png" }] }] }],
        });
        continue;
      }

      // ── 内嵌图片（B-96 修正，2026-12-07）：OXR 会把一部分插图写进正文 `![](url)`，
      // 既没有独立图片块、也没有自己的坐标（正式版《磁场》20 张，实测 `img_url` 为空串）。
      // 旧实现只在 picture|figure|image 分支取图 ⇒ 这批从不下载；再叠加 URL 清洗后
      // 连「这里有图」的痕迹都没了 ⇒ 页面上真的缺图。
      // 现改为：先抽出→下载成独立 image 块，再从正文里剥掉 URL。
      const inline = extractInlineImages(String(block.content ?? ""));
      const rawText = stripImageUrls(inline.rest);
      // ── 含内嵌图的表格：整块输出 html（B-97）──────────────────────────────
      // 上游把表格给成 `<table>…</table>`，单元格里的图写成 markdown `![](url)`。
      // 若按普通文本逐行拆，图片会被 `stripImageUrls` 清成空、网格也传不下去
      // （`normalize` 只对 `pb.blocks[].lines[].spans[].html` 认表格网格）。
      // 故这里整块输出嵌套 html，并把图片换成**本地文件名**的 `<img src>`，
      // 展示层 `tableNode` 即可画真网格 + 单元格插图。
      // 仅对**含图**的表格启用：不含图的表格维持原有逐行行为，避免影响既有 7 卷的版面。
      if (lower === "table" && inline.urls.length > 0) {
        const names: string[] = [];
        for (const url of inline.urls) {
          const nm = opts.noImages ? null : await fetchImage(url);
          names.push(nm ?? "missing.png");
        }
        let html = String(block.content ?? "");
        let k = 0;
        html = html.replace(
          /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g,
          () => `<img src="${names[k++] ?? "missing.png"}">`,
        );
        html = stripImageUrls(html);
        paraBlocks.push({
          type: "table",
          bbox,
          blocks: [{ lines: [{ spans: [{ html }] }] }],
        });
        tableHtmlBlocks++;
        continue;
      }

      const text = lower === "table" ? htmlTableToText(rawText) : rawText;
      // 纯图块（如选项整组是图、只剩一个题号）必须保留，故不单以文本为空判丢弃
      if (text.trim().length === 0 && inline.urls.length === 0) continue;

      // 拆行 + 反推字号（缺陷 B）。OXR 正文块**多数不带 \n**，不能靠数 \n 得行数。
      // 联立：① 文本填满块宽 ⇒ 每行 em 数 = 块宽/字号；② 行高 = 行高比×字号
      //   ⇒ 字号² = 块高×块宽/(行高比×em总数)
      const blockHPt = Math.max(bbox[3] - bbox[1], 1);
      const blockWPt = Math.max(bbox[2] - bbox[0], 1);
      const emTotal = Math.max(emOf(text.replace(/\s+/g, " ").trim()), 1);

      // ── 单行选项块「bbox 被图/分式撑大」的纠正（fb-20261126T022331-q2aa 等）──
      // OXR 会把「一行四选项」整块输出成一个 Text 块，但 bbox 高度常被同区的配图或分式撑大：
      //   · 第51/162/206页：选项块 bbox 把上方插图也算进去（高 63~92pt），旧逻辑按面积反推
      //     字号→ 21~32pt，再按宽度折行，把 A/B/C/D 拆成错位两行并压进图片区域；
      //   · 第31页：四个 \frac 选项同处一行，分式使 bbox 高 34pt，旧逻辑同样误拆行（D 只剩分式）。
      // 纠正：这类块保持**单行不拆**，字号封顶到本页正文基准；bbox 含图时把选项行锚到图下方。
      // 判据保守：文本以 `A.` 开头、单行（无 \n）、含 B/C/D 三个选项标记，且（框内含图 或 含二维分式且异常高）。
      const rowTrim = text.trim();
      const isSingleLineOptionRow =
        inline.urls.length === 0 &&
        !rowTrim.includes("\n") &&
        /^A[.．]/.test(rowTrim) &&
        ["B", "C", "D"].filter((L) => new RegExp(`(?:^|\\s)${L}[.．]`).test(rowTrim)).length >= 2;
      if (isSingleLineOptionRow) {
        const has2D = /\\(?:d|t)?frac(?![A-Za-z])|\\sqrt(?![A-Za-z])/.test(text);
        /** 落在本块 bbox 内（且不越出底边）的图片块 */
        const imgsInRow: number[][] = [];
        for (const ob of deduped.blocks) {
          if (!/^(picture|figure|image)$/i.test(String(ob.type ?? ""))) continue;
          const o = ob.bbox;
          if (!Array.isArray(o) || o.length < 4) continue;
          const ix0 = (o[0] ?? 0) * k;
          const iy0 = (o[1] ?? 0) * k;
          const ix1 = (o[2] ?? 0) * k;
          const iy1 = (o[3] ?? 0) * k;
          const ox = Math.min(bbox[2], ix1) - Math.max(bbox[0], ix0);
          const oy = Math.min(bbox[3], iy1) - Math.max(bbox[1], iy0);
          if (ox > 5 && oy > 5 && iy0 >= bbox[1] - 2 && iy1 <= bbox[3] + 2) {
            imgsInRow.push([ix0, iy0, ix1, iy1]);
          }
        }
        if (imgsInRow.length > 0 || (has2D && blockHPt > 2.2 * pageMedianFont)) {
          const emRow = Math.max(emOf(rowTrim.replace(/\s+/g, " ")), 1);
          let fontSize = Math.min(pageMedianFont, blockWPt / emRow);
          fontSize = Math.min(36, Math.max(5, fontSize));
          let y0 = bbox[1];
          if (imgsInRow.length > 0) {
            const imgBottom = Math.max(...imgsInRow.map((b) => b[3] ?? 0));
            y0 = Math.min(bbox[3] - fontSize, imgBottom + 6);
            if (y0 < bbox[1]) y0 = bbox[1];
          }
          const one: [number, number, number, number] = [bbox[0], y0, bbox[2], y0 + fontSize];
          paraBlocks.push({
            type: "text",
            bbox: one,
            lines: [{ bbox: one, font_size: fontSize, spans: [{ content: text, font_size: fontSize }] }],
          });
          lineTotal++;
          fontSamples.push(fontSize);
          continue;
        }
      }

      // 引擎 BlockKind 只有 text|image|table|formula，**没有 title**（MinerU 原始有 10 个
      // title、引擎产物 0 个 ⇒ 最终都归 text）。figure_caption/choice/equation/blank 同理。
      const outType = lower === "table" ? "table" : "text";

      // ── A 像素真值行（DECISIONS §154/§156）：原卷 300dpi 墨迹量真实行位，替换「按字号估算折行」──
      // 只在 OXR 正文类块（text/choice/title）且整段文本全被对齐器消费时采用；任何异常/缺 PDF
      // 都退回旧折行（不静默：pixelLines.fallback 计数）。公式/选项单行特判已在上方处理。
      const oldFont = Math.min(36, Math.max(5, Math.sqrt((blockHPt * blockWPt) / (LINE_HEIGHT_RATIO * emTotal))));
      let usedPixel = false;
      if (!isSingleLineOptionRow && ["text", "choice", "title"].includes(lower) && text.trim().length >= 2) {
        const gray = pixelGrayOf(pageIdx);
        if (gray) {
          try {
            let ink: InkLine[] = extractInkLines(gray, pageWPt, pageHPt, bbox, { excludeBoxes: pixelExcludeBoxes });
            if (ink.length > 0) {
              const fontEst = estimateFontPt(ink);
              const fontPt = fontEst?.fontPt ?? null;
              ink = pruneNonTextLines(ink, fontPt);
              if (ink.length > 0) {
                const aligned = alignLinesToText(text, ink, fontPt ?? 0);
                const fs = Math.min(36, Math.max(4, fontPt ?? oldFont));
                const bare = (v: string): string => v.replace(/\s+/g, "").replace(/\$/g, "");
                const estLineW = emOf(text) * fs;
                const inkLineW = aligned.lines.reduce((acc, l) => acc + Math.max(0, l.x1 - l.x0), 0);
                // 宽度合理性：把整张流程图/多行段落粘成 1 条高带时会「一行装下整段字」，
                // 估算字宽远大于墨迹宽 ⇒ 拒收退回旧折行（6维解析册 p140 流程图实测 5×）
                const widthOk = inkLineW > 0 && estLineW <= inkLineW * 1.8 + 15;
                // 原文显式换行数不能多于像素行带数（两行贴太近被并成 1 带时，DP 会把换行软化吞掉）
                const hardLines = text.split(/\n+/).filter((s) => s.trim().length > 0).length;
                const newlineOk = !text.includes("\n") || aligned.lines.length >= hardLines;
                // 行平衡：既防「宽像素带只配几个字」，也防「整行文本配到续行/公式窄带」
                // （2023 物理 p149/p231、高考基础练 p36 实测：200pt 文本配 20–50pt 带后压穿右栏）。
                const lineBalanceOk = lineWidthsBalanced(
                  aligned.estWidths,
                  ink.map((l) => Math.max(0, l.x1 - l.x0)),
                );
                const ok =
                  aligned.cost !== null &&
                  widthOk &&
                  newlineOk &&
                  lineBalanceOk &&
                  aligned.lines.length === ink.length &&
                  aligned.lines.every(
                    (l) => l.text.trim().length > 0 && ((l.text.match(/\$/g) ?? []).length % 2 === 0),
                  ) &&
                  bare(aligned.lines.map((l) => l.text).join("")) === bare(text);
                if (ok) {
                  aligned.lines.forEach((l, i) => {
                    const lineInk = ink[i]!;
                    const y0 = l.y0;
                    // x1 留 2%（至少 1.5pt）右安全边，浏览器内联公式实测比静态 em 模型宽 3%–15%，
                    // 否则贴墨迹宽度的单行会在展示层折成 2 行（6维解析册 p155 i66）
                    const padX = Math.max(1.5, (l.x1 - l.x0) * 0.02);
                    const one: [number, number, number, number] = [
                      Number(l.x0.toFixed(1)),
                      Number(y0.toFixed(1)),
                      Number(Math.min(pageWPt - 0.5, l.x1 + padX).toFixed(1)),
                      Number(Math.max(lineInk.y1, y0 + fs).toFixed(1)),
                    ];
                    paraBlocks.push({
                      type: outType,
                      bbox: one,
                      lines: [{ bbox: one, font_size: fs, spans: [{ content: l.text, font_size: fs }] }],
                    });
                    lineTotal++;
                  });
                  fontSamples.push(fs);
                  pixelBlocks++;
                  usedPixel = true;
                }
              }
            }
          } catch {
            /* 单段像素对齐异常 ⇒ 退回旧折行（下面计数） */
          }
        }
      }

      if (!usedPixel) {
        if (["text", "choice", "title"].includes(lower) && text.trim().length >= 2) pixelFallback++;
        let fontSize = oldFont;
        let segments = wrapByWidth(text, blockWPt, fontSize);
        // 用实际折出来的行数校正一次（估算宽度必有误差，一轮即可收敛）
        fontSize = Math.min(36, Math.max(5, blockHPt / (LINE_HEIGHT_RATIO * Math.max(segments.length, 1))));
        segments = wrapByWidth(text, blockWPt, fontSize);
        const lineCount = Math.max(segments.length, 1);
        const lineH = blockHPt / lineCount;
        fontSamples.push(fontSize);

        // 每行**独立成块**（缺陷 D）：块 bbox 高取字号本身（墨迹口径），行位置按 lineH 步进。
        segments.forEach((seg, i) => {
          const y0 = bbox[1] + i * lineH;
          const one: [number, number, number, number] = [bbox[0], y0, bbox[2], y0 + fontSize];
          paraBlocks.push({
            type: outType,
            bbox: one,
            lines: [{ bbox: one, font_size: fontSize, spans: [{ content: seg, font_size: fontSize }] }],
          });
          lineTotal++;
        });
      }

      // ── 内嵌图的落位（位置是**估算**，不是还原）──────────────────────────────
      // 上游没给这批图坐标，能确定的只有两件事：① 它们在原文里的先后顺序；
      // ② 它们各自的原始像素宽高（下载后读文件头得到）。
      // 因此按「原比例 + 按块类型选排布方向」放置，绝不压扁单张图。
      // 方向依据是原卷实测（`tmp/.../crops/q4-orig.png`）：选择题的选项图是**横向并排**的
      // A/B/C/D 一排；表格里的「图示」行同理；只有题干内的插图是需要纵向堆叠的。
      // 只用 OXR 自身数据，不引入其它模型的 bbox（跨模型混几何会把图放到错的题上，比缺图更难查，同 N-11）。
      if (inline.urls.length > 0) {
        const picked: { name: string; w: number; h: number }[] = [];
        for (const url of inline.urls) {
          const name = opts.noImages ? null : await fetchImage(url);
          const px = name ? imagePx.get(name) : undefined;
          picked.push({ name: name ?? "missing.png", w: px?.w ?? 4, h: px?.h ?? 3 });
        }

        // ── 统一缩放因子 ────────────────────────────────────────────────────
        // **绝对尺寸在数据里是没有依据的**：上游下发的是原始高清图（实测一张 7725×1392
        // 的图在页面上只占 322×97pt），像素尺寸与显示尺寸不成固定比例。
        // 可靠的信息只有**图与图之间的相对大小**（同一批图同一分辨率裁出）。
        //
        // 早前按「每张图都占块宽 45%」放：小图被放大成巨图 —— 《磁场》第 2 页的「易错」
        // 徽标原图仅 47×32px，渲染成 96×65pt，比题干字还大数倍（用户 2026-12-07 当场指出）。
        //
        // 现改为：整组图用**同一个 k**，按原比例缩放后刚好填进宿主块（留 10% 余量）。
        // 多图时相对大小正确；单图时 k 另设上限，避免把一枚小徽标撑满整块。
        const horizontal = lower === "choice" || lower === "table";
        const n = picked.length;

        // ── ① 装饰性图：像素尺寸命中规则 ⇒ 直接用固定显示尺寸 ──────────────
        // 用户 2026-12-07 定案：装饰小图（题号旁「易错」徽标等）本就不该按比例还原，
        // 按像素尺寸区间识别后给定尺寸显示。实测区间很干净：徽标 41~47px，
        // 而最小的真实插图 120px，中间有数量级落差。规则见 scripts/decorative-images.json。
        const rules = decorativeRules(opts.docId);
        const disp: { w: number; h: number; deco: boolean }[] = picked.map((it) => {
          const rule = rules.find(
            (r) => it.w >= r.w[0] && it.w <= r.w[1] && it.h >= r.h[0] && it.h <= r.h[1],
          );
          if (!rule) return { w: 0, h: 0, deco: false };
          const s = Math.min(rule.box[0] / Math.max(it.w, 1), rule.box[1] / Math.max(it.h, 1));
          return { w: Math.max(it.w * s, 4), h: Math.max(it.h * s, 4), deco: true };
        });

        // ── ② 其余图：整组共用一个 k，按原比例缩放到刚好填进宿主块 ──────────
        const real = disp.map((d, i) => (d.deco ? -1 : i)).filter((i) => i >= 0);
        const maxW = Math.max(...real.map((i) => picked[i]!.w), 1);
        const maxH = Math.max(...real.map((i) => picked[i]!.h), 1);
        const sumW = real.reduce((a, i) => a + picked[i]!.w, 0);
        const sumH = real.reduce((a, i) => a + picked[i]!.h, 0);
        const kFit = real.length
          ? horizontal
            ? Math.min(blockWPt / Math.max(sumW, 1), blockHPt / Math.max(maxH, 1)) // 横向：总宽 + 最高
            : Math.min(blockWPt / Math.max(maxW, 1), blockHPt / Math.max(sumH, 1)) // 纵向：最宽 + 总高
          : 1;
        // 单图：宽度上限取块宽 30%（经验值，宁可偏小也不放大成巨图）
        const kSingle = Math.min((blockWPt * 0.3) / maxW, (blockHPt * 0.9) / maxH);
        // ── 文字优先：纵向排布时，图最多占块宽 35% ──────────────────────────
        // 用户 2026-12-07 定案：**先保证文字可读，再让图片让位**。
        // 机制：主链压图绕排会把文字右边界收到「图片左缘 − 12pt」，图越宽、文字可用宽越窄，
        // 字号就被压得越小（实测第 2 页题 1 曾被压到 6pt 以下，看不清）。
        // 故在转换侧就把图宽钳住，给文字留出约 65% 的块宽 ⇒ 字号可维持在 7.5pt 以上。
        // 副作用：图会比原卷略小（本例 91pt vs 原卷 85pt），方向是「宁小勿大」。
        const IMG_MAX_W_RATIO = 0.35;
        const kLimit = horizontal ? Infinity : (blockWPt * IMG_MAX_W_RATIO) / maxW;
        const k = real.length === 1 ? Math.min(kSingle, kLimit) : Math.min(kFit * 0.9, kLimit);
        const dispFinal = disp.map((d, i) =>
          d.deco
            ? d
            : { w: Math.max(picked[i]!.w * k, 4), h: Math.max(picked[i]!.h * k, 4), deco: false },
        );

        if (horizontal) {
          let x = bbox[0];
          const slotGap = Math.max(blockWPt * 0.01, 1);
          for (let i = 0; i < n; i++) {
            const it = picked[i];
            if (!it) continue;
            const w = dispFinal[i]!.w;
            const h = dispFinal[i]!.h;
            const imgBox: [number, number, number, number] = [x, bbox[1], x + w, bbox[1] + h];
            imageBlocks++;
            paraBlocks.push({
              type: "image",
              bbox: imgBox,
              inline: true,
              inline_host: [bbox[0], bbox[1], bbox[2], bbox[3]],
              blocks: [{ lines: [{ spans: [{ image_path: it.name }] }] }],
            });
            x += w + slotGap;
          }
        } else {
          // 纵向：右对齐（左对齐会让绕排算出极窄可用宽，把题干字号压没，见文件上方说明），
          // 自上而下依次堆叠
          let y = bbox[1];
          for (let i = 0; i < n; i++) {
            const it = picked[i];
            if (!it) continue;
            const w = dispFinal[i]!.w;
            const h = dispFinal[i]!.h;
            const x0 = Math.max(bbox[0], bbox[2] - w);
            const imgBox: [number, number, number, number] = [x0, y, x0 + w, y + h];
            imageBlocks++;
            paraBlocks.push({
              type: "image",
              bbox: imgBox,
              inline: true,
              inline_host: [bbox[0], bbox[1], bbox[2], bbox[3]],
              blocks: [{ lines: [{ spans: [{ image_path: it.name }] }] }],
            });
            y += h;
          }
        }
      }
    }

    // 公式裁图去重（fb #33）：免费 OXR 常把行内公式裁成 Picture、同时又给带 LaTeX 的文本行。
    // 判据见 scripts/lib/formula-image-dup.ts（行内公式尺码 + 严格公式文本重叠 ≥35% + 非内嵌图）；
    // 源头（layout.json）就不落这张图，文本 LaTeX 原样保留 ⇒ 展示层不再画两遍。
    {
      const probe: { kind: string; bbox: number[]; text?: string; img?: string; inline?: boolean }[] = paraBlocks.map((pb) => {
        if (pb.type === "image") {
          const path = pb.blocks?.[0]?.lines?.[0]?.spans?.[0]?.image_path;
          return { kind: "image", bbox: pb.bbox, ...(path ? { img: path } : {}), ...(pb.inline === true ? { inline: true } : {}) };
        }
        const txt = (pb.lines ?? [])
          .map((l) => (l.spans ?? []).map((s) => String((s as { content?: string }).content ?? "")).join(""))
          .join("\n");
        return { kind: pb.type, bbox: pb.bbox, text: txt };
      });
      const hits = findFormulaDupImages(probe);
      if (hits.length > 0) {
        const drop = new Set(hits.map((h) => h.index));
        const kept: OutBlock[] = [];
        paraBlocks.forEach((pb, idx) => {
          if (drop.has(idx)) {
            if (pb.type === "image") imageBlocks--;
            formulaDupDropped++;
          } else kept.push(pb);
        });
        paraBlocks.length = 0;
        paraBlocks.push(...kept);
        opts.onProgress?.(`🧮 公式裁图去重：第 ${pageIdx + 1} 页移除 ${hits.length} 张（与文本 LaTeX 重复）`);
      }
    }

    pdfInfo.push({
      page_idx: pageIdx,
      page_size: [A4_WIDTH_PT, pageHPt],
      para_blocks: paraBlocks,
      ...(discarded.length > 0 ? { discarded_blocks: discarded } : {}),
    });
  }

  // 上游 OXR 漏识别题号 / 公式尾巴粘到下一个选项字母 → 在逐行成块后统一修（纯函数，见 paragraph-repairs.ts）
  const optRepairs = repairOptionMarkers(pdfInfo as unknown as RepairPage[]);
  const numRepairs = repairMissingQuestionNumbers(pdfInfo as unknown as RepairPage[]);
  if (optRepairs.movedTail + optRepairs.loneMerged + numRepairs.fixed.length > 0) {
    opts.onProgress?.(
      `🩹 段落修复：补题号 ${numRepairs.fixed.length} 处；选项串行 ${optRepairs.movedTail} 处；孤立选项字母 ${optRepairs.loneMerged} 处`,
    );
  }

  const sorted = [...fontSamples].sort((a, b) => a - b);
  const pct = (p: number): number => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(1));

  if (droppedTotal.length > 0) {
    writeFileSync(
      join(opts.outDir, "oxr-dedupe.json"),
      JSON.stringify(
        {
          docId: opts.docId,
          generatedAt: new Date().toISOString(),
          note: "bbox 重叠 + 文本前缀相似（≥0.85）的重复块合并；保留文本更长的块；短块徽标题号补回",
          mergedBadge: mergedBadgeTotal,
          dropped: droppedTotal,
        },
        null,
        2,
      ),
    );
    opts.onProgress?.(`🔁 OXR 去重：合并 ${droppedTotal.length} 个重叠重复块（明细 oxr-dedupe.json）`);
  }

  if (formulaDupDropped > 0) {
    opts.onProgress?.(`🧮 公式裁图去重合计：${formulaDupDropped} 张（fb #33，判据 scripts/lib/formula-image-dup.ts）`);
  }

  return {
    layout: { pdf_info: pdfInfo },
    stats: {
      pages: pdfInfo.length,
      blocks: blockTotal,
      lines: lineTotal,
      imageBlocks,
      imageOk,
      imageFail,
      dedupeDropped: droppedTotal.length,
      dedupeMergedBadge: mergedBadgeTotal,
      fontSize: { p10: pct(0.1), p50: pct(0.5), p90: pct(0.9) },
      pixelLines: { pages: pixelPages.size, blocks: pixelBlocks, fallback: pixelFallback },
    },
  };
}
