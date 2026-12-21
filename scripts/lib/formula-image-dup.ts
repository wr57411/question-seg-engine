// scripts/lib/formula-image-dup.ts —— 「公式裁图 = 文本 LaTeX 的另一份拷贝」识别（fb #33）。
//
// 用法：导出阶段（scripts/export-stages.ts 两处）在切题前调用 `filterFormulaDuplicateImages(doc)`，
// 把与公式文本重复的免费 OXR `Picture` 块从页块里移除（只删图块，文本 LaTeX 原样保留）；
// 数据级门禁 `formula-image-duplicate`（scripts/regression-checks.ts）用同一判据复查快照必须为 0。
//
// 病灶（fb-20261218T055540-q8bz）：免费 OXR 常把行内公式裁成 `Picture` 单独输出，
// 而同一位置又给了带 `$...$` LaTeX 的文本行 ⇒ 展示层把公式画两遍（图片 + KaTeX）。
// 为什么不能按「几何重叠」一刀切：OXR 的段落 `Picture` 框常把嵌在行间的真实示意图
// 也盖住（2026 p22/p28/p97/p163、6维 p96、2023 p126、27版 p178/答案 p264…），
// 按重叠删会误杀真配图。逐项对照后采用下列**合取**判据（重点书 10 册实测：命中 12 张全部为真公式裁图、0 误杀）：
//   1. 图块是免费 OXR 的独立 `image` 块，且未按原卷页图校准（`imgPlaced`）、不是付费 OXR 内嵌图（`inline`）；
//   2. 图框是「行内公式尺码」：宽 26–130pt、高 24–40pt（真配图要么更大，要么是被段框盖住的整幅插图）；
//   3. 与某个**严格公式文本**行（`$...$` 内含 `\命令` 或 `^`/`_`）重叠面积 ≥ 图面积 35%。
// 为什么第 2 条不能省：小徽标（≤22pt 高）、大插图（>40pt 高或 >130pt 宽）与公式文本重叠都是正常布局（p84 弹簧、p126 光线图等）。

export interface FormulaDupBlock {
  kind?: string;
  bbox?: number[];
  text?: string;
  latex?: string;
  img?: string;
  imgPlaced?: boolean;
  inline?: boolean;
}

export interface FormulaDupThresholds {
  /** 图框尺寸下限（pt） */
  minW: number;
  minH: number;
  /** 图框尺寸上限（pt） */
  maxW: number;
  maxH: number;
  /** 重叠面积 / 图面积 下限 */
  minCoverage: number;
}

export const FORMULA_DUP_THRESHOLDS: FormulaDupThresholds = { minW: 26, maxW: 130, minH: 24, maxH: 40, minCoverage: 0.35 };

/**
 * 严格公式文本：至少一个 `$...$` 片段里出现 LaTeX 命令（`\frac` `\sqrt` `\alpha` …）或上下标（`^` / `_`）。
 * 纯 `$x$`、纯数字金额等不算 —— 太宽会把正常文字行也算成公式行。
 */
export function hasFormulaMath(text: string): boolean {
  if (!text) return false;
  const seg = /\$[^$]*\$/g;
  let m: RegExpExecArray | null;
  while ((m = seg.exec(text)) !== null) {
    const inner = m[0].slice(1, -1);
    if (/\\[a-zA-Z]+/.test(inner) || /[_^]/.test(inner)) return true;
    if (seg.lastIndex === m.index) seg.lastIndex++;
  }
  return false;
}

function overlapArea(a: number[], b: number[]): number {
  const ox = Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!);
  const oy = Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

export interface FormulaDupHit {
  /** 页块数组下标（= doc.pages[].blocks 中的位置） */
  index: number;
  img?: string;
  bbox: number[];
  /** 触发判定的公式文本前 48 字（证据） */
  text: string;
  coverage: number;
}

/** 单页命中清单：返回与公式文本重复的图片块（按页块数组下标）。 */
export function findFormulaDupImages(blocks: readonly FormulaDupBlock[], t: FormulaDupThresholds = FORMULA_DUP_THRESHOLDS): FormulaDupHit[] {
  const out: FormulaDupHit[] = [];
  const mathTexts = blocks
    .map((b, idx) => ({ b, idx }))
    .filter(({ b }) => (b.kind === "text" || b.kind === "formula") && Array.isArray(b.bbox) && b.bbox.length >= 4 && hasFormulaMath(`${b.text ?? ""} ${b.latex ?? ""}`));
  if (!mathTexts.length) return out;
  blocks.forEach((b, idx) => {
    if (b.kind !== "image" || !Array.isArray(b.bbox) || b.bbox.length < 4) return;
    if (b.imgPlaced === true || b.inline === true) return;
    const [x0, y0, x1, y1] = b.bbox as [number, number, number, number];
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < t.minW || w > t.maxW || h < t.minH || h > t.maxH) return;
    const area = w * h;
    if (!(area > 0)) return;
    let best: { cov: number; text: string } | null = null;
    for (const { b: tb } of mathTexts) {
      const cov = overlapArea(b.bbox as number[], tb.bbox as number[]) / area;
      if (cov >= t.minCoverage && (!best || cov > best.cov)) {
        best = { cov, text: `${tb.text ?? tb.latex ?? ""}`.slice(0, 48) };
      }
    }
    if (best) out.push({ index: idx, ...(b.img ? { img: b.img } : {}), bbox: b.bbox as number[], text: best.text, coverage: Math.round(best.cov * 100) / 100 });
  });
  return out;
}

export interface FormulaDupReport {
  removed: number;
  /** 仅含被删页（0 起页序）与命中明细 */
  pages: Array<{ page: number; hits: FormulaDupHit[] }>;
}

interface DocLike {
  pages?: Array<{ index?: number; blocks?: FormulaDupBlock[] }>;
}

/**
 * 就地移除文档里与公式文本重复的图片块，返回报告。
 * 必须在切题（segment）之前调用：删掉页块后所有下标（i / blocks / question.blocks）由后续流程统一重排。
 */
export function filterFormulaDuplicateImages(doc: DocLike, t: FormulaDupThresholds = FORMULA_DUP_THRESHOLDS): FormulaDupReport {
  const report: FormulaDupReport = { removed: 0, pages: [] };
  const pages = doc.pages ?? [];
  for (let pi = 0; pi < pages.length; pi++) {
    const pg = pages[pi]!;
    const blocks = pg.blocks ?? [];
    if (!blocks.length) continue;
    const hits = findFormulaDupImages(blocks, t);
    if (!hits.length) continue;
    const drop = new Set(hits.map((h) => h.index));
    pg.blocks = blocks.filter((_, idx) => !drop.has(idx));
    report.removed += hits.length;
    report.pages.push({ page: typeof pg.index === "number" ? pg.index : pi, hits });
  }
  return report;
}