// scripts/lib/layout-heuristics.ts —— 从反馈 #38/#40 归纳出的上游版式异常判据（纯函数，不改原数据文件）。
// 两条都是「区块几何明显违反排版常识」的确定性信号：
// 1) 堆叠微字垃圾：≥6 个文本框同 x 范围、高≤8pt、纵向中心相距≤20pt 互相压成一坨（OCR 幻觉，如物理 p10 的 14 条「姓名/性别…」）；
// 2) 宽框单字母选项：A/B/C/D 单字母块却各自占满整栏宽（普通标签不会这么宽），且纵向阶梯排列 ⇒
//    OXR 把「带图的选项横排」拆成 4 条单字母竖排，图丢了（反馈 #40 物理 p14 四幅曲线）。

export interface RawLayoutBlock {
  type?: string;
  bbox?: number[];
  lines?: Array<{ spans?: Array<{ content?: string }> }>;
  [k: string]: unknown;
}

export interface RawLayoutPage {
  page_idx?: number;
  para_blocks?: RawLayoutBlock[];
  [k: string]: unknown;
}

export function blockTextOf(b: RawLayoutBlock): string {
  return (b.lines ?? [])
    .flatMap((l) => l.spans ?? [])
    .map((s) => s.content ?? "")
    .join("");
}

/**
 * 删除堆叠微字垃圾块（原地改 page.para_blocks），返回删除块数。
 * 判据：同一页 ≥6 个 text 块，bbox 宽≥30、高≤8、x0/x1 相差<3、纵向中心相距≤20pt；
 * 整组都删（组内全是同一坨互相重叠的幻觉行）。
 */
export function filterStackedTinyBlocks(pdfInfo: RawLayoutPage[]): number {
  let removed = 0;
  for (const page of pdfInfo) {
    const bs = page.para_blocks;
    if (!Array.isArray(bs)) continue;
    const texts = bs.filter((b) => b.type === "text" && Array.isArray(b.bbox) && b.bbox.length === 4);
    const drop = new Set<RawLayoutBlock>();
    for (const b of texts) {
      const bb = b.bbox!;
      const w = bb[2]! - bb[0]!;
      const h = bb[3]! - bb[1]!;
      if (w < 30 || h > 8) continue;
      const cy = (bb[1]! + bb[3]!) / 2;
      const grp = texts.filter((c) => {
        const cb = c.bbox!;
        if (Math.abs(cb[0]! - bb[0]!) >= 3 || Math.abs(cb[2]! - bb[2]!) >= 3) return false;
        if (cb[3]! - cb[1]! > 8) return false;
        return Math.abs((cb[1]! + cb[3]!) / 2 - cy) <= 20;
      });
      if (grp.length >= 6) for (const c of grp) drop.add(c);
    }
    if (drop.size) {
      page.para_blocks = bs.filter((b) => !drop.has(b));
      removed += drop.size;
    }
  }
  return removed;
}

export interface WideOptionLabelGroup {
  /** 1-based 页号（与 corrections 清单 page 字段一致） */
  page: number;
  /** 组内 A/B/C/D 字母 */
  letters: string[];
  /** 组内块在 para_blocks 里的下标 */
  blockIndexes: number[];
  /** 并集 bbox（pt） */
  bbox: [number, number, number, number];
}

/**
 * 找「宽框单字母选项」组：A/B/C/D（至少 3 个且不含重复）单字母 text 块，
 * 宽 ≥100pt、高 ≤22pt，x0 差<3、x1 差<3，纵向按 y 递增且首尾跨度 ≤90pt。
 */
export function findWideOptionLabelGroups(pdfInfo: RawLayoutPage[]): WideOptionLabelGroup[] {
  const out: WideOptionLabelGroup[] = [];
  for (let pi = 0; pi < pdfInfo.length; pi++) {
    const bs = pdfInfo[pi]!.para_blocks ?? [];
    const cand: Array<{ idx: number; ch: string; bb: number[] }> = [];
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i]!;
      if (b.type !== "text" || !Array.isArray(b.bbox)) continue;
      const t = blockTextOf(b).trim();
      if (!/^[ABCD]$/.test(t)) continue;
      const bb = b.bbox;
      if (bb[2]! - bb[0]! < 100 || bb[3]! - bb[1]! > 22) continue;
      cand.push({ idx: i, ch: t, bb });
    }
    if (cand.length < 3) continue;
    // 按 x0+x1 近似分组，再在组内按 y 排序
    for (const seed of cand) {
      const grp = cand.filter(
        (c) =>
          Math.abs(c.bb[0]! - seed.bb[0]!) < 3 &&
          Math.abs(c.bb[2]! - seed.bb[2]!) < 3 &&
          Math.abs((c.bb[1]! + c.bb[3]!) / 2 - (seed.bb[1]! + seed.bb[3]!) / 2) <= 90,
      );
      const letters = grp.map((c) => c.ch);
      if (grp.length < 3 || new Set(letters).size !== letters.length) continue;
      // 只保留一次（相同 blockIndexes 去重）
      if (out.some((g) => g.page === pi + 1 && g.blockIndexes.join(",") === grp.map((c) => c.idx).sort((a, b) => a - b).join(","))) continue;
      grp.sort((a, b) => a.bb[1]! - b.bb[1]!);
      const chars = grp.map((c) => c.ch).join("");
      if (!/^(ABCD|BCD|ABC|AB|CD)$/.test(chars)) continue;
      out.push({
        page: pi + 1,
        letters: grp.map((c) => c.ch),
        blockIndexes: grp.map((c) => c.idx).sort((a, b) => a - b),
        bbox: [
          Math.min(...grp.map((c) => c.bb[0]!)),
          Math.min(...grp.map((c) => c.bb[1]!)),
          Math.max(...grp.map((c) => c.bb[2]!)),
          Math.max(...grp.map((c) => c.bb[3]!)),
        ],
      });
    }
  }
  return out;
}
