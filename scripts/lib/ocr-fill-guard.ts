/**
 * OCR 补行候选守卫（主链 / profile 导出器共用；2026-12-17）
 *
 * 背景（反馈 fb-20261217T041926-o6hu）：`ocr-page-fill` 按「未覆盖墨迹洞」切整页 OCR 文本，
 * 但当上游块与 OCR 输出仅在标点/全半角/个别数字上有差异时，锚点匹配失败 ⇒ 已覆盖的整行
 * 被当成「漏读片段」分给其它洞，展示层（对比页/成品页）就把**明明已有内容**的行叠画出来
 * （用户所称「很多假阳性」）。本模块在导出期对 accepted 候选做统一守卫，宁可不补也不把
 * 已有内容当漏行：
 *
 * 1. **几何覆盖**：证据框被非 OCR 原生块覆盖 >50% ⇒ 作废（旧洞已不存在）。
 * 2. **文本已覆盖**：候选全文（`raw`，无则 `text`）归一化后（去空白/LaTeX 记号/标点）
 *    已出现在该页现有块文本里 ⇒ 作废（整行重复）。整页 OCR 与原生块只差标点也能认。
 * 3. **碎片过短**：`text` 归一化后长度 < 3（如 `（）` / `示，` / `增大`）⇒ 作废。
 *
 * 注意：判重必须用**所有块文本**（含 OCR 注入块/题目修复块）拼接后的归一化串，
 * 这样已注入题目的候选不会在展示层再叠一遍；但几何覆盖仍只认非 OCR 原生块。
 */

export type GuardBBox = [number, number, number, number];

export interface OcrFillCandidate {
  bbox: number[];
  win?: number[];
  text?: string;
  raw?: string;
  accepted?: boolean;
  reason?: string;
  source?: string;
  crop?: string;
  ratio?: number;
}

export interface GuardBlockLike {
  kind?: string;
  bbox?: number[] | GuardBBox;
  text?: string;
  /** 旧快照或构造期字段名；导出器内部也接受 `ocr` */
  ocr?: boolean;
}

const STRIP_RE =
  /[\s\u3000$\\{}_^·•▶►→←↑↓↗↘＞＜<>\\\-—:：、,，。.;；!！?？()（）\[\]【】"“”'‘’]/g;

/** 归一化「内容」：去空白、LaTeX 记号、标点，统一小写。 */
export function normOcrContent(s: string): string {
  return String(s ?? "").replace(STRIP_RE, "").toLowerCase();
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
  return out;
}

/**
 * 页面现有内容的索引（构造一次，多个候选复用）。
 * `normalized` 为全页块文本归一化串；`grams` 为其 3-gram 集合。
 */
export class PageContentIndex {
  readonly normalized: string;
  private readonly grams: Set<string>;

  constructor(blocksText: string) {
    this.normalized = normOcrContent(blocksText);
    this.grams = trigrams(this.normalized);
  }

  /**
   * 文本是否已被现有内容覆盖：整串互为子串直接命中；较长文本按 3-gram 覆盖率判定
   * （容忍 OCR 的标点/全半角/个别数字差异）。
   */
  isCovered(text: string, threshold = 0.68, minLen = 4): boolean {
    const n = normOcrContent(text);
    if (n.length < minLen) return false;
    if (this.normalized.includes(n)) return true;
    if (n.length <= 6) return false;
    const need = trigrams(n);
    if (!need.size) return false;
    let hit = 0;
    for (const g of need) if (this.grams.has(g)) hit++;
    return hit / need.size >= threshold;
  }
}

function isBBox(v: unknown): v is [number, number, number, number] {
  return Array.isArray(v) && v.length >= 4 && v.every((x) => typeof x === "number" && Number.isFinite(x));
}

function overlapRatio(bb: number[], nb: number[]): number {
  const area = (bb[2]! - bb[0]!) * (bb[3]! - bb[1]!);
  if (!(area > 0)) return 0;
  const ox = Math.min(bb[2]!, nb[2]!) - Math.max(bb[0]!, nb[0]!);
  const oy = Math.min(bb[3]!, nb[3]!) - Math.max(bb[1]!, nb[1]!);
  return ox > 0 && oy > 0 ? (ox * oy) / area : 0;
}

export interface GuardOcrFillResult<T extends OcrFillCandidate> {
  items: T[];
  removedCovered: number;
  removedDuplicate: number;
  removedTiny: number;
}

/**
 * 守卫一页的 OCR 候选（幂等：`accepted:false` 的条目原样保留）。
 * @param blocks 该页快照/文档块（用于文本判重；几何覆盖只认非 OCR 块）
 * @param items 候选列表（crop + page 合并后）
 */
export function guardOcrFillPage<T extends OcrFillCandidate>(
  blocks: readonly GuardBlockLike[],
  items: readonly T[],
): GuardOcrFillResult<T> {
  const pageText = blocks.map((b) => String(b.text ?? "")).join("");
  const contentIdx = new PageContentIndex(pageText);
  const nativeBoxes = blocks
    .filter((b) => !b.ocr && Array.isArray(b.bbox) && isBBox(b.bbox))
    .map((b) => b.bbox as [number, number, number, number]);

  let removedCovered = 0;
  let removedDuplicate = 0;
  let removedTiny = 0;

  const out = items.map((it): T => {
    if (!it.accepted) return it;
    const bb = it.bbox;
    if (isBBox(bb) && nativeBoxes.some((nb) => overlapRatio(bb, nb) > 0.5)) {
      removedCovered++;
      return { ...it, accepted: false, reason: "候选洞已被原生块覆盖（布局修正后不再是洞）" };
    }

    const text = String(it.text ?? "");
    const raw = String(it.raw ?? "").trim() || text.trim();
    if (normOcrContent(text).length < 3) {
      removedTiny++;
      return { ...it, accepted: false, reason: "候选文本过短（OCR 碎片）" };
    }

    if (
      (raw && contentIdx.isCovered(raw, 0.68, 4)) ||
      (normOcrContent(text).length >= 4 && contentIdx.isCovered(text, 0.78, 4))
    ) {
      removedDuplicate++;
      return { ...it, accepted: false, reason: "OCR 行内容已在页面块中（重复候选）" };
    }

    return it;
  });

  return { items: out, removedCovered, removedDuplicate, removedTiny };
}
