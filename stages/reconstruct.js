// 类型权威检查器：`tsconfig.viewer.json`（checkJs:true + DOM lib）。本文件是 DOM 代码，
// **不要**加 `// @ts-check` —— 主 `tsconfig.json` 的 lib 没有 DOM，一旦本文件被 TS 测试 import
// 进主程序，`HTMLElement` / `document` 会被判成未知名字（DECISIONS §95）。
/**
 * reconstruct.js —— 「按原坐标重建纸面」的共享渲染器（展示层；DOM 构造 + 纯函数消费）
 *
 * 谁在用：
 * - `stages/stages.js`：原料/阅读顺序/切题/质检/对比 各阶段的纸面；
 * - `final/`：**成品页**（用户 2026-10-14 要求「成品跟对比右侧那个一样」，为的是"用起来像原版书"）。
 *
 * ⚠️ **为什么必须抽成一个模块**：成品页与对比右侧是**同一件东西**（用户明确要求一致）。
 * 各写一遍必然漂移 —— 字号口径、留白宽度、号牌落位、审计标记……任一处改了另一处不会知道。
 * 这里只此一处实现，两个页面共用。
 *
 * 解耦红线：只消费快照 JSON + 同目录纯函数模块（latex-display / font-metrics /
 * uncovered-layout / block-dedup），**不 import 引擎 src/**。
 */
import { prettifyLatex, prettifyLatexForDisplay } from "./latex-display.js";
import { baseFontOfPage, clampByWidth, emWidthOf, fontForBlock, hasTwoDimensionalMath, isVerticalText, renderedTextOf } from "./font-metrics.js";
import { contentLabelPlacements } from "./uncovered-layout.js";
import { columnBounds, detectOptionGroups, layoutOptionGroup } from "./option-columns.js";
import { mergePlan } from "./block-dedup.js";
import { stackContents, tagStackPlacements } from "./tag-layout.js";
import { parseTableHtml } from "./table-html.js";
import { hasLayoutRule } from "./doc-layout-rules.js";
import { planBlankFixes, planPipeTables, isChromeBanner, lineStartPunctFix } from "./page-fixes.js";

/**
 * 本渲染器消费的快照形状（只声明**读过**的字段，不追求与引擎 schema 完全一致）：
 * - `Block` / `Uncovered` / `OcrItem` 来自 `stages.json` 的页内数据；
 * - `PageQuestion` 是页内 `questions[]`（`blocks` 是块下标，不是块对象）；
 * - `RenderOpts` 是 `renderPaper` 的选项。
 * @typedef {[number, number, number, number]} Rect
 * @typedef {{ bg?: string, fg?: string, lead?: { frac: number, fg?: string, bg?: string } }} BlockColor
 * @typedef {{ i: number, kind?: string, bbox: number[], text?: string, html?: string, img?: string, crop?: string, tableClass?: string, dtype?: string, ocr?: boolean, ocrRepair?: boolean, correction?: boolean, color?: BlockColor }} Block
 * @typedef {{ bbox: number[], area: number, kind?: string }} Uncovered
 * @typedef {{ bbox: number[], win?: number[], text?: string, source?: string, accepted?: boolean, ratio?: number, crop?: string, raw?: string }} OcrItem
 * @typedef {{ id: string, number: string, blocks: number[], startsHere?: boolean }} PageQuestion
 * @typedef {{ index?: number, width: number, height: number, blocks: Block[], questions: PageQuestion[], columns?: number, discarded?: Block[], uncovered?: Uncovered[], ocrFill?: OcrItem[] }} Page
 * @typedef {{ text: string, short: string, name: string, color: string }} TagLike
 * @typedef {{ key: string, q: PageQuestion, tags: TagLike[], side: "left" | "right", topPx: number }} TagEntry
 * @typedef {{ doc?: string, paneW: number, diagnostics?: boolean, uncovered?: boolean, candidateStyle?: boolean, correctionStyle?: boolean, optionLayout?: boolean, onChipClick?: ((q: PageQuestion, p: Page) => void) | null, resolveTags?: ((q: PageQuestion, p: Page) => TagLike[] | null) | null, ocrFill?: boolean, showOcr?: boolean, assignmentBadge?: ((q: PageQuestion, p: Page) => { topics: number, categories: number } | null) | null }} RenderOpts
 * @typedef {import("./table-html.js").ParsedTable} ParsedTable
 */

/** 阶段 1–5 的画布像素宽（与 CSS --canvas-w 一致，用于字号换算） */
export const CANVAS_W = 760;
/** 纸面外侧留给题号牌的留白宽度（号牌绝不压正文，见 renderPaper） */
export const GUTTER = 22;

/**
 * 实验编号（`实验10`）比纯数字宽，22px 留白放不下（2026-11-02 `B-20` 定案）。
 * 只对含实验编号的页面加宽，普通页几何仍是 22px（`tests/layout-invariant.test.ts` 锁死）。
 */
export const EXP_GUTTER = GUTTER + 14;

/**
 * @param {string} tag
 * @param {string} [cls]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
export const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

export const enc = encodeURIComponent;

/* ── 画布与块 ── */

/**
 * @param {Pick<Page, "width" | "height">} p
 * @returns {HTMLDivElement}
 */
export function paperCanvas(p) {
  const c = /** @type {HTMLDivElement} */ (el("div", "canvas"));
  c.style.aspectRatio = `${p.width} / ${p.height}`;
  return c;
}

/**
 * @template {HTMLElement} T
 * @param {T} node
 * @param {number[]} bbox
 * @param {number} w
 * @param {number} h
 * @returns {T}
 */
export function posStyle(node, bbox, w, h) {
  const [x0, y0, x1, y1] = bbox;
  node.style.left = `${(x0 / w) * 100}%`;
  node.style.top = `${(y0 / h) * 100}%`;
  node.style.width = `${((x1 - x0) / w) * 100}%`;
  node.style.height = `${((y1 - y0) / h) * 100}%`;
  return node;
}

/**
 * **挂载后实测适配**（`DECISIONS §76`）：表格内容比框高就把字号往下收，直到装得下。
 *
 * 为什么不在建节点时算：`tableNode` 执行时节点还没进文档，`clientHeight` 是 0，
 * 量不到真实高度。而纯估算（字符数 / 渲染宽度）**永远偏保守** —— 实测把表格字号压到
 * 正文的 0.45 倍（原卷里表格字与正文接近同号），用户当场指出「这肯定不会有这么小的字」。
 * ⇒ 初始用页面正文字号，挂载后用真实布局收缩，取到「装得下的最大值」。
 *
 * 只缩不放：字号已经由 `fontForBlock` 按页面口径定过，放大就不再忠实。
 */
/**
 * @param {HTMLElement | null | undefined} root
 */
export function fitTables(root) {
  const nodes = root?.querySelectorAll ? root.querySelectorAll(".blk-table") : [];
  for (const rawNode of nodes) {
    const node = /** @type {HTMLElement} */ (rawNode);
    const table = /** @type {HTMLTableElement | null} */ (node.querySelector("table"));
    if (!table || typeof node.clientHeight !== "number" || node.clientHeight <= 0) continue;
    let fs = parseFloat(table.style.fontSize) || 12;
    let guard = 0;
    while (node.scrollHeight > node.clientHeight + 1 && fs > 6 && guard++ < 60) {
      fs = Math.max(6, fs - 0.25);
      table.style.fontSize = `${fs}px`;
    }
  }
}

/** 表格节点：按块 bbox 落位，内部按上游 HTML 的行/列画真网格（`DECISIONS §76`）。
 *
 * 为什么用内联样式：`stages/` 与 `final/` 各有自己的 CSS，但**共用本渲染器**。
 * 把表格样式写成内联，能保证两处一定长得一样（红线「纸面重建只此一处实现」）。
 *
 * 解析不出行时返回 null ⇒ 调用方退回普通文本渲染（**不丢内容**）。
 */
/**
 * 单元格文本的**渲染宽度估计**（单位 em，`DECISIONS §76`）。
 *
 * 为什么不能按字符数：`$P_{总}=EI=P_{出}+P_{内}$` 在源码里有 20 个字符，渲染出来只有
 * 约 2em 宽。按字符数会把行数严重高估 ⇒ 字号被压到 6–8px（2026-10-29 用户对照原书指出
 * 「这肯定不会有这么小的字」，实测确实只有原卷的 1/2 左右）。
 *
 * 口径：中文 1em、西文/数字 0.55em、其余标点 0.4em、行内公式整体约 2.2em。
 * 仍是估计，但误差方向从「系统性高估」变成「大致相当」。
 */
/**
 * @param {unknown} s
 * @returns {number}
 */
export function textWidthEm(s) {
  let em = 0;
  for (const part of String(s ?? "").split(/(\$[^$]*\$)/)) {
    if (!part) continue;
    if (part.startsWith("$") && part.endsWith("$") && part.length > 1) {
      em += 2.2;
      continue;
    }
    for (const ch of part) {
      if (/[\u4e00-\u9fa5]/.test(ch)) em += 1;
      else if (/[A-Za-z0-9]/.test(ch)) em += 0.55;
      else if (/\s/.test(ch)) em += 0.3;
      else em += 0.4;
    }
  }
  return em;
}

/**
 * 按内容给每列分配宽度比例（`DECISIONS §76`）。
 *
 * 为什么不用等宽：`table-layout:fixed` 默认等分，但教辅表格列宽差异极大
 * （「电源的总功率」很窄、公式列很宽）。等分会让宽列内容挤成很多行 ⇒ 纵向溢出
 * ⇒ 只能靠缩字号解决 ⇒ 字小到看不清。按内容长度分配后，同样高度能装下更大字号。
 *
 * 口径：每列取「该列所有单元格的字符数 / colspan」的最大值，再归一化成百分比。
 * 纯确定性（只看文字量），不猜语义。
 */
/**
 * @param {ParsedTable["rows"]} rows
 * @param {number} cols
 * @returns {number[]}
 */
export function tableColWidths(rows, cols) {
  if (!rows.length || cols <= 0) return [];
  const chars = new Array(cols).fill(1);
  for (const r of rows) {
    let c = 0;
    for (const cell of r.cells) {
      const per = Math.max(1, textWidthEm(cell.text)) / cell.colspan;
      for (let k = 0; k < cell.colspan && c + k < cols; k++) chars[c + k] = Math.max(chars[c + k], per);
      c += cell.colspan;
    }
  }
  const total = chars.reduce((a, b) => a + b, 0) || 1;
  // 下限 8%：太窄的列会把字挤成竖排，反而更高
  const raw = chars.map((n) => Math.max(8, (n / total) * 100));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((n) => (n / sum) * 100);
}

/**
 * 表格「保底原图」（成品页保真 #4，2026-12-21）：从原卷页图 `pages/page-NNN.png` 按 bbox 裁出表格区域。
 * 为什么不另存裁图：页图已在快照目录里（121dpi），用绝对定位 + overflow:hidden 即可无损裁切；
 * 也不改快照（免重导）。单元格带插图 / 网格解析失败时比硬压网格忠实得多
 * （教材基础练 p134 七列含 6 张原理图：网格里图缩成小方块、「速度选择器」列 2–3 字/行）。
 * @param {Block} b
 * @param {Page} p
 * @param {string} doc
 * @returns {HTMLElement | null}
 */
export function tablePageCropNode(b, p, doc) {
  const pageNo = (typeof p.index === "number" ? p.index : 0) + 1;
  const [x0, y0, x1, y1] = b.bbox;
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (!(bw > 0 && bh > 0)) return null;
  const node = posStyle(el("div", "blk blk-table blk-table-img kind-table"), b.bbox, p.width, p.height);
  node.title = "表格保底原图（原卷页图裁切：网格解析失败 / 单元格含插图）";
  node.style.overflow = "hidden";
  const img = /** @type {HTMLImageElement} */ (el("img"));
  const rel = `pages/page-${String(pageNo).padStart(3, "0")}.png`;
  img.src = `/data/out/${enc(doc)}/${rel}`;
  img.alt = "表格原图";
  img.style.cssText = `position:absolute;max-width:none;width:${((p.width / bw) * 100).toFixed(3)}%;height:auto;left:${((-x0 / bw) * 100).toFixed(3)}%;top:${((-y0 / bh) * 100).toFixed(3)}%;`;
  node.append(img);
  return node;
}

/**
 * @param {Block} b
 * @param {Page} p
 * @param {number} [canvasW]
 * @param {number | null} [baseFont]
 * @param {string} [doc]
 * @returns {HTMLElement | null}
 */
export function tableNode(b, p, canvasW = CANVAS_W, baseFont = null, doc = "") {
  // 图片型整表（V3 image 类）：只有整表裁图、没有可画网格 —— 直接画裁图。
  // html 与 crop 并存时 crop 优先（export-stages applyTableV3 既定口径：渲染分支优先 crop）。
  // crop 是相对 doc 目录的路径（table-crops/…），逐段 enc 后拼 /data/out/<doc>/ 前缀，不重复加段。
  if (b.crop) {
    const node = posStyle(el("div", "blk blk-table kind-table"), b.bbox, p.width, p.height);
    node.title = "图片型表格（整表裁图）";
    const img = /** @type {HTMLImageElement} */ (el("img"));
    const rel = b.crop.replace(/^\/+/, "");
    img.src = `/data/out/${enc(doc)}/${rel.split("/").map(enc).join("/")}`;
    img.alt = "表格裁图";
    img.style.cssText = "width:100%;height:100%;object-fit:contain;display:block;";
    node.append(img);
    return node;
  }
  if (!b.html) return null;
  // 单元格含插图 ⇒ 保底原图（#4）：网格里的图会被压成 64px 小图、列宽被字宽算法挤坏
  if (/<img\b/i.test(b.html)) {
    const crop = tablePageCropNode(b, p, doc);
    if (crop) return crop;
  }
  const { rows, cols } = parseTableHtml(b.html);
  if (!rows.length) {
    const crop = tablePageCropNode(b, p, doc);
    return crop;
  }
  const node = posStyle(el("div", "blk blk-table kind-table"), b.bbox, p.width, p.height);
  node.title = "上游表格（按 spans[].html 的 rowspan/colspan 还原网格）";
  // 初始用**页面正文字号**（表格字与原卷正文接近同号，2026-10-29 对照原卷实测）。
  // ⚠️ 不能用 `clampByWidth`：它是「一行文字宽度 vs 块宽」的夹子，而表格块的 `text` 是
  // **整表压平文本**（几十上百字），会被当成超长单行 ⇒ 字号被夹到 3–7px（实测表9 只剩 3.4px）。
  // 表格的宽度约束由 `tableColWidths` + 单元格换行负责，高度约束由 `fitTables` 实测负责。
  const size = baseFont || fontForBlock(b, p.width, canvasW, baseFont, p.blocks) || 12;
  const widths = tableColWidths(rows, cols);
  const table = el("table");
  // ⚠️ `white-space:normal` 是必须的：`.blk` 全局 `white-space:nowrap`（行级块按原坐标排一行），
  // 表格继承它就不换行 ⇒ 单元格内容溢出、被 `.canvas{overflow:hidden}` 裁掉右半边
  // （2026-10-29 首轮截图实测：第三列文字全部被切）。
  table.style.cssText = `width:100%;height:100%;border-collapse:collapse;table-layout:fixed;white-space:normal;font-size:${size}px;line-height:1.15;`;
  const colgroup = el("colgroup");
  for (const w of widths) {
    const col = el("col");
    col.style.width = `${w.toFixed(2)}%`;
    colgroup.append(col);
  }
  table.append(colgroup);
  for (const r of rows) {
    const tr = el("tr");
    for (const cell of r.cells) {
      const td = /** @type {HTMLTableCellElement} */ (el("td"));
      if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
      if (cell.colspan > 1) td.colSpan = cell.colspan;
      td.style.cssText = "border:1px solid rgba(0,0,0,.35);padding:1px 3px;vertical-align:top;white-space:normal;word-break:break-word;overflow-wrap:anywhere;";
      td.innerHTML = prettifyLatexForDisplay(cell.text);
      // 单元格里的插图（上游 `<img src>`）：表格里的曲线图/示意图不能丢（对照原卷 2026-10-29）
      const cellImages = cell.images ?? [];
      if (cellImages.length > 0) {
        // B-97：同一单元格常有多张图（原卷「图 a 图 b 图 c」是**一行横排**）。
        // 竖着堆会超出单元格、压住下方正文；inline-block 又会因空白间隙折行。
        // 用 flex 容器强制**单行均分**，再给每张图设高度上限（td 高度由内容决定，
        // `max-height:100%` 在这里没有参照，实测会让图撑破单元格）。
        const wrap = el("div", "imgrow");
        wrap.style.cssText =
          "display:flex;flex-wrap:nowrap;gap:2px;align-items:flex-start;justify-content:center;";
        td.append(wrap);
        for (const name of cellImages) {
          const img = /** @type {HTMLImageElement} */ (el("img"));
          img.src = `/data/out/${enc(doc)}/images/${enc(name)}`;
          img.alt = "表格内插图";
          img.style.cssText =
            "flex:1 1 0;min-width:0;width:auto;height:auto;max-width:100%;max-height:64px;object-fit:contain;";
          wrap.append(img);
        }
      }
      tr.append(td);
    }
    table.append(tr);
  }
  node.append(table);
  return node;
}

/**
 * 把一行原始文本按「渲染后宽度占比」拆成两段（不拆进 `$...$` 公式里）。
 * 仅用于 `block.color.lead`（彩色题号/色底标签前缀）；拆不出就返回 null。
 * @param {string} raw
 * @param {number} frac
 * @returns {[string, string] | null}
 */
function splitLeadText(raw, frac) {
  const text = String(raw ?? "");
  if (!text || !(frac > 0)) return null;
  const total = emWidthOf(renderedTextOf(text));
  if (!(total > 0)) return null;
  const target = total * Math.min(0.9, frac);
  let best = 0;
  let inMath = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "$") inMath = !inMath;
    if (!inMath && i > 0) {
      const w = emWidthOf(renderedTextOf(text.slice(0, i + 1)));
      if (w <= target) best = i + 1;
      else break;
    }
  }
  if (best <= 0 || best >= text.length) return null;
  return [text.slice(0, best), text.slice(best)];
}

/** 同一行内的 A/B/C/D 选项（如「A.0.4 B.0.3 C.0.2 D.0.1」）→ 拆成 4 段，展示层用 flex 均匀拉开。
 * @param {string | null | undefined} [text]
 * @returns {string[] | null} */
export function splitInlineOptionRow(text) {
  const t = String(text ?? "").trim();
  if (!/^A[.．、]/.test(t)) return null;
  const idx = [];
  const re = /(^|\s+)([B-D])[.．、]/g;
  let m;
  while ((m = re.exec(t))) idx.push({ at: m.index + (m[1] ? m[1].length : 0), ch: m[2] });
  if (idx.length !== 3 || idx.map((x) => x.ch).join("") !== "BCD") return null;
  const starts = [0, ...idx.map((x) => x.at)];
  const pieces = starts.map((s, k) => t.slice(s, k + 1 < starts.length ? starts[k + 1] : undefined).trim());
  if (pieces.some((x) => x.length < 3)) return null;
  return pieces;
}

/** 行级块节点（各阶段与对比/成品共用；canvasW 为画布像素宽，用于字号换算）
 *  mergeCtx：本页「同页块级重复」的**并集合并**上下文（block-dedup.js，判据只此一处定义）：
 *   - `drop`：被合并掉的块（其内容已进合并文本）→ 返回 null，调用方跳过（**不丢内容**）；
 *   - `keep`：承载块 → 用**合并文本**与两块 **bbox 并集**渲染（更接近原卷该行真实范围）。
 *  返回 null 表示该块不渲染。 */
/**
 * @param {Block} b
 * @param {Page} p
 * @param {number} [canvasW]
 * @param {number | null} [baseFont]
 * @param {{ drop: Set<number>, keep: Map<number, { text: string, bbox: number[] }> } | null} [mergeCtx]
 * @param {string} [doc]
 * @returns {HTMLElement | null}
 */

export function blockNode(b, p, canvasW = CANVAS_W, baseFont = null, mergeCtx = null, doc = "") {
  if (mergeCtx?.drop.has(b.i)) return null;
  const m = mergeCtx?.keep.get(b.i);
  // 绕排块（带 __forceFontPx）的 bbox 是**重排算出来的**，不能被去重合并的原始 bbox 覆盖，
  // 否则绕排白算（2026-11-26 实测：第22页题5 的块被 merge 过，重排完全失效）。
  const isReflowed = typeof /** @type {any} */ (b).__forceFontPx === "number";
  const blk = m && !isReflowed ? { ...b, text: m.text, bbox: m.bbox } : b;
  const node = posStyle(el("div", `blk blk-line kind-${blk.kind}`), blk.bbox, p.width, p.height);
  // 基准 top（顺延前）：applyOverflowShifts 可重复执行 — 每次先复位到此再算位移
  // （web 字体 KaTeX 异步就绪会改变折行高度，须在 fonts.ready 后重算；见下方）。
  // （测试 stub DOM 可能没有 dataset：可选写入）
  if (node.dataset) node.dataset.baseTop = node.style.top;
  node.title = m ? `${blk.text} ｜（上游把本行读成两个重叠块，已合并）` : (blk.text ?? "");
  // 行首标点悬挂（成品页保真 #6）：本行开头的收尾标点挂到上一行行尾（只改显示，不改数据）
  const punctFix = lineStartPunctFix(b, p.blocks ?? []);
  const rblk = punctFix.strip !== undefined ? { ...blk, text: punctFix.strip } : blk;
  if (blk.kind === "image" && blk.img) {
    const img = /** @type {HTMLImageElement} */ (el("img"));
    img.src = `/data/out/${enc(doc)}/images/${enc(blk.img)}`;
    img.alt = "图片块";
    img.style.display = "block"; // 避免 inline img 基线偏移（小徽标容器矮时会被顶到容器外）
    node.append(img);
  } else {
    // 展示用美化：公式段交 KaTeX（prettifyLatex 仅供宽度/审计口径）
    const rawText = rblk.text ?? "";
    let html = prettifyLatexForDisplay(rawText);
    // B-129 彩色还原：导出后处理从原卷页图读出的块级颜色（不改变文本/几何）
    const color = /** @type {BlockColor | undefined} */ (blk.color);
    if (color) {
      if (color.bg) {
        node.style.background = color.bg;
        node.style.borderRadius = "2px";
      }
      if (color.lead) {
        const parts = splitLeadText(rawText, color.lead.frac);
        if (parts) {
          const st = [
            color.lead.fg ? `color:${color.lead.fg}` : "",
            color.lead.bg ? `background:${color.lead.bg};border-radius:2px` : "",
          ]
            .filter(Boolean)
            .join(";");
          html = `<span${st ? ` style="${st}"` : ""}>${prettifyLatexForDisplay(parts[0])}</span>${prettifyLatexForDisplay(parts[1])}`;
        }
      }
    }
    const txt = el("span", "txt");
    const inlineOpts = splitInlineOptionRow(rawText);
    if (inlineOpts && !color) {
      txt.style.display = "flex";
      txt.style.width = "100%";
      txt.style.justifyContent = "space-between";
      txt.style.alignItems = "baseline";
      txt.style.whiteSpace = "nowrap";
      for (const piece of inlineOpts) {
        const sp = el("span");
        sp.style.flex = "0 0 auto";
        sp.innerHTML = prettifyLatexForDisplay(piece);
        txt.append(sp);
      }
    } else {
      txt.innerHTML = html;
    }
    if (color?.fg) txt.style.color = color.fg;
    // 宽度安全上限（R3/R5）：行高模型对个别行（页眉页脚/计划用时/短标签）会过冲，
    // 夹到 bbox 宽以免压到相邻块；纯 CJK 未溢出的块不受影响（见 font-metrics.js clampByWidth）。
    // Task 14：传入同页块池，供「同栏挤压」结构判据（框被撑大的碎尾退回基准字号）。
    // 绕排块带 __forceFontPx（按行高定的字号）：再用 clampByWidth 按窄框压一遍，
    // 就会把字压到 2px 级（2026-11-26 实测 1.65px）。故强制字号优先。
    const autoH = /** @type {any} */ (b).__autoHeight === true;
    if (autoH) {
      // 自适应绕排：宽度已缩到图左缘，高度让内容自己撑开（绝对定位 + height:auto 可行）
      node.style.height = "auto";
      node.style.whiteSpace = "normal";
      node.style.overflow = "visible";
      // .txt 是 display:block + width:auto，在绝对定位父元素里会**按内容撑开**而越过框宽
      // → 文字溢出压图（2026-11-26 实测题5）。强制等于框宽 + 允许在任意汉字间断行。
      const tspan = /** @type {HTMLElement | null} */ (typeof node.querySelector === "function" ? node.querySelector(".txt") : null);
      if (tspan) {
        tspan.style.width = "100%";
        tspan.style.whiteSpace = "normal";
        tspan.style.wordBreak = "break-all";
        tspan.style.overflowWrap = "anywhere";
      }
    }
    const forced = /** @type {any} */ (b).__forceFontPx;
    txt.style.fontSize = `${typeof forced === "number" && forced > 0 ? forced : clampByWidth(fontForBlock(rblk, p.width, canvasW, baseFont, p.blocks), rblk, p.width, canvasW)}px`;
    node.append(txt);
    if (punctFix.hang) {
      // 后续行以收尾标点开头（被 OXR 切到下一行）：绝对定位悬挂在本行右缘外，不参与行内排版
      const hp = el("span", "blk-hang-punct", punctFix.hang);
      hp.style.cssText = `position:absolute;left:100%;top:0;line-height:1.15;white-space:nowrap;font-family:var(--serif);font-size:${txt.style.fontSize};`;
      node.append(hp);
    }
    // 竖排块（R4）：字号已按 bboxW 定，排布方向也要竖排，否则文字仍横向越出窄框
    if (isVerticalText(blk.bbox, rblk.text ?? "")) node.classList.add("blk-vertical");
  }
  return node;
}

/** 本页并集合并上下文：{ drop:Set<i>, keep:Map<i, {text,bbox}> }（block-dedup.js）。
 *  派生逻辑（含「不可合并则不丢弃」不变式）在 `mergePlan` 内，只此一处实现、有测试锁定。 */
/**
 * @param {Page} p
 * @returns {{ drop: Set<number>, keep: Map<number, { text: string, bbox: number[] }> }}
 */
export function mergeContext(p) {
  return mergePlan(p.blocks);
}

/** 追加本页行级块节点（跳过被合并掉的块；返回与 p.blocks 对齐的节点数组，null = 未渲染）。
 *  `candidateStyle=false` ⇒ OCR 补入行**按普通正文样式**渲染（成品页的默认外观），
 *  但 title 仍写明来源（G1 的信息不丢，只是不抢视觉）。 */
/**
 * @param {HTMLElement} c
 * @param {Page} p
 * @param {number} canvasW
 * @param {number | null} baseFont
 * @param {{ drop: Set<number>, keep: Map<number, { text: string, bbox: number[] }> } | null} mergeCtx
 * @param {string} [doc]
 * @param {boolean} [candidateStyle]
 * @returns {(HTMLElement | null)[]}
 */
/**
 * 选项行文本判据：排除「B、C 错误」这类正文里的多字母列举（与引擎 option-regression 同口径）。
 * @param {string | undefined | null} text
 */
export function isOptionLineText(text) {
  const t = String(text ?? "").trim();
  if (!/^[A-D][.．、]/.test(t)) return false;
  return !/^[A-D][.．、]\s*[A-D]/.test(t);
}

/**
 * 整题统一字号时「不把任何单行块顶出可用宽」的最大目标字号（pt）。纯函数便于回归锁。
 * 与渲染循环同口径：选项跨中线可用到栏中线/右缘（保守不超过 bbox 宽）；其余按 bbox 宽；
 * 绕排行（wl）与含二维公式的行不参与（它们由 reflow/wlCaps 另行约束）。
 * @param {{ text?: string, bbox: number[], em: number, wl?: boolean }[]} lines
 * @param {{ midEdge: number, rightEdge: number }} bd
 */
export function unifiedNoWrapLimitPt(lines, bd) {
  let lim = Infinity;
  for (const x of lines) {
    if (x.wl || hasTwoDimensionalMath(x.text ?? "")) continue;
    const bwPt = x.bbox[2] - x.bbox[0];
    if (!(bwPt > 0) || !(x.em > 0)) continue;
    let availPt = bwPt;
    if (isOptionLineText(x.text)) {
      const inRight = (x.bbox[0] + x.bbox[2]) / 2 >= bd.midEdge;
      availPt = Math.min(bwPt, (inRight ? bd.rightEdge : bd.midEdge) - x.bbox[0]);
    }
    if (!(availPt > 0)) continue;
    lim = Math.min(lim, (availPt * 1.02) / x.em);
  }
  return lim;
}

/**
 * 同一题内「正文字号统一」（fb-20261217T000234-gqpc，2026-12-17）。
 *
 * 问题：OXR 只有块框 bbox、没有块内每行精确行高；同一段正文里不同行的 bbox 高度
 * 会时紧（墨迹框，如 9.4pt）时松（含行距，如 12.3pt），逐行按 bbox 高定字号就会让
 * 同一题的行出现 11.6 / 15.2 / 13.1px 三种字号（2023 合订本 p17 q5 实测）。
 *
 * 算法：按题取「正文块」（排除图注/标签/单字/空括号等非正文块；与页基准字号差距
 * 超过 1.55× 的标题类也不参与），若题内字号极差 > 1.22×（明显不一致），统一到
 *   target = min(页基准字号 baseFont, 各行宽度拟合字号的中位数)
 * 并夹在 [最小行字号, 最大行字号] 内；只改「与 target 差 > 3%」的块。
 * 统一后若某行在 target 下宽度放不下，走自适应换行（高度撑开 + 页内后续块整体顺延）。
 *
 * 只对「字号本来就不一致」的题生效 ⇒ 原本一致的页面零变化（控制影响面）。
 *
 * 图片绕排约束（fb-20261217T052418-y0da，p22 q5 A/B 选项比 C/D 小）：`reflowAroundImages`
 * 会把与插图横向重叠的行缩窄、把字号压到 `wl.fs`（渲染循环按 `min(统一字号, wl.fs)` 强制），
 * 目标若只按原 bbox 宽/中位数选（且下夹 mn 顶回），这些行仍是小字 ⇒ 题内依旧参差。
 * 修：把绕排块（仅 em ≥ 6 的实质文本行，避免「B.」这类窄标签把整题拖小）的可容纳字号
 * 作为目标上限，且下夹同步取 min(原 mn, 绕排净字号)；目标 ≤ 可容纳字号 ⇒ 不新增折行
 * （growthPt=0，不触发安全阀），2023 合订本全册仅 5 题受影响、全部为统一后减小且 0 增长。
 * @param {Page} p
 * @param {number | null} baseFont
 * @param {number} canvasW
 * @param {Map<number, { bbox: number[], fs: number, autoHeight?: boolean, image?: boolean }> | null} [reflow]
 *        `reflowAroundImages` 输出（块下标 → 绕排框/字号）；无绕排传 null/空 Map。
 * @returns {Map<number, number>} 块下标 → 统一后的字号（px）
 */
function unifiedBodyFonts(p, baseFont, canvasW, reflow = null) {
  /** @type {Map<number, number>} */
  const out = new Map();
  if (!baseFont || !Array.isArray(p.questions)) return out;
  /** @param {string} t */
  const isNonBody = (t) => {
    const s = String(t ?? "").trim();
    if (!s || s.length < 2) return true;
    if (/^[（(]\s*[）)]$/.test(s)) return true;
    if (/^[A-D]$/.test(s)) return true;
    if (/^[甲乙丙丁]$/.test(s)) return true;
    if (/^\d+$/.test(s)) return true;
    if (/^图\s*[（(]?[A-Za-z0-9一二三四五六七八九十]+[）)]?$/.test(s)) return true;
    return false;
  };
  /** @param {number[]} arr @returns {number} */
  const median = (arr) => {
    if (!arr.length) return 0;
    const a = [...arr].sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)] ?? 0;
  };
  // 页内每栏的底边（用于「顺延后会不会被画布裁掉」的安全阀）
  const mid = p.width / 2;
  const colBottom = [0, 0];
  for (const b of p.blocks ?? []) {
    if (!Array.isArray(b.bbox)) continue;
    const cx = (b.bbox[0] + b.bbox[2]) / 2;
    const side = cx < mid ? 0 : 1;
    if (b.bbox[3] > colBottom[side]) colBottom[side] = b.bbox[3];
  }
  const growthUsed = [0, 0];
  for (const q of p.questions) {
    /** @type {{ idx: number, b: Block, F: number, em: number, fit: number, capPx: number, netPx: number, wl: boolean }[]} */
    const body = [];
    for (const idx of q.blocks ?? []) {
      const b = p.blocks[idx];
      if (!b || b.kind !== "text" || !Array.isArray(b.bbox) || !b.text) continue;
      if (isNonBody(b.text)) continue;
      const F = fontForBlock(b, p.width, canvasW, baseFont, p.blocks);
      if (!(F > 0)) continue;
      if (F < baseFont * 0.55 || F > baseFont * 1.55) continue;
      const em = emWidthOf(renderedTextOf(b.text));
      const bw = ((b.bbox[2] - b.bbox[0]) / p.width) * canvasW;
      const fit = em > 0 && bw > 0 ? bw / em : F;
      const wl = reflow?.get(b.i);
      let capPx = fit;
      let netPx = F;
      if (wl) {
        const wlPx = (wl.fs / p.width) * canvasW;
        const wlW = ((wl.bbox[2] - wl.bbox[0]) / p.width) * canvasW;
        capPx = em > 0 && wlW > 0 ? Math.min(wlPx, wlW / em) : wlPx;
        netPx = Math.min(F, wlPx);
      }
      body.push({ idx, b, F, em, fit, capPx, netPx, wl: !!wl });
    }
    if (body.length < 2) continue;
    const fs = body.map((x) => x.F);
    const mn = Math.min(...fs);
    const mx = Math.max(...fs);
    if (mn <= 0 || mx / mn <= 1.22) continue; // 只有明显不一致（>1.22×）才统一；轻微差异不动，避免牵动已一致的页面
    const fits = body
      .filter((x) => x.em >= 6 && x.fit > 0 && x.fit < baseFont * 2)
      .map((x) => x.fit);
    let target = Math.min(baseFont, fits.length ? median(fits) : Infinity);
    // 绕排行可容纳字号 ≤ 目标 ⇒ 整题统一被压到下限，和绕排行保持同号（见函数头）。
    const wlCaps = body
      .filter((x) => x.wl && x.em >= 6)
      .map((x) => x.capPx)
      .filter((c) => c > baseFont * 0.45);
    let lo = mn;
    if (wlCaps.length) {
      target = Math.min(target, ...wlCaps);
      lo = Math.min(mn, ...body.filter((x) => x.wl).map((x) => x.netPx));
    }
    target = Math.min(Math.max(target, lo), mx);
    if (!(target > 0)) continue;
    // 安全阀：估算统一后需要折行的块会撑高多少；若会把该栏底边推过页高（画布裁切），本题放弃统一
    const bd = columnBounds(p);
    let targetPt = (target / canvasW) * p.width;
    // 统一字号不得把单行正文/选项顶出可用宽而折行（2026-12-18：p55 Q1 D 选项 267.8>258.2 折行；
    // p31 Q1 题干、p26 下划线行在混合补图消除裁切回退后暴露同源问题）。按渲染循环同口径算「不折行的
    // 最大目标字号」：选项跨中线可用到栏中线/右缘，其余按 bbox 宽；二维公式/绕排行不参与。
    // 目标略超（≥80%）→ 压到上限（整题仍统一、只略小，如 p55 Q1 12.6→11.55pt）；
    // 差距太大（下划线空行 8.3pt）→ 放弃本题统一（保持原字号，不引入折行增长）。
    const fitLimitPt = unifiedNoWrapLimitPt(
      body.map((x) => ({ text: x.b.text, bbox: x.b.bbox, em: x.em, wl: x.wl })),
      bd,
    );
    if (Number.isFinite(fitLimitPt) && targetPt > fitLimitPt) {
      if (fitLimitPt < targetPt * 0.8) continue; // 压太小影响观感：放弃本题统一
      targetPt = fitLimitPt;
      target = fitLimitPt * (canvasW / p.width);
    }
    let growthPt = 0;
    for (const x of body) {
      if (hasTwoDimensionalMath(x.b.text ?? "")) continue;
      const bwPt = x.b.bbox[2] - x.b.bbox[0];
      if (!(bwPt > 0) || !(x.em > 0)) continue;
      // 选项跨中线换行按栏可用宽算（与渲染循环同口径）；其余按 bbox 宽
      let availPt = bwPt;
      if (isOptionLineText(x.b.text)) {
        const inRight = (x.b.bbox[0] + x.b.bbox[2]) / 2 >= bd.midEdge;
        availPt = Math.min(bwPt, (inRight ? bd.rightEdge : bd.midEdge) - x.b.bbox[0]);
      }
      const needPt = x.em * targetPt;
      if (needPt > availPt * 1.02 + 1) {
        const extra = Math.max(1, Math.ceil(needPt / availPt) - 1);
        growthPt += extra * targetPt * 1.15;
      }
    }
    const cx = (body[0].b.bbox[0] + body[0].b.bbox[2]) / 2;
    const side = cx < mid ? 0 : 1;
    // 1.5× 估算 + 8pt 余量：宁可不统一，也不把块推过页底被画布裁掉
    if (growthPt > 0 && colBottom[side] + growthUsed[side] + growthPt * 1.5 + 8 > p.height) continue;
    growthUsed[side] += growthPt;
    for (const x of body) out.set(x.idx, target); // 整题正文统一到同一字号（含差异很小的行）
  }
  return out;
}

/**
 * 追加本页行级块节点（跳过被合并掉的块；返回与 p.blocks 对齐的节点数组，null = 未渲染）。
 * @param {HTMLElement} c
 * @param {Page} p
 * @param {number} canvasW
 * @param {number | null} baseFont
 * @param {{ drop: Set<number>, keep: Map<number, { text: string, bbox: number[] }> } | null} mergeCtx
 * @param {string} [doc]
 * @param {boolean} [candidateStyle]
 * @param {boolean} [showOcr]
 * @param {boolean} [showCorrections]
 * @param {boolean} [allowFontUnify] 是否允许题内字号统一（安全阀回退时传 false）
 * @param {(() => void) | null} [onUnifyClip] 统一/绕排导致块被画布裁切时的回退回调
 * @param {boolean} [allowWrap] 是否允许新「保原图绕排」分支（裁切回退时传 false）
 * @returns {(HTMLElement | null)[]}
 */
export function appendBlockNodes(c, p, canvasW, baseFont, mergeCtx, doc = "", candidateStyle = true, showOcr = true, showCorrections = candidateStyle, allowFontUnify = true, onUnifyClip = null, allowWrap = true) {
  // ── 表格（DECISIONS §76）──
  // 表格块自带 bbox（就是表格整块框）。被这个框**完整覆盖**的其它行块，其文本已由网格呈现
  // ⇒ 不再重复画（否则网格上叠一层压平文字，正是用户看到的「几行乱字」）。
  // 判据是**几何包含**（确定性），不是"猜哪些块属于表格"。
  const markerIcons = hasLayoutRule(doc, "question-marker-icon") ? findMarkerIcons(p) : null;
  // 填空横线（#2）：独立 `\_\_\_` 块——被内联横线正文覆盖则丢；上下叠块合并成一条横线
  const blankFix = planBlankFixes(p.blocks);
  // 被拉平的竖线数据表（#4）：连续 `a | b | c` 行合成 HTML 网格
  const pipeFix = planPipeTables(p.blocks);
  const reflow = ENABLE_IMAGE_REFLOW ? reflowAroundImages(p, markerIcons ? markerIcons.icons : null, allowWrap) : new Map();
  // 页内选择题基准字号（用户 2026-11-26）：取本页所有「A./B./C./D. 开头」的选项块，
  // 各自按行高模型算字号后取中位数 ⇒ 整页选项统一字号，不再逐行被「框宽÷字宽」夹小。
  // 逐行夹会让同类选项字号不一致（第22页题4：A/B/C 2.70px vs D 3.15px），根源是内容长度不同。
  const optionBase = (() => {
    const sizes = p.blocks
      .filter((b) => b.kind === "text" && isOptionLineText(b.text))
      .map((b) => fontForBlock(b, p.width, canvasW, baseFont, p.blocks))
      .filter((n) => n > 0)
      .sort((a, b2) => a - b2);
    return sizes.length ? sizes[Math.floor(sizes.length / 2)] ?? null : null;
  })();
  // 同一题内正文字号统一（fb-20261217T000234-gqpc）：按卷启用（doc-layout-rules `body-font-unify`），
  // 且只对「题内字号本来不一致」的题生效 —— 先在 2023 合订本逐页审板验证，确认后再逐本开启。
  const unifiedFonts =
    allowFontUnify && hasLayoutRule(doc, "body-font-unify") ? unifiedBodyFonts(p, baseFont, canvasW, reflow) : new Map();
  const tableBlocks = p.blocks.filter((b) => b.kind === "table" && (b.html || b.crop));
  /** @type {Set<number>} */
  const coveredByTable = new Set();
  for (const t of tableBlocks) {
    const [rx0, ry0, rx1, ry1] = t.bbox;
    // html 表与扁平行同源，1pt 足够；图片型整表框来自 V3、行框是 OXR 的，
    // 实测横向系统性差 ~1.2–3.5pt（新高考版 p50：行右缘越框 2.59pt）⇒ 5pt。
    const tol = t.crop ? 5 : 1;
    for (const b of p.blocks) {
      // 只抑制文本行块：image/table 等块走自身渲染路径（独立插图落在 5pt 容差带内、
      // 或嵌套表落在外层框内时，若按全 kind 判据会被 return null 静默丢弃）。
      if (b.kind !== "text") continue;
      if (b === t) continue;
      const [x0, y0, x1, y1] = b.bbox;
      if (x0 >= rx0 - tol && y0 >= ry0 - tol && x1 <= rx1 + tol && y1 <= ry1 + tol) coveredByTable.add(b.i);
    }
  }
  // ── 重复文本块（上游把同一段文字输出成两套）──
  // 实测（2026-11-26 第23页题5）：OXR 同时对同一段正文给出「窄框版」和「全栏版」，
  // 文本几乎相同、bbox 大面积重叠 ⇒ 两套叠着画 = 重影。oxr-convert 的 dedupe 比的是
  // 「短块 vs 长块前缀」相似度，本例前缀不同（短块带题号「5. [安徽…] 如图所示,」、
  // 长块从「示，」起）只有 ~0.5，被放过。
  // 这里改用**包含关系**（几何重叠 ≥0.6 且短块文本被长块完整包含）⇒ 只画长块。
  // 全库仅 2 处（另一处在《深度解析》），故放展示层：不必为 2 处重导出全库。
  /** @type {Set<number>} */
  const duplicateText = new Set();
  {
    const core = (/** @type {string} */ s) => String(s ?? "").replace(/\s+/g, "");
    const texts = p.blocks.filter((b) => b.kind === "text" && Array.isArray(b.bbox) && (b.text ?? "").length >= 10);
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        const A = texts[i];
        const B = texts[j];
        const [ax0, ay0, ax1, ay1] = A.bbox;
        const [bx0, by0, bx1, by1] = B.bbox;
        const oy2 = Math.min(ay1, by1) - Math.max(ay0, by0);
        const ox2 = Math.min(ax1, bx1) - Math.max(ax0, bx0);
        if (oy2 <= 0 || ox2 <= 0) continue;
        const hr = oy2 / Math.max(1, Math.min(ay1 - ay0, by1 - by0));
        const wr = ox2 / Math.max(1, Math.min(ax1 - ax0, bx1 - bx0));
        if (hr < 0.6 || wr < 0.6) continue;
        const ca = core(/** @type {string} */ (A.text));
        const cb = core(/** @type {string} */ (B.text));
        if (ca.length < 10 || cb.length < 10) continue;
        if (ca.length <= cb.length) {
          if (cb.includes(ca)) duplicateText.add(A.i);
        } else if (ca.includes(cb)) {
          duplicateText.add(B.i);
        }
      }
    }
  }
  // 分栏判定：只有「左右两侧都有块、且中线附近几乎无块跨越」才算分栏书。
  // 不分栏的书 colCtx.twoCol=false ⇒ 跨栏约束不生效（用户 2026-11-26 明确要求）。
  const colCtx = (() => {
    const bs = p.blocks.filter((b) => Array.isArray(b.bbox));
    const W = p.width || 596;
    const bd = columnBounds(p);
    const mid = bd.midEdge > 0 && bd.midEdge < W ? bd.midEdge : W / 2;
    let left = 0;
    let right = 0;
    let cross = 0;
    for (const b of bs) {
      const [x0, , x1] = b.bbox;
      if (x1 <= mid + 10) left++;
      else if (x0 >= mid - 10) right++;
      else cross++;
    }
    const twoCol = left >= 3 && right >= 3 && cross <= Math.max(1, bs.length * 0.1);
    return { twoCol, mid, bounds: bd };
  })();
  // 选择题选项「跨中线 ⇒ 自适应换行」命中的块（fb-20261126T022715-ogef）。
  // 选项被强制成页内统一字号（optionBase）后不再走 clampByWidth；长选项一行放不下时
  // 文字会越过栏中线压到右栏（第12页题2 C/D 实测越界 29px）。命中后挂换行样式，
  // 挂载后由 applyOverflowShifts 按实际折行高度顺延同题后续块。
  /** @type {Set<number>} */
  const wrappedOptions = new Set();
  const nodes = p.blocks.map((b) => {
    if (!showOcr && b.ocr && !b.ocrRepair) return null; // OCR 补入行：开关关则隐藏；自动补回的缺失选项(ocrRepair)必须保留，否则关掉就丢内容
    if (coveredByTable.has(b.i) || duplicateText.has(b.i) || blankFix.drop.has(b.i) || pipeFix.drop.has(b.i)) return null;
    // 页顶提示条/版式标签（#5）：不是题目内容，不入成品页（数据不动，只不画）
    if (isChromeBanner(b, p.height)) return null;
    // 合并后的独立填空横线：按并集框画一条 1px 下划线
    const pt = pipeFix.tables.get(b.i);
    if (pt) {
      const node = posStyle(el("div", "blk blk-line blk-pipe-table"), pt.bbox, p.width, p.height);
      node.title = "被上游拉平的数据表（展示层按 `|` 还原为网格）";
      const table = el("table");
      const fs = baseFont || fontForBlock(b, p.width, canvasW, baseFont, p.blocks) || 12;
      table.style.cssText = `width:100%;height:100%;border-collapse:collapse;font-size:${fs}px;line-height:1.15;`;
      for (const row of pt.rows) {
        const tr = el("tr");
        for (const cell of row) {
          const td = /** @type {HTMLTableCellElement} */ (el("td"));
          td.style.cssText = "border:1px solid rgba(0,0,0,.55);padding:0 3px;text-align:center;vertical-align:middle;white-space:nowrap;font-family:var(--serif);";
          td.innerHTML = prettifyLatexForDisplay(cell);
          tr.append(td);
        }
        table.append(tr);
      }
      node.append(table);
      return node;
    }
    const rb = blankFix.rule.get(b.i);
    if (rb) {
      const cy = (rb[1] + rb[3]) / 2;
      const bn = posStyle(el("div", "blk blk-line blk-blank-rule"), [rb[0], cy - 0.5, rb[2], cy + 0.5], p.width, p.height);
      bn.title = `填空横线（原块文案：${b.text ?? ""}）`;
      return bn;
    }
    if (b.kind === "table" && (b.crop || b.html)) {
      const tn = tableNode(b, p, canvasW, baseFont, doc);
      if (tn) return tn;
    }
    const wl = reflow.get(b.i);
    // 「题目标注小图标排版」：小徽标挪到所属题目文本框最左边，垂直居中对齐该行
    if (markerIcons && markerIcons.icons.has(b.i)) {
      const ti = markerIcons.iconToText.get(b.i);
      const tb = ti !== undefined ? p.blocks[ti] : null;
      if (tb && Array.isArray(tb.bbox)) {
        const [ix0, iy0, ix1, iy1] = b.bbox;
        const iw = ix1 - ix0;
        const ih = iy1 - iy0;
        const tx0 = tb.bbox[0];
        const ty0 = tb.bbox[1] + (tb.bbox[3] - tb.bbox[1] - ih) / 2;
        return blockNode({ ...b, bbox: [tx0, ty0, tx0 + iw, ty0 + ih] }, p, canvasW, baseFont, mergeCtx, doc);
      }
    }
    // 图片为让位给文字而被缩小（用户 2026-12-07「字号定下限、图让位」）：
    // 直接用调整后的 bbox 渲染，不走下面的字号/绕排分支。
    if (wl && /** @type {any} */ (wl).image === true) {
      return blockNode({ ...b, bbox: wl.bbox }, p, canvasW, baseFont, mergeCtx, doc);
    }
    // 重排块：换 bbox + 按行高定字号（pt→canvas px），不再受窄框夹制
    // 字号与正常块**同源**：用原始 bbox 走 fontForBlock（行高 ×1.03 + 与页基准融合），
    // 不能直接用裁窄后的 bbox（会被宽度项带小），也不能只取 bbox 高（少 1.03 系数）。
    const isOption = b.kind === "text" && isOptionLineText(b.text);
    const unifiedPx = unifiedFonts.get(b.i);
    const baseFontPx = unifiedPx ?? (isOption && optionBase ? optionBase : undefined);
    const base = wl
      ? {
          ...b,
          bbox: wl.bbox,
          // 绕排块字号：选项用页内选项基准；其他（题干等）用行高模型，**不按窄框夹**
          // —— 夹了会把题干压到 2.85px，与未绕排的下一行（4px）不一致（2026-11-26 实测题5）。
          // 取「基准字号」与「绕排算出的可容纳字号」中较小者（用户：宁可字小，不许改框高）
          __forceFontPx: Math.min(
            baseFontPx ?? fontForBlock(b, p.width, canvasW, baseFont, p.blocks),
            (wl.fs / p.width) * canvasW,
          ),
          __autoHeight: wl.autoHeight === true,
        }
      : baseFontPx
        ? { ...b, __forceFontPx: baseFontPx }
        : b;
    // 题目标注小图标：所属文本块整体右移让位（图标宽 + 2pt 间隙），字号仍按原框计算
    let markerShift = 0;
    if (markerIcons && b.kind === "text" && !wl) {
      const mi = markerIcons.textToIcon.get(b.i);
      const im = mi !== undefined ? p.blocks[mi] : null;
      if (im && Array.isArray(im.bbox)) markerShift = im.bbox[2] - im.bbox[0] + 2;
    }
    const renderBase =
      markerShift > 0
        ? {
            ...base,
            bbox: [b.bbox[0] + markerShift, b.bbox[1], b.bbox[2], b.bbox[3]],
            __forceFontPx: fontForBlock(b, p.width, canvasW, baseFont, p.blocks),
          }
        : base;
    const node = blockNode(avoidImageOverlap(renderBase, p, colCtx), p, canvasW, baseFont, mergeCtx, doc);
    // 自适应换行：① 选择题选项跨栏中线（fb-20261126T022715-ogef）；② 题目标注图标让位后框变窄；
    // ③ 题内统一字号后该行在 target 字号下超出 bbox 宽（fb-20261217T000234-gqpc）。
    // 仅在未参与图片绕排、且不是二维公式（分式/根号线性宽度不可靠）时启用。
    const allowRightOption2D =
      isOption && colCtx.twoCol && ((b.bbox[0] + b.bbox[2]) / 2 >= colCtx.mid);
    if (node && !wl && (!hasTwoDimensionalMath(b.text ?? "") || allowRightOption2D)) {
      let availPt = 0;
      // 「右栏选项/非选项」装不下一点时可以就缩字号，避免折行顺延；
      // 左栏跨中线的长选项仍走原「自适应换行」设计（fb #15/#27：允许越过栏中线换行）。
      let canShrinkToFit = unifiedPx === undefined;
      let shrinkFloor = 0.85;
      if (markerShift > 0) {
        availPt = renderBase.bbox[2] - renderBase.bbox[0];
      } else if (isOption && colCtx.twoCol) {
        const bx0 = b.bbox[0];
        const bx1 = b.bbox[2];
        const inRight = (bx0 + bx1) / 2 >= colCtx.mid;
        availPt = (inRight ? colCtx.bounds.rightEdge : colCtx.bounds.midEdge) - bx0;
        // 左栏选项仍允许跨中线长选项换行（fb #15/#27 测试锁），但仅因 1~7% 宽度误差
        // 就换行会平白多出一行（wrap-growth）：小幅超出也用缩字号装一行。
        if (!inRight) {
          canShrinkToFit = true;
          shrinkFloor = 0.93;
        }
      } else if (unifiedPx !== undefined) {
        availPt = b.bbox[2] - b.bbox[0];
      }
      if (availPt > 20) {
        const fontPx = /** @type {any} */ (renderBase).__forceFontPx ?? fontForBlock(b, p.width, canvasW, baseFont, p.blocks);
        const fsPt = (fontPx / canvasW) * p.width;
        const em = emWidthOf(renderedTextOf(b.text ?? ""));
        const needPt = em * fsPt;
        if (em > 0 && needPt > availPt * 1.02 + 1) {
          // 轻微超出（≤15%）：就地缩一点字号装进一行，不折行、不顺延。
          // 为什么不能一律折行（反馈 #30，2026-12-17）：KaTeX 公式比旧渲染略宽 1~3%，
          // 折行会把同栏后续块整体推下（p16 q4 D 选项 → q5/q6 阶梯下移 → q6 被页底裁掉）。
          // 折行只留给真正放不下的长行（如跨栏长选项）。
          const fitPx = (availPt * 0.985 * fontPx) / needPt;
          if (canShrinkToFit && fitPx >= fontPx * shrinkFloor) {
            const tspanFit = /** @type {HTMLElement | null} */ (typeof node.querySelector === "function" ? node.querySelector(".txt") : null);
            if (tspanFit) tspanFit.style.fontSize = `${fitPx}px`;
          } else {
            node.style.width = `${(availPt / p.width) * 100}%`;
            node.style.height = "auto";
            node.style.whiteSpace = "normal";
            node.style.overflow = "visible";
            const tspan = /** @type {HTMLElement | null} */ (typeof node.querySelector === "function" ? node.querySelector(".txt") : null);
            if (tspan) {
              tspan.style.width = "100%";
              tspan.style.whiteSpace = "normal";
              tspan.style.wordBreak = "break-all";
              tspan.style.overflowWrap = "anywhere";
            }
            wrappedOptions.add(b.i);
          }
        }
      }
    }
    return node;
  });
  // `ocr: true` 的块是**从 OCR 候选补进来的题号行**（上游整行漏识别，见 export-stages 的
  // injectOcrQuestionLines）⇒ 默认用青绿候选样式渲染，绝不与引擎原文混淆（G1）。
  nodes.forEach((n, i) => {
    if (n && p.blocks[i] && p.blocks[i].ocr) {
      if (candidateStyle) n.classList.add("blk-ocr");
      n.title = `OCR 补入行（非引擎原文，请核对）：${n.title}`;
    }
  });
  // `correction: true` 的块经过**人工已核对的上游错误修正**（`corrections/<docId>.json`）：
  // 可能是「替换」（字母 O 被读成 0）或「补入」（漏读的图注）。用**琥珀虚线框**与
  // OCR 候选的青绿框区分开 —— 审阅时必须一眼看出哪块不是上游原文（见 DECISIONS §47）。
  nodes.forEach((n, i) => {
    if (n && p.blocks[i] && p.blocks[i].correction) {
      if (showCorrections) n.classList.add("blk-corrected");
      n.title = `人工已核对修正（上游错读/漏读，依据 corrections/）：${n.title}`;
    }
  });
  nodes.forEach((n, i) => {
    if (n) n.dataset.bi = String(i); // 块索引 = p.blocks 下标（stages.json 的 i）
  });
  for (const n of nodes) if (n) c.append(n);
  applyOverflowShifts(c, p, colCtx, unifiedFonts.size > 0 || allowWrap ? onUnifyClip : null);
  return nodes;
}

/* ── 三类「额外内容/标记」 ── */

/** @type {Record<string, string>} */
const DISCARDED_LABEL = { header: "页眉", footer: "页脚", page_number: "页码", aside_text: "侧栏" };

/**
 * OCR 候选补全（`scripts/ocr-fill.ts` / `scripts/ocr-page-fill.ts` 的产物，
 * **显式步骤**，不进 `npm run check`）：对「引擎为空」的解析遗漏区域，
 * 用 PaddleOCR-VL 读到的**候选**文本，**原位**渲染。
 *
 * 两条来源（`it.source`，角标会写明）：
 * - `"crop"`：**区域裁图** —— 窗口按行裁，位置天然对得上；
 * - `"page"`：**整页 OCR** —— 上下文完整、文本更干净（实测一次读全被漏掉的整行），
 *   但 OCR 会把折行的选项并成一行 ⇒ 合并时只用来**补裁图没补上的洞**。
 *
 * 为什么必须原位渲染：不渲染的话右侧重建就永远缺这一行 —— 那正是「对比之后的明显问题」。
 * 为什么不静默替换引擎文本：**OCR 会错字**（实测 `D 当口将` ← 原卷 `D. 当只将`），
 * 所以引擎文本一个字都不动，候选默认以**青绿虚线框**呈现（角标默认隐藏、悬停才出，
 * 避免「标记盖住正文」），悬停可见来源、宽度比、证据路径与 OCR 原始输出（可核对）。
 */
/**
 * 单条 OCR 候选 → 节点。**纸面与面板裁切共用这一个实现**（否则两处样式/口径会漂）。
 * 候选一律用青绿虚线 + 角标呈现，绝不与引擎原文混淆（红线 G1）。
 */
/**
 * @param {OcrItem} it
 * @param {Page} p
 * @param {number} canvasW
 * @param {number} baseFont
 * @param {boolean} [candidateStyle]
 * @returns {HTMLElement}
 */
export function ocrFillNode(it, p, canvasW, baseFont, candidateStyle = true) {
  const isPage = it.source === "page";
  const box = it.win ?? it.bbox;
  const node = posStyle(
    el("div", candidateStyle ? "blk blk-ocr blk-ocr-window" : "blk blk-line"),
    box,
    p.width,
    p.height,
  );
  node.title =
    `OCR 候选补全（非引擎文本，请核对）\n来源：${isPage ? "整页 OCR" : "区域裁图"}\n` +
    `宽度比 ${it.ratio}（≈1 为合理；${isPage ? "整页来源按**洞自身**宽度算" : "裁图来源按窗口宽算"}）\n` +
    `证据：${it.crop}\nOCR 原始输出：${it.raw}`;
  /**
   * 2026-10-28：绿框画在候选**证据 bbox** 上，不再画在 `win` 上。
   *
   * `win` 是为了把整行 OCR 文本排进去而扩出来的窗口，常与相邻公式块有几 pt 重叠
   * （答案册 p13 实测：`二 定律有1` 的 win x24.6–74.7 vs 公式 x69–179，重叠 5.7pt；
   * `a，根据运动学规律有` 重叠 5.2pt）。绿框画在 win 上 ⇒ 边框压到公式。
   * 证据 bbox 是「原卷上真正缺墨的洞」，与原生块天然不相交；文字仍按 win 排版，
   * 证据框只负责标记。宁可框比文字小，也不让标记压正文（G1/G9）。
   */
  if (candidateStyle) {
    const ev = el("div", "ocr-evidence");
    const [x0, y0, x1, y1] = it.bbox;
    const [wx0, wy0, wx1, wy1] = box;
    const w = wx1 - wx0;
    const h = wy1 - wy0;
    ev.style.left = `${((x0 - wx0) / w) * 100}%`;
    ev.style.top = `${((y0 - wy0) / h) * 100}%`;
    ev.style.width = `${((x1 - x0) / w) * 100}%`;
    ev.style.height = `${((y1 - y0) / h) * 100}%`;
    ev.append(el("span", "tag", isPage ? "OCR·整页" : "OCR·裁图"));
    node.append(ev);
  }
  const txt = el("span", "txt");
  txt.textContent = it.text ?? "";
  /**
   * 字号必须**按候选自身框宽夹紧**（与 `blockNode` 同源，`clampByWidth`）。
   * 定死 baseFont 会让长候选横向溢出，而 `posStyle` 连**高度**也定死了 ⇒
   * 溢出的字直接压到下一行正文上（2026-10-28 实测：答案册 p13 的
   * 「【解析】设 A、B…」一行宽 246pt，13.6px 时需 ~408px，横向溢出后压住公式行）。
   * 候选是「行」级证据，一行必须落在一行的高度里 —— 宁可字略小，也不能压正文。
   */
  txt.style.fontSize = `${clampByWidth(baseFont, { bbox: box, text: it.text ?? "" }, p.width, canvasW)}px`;
  node.append(txt);
  return node;
}

/** 候选行的落点矩形（窗口优先，整页来源没有窗口时用块框）。 */
/**
 * @param {OcrItem} it
 * @returns {number[]}
 */
export function ocrRect(it) {
  return it.win ?? it.bbox;
}

/**
 * @param region 只画与该矩形相交的候选（面板裁一条题目时用）；null = 全画
 */
/**
 * @param {HTMLElement} c
 * @param {Page} p
 * @param {number} [canvasW]
 * @param {boolean} [candidateStyle]
 * @param {number[] | null} [region] 只画与该矩形相交的候选（面板裁一条题目时用）；null = 全画
 */
export function ocrFillInto(c, p, canvasW = CANVAS_W, candidateStyle = true, region = null) {
  const items = (p.ocrFill ?? []).filter((x) => x.accepted && (!region || rectHits(ocrRect(x), region)));
  if (!items.length) return;
  // 12px 是本渲染器的兜底字号（与 tableNode 一致）；baseFontOfPage 全页无文本块时才为 null
  const baseFont = baseFontOfPage(p.blocks, p.width, canvasW) ?? 12;
  for (const it of items) c.append(ocrFillNode(it, p, canvasW, baseFont, candidateStyle));
}

/** 两个矩形是否相交（PDF 点 [x0,y0,x1,y1]）。 */
/**
 * @param {number[] | null | undefined} a
 * @param {number[] | null | undefined} b
 * @returns {boolean}
 */
export function rectHits(a, b) {
  return !!a && !!b && a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

/**
 * 未覆盖墨迹（Task 16；修复轮 1 分级 + 聚合 + 不遮正文）：
 * 解析漏掉的墨迹区域 —— 这是「不静默失败」红线的**地面真值呈现**（G1：丢失必须可见）。
 * - **内容级**：洋红标记框 + 「解析遗漏」标签（醒目）；
 * - **家具级**（页眉装饰/栏间竖线/页边标）：灰色细虚线框 + title 提示（仍可见，不抢眼，
 *   避免「洋红墙」）；
 * - **标签聚合**：相邻内容级区域合并为一个标签（避免热狗区那种标签堆叠）；
 * - **不遮正文**：标签矩形从候选位里取首个不与任何解析块 bbox 相交者；若框宽不足、或所有
 *   候选位都压正文，则不挂可见标签（改 title）—— 这是硬保证（验收：任何标记都不得盖住正文）。
 *
 * ⚠️ 成品页默认**不画**这些标记（它们不是原版书上的东西，默认画就不像原版书了）——
 * 由 `renderPaper({ diagnostics })` 控制，一键可开。
 */
/**
 * **没被补上的**内容级未覆盖洞（纯函数，无 DOM ⇒ 纸面与面板共用一份判据）。
 *
 * 判据：`p.uncovered` 里 `kind !== "furniture"` 且**不被任何 accepted 候选覆盖**的区域。
 * 已被候选盖住的那部分不再算洞 —— 它已经以青绿候选块的形式可见了（否则会重复标记）。
 *
 * 为什么单列出来：红线 G1 说「丢失必须可见」，而这些洞此前只在**纸面 + 审计标记开着**时才画，
 * 面板（点开题号牌的详情）根本不画 ⇒ 一处内容读不出来，用户在面板里完全看不出来。
 * 实测两册 45 个洞（42 个 <200px），几乎全是图注那一类小孤立标记
 * （例 答案册 p4 甲/乙/丙 三个图注位各一个洞）。
 *
 * @param {Page} p 整页快照
 * @returns {Uncovered[]}
 */
export function unfilledContentHoles(p) {
  const all = p.uncovered ?? [];
  if (!all.length) return [];
  const filled = (p.ocrFill ?? []).filter((x) => x.accepted).map((x) => x.bbox);
  /** @param {number[]} r @returns {boolean} */
  const isFilled = (r) => filled.some((f) => r[0] < f[2] && r[2] > f[0] && r[1] < f[3] && r[3] > f[1]);
  return all.filter((r) => r.kind !== "furniture" && !isFilled(r.bbox));
}

/**
 * @param {HTMLElement} c
 * @param {Page} p
 * @param {number} [canvasW]
 */
export function uncoveredInto(c, p, canvasW = CANVAS_W) {
  const all = p.uncovered ?? [];
  if (!all.length) return;
  // 已被 OCR 候选补全覆盖的区域：不再画洋红框（否则会盖住候选文本），
  // 改由 ocrFillInto 的青绿候选块表达「这里原本缺、现已补上候选」。
  const content = unfilledContentHoles(p);
  const furniture = all.filter((r) => r.kind === "furniture");

  // 家具级：灰色细虚线框 + title（不挂可见标签）
  for (const r of furniture) {
    const node = posStyle(el("div", "uncovered-mark furniture"), r.bbox, p.width, p.height);
    node.title = `版式家具级未覆盖：原卷页图上是墨迹（页眉装饰/栏间竖线/页边标等），不在任何解析块内（${r.area}px）`;
    c.append(node);
  }

  // 内容级：洋红标记框
  for (const r of content) {
    const node = posStyle(el("div", "uncovered-mark content"), r.bbox, p.width, p.height);
    node.title = `解析遗漏（内容级）：原卷页图上是墨迹，却不在本页任何解析块内（${r.area}px）`;
    c.append(node);
  }

  // 内容级标签：按组挂一个，落位由 uncovered-layout.js 的 contentLabelPlacements 算好
  // （它保证每个标签都不与任何解析块 bbox 相交、且在页内；放不下/必压正文的组不产出）。
  // ⚠️ 避让集合必须**含 OCR 候选块** —— 候选不在 p.blocks 里，不带上它标签就会压住刚补出来的候选文本
  //（2026-10-10 用户当场指出：「标记盖住正文」的规矩对候选同样成立）。
  /** @type {{ bbox: number[] }[]} */
  const avoidForLabels = [
    ...p.blocks,
    ...(p.ocrFill ?? []).filter((x) => x.accepted).map((x) => ({ bbox: x.win ?? x.bbox })),
  ];
  for (const { rect, count } of contentLabelPlacements(content, avoidForLabels, p.width, p.height, canvasW)) {
    const tag = el("span", "uncovered-tag", count > 1 ? `解析遗漏 ×${count}` : "解析遗漏");
    tag.style.left = `${(rect[0] / p.width) * 100}%`;
    tag.style.top = `${(rect[1] / p.height) * 100}%`;
    c.append(tag);
  }
}

/** 丢弃块（页眉/页脚/页码/侧栏）：虚线灰块呈现——原卷上有、解析器判为家具的内容。
 * canvasW 为**该视图**的画布像素宽：阶段 1–5 传 CANVAS_W(760)、对比/成品传真实栏宽；
 * 曾硬编码 CANVAS_W → 对比栏内丢弃块字号偏大 760/460 = 1.65×（R2）。 */
/**
 * @param {HTMLElement} c
 * @param {Page} p
 * @param {number} [canvasW]
 */
export function renderDiscardedInto(c, p, canvasW = CANVAS_W) {
  const baseFont = baseFontOfPage(p.blocks, p.width, canvasW);
  // 邻块池含本页行级块与丢弃块：丢弃块之间也可能互相挤压（Task 14 结构判据）
  const pool = [...(p.blocks ?? []), ...(p.discarded ?? [])];
  for (const b of p.discarded ?? []) {
    const node = posStyle(el("div", "blk blk-discarded"), b.bbox, p.width, p.height);
    const shown = prettifyLatexForDisplay(b.text ?? "");
    const dtype = b.dtype ?? "";
    node.title = `[已被解析器丢弃·${DISCARDED_LABEL[dtype] ?? b.dtype}] ${b.text}`;
    if (shown) {
      const txt = el("span", "txt");
      txt.innerHTML = shown;
      // 宽度安全上限（R3/R5）：同 blockNode——丢弃块（页脚等）也会因 bboxH 过冲而压字
      txt.style.fontSize = `${clampByWidth(fontForBlock(b, p.width, canvasW, baseFont, pool), b, p.width, canvasW)}px`;
      node.append(txt);
      // 竖排块（R4）：同 blockNode——字号按 bboxW 定，方向也要竖排
      if (isVerticalText(b.bbox, b.text ?? "")) node.classList.add("blk-vertical");
    }
    node.append(el("span", "tag", `丢弃·${DISCARDED_LABEL[dtype] ?? b.dtype}`));
    c.append(node);
  }
}

/**
 * @param {[string, string][]} items
 * @returns {HTMLElement}
 */
export function legend(items) {
  const l = el("div", "legend");
  for (const [color, label] of items) {
    const s = el("span");
    const sw = el("span", "sw");
    sw.style.background = color;
    s.append(sw, document.createTextNode(label));
    l.append(s);
  }
  return l;
}

/* ── 整页重建（成品页与对比右侧的唯一入口） ── */

/**
 * 重建一整页纸面：内容画布 + 外侧留白里的题号牌（+ 可选审计标记）。
 * 返回 `{ wrap, canvas, innerW }`；`wrap` 是要挂进容器的元素。
 *
 * @param p        快照里的一页（`stages.json` 的 `pages[i]`）
 * @param {object} opts
 * @param opts.doc             卷 id（图片块要拼 `/data/out/<doc>/images/...`）
 * @param opts.paneW           该栏可用宽度（px）；字号换算与留白都按它算
 * @param opts.diagnostics     是否画审计标记（解析遗漏 + 丢弃块）。**默认 false**
 *                             —— 这些标记原版书上没有，默认画就不像原版书了
 * @param opts.uncovered       是否画「解析遗漏」标记（内容级洋红框 / 家具级灰虚线）。
 *                             **默认 true**（仅当 diagnostics 为真时才有意义）——
 *                             对比视图再叠一层用户开关（默认关），见 stages.js 的 state.uncovered
 * @param opts.candidateStyle  是否给 OCR 补入内容加候选样式。**默认 true**
 *                             —— 红线 G1：候选不得与引擎原文混淆
 * @param opts.onChipClick     点题号牌的回调 `(question, page) => void`
 * @param opts.assignmentBadge 教学归类角标 `(question, page) => {topics,categories} | null`；
 *                             只挂在号牌内（`N·M`），不改变纸面几何。阅读/挑题模式用 CSS 调透明度。
 * @param opts.resolveTags     标签解析器 `(question, page) => [{short,name,color}] | null`。
 *                             **只读渲染**：留白里 12px 高的短码目标在触屏上点不准（会与相邻题的
 *                             列互相遮挡并误触），所以标签的增删一律走题号牌 → 面板，不在纸面上做。
 *                             落位与三级降级（full/count/chip）由 `tag-layout.js` 算，见该文件口径注释。
 */
/**
 * @param {Page} p
 * @param {Partial<RenderOpts>} [opts]
 * @returns {{ wrap: HTMLElement, canvas: HTMLDivElement, innerW: number }}
 */
export function renderPaper(p, opts = {}) {
  const {
    doc = "",
    paneW = 0,
    diagnostics = false,
    uncovered = true,
    optionLayout = false,
    candidateStyle = true,
    onChipClick = null,
    resolveTags = null,
    assignmentBadge = null,
    /**
     * **是否把 OCR 补行画到纸面上**（`DECISIONS §91`）：默认 **false**。
     *
     * 补行是「引擎没识别到、由 OCR 补出来的候选行」。它有两种来源：
     * - `crop`：按行裁图，位置天然对得上；
     * - `page`：**整页 OCR，没有位置信息** —— 算法要靠「锚点 + 宽度比例」把文本硬配回洞，
     *   实测会错配（电路 p1 把表格单元格的文字配到页眉的洞上 ⇒ 页面上出现
     *   `欧姆定律（纯电阻电路` / `dot` / `_2+` 一堆错位碎字，2026-10-30 用户截图）。
     *
     * 补行是**核查**用的证据（"这里原来漏了什么"），不是阅读内容。默认不画：
     * 需要时 `?fill=1` 或工具栏开关，`OCR 整页识别全文` 折叠区也一直可看。
     * 数据一个字没删（G1），只是不再默认糊在页面上。
     */
    correctionStyle = candidateStyle,
    ocrFill = false,
    showOcr = true,
  } = opts;

  // 题号牌挂在「题目所在那一栏」的外侧：
  // 双栏页里右栏的题若把号牌挂到左留白，看起来就像标在左栏内容上
  //（2026-10-12 用户当场指出「识别错了」——实测第 17 页第 3/4/5/6 题首块 x≈276 属右栏，号牌却全挂在左侧）。
  const firsts = p.questions.map((q) => q.blocks.map((i) => p.blocks[i]).find(Boolean) ?? null);
  const mid = p.width / 2;
  /** @param {Block | null} b @returns {boolean} */
  const isRightCol = (b) => (p.columns ?? 1) >= 2 && !!b && (b.bbox[0] + b.bbox[2]) / 2 >= mid;
  const needsRight = p.questions.some((q, k) => q.startsHere !== false && isRightCol(firsts[k]));

  // ⚠️ **留白（gutter）专供题号牌**（2026-10-12 用户当场指出）。
  // 原做法是「页内落位，放不下就不挂」—— 但答案册这种密页（86 块/双栏/小字）
  // 页边距根本放不下号牌，于是**整页几乎一个号牌都不显示**，用户看到的就是「题号没识别出来」。
  // 现在把内容区收窄、号牌挂在留白里 ⇒ 永远放得下，且**绝不压正文**。
  // 实验编号（`实验10`）更宽：只对该页加宽留白，普通页保持 22px（B-20）
  const gutter = p.questions.some((q) => /^实验\d+/.test(q.number)) ? EXP_GUTTER : GUTTER;
  const innerW = Math.max(120, paneW - gutter - (needsRight ? gutter : 0));
  const c = paperCanvas(p);
  c.style.width = `${innerW}px`;
  if (diagnostics) renderDiscardedInto(c, p, innerW); // 对比栏宽口径：丢弃块也必须用 innerW（R2）
  const baseFont = baseFontOfPage(p.blocks, p.width, innerW);
  /** 画一遍行级块（安全阀回退时 allowUnify=false 重画）；同页块级重复并集合并（Task 15） */
  const renderInto = (/** @type {boolean} */ allowUnify, /** @type {boolean} */ allowWrap = true) => {
    if (!allowUnify || !allowWrap) c.replaceChildren(); // 首次渲染画布为空；回退重画前先清空
    appendBlockNodes(
      c, p, innerW, baseFont, mergeContext(p), doc, candidateStyle, showOcr, correctionStyle,
      allowUnify,
      // 安全阀：字号统一或「保原图绕排」任一导致块被画布底边裁切 ⇒ 两者都撤掉按原逻辑重画。
      // 重画时 allowUnify=false 且 allowWrap=false，onClip 传 null，不会循环回退。
      allowUnify || allowWrap ? () => renderInto(false, false) : null,
      allowWrap,
    );
    if (optionLayout) applyOptionLayout(c, p); // 选项组列布局还原（见 option-columns.js）
  };
  renderInto(true, true);

  // ⚠️ 号牌**不能**挂在画布内部：`.canvas` 有 `overflow: hidden`（「画布边界裁切」的既定决策，不改），
  // 挂在画布外侧的号牌会被**裁掉**（DOM 里有、位置也对，就是看不见 —— 2026-10-12 实测踩到）。
  // ⇒ 套一层与画布等宽等高的定位容器，号牌挂在容器上。
  const wrap = el("div", "paper-wrap");
  wrap.style.position = "relative";
  wrap.style.marginLeft = `${gutter}px`;
  if (needsRight) wrap.style.marginRight = `${gutter}px`;
  wrap.append(c);

  // ── 标签层：先在 px 域算好落位，再挂号牌（chip 级降级要挂在号牌上）──────────
  // 画布高由 `aspect-ratio` 决定，等式与 CSS 同源：canvasH = innerW × p.height / p.width。
  const canvasH = (innerW * p.height) / p.width;
  /** @type {TagEntry[]} */
  const tagEntries = [];
  if (resolveTags) {
    p.questions.forEach((q, k) => {
      const f = firsts[k];
      if (!f || q.startsHere === false) return;
      const tags = resolveTags(q, p) ?? [];
      if (!tags.length) return;
      tagEntries.push({
        key: q.id,
        q,
        tags,
        side: isRightCol(f) ? "right" : "left",
        topPx: (f.bbox[1] / p.height) * canvasH,
      });
    });
  }
  const tagPlaced = tagStackPlacements(
    tagEntries.map((e) => ({ key: e.key, side: e.side, topPx: e.topPx, tagCount: e.tags.length })),
    canvasH,
  );
  /** @param {string} id @returns {number} */
  const badgeOf = (id) => {
    const pl = tagPlaced.get(id);
    return pl && pl.level === "chip" ? pl.tagCount : 0;
  };

  p.questions.forEach((q, k) => {
    const f = firsts[k];
    if (!f) return;
    // OCR 注入题（首块 ocr:true）：开关关时整题隐藏，不挂号牌；ocrRepair 选项补回不隐藏
    if (!showOcr && f.ocr && !f.ocrRepair) return;
    // 跨页题的**续段**不挂号牌：那一页的原卷上本来就没有题号，
    // 挂了会让用户看到「不属于这页的题号」（实测第 17 页顶部挂 `第8题`，而该页题号是 9/2/3/4/5/6）。
    if (q.startsHere === false) return;
    // **只写数字**（用户要求：写「第N题」太占版面，把页面挤小了）——完整信息放 title。
    // 实验编号（`实验10`）是完整标签，不再加「第…题」前缀（B-20）。
    const isExperiment = /^实验\d+/.test(q.number);
    const chip = el("span", `q-chip plain${isExperiment ? " exp" : ""}`, q.number);
    // 号牌必须能追溯到题目 id：跳转/高亮/测试都靠它（`textContent` 只有题号，多节同号会认错）
    chip.dataset.qid = q.id;
    chip.title = `${isExperiment ? q.number : `第${q.number}题`}${onChipClick ? (resolveTags ? "（点击看详情 / 增删标签）" : "（点击看详情）") : ""}`;
    // 按题目所在栏决定挂哪一侧：右栏题挂右留白，其余挂左留白
    if (isRightCol(f)) chip.style.left = "calc(100% + 4px)";
    else chip.style.right = "calc(100% + 4px)";
    chip.style.top = `${(f.bbox[1] / p.height) * 100}%`;
    // chip 级降级：留白里放不下独立短码列，但**标签必须在页面上留痕**（绝不静默，U6）
    const badge = badgeOf(q.id);
    if (badge) chip.append(el("span", "qtag-badge", String(badge)));
    const asg = assignmentBadge ? assignmentBadge(q, p) : null;
    if (asg && (asg.topics || asg.categories)) {
      const tb = el("span", "teach-badge", `${asg.topics}·${asg.categories}`);
      tb.title = `${asg.topics} 个专题 · ${asg.categories} 个类别`;
      chip.append(tb);
    }
    if (onChipClick) chip.addEventListener("click", () => onChipClick(q, p));
    wrap.append(chip);
  });

  for (const e of tagEntries) {
    const pl = tagPlaced.get(e.key);
    if (!pl || pl.level === "chip") continue;
    const { visible, more, countBadge } = stackContents(e.tags.length, pl.level);
    const stack = el("div", `qtag-stack qtag-${pl.level}`);
    if (pl.side === "right") stack.style.left = "calc(100% + 4px)";
    else stack.style.right = "calc(100% + 4px)";
    stack.style.top = `${pl.topPx}px`;
    const names = e.tags.map((t) => t.name).join("、");
    stack.title = `标签：${names}（点题号可增删）`;
    for (const t of e.tags.slice(0, visible)) {
      const code = el("span", "qtag", t.short);
      code.style.background = t.color;
      code.title = t.name;
      stack.append(code);
    }
    if (more) stack.append(el("span", "qtag qtag-more", `+${more}`));
    if (countBadge) stack.append(el("span", "qtag qtag-count", String(countBadge)));
    wrap.append(stack);
  }

  if (ocrFill) ocrFillInto(c, p, innerW, candidateStyle); // 候选补行：默认不画（见 opts.ocrFill）
  if (diagnostics && uncovered) uncoveredInto(c, p, innerW); // 再画遗漏标记（盖得住候选，符合原顺序）；开关见 opts.uncovered
  // 注意：**不要再次 append(c)** —— c 已经在 wrap 里；重复 append 会把它移出容器，
  // 号牌就又回到被 `.canvas{overflow:hidden}` 裁掉的状态。
  // 表格字号适配必须在**挂载后**做：节点进文档才有 clientHeight。
  // 用 rAF 排到下一帧，两个调用方（final / stages）都不用改一行（纸面重建只此一处）。
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => fitTables(wrap));

  return { wrap, canvas: c, innerW };
}

/**
 * 选项组列还原后的**显示 bbox**（块下标 → pt 框），与 applyOptionLayout 落位同源。
 * 供成品页挑题命中按显示位置判（final/pick-hit.js）；无组时返回空 Map。
 * @param {Page} p 整页快照
 * @returns {Map<number, number[]>}
 */
export function optionDisplayBboxes(p) {
  /** @type {Map<number, number[]>} */
  const out = new Map();
  const groups = detectOptionGroups(p);
  if (!groups.length) return out;
  const bounds = columnBounds(p);
  for (const g of groups) {
    for (const { i, bbox } of layoutOptionGroup(g, bounds, p.width)) out.set(i, bbox);
  }
  return out;
}

/**
 * 把「被压成一列」的选项组按列还原（见 `option-columns.js` 的判据与阈值）。
 * 只改节点定位，**不改数据**（检测不改写）；文字变窄后允许折行。
 * @param {HTMLElement} c 内容画布
 * @param {Page} p 整页快照
 */
function applyOptionLayout(c, p) {
  const groups = detectOptionGroups(p);
  if (!groups.length) return;
  const bounds = columnBounds(p);
  for (const g of groups) {
    for (const { i, bbox } of layoutOptionGroup(g, bounds, p.width)) {
      const node = /** @type {HTMLElement | null} */ (c.querySelector(`[data-bi="${i}"]`));
      if (!node) continue;
      posStyle(node, bbox, p.width, p.height);
      if (node.dataset) node.dataset.baseTop = node.style.top; // 选项列还原后的位置才是「顺延前」基准
      node.style.whiteSpace = "normal"; // 列变窄：允许折行，否则会被裁掉
      node.style.overflow = "visible"; // 分式/上标可能超出墨迹框，别裁（高度已按行距给足）
    }
  }
}

/** 文字绕排是否启用（见下方 avoidImageOverlap 的说明）。 */
const ENABLE_IMAGE_WRAP = false;

/**
 * **文字绕排：文字框横跨图片时，把右边界收到图片左缘**（不改数据，只改渲染用的副本）。
 *
 * 用户 2026-11-26 给的两条特征（原话：「图片的 y 坐标与文本框的 y 坐标重合；文本框的左边缘
 * 与图片的右边缘挤压」）落成可计算判据，四条同时满足才算「压过去」：
 *   ① y 方向有重叠（同一行）
 *   ② 文字左缘在图左缘**左侧**（否则是图内文字）。实测这条仍拦下 **59 处**，
 *      样例都不是「压图」而是「本来就是图里的东西」：页脚「翻开即得 快速对答案」跨小图标、
 *      栏目名「题图剖析」「方法总结」、$\sqrt[4]{…}$ 被读成文本、图注「图(a) 圆盘在水平雪地」。
 *   ③ 横向覆盖图片 ≥60%（只是擦边不算）—— 实测「文字宽 > 图宽」这条**完全不起作用**
 *      （全库被它排除而 ③ 没排除的为 0 例），已删；图注靠 ②「起点在图内」即可排除。
 *
 * 反例（必须放过的）：图注「甲」`[94.3,251.6,103.9,261.7]` 落在图 `[51.3,174.8,281.3,262.5]`
 * 内部 —— 文字比图窄、起点在图内，②③ 都不满足 ⇒ 不动。
 *
 * 实测（《新高考版》）：第22页题1/2/4/5 共 10 处命中；第23页题5 因数据已按原卷绕排对齐而 0 处。
 *
 * ④ **分栏书必须同栏**（用户 2026-11-26 补充）：文字与图片要落在一页中线同一侧；
 *    跨栏说明是相邻栏的内容，不算压图。不分栏的书（`col.twoCol=false`）不做此约束。
 *
 * @param {Block} b
 * @param {Page} p
 * @param {{ twoCol: boolean, mid: number }} col
 * @returns {Block} 原块或裁剪后的副本
 */
function avoidImageOverlap(b, p, col) {
  // ⚠️ 暂时关闭：单纯裁窄会让 clampByWidth 把字号压到 ~1.6px（正常 ~11px），不可读。
  // 正确的绕排必须「保持字号 + 重新折行 + 后续块下移」，属排版重排，待方案确认后再接。
  // 识别部分（判据）已验证有效，保留代码供启用。
  if (!ENABLE_IMAGE_WRAP) return b;
  if (b.kind !== "text" || !String(b.text ?? "").trim()) return b;
  if (!Array.isArray(b.bbox)) return b;
  const [x0, y0, x1, y1] = b.bbox;
  const w = x1 - x0;
  if (!(w > 0)) return b;
  let right = x1;
  for (const im of p.blocks) {
    if (im.kind !== "image" || !Array.isArray(im.bbox)) continue;
    const [ix0, iy0, ix1, iy1] = im.bbox;
    if (Math.min(y1, iy1) - Math.max(y0, iy0) <= 0) continue; // ① y 不重叠
    if (x0 >= ix0) continue;                                   // ② 起点不在图左边 ⇒ 图内文字（图注/栏目标题/被读成文本的图内公式）
    if (col.twoCol) {
      const bMid = (x0 + x1) / 2;
      const iMid = (ix0 + ix1) / 2;
      if ((bMid < col.mid) !== (iMid < col.mid)) continue;      // ④ 跨栏 ⇒ 不是压图
    }
    const imW = Math.max(1, ix1 - ix0);
    const ov = Math.min(x1, ix1) - Math.max(x0, ix0);
    if (ov < imW * 0.6) continue;                              // ③ 覆盖不足
    right = Math.min(right, ix0 - 2);
  }
  if (right >= x1 - 0.5) return b;
  return { ...b, bbox: [x0, y0, Math.max(x0 + 8, right), y1] };
}


/**
 * 绕排专用的文字宽度估算（em）。
 * 在 `emWidthOf`（ASCII 逐字实测、CJK=1.0）基础上修正两类高估：
 *   · 希腊字母 U+0370–03FF（α β θ）：实际约 0.6em，`emWidthOf` 记 1.0 ⇒ 每个 −0.4
 *   · 数学运算符/箭头 U+2190–22FF（× ° √ ≈ ≤）：实际约 0.7em ⇒ 每个 −0.3
 * 实测「α β θ × ° √ ≈ ≤」：原算 9.75em，修正后 6.55em（实测更接近 6.5）。
 * @param {string} text
 */
function emForReflow(text) {
  const r = renderedTextOf(text);
  let em = emWidthOf(r);
  for (const ch of r) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0x370 && c <= 0x3ff) em -= 0.4;
    else if (c >= 0x2190 && c <= 0x22ff) em -= 0.3;
  }
  return Math.max(1, em);
}

/** 图片旁文字绕排重排是否启用（见 reflowAroundImages）。 */
const ENABLE_IMAGE_REFLOW = true;

/**
 * 「题目标注小图标排版」识别（按卷启用，见 doc-layout-rules.js）：
 * 小徽标（如「较难」小图，宽 ≤30pt 高 ≤22pt）与**题号开头的文本块**（^\d+[.．、]）重叠
 * ⇒ 视为题目标注小图标，返回图标块 ↔ 文本块的对应关系。
 *
 * 为什么不把普通小插图算进来：选项内小图、公式小图也会与文本重叠；限定「题号开头的
 * 文本块」后，实测《新高考版》命中 18 处题目标注徽标，选项 C 里的小图/公式块不命中。
 *
 * @param {Page} p
 * @returns {{ icons: Set<number>, iconToText: Map<number, number>, textToIcon: Map<number, number> } | null}
 */
function findMarkerIcons(p) {
  const icons = new Set();
  const iconToText = new Map();
  const textToIcon = new Map();
  for (const im of p.blocks ?? []) {
    if (im.kind !== "image" || !Array.isArray(im.bbox)) continue;
    const [ix0, iy0, ix1, iy1] = im.bbox;
    if (ix1 - ix0 > 30 || iy1 - iy0 > 22) continue;
    let best = null;
    let bestOy = 0;
    for (const b of p.blocks ?? []) {
      if (b.kind !== "text" || !Array.isArray(b.bbox)) continue;
      if (!/^\d+[.．、]/.test(String(b.text ?? "").trim())) continue;
      const [x0, y0, x1, y1] = b.bbox;
      const oy = Math.min(y1, iy1) - Math.max(y0, iy0);
      const ox = Math.min(x1, ix1) - Math.max(x0, ix0);
      if (oy > 2 && ox > 2 && oy > bestOy) {
        best = b;
        bestOy = oy;
      }
    }
    if (!best) continue;
    icons.add(im.i);
    iconToText.set(im.i, best.i);
    if (!textToIcon.has(best.i)) textToIcon.set(best.i, im.i);
  }
  return icons.size ? { icons, iconToText, textToIcon } : null;
}

/**
 * **图片旁文字绕排**：与图片纵向重叠的文本行，按「图左缘」的可用宽重新断行；
 * 折出的行顺延，题内后续行随之下移。
 *
 * 背景（2026-11-26 实测第6页题2）：OXR 给的行 bbox 比实际文字宽得多（把行末空白、
 * 甚至图片占位都算进去），渲染时 `clampByWidth` 又按这个虚宽定字号 ⇒ 字号被压到 2.65px、
 * 文字被拉长盖到图片上。原卷上那行本来是**折成两行、止于图片左侧**的。
 * 所以这里按「可用宽 = 图左缘 − 行左缘」重新断行，并用行高定字号（不按框宽）。
 *
 * 只在**题内**重排；若重排后整体超出原题范围过多（会压到下一题），整题放弃，保持原样。
 *
 * @param {Page} p
 * @param {Set<number> | null} [ignoreIcons] 不参与绕排的小图标块下标（「题目标注小图标排版」）
 * @returns {Map<number, { bbox: number[], fs: number, autoHeight?: boolean, availPx?: number }>} 块索引 → 新布局（未命中不在表里）
 */
function reflowAroundImages(p, ignoreIcons = null, allowWrap = true) {
  /** @type {Map<number, { bbox: number[], fs: number, autoHeight?: boolean, availPx?: number, image?: boolean }>} */
  const layout = new Map();
  const imgs = (p.blocks ?? []).filter((b) => {
    if (b.kind !== "image" || !Array.isArray(b.bbox)) return false;
    if (ignoreIcons && ignoreIcons.has(b.i)) return false;
    // 小徽标/图标（≤30×22pt，与 findMarkerIcons 同尺寸阈值）是随文装饰，不是绕排插图：
    // 原卷逻辑上文字可贴着它排；若当绕排对象会把文字收窄到图左缘（p283 公众号小徽标贴文字
    // 右侧 ⇒ 文字被收成 20pt 宽折成 7 行，整页顺延错位）。重定位后的内嵌小图同理。
    const bw = (b.bbox[2] ?? 0) - (b.bbox[0] ?? 0);
    const bh = (b.bbox[3] ?? 0) - (b.bbox[1] ?? 0);
    if (bw <= 30 && bh <= 22) return false;
    return true;
  });
  if (!imgs.length) return layout;
  const CM = 28.35; // 1cm = 28.35pt（A4 宽 596pt / 21cm）

  // ── 预扫：栏底有余量时优先「原图不缩 + 文字绕排」（fb #34，2026-12-21）──────────
  // 旧逻辑总是把图缩窄换单行文字：密集文本下（p68 q4）多个选项依次按原图位重算并
  // 覆盖同一张图的 layout，最后图被压到 ~40pt；文字还被压成 9pt 与同题不一致。
  // 现在先估算「保住原图后各块绕排要多占多少高度」，整栏余量足够才整体采用
  // （同一张图覆盖到的行一起换，避免有的行缩图有的行绕排）。余量不足仍走下面
  // 的零增长/等比缩图兜底（p59 q6 左栏页底仅余 ~54pt、绕排需 ~73pt ⇒ 不启用）。
  /** @type {Map<number, Array<{ b: Block, x0: number, y0: number, wrapRight: number, y1: number, fs: number, ems: number, growth: number }>>} */
  const wrapCands = new Map();
  const wrappedBlocks = new Set();
  const midPt = p.width / 2;
  if (allowWrap) {
  const colBottom = [0, 0];
  for (const b of p.blocks ?? []) {
    if (!Array.isArray(b.bbox)) continue;
    const side = (b.bbox[0] + b.bbox[2]) / 2 < midPt ? 0 : 1;
    if (b.bbox[3] > colBottom[side]) colBottom[side] = b.bbox[3];
  }
  const slack = [p.height - colBottom[0] - 8, p.height - colBottom[1] - 8];
  // 每个块的「下一行顶边」：换行后实际多占的高度 = 新高度 - 原行距。原卷行距常比字高多
  // 6~8pt（2026 p59 q6 行距 21pt、字高 12.7pt），这部分空隙能吸收大部分换行增长，不能按
  // (lines-1)*fs*1.15 粗算（曾因此误判 q6 余量不足而放弃绕排）。
  /** @type {Map<number, number>} */
  const nextTopPt = new Map();
  const allBs = (p.blocks ?? []).filter((x) => Array.isArray(x.bbox));
  for (const b of allBs) {
    const [x0, y0, x1, y1] = b.bbox;
    let best = Infinity;
    for (const c of allBs) {
      // 只取「下一行」的块：块自身底边之下才开始才算下一行；与当前行同高、横向重叠的
      // 图片（绕排图）顶边落在本行内部，不能当成下一行（会把行距算成 2pt 高估增长）。
      if (c === b || !(c.bbox[1] >= y1 - 1)) continue;
      const ox = Math.min(x1, c.bbox[2]) - Math.max(x0, c.bbox[0]);
      const minW = Math.max(1, Math.min(x1 - x0, c.bbox[2] - c.bbox[0]));
      if (ox / minW > 0.5 && c.bbox[1] < best) best = c.bbox[1];
    }
    if (best < Infinity) nextTopPt.set(b.i, best);
  }
  for (const b of p.blocks) {
    if (b.kind !== "text" || !Array.isArray(b.bbox)) continue;
    const t = String(b.text ?? "").trim();
    if (!t) continue;
    const [x0, y0, x1, y1] = b.bbox;
    if (y1 - y0 > 18) continue; // 只处理单行块（多行/图组标签按行高当字号会算爆，如 p15 图组「甲乙丙丁」）
    const ems0 = emForReflow(t);
    if (ems0 < 4) continue;
    const fs = Math.max(6, y1 - y0);
    const hits = [];
    for (const im of imgs) {
      if (/** @type {any} */ (im).imgPlaced === true) continue;
      const [ix0, iy0, ix1, iy1] = im.bbox;
      const oy = Math.min(y1, iy1) - Math.max(y0, iy0);
      if (oy <= 0 || oy < (y1 - y0) * 0.3) continue;
      // 只有文字实质压进图区（≥40pt）才值得绕排；只是擦边 ~28pt 的块沿用原有缩字/缩图，
      // 避免改变既有 p22 q5 一类（测试锁定）的「整题统一缩字、不换行」行为。
      if (x0 >= ix1 || x0 >= ix0 || x1 - ix0 < 40 || ix0 - x0 < 24) continue;
      const wrapRight = Math.max(x0 + 16, ix0 - 4);
      const wrapAvail = wrapRight - x0;
      if (!(wrapAvail > 0)) continue;
      const need = ems0 * fs;
      if (need <= wrapAvail + 0.5) continue; // 一行放得下：交给常规零增长分支
      const lines = Math.ceil(need / wrapAvail);
      const newH = lines * fs * 1.15;
      const pitch = nextTopPt.has(b.i) ? /** @type {number} */ (nextTopPt.get(b.i)) - y0 : y1 - y0;
      const growth = Math.max(0, newH - pitch);
      hits.push({ im, wrapRight, growth });
    }
    if (hits.length !== 1) continue; // 一行文字同时跨多张图（图组标签等）不进入绕排预扫
    const h = hits[0];
    const arr = wrapCands.get(h.im.i) ?? [];
    arr.push({ b, x0, y0, wrapRight: h.wrapRight, y1, fs, ems: ems0, growth: h.growth });
    wrapCands.set(h.im.i, arr);
  }
  for (const arr of wrapCands.values()) {
    if (!arr.length) continue;
    const sides = new Set(arr.map((c) => ((c.b.bbox[0] + c.b.bbox[2]) / 2 < midPt ? 0 : 1)));
    if (sides.size !== 1) continue;
    const side = /** @type {number} */ ([...sides][0]);
    const total = arr.reduce((s, c) => s + c.growth, 0);
    // 行高/已有 wrap-growth 估算偏乐观：留 1.15× 余量；若仍把块挤出页底，
    // appendBlockNodes 的 onClip 安全阀会整页回退（allowWrap=false + allowUnify=false）重画，
    // 因此这里可以放心启用（p67/p82 实测会触发回退，p59 q6 / p68 q4 保留生效）。
    if (total * 1.15 > slack[side]) continue;
    slack[side] -= total;
    for (const c of arr) {
      if (wrappedBlocks.has(c.b.i)) continue;
      wrappedBlocks.add(c.b.i);
      layout.set(c.b.i, { bbox: [c.x0, c.y0, c.wrapRight, c.y1], fs: c.fs, autoHeight: true });
    }
  }
  }

  for (const b of p.blocks) {
    if (wrappedBlocks.has(b.i)) continue;
    if (b.kind !== "text" || !Array.isArray(b.bbox)) continue;
    const t = String(b.text ?? "").trim();
    if (!t) continue;
    // 不再限定「只处理选项块」：题干行压图同样要绕（用户 2026-11-26：第22页题1/题5 的题干
    // 一直压在图上）。图注仍靠下面的 x0 >= ix0 排除。
    const [x0, y0, x1, y1] = b.bbox;
    const fs = Math.max(6, y1 - y0); // 字号≈行高
    const ems0 = emForReflow(t);
    // 非正文短标签（"A B" / "C D" / 图注一角等 em<4）：OXR 常把多列图下的标签合进一个宽块，
    // 它覆盖图位不是「文字绕图」——参与绕排会被收窄到 ~16pt 折成多行（27版主书 p91/p191 实测
    // 图块真位后触发 order-monotonic / new-overlap）。跳过。
    if (ems0 < 4) continue;

    for (const im of imgs) {
      const [ix0, iy0, ix1, iy1] = im.bbox;
      // Y 方向必须**实质**重叠：只擦边 1pt 不算压图。
      // 反例（2026-11-26 第27页题10 的 A 选项）：框 y 489.6–500.8、图到 490.5，只重叠 0.9pt，
      // 被判压图后裁到图左缘（可用宽仅 60pt），字号被压到 2.76px 几乎消失。
      const oy = Math.min(y1, iy1) - Math.max(y0, iy0);
      if (oy <= 0 || oy < (y1 - y0) * 0.3) continue;
      // X 方向必须相交（否则是另一栏的图）
      if (x0 >= ix1) continue;
      // 起点落在图左缘右侧（含图内/图下方图注）：不是「文字绕图」，不参与绕排与缩图。
      // 实测第50页题13 图注「汽车前进方向」与图底只擦边 2.8pt，曾被当成并排文字把图压成 30pt 宽。
      if (x0 >= ix0) continue;
      // **判据（用户 2026-11-26）：选项框右缘超过图片左缘 1cm 以上 ⇒ 压图**
      if (x1 <= ix0 + CM) continue;

      // 处理：右边界对齐图片左缘，宽度缩一点避免贴住；文字从这里**自适应换行**
      // （高度交给浏览器按内容撑开，不再用 em 估算行数 —— 估算对公式/符号不准）
      const right = Math.max(x0 + 20, ix0 - 12); // 与图片留 12pt 间隙
      // 用户 2026-11-26 定案：**框的总高度不能改，宁可把字缩小**。
      // 做法：从「一行放下」的字号起，按 em 估算行数迭代缩小，直到 n 行 × 行高 装进原框高。
      // 迭代能自动吸收 em 估算误差（中文/公式估偏 10% 也收敛）。
      const boxH = Math.max(1, y1 - y0);
      // ── 字号下限（用户 2026-12-07 定案）──────────────────────────────────
      // 2026-11-26 的「宁可缩字」被推翻：缩到 4~5pt 的正文看不清。
      // 用户指定以正文正常行作为阈值（实测《磁场》正文行高 9.4pt，见第 2 页
      // 「整个装置处于垂直 ab 方向的匀强磁场中…」那行）⇒ 下限取 9pt。
      // 规则：**字号不低于该阈值**；图是否让位见下方 placed 分支。
      // 若该行本来字号就低于阈值（如页眉/图注），则以其原字号为限，不放大。
      const MIN_BODY_FS_PT = 9;
      // ── 已按原卷页图校准的内嵌图（imgPlaced，反馈 #29，2026-12-17）───────────────
      // 用户定案：「图片的大小和位置都要跟原图保持一致」「文本该换行的地方就换行」。
      // 原 bbox 是相位/尺寸标定后的真实原卷几何 ⇒ **不缩图**；文字收窄到图左缘并按原
      // 卷方式换行（autoHeight 撑开），再由 applyOverflowShifts 把同栏后续块顺延。
      // （此前「图让位」策略针对的是估算错位的图：图在块左上角压字，只能缩图腾宽。）
      if (/** @type {any} */ (im).imgPlaced === true) {
        // 图左缘几乎与文字起点重合（<24pt）：不是并排关系（多列图组/图下方标签），不绕排。
        if (ix0 - x0 < 24) continue;
        // 字号取 min(原行高, 9pt 下限)：p26 实测 10.5/10/9.5pt 都会把 q10 末块推出页底
        // （maxBottom 848.8/838.8/828.6 > 820.4），9pt 时 maxBottom=814 且不裁切。
        // 间隙 4pt（原卷文字贴图较近）：多给文字 8pt 宽，仍保持 2 行不涨高度。
        const rightPlaced = Math.max(x0 + 16, ix0 - 4);
        const fsPlaced = Math.min(fs, MIN_BODY_FS_PT);
        // 单行块（bbox 高 ≤18pt，选项行/正文单行）被图收窄后若一行放不下，先试**轻微缩字号装一行**，
        // 避免折成多行撑高 → applyOverflowShifts 顺延把同栏后续块/页底内容挤出
        // （2026-12-18 混合补图 p62/p159/p190 实测：选项行各涨 2 行 → 页底文本被裁；p35 Q9/p36 Q5 同源）。
        // 下限 0.72×fsPlaced 且 ≥7pt；缩不下才退回 autoHeight 换行。
        if (y1 - y0 <= 18) {
          const emsPlaced = emForReflow(t);
          const availW = rightPlaced - x0;
          if (emsPlaced > 0 && emsPlaced * fsPlaced > availW + 0.5) {
            const fitFs = availW / emsPlaced;
            if (fitFs >= fsPlaced * 0.72 && fitFs >= 7) {
              layout.set(b.i, { bbox: [x0, y0, rightPlaced, y1], fs: fitFs, autoHeight: true });
              break;
            }
          }
        }
        layout.set(b.i, { bbox: [x0, y0, rightPlaced, y1], fs: fsPlaced, autoHeight: true });
        break;
      }
      // fb #34（2026-12-21）：免费 OXR 图不缩图的**零增长**分支 —— 单行块（bbox 高 ≤18pt）
      // 被图收窄后，若把字号从 9pt 抬到能在收窄宽度里一行放下的最大字号（≥9pt），
      // 则该块不换行、框高不变 ⇒ 不触发 applyOverflowShifts 顺延（零溢出风险），
      // 同时图片保原尺寸（不再右移左缘缩窄）。放不下（<9pt）才退回下面的等比缩图让位。
      // 注：曾试「非 imgPlaced 图全部收窄换行」实验（2026-12-21），因 OXR 图旁块密集，
      // 全量 page-overflow 162→307、2026 单册 16→92，已否决（DECISIONS §150）。
      if (ix0 - x0 >= 24 && y1 - y0 <= 18 && ems0 > 0) {
        const wrapRight = Math.max(x0 + 16, ix0 - 4);
        const wrapAvail = wrapRight - x0;
        const fitFs = (wrapAvail * 0.94) / ems0;
        if (fitFs >= MIN_BODY_FS_PT && fitFs >= fs * 0.5) {
          layout.set(b.i, { bbox: [x0, y0, wrapRight, y1], fs: Math.min(fs, fitFs), autoHeight: false });
          break;
        }
      }
      const floorFs = Math.min(fs, MIN_BODY_FS_PT);
      // 要保住 floorFs 字号：框高 boxH 内最多放 maxLines 行，每行需 ems0/maxLines 个 em
      const maxLinesForFs = Math.max(1, Math.floor(boxH / (floorFs * 1.15)));
      const needW = (ems0 / maxLinesForFs) * floorFs;
      const minRight = x0 + needW;
      if (minRight > right && minRight <= x1) {
        // 当前图太宽 → 缩图（左缘右移），把宽度还给文字，字号保持 floorFs。
        // 等比缩小（fb #34，2026-12-21）：旧实现只移左缘、高不变（p68 q1 实测 102×81.5 → 42×81.5pt），
        // 框比图「瘦」 ⇒ CSS `object-fit: contain` 把整图缩进窄框、上下留大片白，图看着更小。
        // 现在宽、高按同比例收（高度从顶边往下缩），框比 === 图自然长宽比 ⇒ 图填满框、无内嵌留白。
        const newIx0 = Math.min(minRight + 12, ix1 - 4);
        if (newIx0 > ix0 + 1) {
          const oldW = Math.max(1e-6, ix1 - ix0);
          const oldH = Math.max(1e-6, iy1 - iy0);
          const newW = Math.max(1, ix1 - newIx0);
          const newH = Math.max(1, (oldH * newW) / oldW);
          // fs 对图片无意义，填 0 满足同一 Map 的类型；渲染时走 image 分支，不读它
          layout.set(im.i, { bbox: [ix1 - newW, iy0, ix1, iy0 + newH], image: true, fs: 0 });
          layout.set(b.i, { bbox: [x0, y0, newIx0 - 12, y1], fs: floorFs, autoHeight: false });
          break;
        }
      }
      let size = (right - x0) / ems0;
      for (let k = 0; k < 8; k++) {
        const perLine = Math.max(1, (right - x0) / Math.max(0.1, size));
        const n = Math.max(1, Math.ceil(ems0 / perLine));
        if (n * size * 1.15 <= boxH + 0.5) break;
        // 再兜一道：不许缩到 floorFs 以下（minRight 超块宽时才会走到这里）
        if (size <= floorFs) break;
        size *= 0.88;
      }
      layout.set(b.i, { bbox: [x0, y0, right, y1], fs: Math.min(floorFs, size), autoHeight: false });
      break;
    }
  }
  return layout;
}

/**
 * 顺延规划（纯函数，可单测）：给定每块实际渲染高度，算出需要下移的块与顶边百分比。
 *
 * 背景（fb-20261217T000713-14yi）：自适应换行把某行撑高后，旧实现只顺延「同一题」的后续块，
 * 下一题（不在同一 q.blocks 里）不会移动，直接压上去（2023 合订本 p20 第7题压到第6题末选项）。
 * 新算法：按栏（双栏按中线左右分组；不分栏整页一组）按原 bbox 顶边排序扫描；
 *   - 只有「实际高度 > 原 bbox 高」的块才产生增量（自适应换行撑开的高度）；
 *   - 增量按「下方第一个横向重叠的块」的原顶边扣减，累计到 extraPx；
 *   - 同栏排在其后的所有块统一下移 extraPx（跨题也顺延）。
 * @param {Page} p
 * @param {{ twoCol: boolean, mid: number }} colCtx
 * @param {number} canvasH 画布高度（px）
 * @param {(i: number) => number} heightOf 块 i 的实际渲染高度（px）
 * @param {((i: number) => (number[] | null)) | null} [rectOf] 显示几何（px，画布内坐标）：
 *   重排后节点实际所在的框；缺省/缺项回退原 bbox。**选项列布局（option-columns.js）之后必须传** ——
 *   4 个选项已从「被压成一列的四行」搬到同一行，若还拿原 bbox 去判定「下方/横向重叠」，会把
 *   同行相邻的 B/C/D 当成下方块逐级顺延（fb-20261217T051638-6kcr：A.3/B.8/C.9 一行、D.10 掉下一行压题2）。
 * @param {((i: number) => number) | null} [boxHeightOf] 块 i 的「框应得高度」（px）；缺省取原 bbox 高。
 *   选项列布局块的合法行高是 layoutOptionGroup 的 rowH（2×行距，8.63pt > 原 bbox 5pt），
 *   不传会把这段合法行高当成「被撑高」继续触发顺延。
 * @returns {Map<number, number>} 块下标 → 新的 top 百分比（只含需要移动的块）
 */
export function planOverflowShifts(p, colCtx, canvasH, heightOf, rectOf = null, boxHeightOf = null) {
  /** @type {Map<number, number>} */
  const tops = new Map();
  if (!(canvasH > 0)) return tops;
  const canvasW = (canvasH * p.width) / p.height;
  /** @param {Block} b @returns {number[]} */
  const rectOfBlock = (b) => {
    const r = rectOf ? rectOf(b.i) : null;
    if (r && r.length === 4) return r;
    return [
      (b.bbox[0] / p.width) * canvasW,
      (b.bbox[1] / p.height) * canvasH,
      (b.bbox[2] / p.width) * canvasW,
      (b.bbox[3] / p.height) * canvasH,
    ];
  };
  const midPx = (colCtx.mid / p.width) * canvasW;
  /** @type {Array<Array<{ b: Block, r: number[] }>>} */
  const groups = colCtx.twoCol ? [[], []] : [[]];
  for (const b of p.blocks ?? []) {
    if (!Array.isArray(b.bbox)) continue;
    const r = rectOfBlock(b);
    if (!colCtx.twoCol) groups[0].push({ b, r });
    else groups[(r[0] + r[2]) / 2 < midPx ? 0 : 1].push({ b, r });
  }
  /** 两块横向重叠比例（相对较窄者）；r 为 [x0,y0,x1,y1] px */
  const hOverlap = (/** @type {number[]} */ a, /** @type {number[]} */ b) => {
    const ox = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
    const minW = Math.max(1, Math.min(a[2] - a[0], b[2] - b[0]));
    return ox / minW;
  };
  for (const g of groups) {
    g.sort((x, y) => x.r[1] - y.r[1] || x.r[0] - y.r[0]);
    let extraPx = 0;
    for (let k = 0; k < g.length; k++) {
      const { b, r } = g[k];
      const origTopPx = r[1];
      const origH = r[3] - r[1];
      const h = heightOf(b.i);
      const boxH = boxHeightOf ? boxHeightOf(b.i) : 0;
      const baseH = boxH > 0 ? boxH : (((b.bbox[3] - b.bbox[1]) / p.height) * canvasH);
      if (extraPx > 0.01) tops.set(b.i, ((origTopPx + extraPx) / canvasH) * 100);
      const grown = h - baseH;
      // 容差 1.5px（≈0.9pt）：offsetHeight 取整 + 比例换算会给出 ~0.5px 假撑高，
      // 曾把「图内公式行」（2026 深度解析 p145 i3）当图撑高顺延到图下方（越页底 20pt）。
      if (grown <= 1.5) continue;
      for (let j = k + 1; j < g.length; j++) {
        if (hOverlap(r, g[j].r) > 0.5) {
          const nextTopPx = g[j].r[1];
          // 撑高后本块底边 = origTop + 实际渲染高（rect 已是撑高后的显示高；无 rect 时 heightOf 为准）。
          // 旧式 origH + grown 在 DOM 路径（rectH === h）会把撑高量算两遍 ⇒ 后续块多下移一个 grown，
          // 2026-12-21 实测 p59 q6 顺延 92pt（真实增长 49pt）把 q7 挤出页底；改为 max(origH, h) 单计。
          const need = origTopPx + Math.max(origH, h) - nextTopPx;
          if (need > 0.5) extraPx += need;
          break;
        }
      }
    }
  }
  return tops;
}

/**
 * 挂载后按**真实墨迹**收窄左栏文字（DECISIONS §155）：静态宽度模型
 * （`clampByWidth` 的 em 表）对 KaTeX、二维公式与统一字号选项会低估实际宽 3%～15%，
 * 页面上表现为左栏文字右缘越过右栏左缘（`audit:geometry` 的 column-gutter）。
 * 用与审计同源的 Range 实测，只处理「双栏页、左栏块、渲染框仍在左半、墨迹越过右栏左缘」的块；
 * 按「墨迹宽收进自身 bbox」的比例缩字号（只缩不放，不改高度/不顺延，避免折行引起后续块下移与页底裁切）。
 * 收缩比 < 0.45 的块属 OCR 把整段/跨栏文字塞进单行框（且后续行块另存一份），硬缩会到 2px、
 * 折行会把重复行挤爆页底，跳过留给数据修复（needs_review）。
 * 由 applyOverflowShifts 在字体就绪后调用（幂等：仍超才会继续收）。
 * @param {HTMLElement} root 画布（.canvas）
 * @param {Page} p 整页快照
 */
function fitTextToBox(root, p) {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  if (typeof root.querySelectorAll !== "function" || typeof root.getBoundingClientRect !== "function") return;
  if (!((p.columns ?? 1) >= 2) || !Array.isArray(p.blocks)) return;
  const cr = root.getBoundingClientRect();
  if (!(cr.width > 0)) return;
  const mid = p.width / 2;
  const LOOSE = 2;
  let leftMax = 0;
  let rightMin = Infinity;
  for (const b of p.blocks) {
    if (!Array.isArray(b.bbox)) continue;
    const x0 = b.bbox[0] ?? 0;
    const x1 = b.bbox[2] ?? 0;
    const cx = (x0 + x1) / 2;
    if (cx < mid && x1 <= mid + LOOSE) leftMax = Math.max(leftMax, x1);
    else if (cx >= mid && x0 >= mid - 6) rightMin = Math.min(rightMin, x0);
  }
  if (!(leftMax > 0 && Number.isFinite(rightMin) && rightMin - leftMax >= 4)) return;
  const blockByI = new Map(p.blocks.map((b) => [b.i, b]));
  const MIN_FIT_RATIO = 0.45;
  const TOL_PX = 0.35;
  const toPt = (/** @type {number} */ x) => ((x - cr.left) / cr.width) * p.width;
  for (const el of Array.from(root.querySelectorAll(".blk[data-bi]"))) {
    const node = /** @type {HTMLElement} */ (el);
    if (!node || typeof node.querySelector !== "function") continue;
    if (node.classList && (node.classList.contains("blk-vertical") || node.classList.contains("blk-pipe-table") || node.classList.contains("blk-blank-rule"))) continue;
    const bi = Number(node.dataset?.bi);
    const b = blockByI.get(bi);
    if (!b || (b.kind ?? "text") !== "text" || !Array.isArray(b.bbox)) continue;
    if ((b.bbox[0] + b.bbox[2]) / 2 >= mid) continue;
    const txt = /** @type {HTMLElement | null} */ (node.querySelector(".txt"));
    if (!txt || !txt.textContent || !txt.textContent.trim()) continue;
    const nr = node.getBoundingClientRect();
    if (!(nr.width > 1)) continue;
    if (toPt(nr.right) > mid + LOOSE) continue;
    const measure = () => {
      try {
        const rg = document.createRange();
        rg.selectNodeContents(txt);
        const r = rg.getBoundingClientRect();
        return r && r.width > 0 ? r : null;
      } catch {
        return null;
      }
    };
    let ink = measure();
    if (!ink || !(toPt(ink.right) > rightMin + LOOSE)) continue;
    const fs = parseFloat(window.getComputedStyle(txt).fontSize || "0");
    if (!(fs > 0)) continue;
    const factor = (nr.right - ink.left) / Math.max(1e-6, ink.right - ink.left);
    if (!(factor > 0) || factor < MIN_FIT_RATIO) continue;
    const next = Math.max(1, fs * factor * 0.995);
    if (next < fs - 0.01) txt.style.fontSize = `${next}px`;
  }
}

/**
 * 把 planOverflowShifts 的结果应用到已挂载的 DOM（等布局稳定后执行；rAF + isConnected 重试）。
 * @param {HTMLElement} c 内容画布
 * @param {Page} p 整页快照
 * @param {{ twoCol: boolean, mid: number }} colCtx 分栏判定
 * @param {(() => void) | null} [onClip] 顺延后仍有块超出画布底边时的回退（撤销字号统一重画）
 */
function applyOverflowShifts(c, p, colCtx, onClip = null) {
  if (typeof requestAnimationFrame !== "function") return;
  let fontsHooked = false;
  const run = (/** @type {number} */ tries = 0) => {
    if (!c.isConnected || !c.clientHeight) {
      if (tries < 30) requestAnimationFrame(() => run(tries + 1));
      return;
    }
    const canvasH = c.clientHeight;
    // 每次重算先复位到「顺延前基准 top」：使本函数可重复执行（幂等）——web 字体（KaTeX）
    // 异步就绪后会改变折行高度（实测 2023 p38 角公式行从 1 行折成 2 行），必须在字体就绪后重算。
    /** @type {Map<number, number>} */
    const heights = new Map();
    for (const b of p.blocks ?? []) {
      if (!Array.isArray(b.bbox)) continue;
      const el = /** @type {HTMLElement | null} */ (c.querySelector(`[data-bi="${b.i}"]`));
      if (!el) continue;
      if (!el.dataset) continue; // stub DOM 无 dataset（无布局也无顺延）
      if (el.dataset.baseTop === undefined) el.dataset.baseTop = el.style.top;
      else el.style.top = el.dataset.baseTop;
    }
    // 真实墨迹宽度收窄（见 fitTextToBox）：必须在量高度之前做，令折行撑高进入同一次顺延。
    // 等字体就绪再做（否则会用回退字体量宽、把字号误缩）；fonts.ready 后会重入 run()。
    const fontsStatus = document.fonts && /** @type {any} */ (document.fonts).status;
    if (!document.fonts || fontsStatus === "loaded") fitTextToBox(c, p);
    for (const b of p.blocks ?? []) {
      if (!Array.isArray(b.bbox)) continue;
      const el = /** @type {HTMLElement | null} */ (c.querySelector(`[data-bi="${b.i}"]`));
      if (el) heights.set(b.i, el.offsetHeight);
    }
    // 顺延必须按「DOM 渲染后的显示几何」判（fb-20261217T051638-6kcr）：选项列布局把 4 个选项
    // 从竖排四行搬到同一行、行高由 5pt 变 8.63pt；若还按原 bbox 排顺序/判下方，会把同行的
    // B/C/D 当上下堆叠逐级顺延（D 掉到下一行压住题 2）。rect 直接读节点真实位置，天然包含
    // 选项列布局、绕排缩宽、题目标注让位等全部重排结果。
    const cr = c.getBoundingClientRect();
    const offL = cr.left + (c.clientLeft || 0);
    const offT = cr.top + (c.clientTop || 0);
    /** @type {(i: number) => number[] | null} */
    const rectOf = (i) => {
      const el = /** @type {HTMLElement | null} */ (c.querySelector(`[data-bi="${i}"]`));
      if (!el || typeof el.getBoundingClientRect !== "function") return null;
      const r = el.getBoundingClientRect();
      return [r.left - offL, r.top - offT, r.right - offL, r.bottom - offT];
    };
    // 选项列布局块的合法行高 = layoutOptionGroup 的 rowH（不是原 bbox 高）；不覆盖会把
    // 这段合法行高误当「被撑高」再触发顺延。
    const disp = optionDisplayBboxes(p);
    /** @type {Map<number, number>} */
    const boxHeights = new Map();
    for (const b of p.blocks ?? []) {
      const d = disp.get(b.i);
      if (d) boxHeights.set(b.i, ((d[3] - d[1]) / p.height) * canvasH);
    }
    const tops = planOverflowShifts(p, colCtx, canvasH, (i) => heights.get(i) ?? 0, rectOf, (i) => boxHeights.get(i) ?? 0);
    for (const [i, top] of tops) {
      const el = /** @type {HTMLElement | null} */ (c.querySelector(`[data-bi="${i}"]`));
      if (el) el.style.top = `${top}%`;
    }
    // 字体（KaTeX woff2）异步加载完成后折行高度会变：重算一次（reset + plan，幂等）。
    if (!fontsHooked && typeof document !== "undefined" && /** @type {any} */ (document).fonts) {
      fontsHooked = true;
      const fonts = /** @type {any} */ (document).fonts;
      const rerun = () => {
        if (c.isConnected) run();
      };
      if (fonts.ready && typeof fonts.ready.then === "function") fonts.ready.then(rerun, () => {});
      if (typeof fonts.addEventListener === "function") fonts.addEventListener("loadingdone", rerun);
    }
    if (onClip) {
      // 安全阀：字号统一导致任何块被画布底边裁切 ⇒ 回退重画（按原字号，不丢内容）
      const cr = c.getBoundingClientRect();
      let clipped = false;
      for (const el of Array.from(c.querySelectorAll("[data-bi]"))) {
        if (el.getBoundingClientRect().bottom > cr.bottom + 0.5) {
          clipped = true;
          break;
        }
      }
      if (clipped) {
        onClip();
        return;
      }
    }
  };
  requestAnimationFrame(() => run());
}
