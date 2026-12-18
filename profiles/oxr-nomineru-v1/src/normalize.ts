/**
 * normalize.ts —— MinerU content_list.json → 内部 ParsedDocument（正式件）
 *
 * 与上游的唯一耦合点：MinerU v4 返回 Zip 中的 *_content_list.json。
 * 结构参考官方文档：{ pdf_info: [{ page_idx, page_size, blocks }], images, formulas }。
 * 所有字段都做容错（缺省给安全默认值），字段名若有出入只改本文件。
 */
import type { BBox, BlockKind, CrossPageLeakRecord, PageInfo, ParsedBlock, ParsedDocument } from "./types.js";

/** 跨页泄漏判据的归一化：去空白 + 去 `$`（与 B-47 实验口径 `[\s$]+` 一致）。 */
function leakNorm(text: string): string {
  return text.replace(/[\s$]+/g, "");
}

/**
 * 取块集合的行文本（`lines[].spans[].content` 拼接；递归嵌套 `blocks`）。
 * 用于 `preproc_blocks` / `para_blocks` 的页级文本集（跨页泄漏判据）。
 */
function blockLineTexts(blocks: unknown[]): string[] {
  const out: string[] = [];
  for (const bRaw of blocks) {
    const b = asRecord(bRaw);
    for (const lRaw of asArray(b.lines)) {
      const parts: string[] = [];
      for (const sRaw of asArray(asRecord(lRaw).spans)) {
        const c = String(asRecord(sRaw).content ?? asRecord(sRaw).text ?? "");
        if (c) parts.push(c);
      }
      if (parts.length) out.push(parts.join(""));
    }
    if (b.blocks) out.push(...blockLineTexts(asArray(b.blocks)));
  }
  return out;
}

/**
 * 模糊重复判定（迁回真页前防重）：归一后长度 ≥ 6 且互相包含。
 * 与 `dropCrossPageLeaks` 旧判据同源（`[\s\\${}]+`），抽出共用避免两处漂移。
 */
function fuzzyDupText(text: string, blocks: ParsedBlock[]): boolean {
  const n = text.replace(/[\s\\${}]+/g, "");
  if (n.length < 6) return false;
  return blocks.some((b) => {
    const nb = b.kind === "text" ? b.text : "";
    const m = nb.replace(/[\s\\${}]+/g, "");
    return m.length >= 6 && (m.includes(n) || n.includes(m));
  });
}

/** 归一化入口：可直接传 fs.readFileSync 解析出的任意 JSON。
 * 兼容两种真实结构：
 * - 顶层数组 → v1 扁平块列表（实测 data/smoke/content_list.json，2026-08-18）；
 * - 顶层对象含 pdf_info → 旧版层级结构（官方旧文档，含 page_size/blocks）。 */
export function normalizeContentList(raw: unknown, docId: string): ParsedDocument {
  if (Array.isArray(raw)) return normalizeV1Flat(raw, docId);
  const root = asRecord(raw);
  const pdfInfo = asArray(root.pdf_info as unknown);
  const pages: PageInfo[] = pdfInfo.map((entry, idx) => normalizePage(entry, idx));

  // MinerU 部分版本将图片/公式单独置于顶层 images/formulas 数组，
  // 此处按 bbox 就近重新挂回页面，保证版面层只面对「页面块序列」。
  attachTopLevelAssets(root, pages);

  if (pages.length === 0) {
    pages.push({ index: 0, width: 0, height: 0, blocks: [] });
  }
  return { docId, pages };
}

function attachTopLevelAssets(root: Record<string, unknown>, pages: PageInfo[]): void {
  for (const kind of ["images", "formulas"] as const) {
    for (const item of asArray(root[kind] as unknown)) {
      const rec = asRecord(item);
      const pageIndex = asInt(rec.page_idx) ?? 0;
      const page = pages[pageIndex];
      if (!page) continue; // 页码越界的孤立资源：跳过而非崩溃
      if (kind === "images") {
        page.blocks.push({
          kind: "image",
          bbox: toBBox(rec.bbox),
          path: String(rec.path ?? "unknown.png"),
        });
      } else {
        page.blocks.push({
          kind: "formula",
          bbox: toBBox(rec.bbox),
          latex: String(rec.latex ?? rec.content ?? rec.formula ?? ""),
        });
      }
    }
  }
}

/**
 * v1 扁平结构（2026-08-18 真实样张实测，见 docs/real-api-notes.md §4.1）：
 * 顶层数组 = 各页块平铺，每条 `{ type, text?, text_level?, bbox, page_idx }`，
 * 无 page_size / lines / font_size。按 page_idx 分组回页。
 *
 * 元素映射：
 * - text → 文本块（text 直接是元素级字段，非 lines/spans；firstLine 取首个 \n 段）
 * - image / chart → 图片块（路径字段是 `img_path`，非 `path`）
 * - equation → 公式块（LaTeX 在 `text`，以 $$...$$ 包裹，解包后存入 latex）
 * - header / footer / page_number / aside_text → 版面家具，丢弃：
 *   非试题内容，且会污染阅读顺序（aside_text 位于侧边，y 序会插入正文流中间）
 *   或干扰状态机（footer 文本可能误触答案区/选项判定）。
 * - 未知类型容错为文本块。
 */
function normalizeV1Flat(raw: unknown[], docId: string): ParsedDocument {
  const byPage = new Map<number, Record<string, unknown>[]>();
  for (const item of raw) {
    const rec = asRecord(item);
    const pageIdx = asInt(rec.page_idx) ?? 0;
    const list = byPage.get(pageIdx) ?? [];
    list.push(rec);
    byPage.set(pageIdx, list);
  }

  const pages: PageInfo[] = [...byPage.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([idx, items]) => ({
      index: idx,
      // v1 无 page_size：置 0 走 layout 层默认页宽（真实 bbox 坐标系与
      // layout.json 的 page_size 比例不一致，见 docs/real-api-notes.md §5）
      width: 0,
      height: 0,
      blocks: items.flatMap((rec, i) => normalizeV1Element(rec, idx, i) ?? []),
    }));

  if (pages.length === 0) {
    pages.push({ index: 0, width: 0, height: 0, blocks: [] });
  }
  return { docId, pages };
}

function normalizeV1Element(
  rec: Record<string, unknown>,
  pageIdx: number,
  idx: number,
): ParsedBlock | null {
  const type = String(rec.type ?? "text");
  const bbox = toBBox(rec.bbox);

  switch (type) {
    case "image":
    case "chart": {
      return { kind: "image", bbox, path: String(rec.img_path ?? `image-p${pageIdx}-${idx}.png`) };
    }
    case "equation": {
      return { kind: "formula", bbox, latex: unwrapLatex(String(rec.text ?? "")) };
    }
    case "header":
    case "footer":
    case "page_number":
    case "aside_text": {
      return null;
    }
    default: {
      const text = typeof rec.text === "string" ? rec.text : "";
      const lines = text.split("\n").filter((s) => s.length > 0);
      return {
        kind: "text",
        bbox,
        text,
        firstLine: lines[0] ?? "",
        lineCount: Math.max(lines.length, 1),
        maxFontSize: 0, // v1 无字号信息；下游规则暂不使用该字段
      };
    }
  }
}

/** equation 块的 text 形如 "$$\n{ \frac { 5 } { 8 } } G\n$$"，解包为裸 LaTeX */
function unwrapLatex(s: string): string {
  return s.replace(/^\$\$\s*/, "").replace(/\s*\$\$$/, "").trim();
}

function normalizePage(rawEntry: unknown, fallbackIdx: number): PageInfo {
  const rec = asRecord(rawEntry);
  const size = asArray(rec.page_size as unknown);
  return {
    index: asInt(rec.page_idx) ?? fallbackIdx,
    width: asNumber(size?.[0]) ?? 0,
    height: asNumber(size?.[1]) ?? 0,
    blocks: asArray(rec.blocks as unknown).flatMap((b) => normalizeBlock(b)),
  };
}

function normalizeBlock(rawBlock: unknown): ParsedBlock[] {
  const rec = asRecord(rawBlock);
  const kind = (rec.type as BlockKind) ?? "text";
  const bbox = toBBox(rec.bbox);

  if (kind === "image") {
    return [{ kind: "image", bbox, path: String(rec.path ?? "image.png") }];
  }
  if (kind === "formula") {
    return [{ kind: "formula", bbox, latex: String(rec.latex ?? rec.content ?? "") }];
  }

  // text / table：拼接 lines → spans，公式 span 内联为 $...$
  const lines = asArray(rec.lines as unknown);
  const parts: string[] = [];
  let maxFontSize = 0;
  let lineCount = 0;
  for (const lineRaw of lines) {
    const line = asRecord(lineRaw);
    if (typeof line.text === "string" && line.text.length > 0) {
      parts.push(line.text);
      lineCount += 1;
      maxFontSize = Math.max(maxFontSize, asNumber(line.font_size) ?? 0);
      continue;
    }
    // spans 形态（新版多以 spans 返回）
    const spans = asArray(line.spans as unknown);
    if (spans.length === 0) continue;
    const lineParts: string[] = [];
    for (const spanRaw of spans) {
      const span = asRecord(spanRaw);
      const content = String(span.content ?? span.text ?? "");
      if (!content) continue;
      const spanType = String(span.type ?? "text");
      if (spanType === "formula") {
        lineParts.push(`$${content.trim()}$`);
      } else {
        lineParts.push(content);
      }
      maxFontSize = Math.max(maxFontSize, asNumber(span.font_size) ?? 0);
    }
    if (lineParts.length > 0) {
      parts.push(lineParts.join(""));
      lineCount += 1;
    }
  }

  const text = parts.join("\n");
  return [
    {
      kind,
      bbox,
      text,
      firstLine: parts[0] ?? "",
      lineCount: Math.max(lineCount, 1),
      maxFontSize,
    },
  ];
}

/**
 * 行级布局解析：以 MinerU result.zip 中的 layout.json 为主内容源。
 * para_blocks 每块按 lines[] 展开为行级块（每行一个 ParsedBlock），
 * 行内公式 span 内联为 $...$；page_size 取真实值。
 * 解决 v1/v2 content_list 块粒度太粗（选项被合并进单块）的问题。
 *
 * 注意：真实 layout.json（2026-08-18 实测）行内公式 span 的 type 为
 * `inline_equation`（brief 初稿写作 equation_inline），此处同时识别两种，
 * 保证夹具（page 1 block 4/7 含 inline_equation）的 `$..$` 内联被验证。
 */
/**
 * 从表格块里取上游 HTML：网格在**嵌套** `blocks[].lines[].spans[].html`。
 * 取第一个含 `<table` 的串；没有就返回空串（调用方退回按 lines 展开）。
 */
function extractTableHtml(pb: Record<string, unknown>): string {
  for (const nestedRaw of asArray(pb.blocks as unknown)) {
    for (const lineRaw of asArray(asRecord(nestedRaw).lines as unknown)) {
      for (const spanRaw of asArray(asRecord(lineRaw).spans as unknown)) {
        const h = String(asRecord(spanRaw).html ?? "");
        if (h.includes("<table")) return h;
      }
    }
  }
  return "";
}

/**
 * 表格 HTML → 纯文本（**极简扁平化**，只给搜索/审计兜底，不承担结构还原）：
 * 单元格按行拼接、行间换行、`<eq>` 转 `$…$`、其余标签剥掉。
 * 结构还原由展示层的 `stages/table-html.js` 负责（那边要 rowspan/colspan）。
 */
function flattenTableText(html: string): string {
  const rows: string[] = [];
  for (const rm of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = [];
    for (const cm of (rm[1] ?? "").matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const t = String(cm[2] ?? "")
        .replace(/<eq>([\s\S]*?)<\/eq>/g, (_, m) => `$${String(m).trim()}$`)
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim();
      if (t) cells.push(t);
    }
    if (cells.length) rows.push(cells.join("\t"));
  }
  return rows.join("\n");
}

export function normalizeLayout(layoutRaw: unknown, docId: string): ParsedDocument {
  const root = asRecord(layoutRaw);
  const rawPages = asArray(root.pdf_info as unknown);
  /**
   * 跨页泄漏判据的页级文本集（B-47）：
   * - `preprocSets`：`preproc_blocks` 行归一化集合（MinerU 原始 OCR 行）；
   * - `paraSets`：`para_blocks` 行归一化集合（用于全书页频 C）；
   * - `hasPreproc`：**只有 preproc 非空才算 MinerU 形态** —— OXR layout 无
   *   `preproc_blocks` ⇒ 全 false ⇒ 判据整体跳过 ⇒ OXR 产物逐字节不变（红线）。
   */
  const preprocSets = rawPages.map((entry) => new Set(blockLineTexts(asArray(asRecord(entry).preproc_blocks)).map(leakNorm)));
  const paraSets = rawPages.map((entry) => new Set(blockLineTexts(asArray(asRecord(entry).para_blocks)).map(leakNorm)));
  const hasPreproc = preprocSets.map((s) => s.size > 0);
  /** 全书 para 页频：某归一行文本出现在多少页的 para（去重）。页频 ≥3 的多页重复（页眉/通用短句）不滤。 */
  const bookParaFreq = new Map<string, number>();
  for (const s of paraSets) for (const n of s) bookParaFreq.set(n, (bookParaFreq.get(n) ?? 0) + 1);
  /** 跨页泄漏行（文本判据命中）：先按页收集，排序后统一迁回真页（内容不丢，G1） */
  const leakMoves: { fromPageIndex: number; block: ParsedBlock; criteria: CrossPageLeakRecord["criteria"] }[] = [];
  const pages = rawPages
    .map((entry, rawIdx) => {
      const rec = asRecord(entry);
      const size = asArray(rec.page_size as unknown);
      const blocks: ParsedBlock[] = [];
      /** 跨页段泄漏行（见 dropCrossPageLeaks 的归类说明），按页收集后统一迁回 */
      const leaks: ParsedBlock[] = [];
      /** 本页丢弃的纯符号噪声行数（见 isSymbolNoiseLine），汇总到文档级计数 */
      let noiseDropped = 0;
      const pageWidth = asNumber(size?.[0]) ?? 1654;
      const pageHeight = asNumber(size?.[1]) ?? 2339;
      /**
       * **被 MinerU 误判为页眉的章标题，提升回正文**（2026-10-28 实测）：
       * `第四章 曲线运动` 印在页顶居中，MinerU 把它塞进 `discarded_blocks`（type=header）；
       * 而同一版式的 `第三章 运动和力的关系` 却是 `title`。丢掉的后果不是"少一行字"：
       * `chapter` 为空 ⇒ 题号组归到 `?` ⇒ **无法按章配对答案**（bank:all 整册跳过）。
       * 判据取最严：**只在 discarded 里、只认行首 `第N章`**，别的一律不动。
       */
      for (const dbRaw of asArray(rec.discarded_blocks as unknown)) {
        const db = asRecord(dbRaw);
        // **只认 header**：`aside_text` 是页边竖排的章号标记（题册 p1 右侧那列「第二章相互作用」），
        // 它位置在栏外，提升进正文会打乱分栏 ⇒ 图片归属掉 8 张、选项组掉 7 组
        // （2026-10-28 实测回归）。章标题只印在页顶。
        if (String(db.type ?? "") !== "header") continue;
        const raw = layoutBlockText(db);
        if (!CHAPTER_TITLE_LINE.test(raw)) continue;
        // 章标题常被拆成两行（实测 `第四章\n曲线运动`）——`matchFirstLine` 只看首行，
        // 不压平就会丢掉「曲线运动」这个标题，后面 9 道题的 chapterTitle 全空
        // （2026-10-28 曲线运动 p9 实测）。判据仍是行首 `第N章`，不放松。
        const text = raw.replace(/\s*\n\s*/g, " ").trim();
        blocks.push({
          kind: "text",
          bbox: toBBox(db.bbox),
          text,
          firstLine: text,
          lineCount: 1,
          maxFontSize: 0,
        });
      }

      for (const pbRaw of asArray(rec.para_blocks as unknown)) {
        const pb = asRecord(pbRaw);
        const pbType = String(pb.type ?? "text");

        // 图片/图表块：真实 layout.json（2026-08-18 实测 95/95）没有块级 lines，
        // 图片路径在嵌套 blocks[].lines[].spans[].image_path（span bbox 与块 bbox 一致）。
        // 旧实现 `if (lines.length === 0) continue` 会把 image 块整块跳过 → layout 路径
        // imagesAttached=0（v1 基线 97/97），图片归属静默回退且无测试拦截。
        // 此处把 image_path 挂回为 image ParsedBlock；bbox 取 span/块 bbox，参与版面层阅读顺序。
        if (pbType === "image" || pbType === "chart") {
          const img = extractLayoutImage(pb);
          if (img) blocks.push(img);
          continue;
        }

        /**
         * **表格块**（`DECISIONS §76`）：上游把表格作为独立块给出 —— `type:"table"`、
         * `lines` 为空、网格在**嵌套** `blocks[].lines[].spans[].html`（带 rowspan/colspan）。
         * 旧实现走到下面 `lines.length === 0 → continue` 就把它**整块丢了**
         * （实测 `电路-MinerU` 18 个表格、全项目 17 个，含 6 张实验数据表）。
         *
         * 这里产出一个 `kind:"table"` 块，`text` 只做**极简扁平化**（去标签、单元格换行拼接）
         * 供搜索/审计兜底；结构留在 `html` 里给展示层画网格。
         * ⚠️ 不复用 `stages/table-html.js`：解耦红线禁止 `src/` 依赖展示层。
         */
        if (pbType === "table") {
          const html = extractTableHtml(pb);
          if (html) {
            const text = flattenTableText(html);
            blocks.push({
              kind: "table",
              bbox: toBBox(pb.bbox),
              text,
              firstLine: text.split("\n")[0] ?? "",
              lineCount: Math.max(1, text.split("\n").length),
              maxFontSize: 0,
              html,
            });
            continue;
          }
          // 取不到 html ⇒ 退回旧行为（按 lines 展开），不新增块
        }

        const lines = asArray(pb.lines as unknown);
        if (lines.length === 0) continue;
        for (const lineRaw of lines) {
          const line = asRecord(lineRaw);
          const spans = asArray(line.spans as unknown);
          const parts: string[] = [];
          for (const spanRaw of spans) {
            const span = asRecord(spanRaw);
            const content = String(span.content ?? span.text ?? "");
            if (!content) continue;
            const spanType = String(span.type ?? "text");
            const isInlineEquation =
              spanType === "equation_inline" || spanType === "inline_equation";
            parts.push(isInlineEquation ? `$${content.trim()}$` : content);
          }
          if (parts.length === 0) continue;
          const joined = parts.join("");
          // **纯符号噪声行**（`DECISIONS §100`）：插图里的「× × ×」网格被上游当成文字行，
          // 《教材基础练 磁场》p2 一页 154 行。留着会同时造成两处坏结果：
          // ① 把 x0 直方图左簇灌到 168 行，`detectColumns` 的相对阈值失效 ⇒ 整页判单栏、
          //    阅读顺序退化成全页 y 排序（该页 4 道题题干两栏交错）；
          // ② 题干被几百个 `×` 灌满（实测该页 #1 的 stem 达 5,306 字）。
          // 丢弃的是无词汇信息的符号串，计数上抛到 `ParsedDocument.droppedNoiseLines` 保证可见。
          if (isSymbolNoiseLine(joined)) {
            noiseDropped++;
            continue;
          }
          const text = normalizeCircledQuestionNo(joined);
          const block: ParsedBlock = {
            kind: "text",
            bbox: toBBox(line.bbox),
            text,
            firstLine: text,
            lineCount: 1,
            maxFontSize: 0,
          };
          /**
           * **跨页泄漏文本判据**（B-47，比形状判据更准）：
           * 本页 `preproc_blocks` 无此行（B）+ 下一页 `preproc_blocks` 有此行（D）
           * + 全书 para 页频 < 3（C，挡多页重复的页眉/通用短句）+ 归一化长度 ≥ 4。
           * 实测答案册 536 行命中 A&B，其中 2 行是频 ≥3 的通用串（「方法技巧」「D正确.」），
           * 被 C 挡下；下一页 para 精确含此行（E）的仅 1 行 —— 故 **E 不作为判据**（会把真泄漏全放走）。
           * 命中即从本页滤除并迁回真页（`leakMoves`），**不丢内容**（G1）。
           * OXR 无 `preproc_blocks` ⇒ `hasPreproc` 全 false ⇒ 整体跳过（逐字节不变）。
           */
          const leakN = leakNorm(text);
          const inCurPre = preprocSets[rawIdx]?.has(leakN) ?? false;
          const inNextPre = preprocSets[rawIdx + 1]?.has(leakN) ?? false;
          if (
            hasPreproc[rawIdx] &&
            leakN.length >= 4 &&
            !inCurPre &&
            inNextPre &&
            (bookParaFreq.get(leakN) ?? 0) < 3
          ) {
            leakMoves.push({
              fromPageIndex: asInt(rec.page_idx) ?? rawIdx,
              block,
              criteria: {
                normLen: leakN.length,
                inCurrentPreproc: inCurPre,
                inNextPreproc: inNextPre,
                bookParaFreq: bookParaFreq.get(leakN) ?? 0,
              },
            });
            continue;
          }
          // 跨页段泄漏行：MinerU 偶发把跨页段落的下一页行并进上一页段落
          // （行坐标是下一页页顶的，物理上压在上一页页眉标题上——2026-10-07 p0 q7 实证，
          // 行在第 2 页并无副本，直接丢弃会截断第 7 题题干）。此处仅收集，迁回见
          // dropCrossPageLeaks；与段落框相近的行是正常段内续行（段框偏紧），不在此列。
          const pbBBox = toBBox(pb.bbox);
          const lineBBox = toBBox(line.bbox);
          if (
            /**
             * **同页守卫**（B-47 补强）：该行在本页 `preproc_blocks` 里 ⇒ 是真页内内容，
             * 形状判据不得把它当跨页泄漏迁走。实测《答案册-合订本》p125 左栏叠印根因：
             * p126 的 `list` 段框跨整页（段框在页顶、行在页底），对称形态误判 ⇒
             * 6 条真页内行被迁到 p125，与 p125 真内容互叠。有 preproc 时以 preproc 为准；
             * 无 preproc（OXR / 旧夹具）⇒ 守卫不生效，形状判据行为不变（逐字节兼容）。
             */
            (!hasPreproc[rawIdx] || !inCurPre) &&
            isCrossPageLeakShape(lineBBox, pbBBox, pageWidth, pageHeight)
          ) {
            leaks.push(block);
            continue;
          }
          blocks.push(block);
        }
      }
      // **跨行折断回接**（`DECISIONS §85`）：放在这里是因为 leak 行已被挑走
      // （`continue` 进 leaks、不进 blocks），此刻 blocks 里剩下的才是本页真正相邻的行。
      const joined = joinBrokenBracketLines(blocks, pageWidth, pageHeight);
      // 再收「压平表格行」（`§90`）：顺序必须在折断回接之后 —— 先让同一行的碎片接好，
      // 再按表格行的几何一致性分组，否则被折断的行会破坏 `x0`/宽度的一致性判定。
      const tabled = mergeFlatTableRows(joined, pageWidth);
      return {
        index: asInt(rec.page_idx) ?? 0,
        width: asNumber(size?.[0]) ?? 1654,
        height: pageHeight,
        blocks: tabled,
        leaks,
        noiseDropped,
      } satisfies PageInfo & { leaks: ParsedBlock[]; noiseDropped: number };
    })
    .sort((a, b) => a.index - b.index);
  const withLeaks = pages as (PageInfo & { leaks: ParsedBlock[]; noiseDropped: number })[];
  const droppedNoiseLines = withLeaks.reduce((a, p) => a + (p.noiseDropped ?? 0), 0);
  // 跨页泄漏行迁回真页（B-47）：在形状判据之前做，二者互补、互不重叠。
  const crossPageLeaks = migrateCrossPageLeaks(withLeaks, leakMoves);
  return {
    docId,
    pages: dropCrossPageLeaks(withLeaks),
    ...(droppedNoiseLines > 0 ? { droppedNoiseLines } : {}),
    ...(crossPageLeaks.length > 0 ? { crossPageLeaks } : {}),
  };
}

/**
 * 跨页泄漏行迁回真页（B-47）：命中文本判据的行从本页移除，追加到 `page_idx+1`。
 * 追加前用 `fuzzyDupText` 防重（真页已有近似副本 ⇒ 丢弃，内容已在）；
 * 无真页可迁（异常形态）⇒ 留在本页，不静默丢（G1）。逐条落 `CrossPageLeakRecord`。
 */
function migrateCrossPageLeaks(
  pages: (PageInfo & { leaks: ParsedBlock[] })[],
  moves: { fromPageIndex: number; block: ParsedBlock; criteria: CrossPageLeakRecord["criteria"] }[],
): CrossPageLeakRecord[] {
  const records: CrossPageLeakRecord[] = [];
  for (const mv of moves) {
    const from = pages.find((p) => p.index === mv.fromPageIndex);
    const target = pages.find((p) => p.index === mv.fromPageIndex + 1);
    if (!from) continue;
    if (!target) {
      from.blocks.push(mv.block);
      records.push({ fromPageIndex: mv.fromPageIndex, toPageIndex: mv.fromPageIndex, bbox: mv.block.bbox, text: textOf(mv.block), action: "kept", criteria: mv.criteria });
      continue;
    }
    if (fuzzyDupText(textOf(mv.block), target.blocks)) {
      records.push({ fromPageIndex: mv.fromPageIndex, toPageIndex: target.index, bbox: mv.block.bbox, text: textOf(mv.block), action: "dropped", criteria: mv.criteria });
      continue;
    }
    target.blocks.push(mv.block);
    records.push({ fromPageIndex: mv.fromPageIndex, toPageIndex: target.index, bbox: mv.block.bbox, text: textOf(mv.block), action: "moved", criteria: mv.criteria });
  }
  return records;
}

function textOf(b: ParsedBlock): string {
  return b.kind === "text" || b.kind === "table" ? b.text : "";
}

/**
 * **压平表格行 → 表格块**（`DECISIONS §90`）。
 *
 * 现象（2026-10-30 用户截图，电路册 p1）：页面上出现一堆参差不齐的小字
 * （`欧姆定律(纯电阻电路` / `表达式` / `-2+` / `dot` …）。根因不是渲染坏，
 * 而是**上游把一个知识清单表格压平成了 10 行纯文本**，单元格之间用 `|` 隔开：
 *
 * ```
 * #32 欧姆定律(纯电阻电路) | 电流的三个表达式 | (1)I=q/t(定义式);…
 * #33 (决定式);(3)I=neSv(微观决定式)          ← 上一行第 3 列的续行
 * #34 伏安特性曲线(如图所示) |
 * #35 电阻定律 | 表达式 | R=ρl/S(也是电阻的决定式),适用于粗细均匀的
 * ```
 *
 * 十行各自按 bbox 算字号（行越长被 `clampByWidth` 压得越小）⇒ 字号参差、挤成一团。
 *
 * **判据**（全部 AND，取自这一组行共享的几何特征）：
 * 1. 连续 ≥ 3 个 text 块，首块含 `|`；
 * 2. `x0` 与宽度逐块一致（±3pt）—— 表格行左边界与宽度是**同一列的**；
 * 3. 宽度 > 页宽的 60% —— 单栏正文行不会这么宽；
 * 4. 相邻行纵向间距 < 1.2 倍行高（同一张表内不会跳跃）。
 *
 * **还原列**（`|` 拆段后的对齐规则，实测这 10 行全部适用）：
 * - 3 段 ⇒ 列1/列2/列3；
 * - 2 段且**末段为空** ⇒ 从列1 起（`伏安特性曲线(如图所示) |` 这种）；
 * - 2 段且末段非空 ⇒ 归列2/列3（`定义式 | R=U/I`，列1 是跨行合并单元格）；
 * - 无 `|` ⇒ 上一行**最后一列**的续行。
 *
 * 产出 `kind:"table"` + 上游同款 `<table>` HTML，交给 `§76` 已有的网格渲染 ——
 * 三处展示层（成品页 / 对比页 / 手机文本流）一次修好，不用各打各的补丁。
 */
function mergeFlatTableRows(blocks: ParsedBlock[], pageWidth: number): ParsedBlock[] {
  const out: ParsedBlock[] = [];
  const wideEnough = (b: ParsedBlock) =>
    b.kind === "text" && b.bbox[2] - b.bbox[0] > pageWidth * 0.6;
  const sameColumn = (a: ParsedBlock, b: ParsedBlock) =>
    Math.abs(a.bbox[0] - b.bbox[0]) <= 3 &&
    Math.abs((a.bbox[2] - a.bbox[0]) - (b.bbox[2] - b.bbox[0])) <= 3;

  let i = 0;
  while (i < blocks.length) {
    const first = blocks[i];
    if (!first) break;
    if (!wideEnough(first) || !String((first as { text?: string }).text ?? "").includes("|")) {
      out.push(first);
      i++;
      continue;
    }
    // 收集这一组：后续行要么同列宽且含 `|`（新行），要么同列宽且紧贴上一行（续行）
    const group: ParsedBlock[] = [first];
    let j = i + 1;
    while (j < blocks.length) {
      const b = blocks[j];
      if (!b || !wideEnough(b) || !sameColumn(first, b)) break;
      const prev = group[group.length - 1]!;
      const h = prev.bbox[3] - prev.bbox[1];
      if (b.bbox[1] - prev.bbox[3] > h * 1.2) break;
      group.push(b);
      j++;
    }
    if (group.length < 3) {
      out.push(first);
      i++;
      continue;
    }
    const table = buildFlatTable(group, pageWidth);
    if (!table) {
      out.push(first);
      i++;
      continue;
    }
    out.push(table);
    i = j;
  }
  return out;
}

/** 把一组压平表格行还原成 `kind:"table"` 块。列对齐规则见调用方注释。 */
function buildFlatTable(group: ParsedBlock[], pageWidth: number): ParsedBlock | null {
  const rows: string[][] = [];
  for (const b of group) {
    const text = String((b as { text?: string }).text ?? "").trim();
    if (!text) continue;
    if (!text.includes("|")) {
      // 续行：接在上一行**最后一列**后面
      const last = rows[rows.length - 1];
      if (last && last.length) {
        const k = last.length - 1;
        last[k] = last[k] ? `${last[k]} ${text}` : text;
      } else {
        rows.push([text]);
      }
      continue;
    }
    const parts = text.split("|").map((x) => x.trim());
    if (parts.length === 2) {
      // 末段为空 ⇒ 这行从列1 起；否则列1 是上一行的合并单元格，本行从列2 起
      rows.push(parts[1] ? ["", parts[0]!, parts[1]] : [parts[0]!, "", ""]);
    } else {
      rows.push(parts);
    }
  }
  if (rows.length < 3) return null;

  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html =
    "<table>" +
    rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") +
    "</table>";

  const bb = group.reduce<[number, number, number, number]>(
    (acc, b) => [
      Math.min(acc[0], b.bbox[0]),
      Math.min(acc[1], b.bbox[1]),
      Math.max(acc[2], b.bbox[2]),
      Math.max(acc[3], b.bbox[3]),
    ],
    [group[0]!.bbox[0], group[0]!.bbox[1], group[0]!.bbox[2], group[0]!.bbox[3]],
  );
  const text = rows.map((r) => r.join("\t")).join("\n");
  void pageWidth;
  return {
    kind: "table",
    bbox: bb,
    text,
    firstLine: rows[0]!.join(" "),
    lineCount: rows.length,
    maxFontSize: 0,
    html,
  };
}

/**
 * **跨行折断回接**（`DECISIONS §85`）：把「上一行没收括号、下一行以 `数字)` 开头」的两行接回去。
 *
 * 现象（2026-10-30 实测，电路册 p6）：
 * ```
 * 行A: 是游标尺上的n条刻线的总长度与主尺上(n-      ← 行尾 `(n-`
 * 行B: 1)条刻线的总长度相等。常见的几种卡尺分类     ← 行首 `1)`
 * ```
 * 原文是 `(n-1)条刻线`，被版面折开。切题层看到行 B 的 `1)` 就当题号 ——
 * `§78` 用「量词黑名单」挡住了它，但那是**猜**：一旦正文改成 `1)滑块…` 就会漏。
 * 真正的证据是结构性的：**行 A 的 `(` 没闭合，它一定在下面闭合**。
 *
 * 判据（三条 AND，缺一不可）：
 * 1. 上一块最后一行**左括号多于右括号**（`(`/`（` > `)`/`）`）；
 * 2. 本块首行以 `数字)` / `数字）` 开头；
 * 3. **几何守卫**：本块在上一块正下方、行距很小、水平区间有重叠（同栏紧邻）。
 *
 * 为什么必须三条：只有 ① 时全项目命中 168 处，其中绝大多数是括号内正文的正常折行
 * （`(不计空气阻` + `力,g取10…`）—— 那些合并会把整页段落结构并掉，是实打实的回归。
 * ①+② 只剩 **2 处**，且都是真折断（电路 p6、答案册 p155 的 `(3+` + `57)K`）。
 *
 * 合并后文本**不加换行**（原文是同一句被折断，不是两段），`lineCount` 随之取 1，
 * 保证 `lineCount` 与 `text.split("\n").length` 始终一致。
 */
function joinBrokenBracketLines(
  blocks: ParsedBlock[],
  pageWidth: number,
  pageHeight: number,
): ParsedBlock[] {
  const out: ParsedBlock[] = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.kind === "text" &&
      b.kind === "text" &&
      isBrokenTail(prev) &&
      startsWithNumberClose(b) &&
      isAdjacentBelow(prev, b, pageWidth, pageHeight)
    ) {
      out[out.length - 1] = {
        ...prev,
        bbox: [
          Math.min(prev.bbox[0], b.bbox[0]),
          prev.bbox[1],
          Math.max(prev.bbox[2], b.bbox[2]),
          b.bbox[3],
        ] as BBox,
        text: prev.text + b.text,
        firstLine: prev.firstLine,
        lineCount: 1,
      };
      continue;
    }
    out.push(b);
  }
  return out;
}

/** 上一块最后一行有未闭合左括号 ⇒ 它的闭合一定在下面。 */
function isBrokenTail(b: ParsedBlock): boolean {
  if (b.kind !== "text") return false;
  const lastLine = b.text.split("\n").pop() ?? "";
  const open = (lastLine.match(/[（(]/g) ?? []).length;
  const close = (lastLine.match(/[）)]/g) ?? []).length;
  return open > close;
}

/** 本块首行以 `数字)` / `数字）` 开头（折断后掉下来的闭合段）。 */
function startsWithNumberClose(b: ParsedBlock): boolean {
  if (b.kind !== "text") return false;
  return /^\d{1,3}\s*[)）]/.test(b.firstLine.trim());
}

/**
 * 几何守卫：本块紧贴上一块下方、同栏。
 *
 * - bbox 约定 `[x0, y0, x1, y1]`，**y 向下增长**（与 `isCrossPageLeakShape` 一致）；
 * - 行距上限取页高 3%：实测折断处行距 38 / 页高 2994 ≈ 1.3%，留余量但不跨段；
 * - 水平区间必须有重叠：双栏版面里左栏末行与右栏首行垂直相近，靠这一条挡掉。
 */
function isAdjacentBelow(
  prev: ParsedBlock,
  next: ParsedBlock,
  pageWidth: number,
  pageHeight: number,
): boolean {
  const gap = next.bbox[1] - prev.bbox[3];
  if (gap < -2 || gap > Math.max(pageHeight * 0.03, 8)) return false;
  const overlap = Math.min(prev.bbox[2], next.bbox[2]) - Math.max(prev.bbox[0], next.bbox[0]);
  return overlap > Math.min(pageWidth * 0.1, 40);
}

/**
 * 行在页顶带且所属段在页底带、二者框完全不相交 → 跨页段泄漏的形状特征。
 *
 * 双栏版面下「左栏底部的段 + 右栏顶部的行」天然 x 不相交，会被 noOverlap 的 OR 命中；
 * 但二者同属本页、行只是段在右栏的续行（阅读顺序上**晚于**段），不是跨页泄漏。
 * 因此仅凭 noOverlap 不足以定案，必须叠加**阅读顺序守卫**：泄漏行的真实位置在所属段的
 * 相邻页上——主形态（段在页底、行在页顶）中行属下一页页顶，在本页阅读顺序里**早于**段；
 * 对称形态（段在页顶、行在页底）中行属上一页页底，在本页阅读顺序里**晚于**段。
 * 2 栏以「列桶 + y」作阅读键（x < 页宽/2 为桶 0，否则桶 1），逐项比较 (桶, y0)。
 */
function isCrossPageLeakShape(
  lineBBox: BBox,
  paraBBox: BBox,
  pageWidth: number,
  pageHeight: number,
): boolean {
  const noOverlap =
    lineBBox[2] <= paraBBox[0] ||
    lineBBox[0] >= paraBBox[2] ||
    lineBBox[3] <= paraBBox[1] ||
    lineBBox[1] >= paraBBox[3];
  const lineTop = lineBBox[3] <= pageHeight * 0.35;
  const paraBottom = paraBBox[1] >= pageHeight * 0.6;
  const paraTop = paraBBox[3] <= pageHeight * 0.35;
  const lineBottom = lineBBox[1] >= pageHeight * 0.6;
  // 段在页底 + 行在页顶（下一页页顶内容并入本页末段，主形态），
  // 或段在页顶 + 行在页底（对称形态）。紧贴段框下方的续行不满足「完全不相交」之外
  // 还需跨带，故不会误伤 p6/p8/p9 那类正常段内续行。
  const mainForm = lineTop && paraBottom;
  const symmetricForm = lineBottom && paraTop;
  if (!noOverlap || (!mainForm && !symmetricForm)) return false;

  const lineKey = readingOrderKey(lineBBox, pageWidth);
  const paraKey = readingOrderKey(paraBBox, pageWidth);
  const lineBeforePara = compareReadingOrder(lineKey, paraKey) < 0;
  // 主形态要求行早于段（行属下一页页顶）；对称形态相反（行属上一页页底）。
  return mainForm ? lineBeforePara : !lineBeforePara;
}

/** 双栏阅读键：(列桶, y0)；列桶 = x0 < 页宽/2 ? 0 : 1 */
function readingOrderKey(b: BBox, pageWidth: number): [number, number] {
  return [b[0] < pageWidth / 2 ? 0 : 1, b[1]];
}

/** 阅读键字典序比较：(桶, y0) 逐项比较，返回 -1/0/1 */
function compareReadingOrder(a: [number, number], b: [number, number]): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  return 0;
}

/**
 * 跨页段泄漏行迁回：泄漏行的坐标即它真实所属页的页顶位置，默认迁回下一页
 * （段在页底形态）；若下一页已有近似重复文本（页眉注释类，两页各有副本）则丢弃，
 * 避免重复。对称形态迁回上一页。迁移后由版面层阅读顺序自然归位。
 *
 * 无相邻页可迁时（末页「段在页底 + 行在页顶」/ 首页「段在页顶 + 行在页底」对称形态）
 * **保留在本页**而非丢弃——G1「不静默丢内容」：保留可见（可能压页眉/页脚）优于无声丢弃。
 */
function dropCrossPageLeaks(pages: (PageInfo & { leaks: ParsedBlock[] })[]): PageInfo[] {
  const fuzzyDup = fuzzyDupText;
  for (let i = 0; i < pages.length; i++) {
    const leaks = (pages[i] as PageInfo & { leaks: ParsedBlock[] }).leaks;
    if (!leaks || leaks.length === 0) continue;
    for (const block of leaks) {
      const leakedFromBottom = block.bbox[3] <= (pages[i]?.height ?? 0) * 0.35;
      const target = leakedFromBottom ? pages[i + 1] : pages[i - 1];
      if (!target) {
        // 末页「段在页底 + 行在页顶」/ 首页「段在页顶 + 行在页底」对称形态：无下一页/上一页可迁。
        // 旧实现直接丢弃且**无任何记录** = 静默丢内容（违反 G1）。修法取「保留可见优于丢弃」：
        // 留在本页（其坐标在页顶/页底，可能压住页眉/页脚，但内容可见、可回溯），而非丢弃。
        // 另一选项「丢弃 + 产出 ReviewNote」需把 note 从 normalize 层穿透到 SegmentationResult
        // （当前无此通道，ReviewNote 由 rule-engine 层产出），改动面大，故不取。
        pages[i]!.blocks.push(block);
      } else if (!fuzzyDup(block.kind === "text" ? block.text : "", target.blocks)) {
        target.blocks.push(block);
      }
      // 有目标页且已有副本：丢弃（副本存在时不损失数据）
    }
  }
  return pages.map(({ leaks: _leaks, ...page }) => page);
}

/**
 * 从 layout.json 的 image/chart para_block 提取 image ParsedBlock。
 *
 * 真实形态（2026-08-18 实测 95/95 图片块一致）：块级无 lines，图片路径在
 * `blocks[].lines[].spans[].image_path`（span bbox 与块 bbox 相同）。
 * 兜底：块级 `path` 字段（旧版结构）。
 * 找不到任何图片路径返回 null（不产出悬空块）。
 */
/**
 * 从 layout 的块结构里取纯文本（`lines[].spans[].content`）。
 * 用于 `discarded_blocks` —— 那里同样只有行/span 结构，没有现成的 text 字段。
 */
/**
 * 纯符号噪声行：插图里的「× × ×」网格被上游当成文字行（`DECISIONS §100`）。
 *
 * 判据（全部 AND，宁漏不误）：
 * 1. 去空白后长度 ≥ 6；
 * 2. 只由 `× ✕ ✖ ☓ ＊ * · • - — _ = ~ ～` 与空白组成；
 * 3. 其中 `×` 类字符（含 ✕✖☓）≥ 4 个 —— 排除 `——` `====` 这类分隔线，
 *    避免把版式装饰当噪声删掉。
 *
 * 实测全 15 册只有《教材基础练 磁场》p2 命中 154 行（该页有一张「磁场垂直纸面向里」的
 * × 网格插图，被 MinerU 逐行识别成文本），其余 14 册 0 行。
 */
function isSymbolNoiseLine(text: string): boolean {
  const t = text.replace(/\s/g, "");
  if (t.length < 6) return false;
  if (!/^[×✕✖☓＊*·•\-—_=~～]+$/.test(t)) return false;
  return (t.match(/[×✕✖☓]/g) ?? []).length >= 4;
}

/**
 * 行首「带圈数字」→ 阿拉伯数字（2026-11-02 实测，`DECISIONS §100`）
 *
 * 上游偶尔把**题号**输出成 `①`–`⑳`（U+2460–U+2473）：实测《运动和力》p4、
 * 《机械能守恒》p1 / p4 / p6 / p15 的原卷是 `3[多选][人教版必修一 P96…]`，
 * `layout.json` 里却是 `③[多选][人教版必修一 P96…]`，而项目自己的整页 OCR
 * (`ocr-page/pNN.txt`) 是正常的 `3[`。判据只认 ASCII 数字 ⇒ **这 5 题整题不入库**
 * (`§99` 审计 X2 命中，逐条核过)。
 *
 * 只在**强信号**下还原：圈号后紧跟 `[`／`【`／`「`、四位年份，或该行 60 字内出现
 * 教材版本词 / `…变式]` 出处标注。全 15 册实测：圈号开头的行共 31 条，满足强信号的
 * **恰好这 5 条**，其余都是正文里的 `①②③` 列举（还原它们会把列举变成题号）。
 */
function normalizeCircledQuestionNo(line: string): string {
  const m = /^([\u2460-\u2473])\s*/.exec(line);
  if (!m) return line;
  const rest = line.slice(m[0].length);
  const strong =
    /^[\[［【「]/.test(rest) ||
    /^(?:19|20)\d{2}/.test(rest) ||
    /(人教版|粤教版|鲁科版|教科版|沪科版|苏教版)/.test(line.slice(0, 60)) ||
    line.slice(0, 60).includes("变式]");
  if (!strong) return line;
  const n = m[1]!.codePointAt(0)! - 0x2460 + 1;
  // 后面若直接接数字（`③ 2024…`），必须补一个空格，否则会拼成 `32024`
  const sep = /^\d/.test(rest) ? " " : "";
  return String(n) + sep + rest;
}

function layoutBlockText(pb: Record<string, unknown>): string {
  const out: string[] = [];
  for (const lineRaw of asArray(pb.lines as unknown)) {
    const line = asRecord(lineRaw);
    const parts: string[] = [];
    for (const spanRaw of asArray(line.spans as unknown)) {
      const span = asRecord(spanRaw);
      const c = String(span.content ?? span.text ?? "");
      if (c) parts.push(c);
    }
    if (parts.length) out.push(parts.join(""));
  }
  return out.join("\n").trim();
}

/**
 * 章标题形态：`第四章 曲线运动` / `第 4 章 …`。
 * **章号后面必须还有标题文本** —— 只有 `第六章` 三个字的那种是**页眉上的章号**，
 * 不是章标题；把它当章标题提升，反而会把 `chapterTitle` 清空
 * （2026-10-28 机械能 p7/p9 实测：p8–p11 共 15 题标题变空）。
 */
const CHAPTER_TITLE_LINE = /^第\s*[一二三四五六七八九十0-9]{1,3}\s*章\s*\S/;

function extractLayoutImage(
  pb: Record<string, unknown>,
): Extract<ParsedBlock, { kind: "image" }> | null {
  const blockBBox = toBBox(pb.bbox);
  // ① 嵌套子块 lines[].spans[].image_path（真实主形态）
  for (const subRaw of asArray(pb.blocks as unknown)) {
    const sub = asRecord(subRaw);
    for (const lineRaw of asArray(sub.lines as unknown)) {
      for (const spanRaw of asArray(asRecord(lineRaw).spans as unknown)) {
        const span = asRecord(spanRaw);
        const path = String(span.image_path ?? span.path ?? "");
        if (path) {
          const spanBBox = toBBox(span.bbox);
          const inline = pb.inline === true;
          const host = inline ? toBBox(pb.inline_host) : null;
          return {
            kind: "image",
            bbox: isZeroBox(spanBBox) ? blockBBox : spanBBox,
            path,
            ...(inline ? { inline: true } : {}),
            ...(host && !isZeroBox(host) ? { inlineHost: host } : {}),
          };
        }
      }
    }
  }
  // ② 块级 path 兜底（旧版结构）
  const path = String(pb.path ?? "");
  if (path) {
    const inline = pb.inline === true;
    const host = inline ? toBBox(pb.inline_host) : null;
    return {
      kind: "image",
      bbox: blockBBox,
      path,
      ...(inline ? { inline: true } : {}),
      ...(host && !isZeroBox(host) ? { inlineHost: host } : {}),
    };
  }
  return null;
}

function isZeroBox(b: BBox): boolean {
  return b.every((n) => n === 0);
}

function toBBox(v: unknown): BBox {
  const arr = asArray(v);
  if (arr.length < 4) return [0, 0, 0, 0];
  return [asNumber(arr[0]) ?? 0, asNumber(arr[1]) ?? 0, asNumber(arr[2]) ?? 0, asNumber(arr[3]) ?? 0];
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function asInt(v: unknown): number | undefined {
  const n = asNumber(v);
  return n === undefined ? undefined : Math.trunc(n);
}