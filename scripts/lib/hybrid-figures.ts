// scripts/lib/hybrid-figures.ts —— 混合补图：用免费 OXR 的 Picture 块补付费 SoMark 漏掉的配图。
//
// 背景（2026-12-18 对比实验，docs/evidence/2026-12-18-oxr-free-vs-paid-figure-recall.md）：
// 同一批 2023 页图上，免费 OXR（OXR-1.0）检出付费 SoMark 漏掉的物理线图 7/7、付费 0/7；
// 对照页两边图片数完全一致。免费 OXR 的 schema 没有 choice/blank/header 等结构块，不能直接换生产源，
// 但它的 Picture 块 + 几何可以**只用来补图**：主结构仍走付费 SoMark，付费漏掉的图按免费 OXR
// Picture bbox 从原卷页图裁出，经 corrections insert img（imgPlaced）回填。
//
// 本模块只做纯几何匹配（可单测）：给定页面「疑似漏图簇」（scripts/lib/missing-figures.ts）与
// 免费 OXR Picture 块（像素坐标），挑出真正对应配图的 Picture，过滤掉：
//   - 已被付费 image 块覆盖的（重叠 >=20%）；
//   - 落在付费 qrcode 块上的（二维码不是题配图）；
//   - 尺寸/长宽比不像配图的（过小/过扁/过长）。
// 网络请求与落盘在 scripts/hybrid-figures.ts。
export interface BBox4 {
  0: number;
  1: number;
  2: number;
  3: number;
  length: 4;
}

export interface HybridPicture {
  /** 免费 OXR Picture 块 bbox（像素，页图坐标系） */
  bbox: [number, number, number, number];
}

export interface HybridMatch {
  /** 免费 OXR Picture 在原卷页图上的 bbox（pt） */
  bboxPt: [number, number, number, number];
  /** 命中的疑似漏图簇 bbox（pt） */
  candidateBbox: [number, number, number, number];
  /** 重叠占簇面积比例 */
  coverage: number;
}

export interface HybridMatchOpts {
  /** Picture 与候选簇的重叠占候选簇面积至少多少才认 */
  minCandidateCoverage: number;
  /** Picture 与候选簇的重叠占 Picture 面积至少多少才认 */
  minPictureCoverage: number;
  /** 尺寸/长宽比范围（pt），与 missing-figures 的成块图形口径一致（略宽） */
  minWidthPt: number;
  maxWidthPt: number;
  minHeightPt: number;
  maxHeightPt: number;
  minAspect: number;
  maxAspect: number;
  /** 与既有 image 块 / qrcode 块重叠占 Picture 面积 >= 该值则跳过 */
  skipOverlap: number;
  /** 免费 OXR 把多个小图（或图+图注）合并成一个超大 Picture（如 p24 237×120pt）时的上限与拆分裁剪留白（pt） */
  oversizedMaxWidthPt: number;
  oversizedMaxHeightPt: number;
  oversizedPadSidePt: number;
  oversizedPadTopPt: number;
  oversizedPadBottomPt: number;
}

export const HYBRID_MATCH_DEFAULTS: HybridMatchOpts = {
  minCandidateCoverage: 0.25,
  minPictureCoverage: 0.25,
  minWidthPt: 30,
  maxWidthPt: 170,
  minHeightPt: 24,
  maxHeightPt: 130,
  minAspect: 0.5,
  maxAspect: 3.0,
  skipOverlap: 0.5,
  oversizedMaxWidthPt: 320,
  oversizedMaxHeightPt: 220,
  oversizedPadSidePt: 2,
  oversizedPadTopPt: 2,
  oversizedPadBottomPt: 22,
};

export function overlapArea(a: number[], b: number[]): number {
  const w = Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!);
  const h = Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * 纯函数：把免费 OXR Picture 块（像素坐标）换算成 pt 并与候选簇匹配。
 * @param pageSize 页面 pt 尺寸
 * @param rasterSize 页图栅格像素尺寸（免费 OXR 返回的 page_size 与输入图一致）
 */
export function matchHybridPictures(args: {
  candidates: Array<{ bbox: [number, number, number, number] }>;
  pictures: HybridPicture[];
  existingImages: number[][];
  qrcodeBoxes?: number[][];
  pageSize: { width: number; height: number };
  rasterSize: { width: number; height: number };
  opts?: HybridMatchOpts;
}): HybridMatch[] {
  const opts = args.opts ?? HYBRID_MATCH_DEFAULTS;
  const sx = args.pageSize.width / args.rasterSize.width;
  const sy = args.pageSize.height / args.rasterSize.height;
  const out: HybridMatch[] = [];
  const used = new Set<number>();
  /** 候选簇向外扩成裁剪框（含图下方字母标注，如 A/B/C/D），钳到页内 */
  const padCandidate = (cand: number[]): [number, number, number, number] => {
    const x0 = Math.max(0, cand[0]! - opts.oversizedPadSidePt);
    const y0 = Math.max(0, cand[1]! - opts.oversizedPadTopPt);
    const x1 = Math.min(args.pageSize.width, cand[2]! + opts.oversizedPadSidePt);
    const y1 = Math.min(args.pageSize.height, cand[3]! + opts.oversizedPadBottomPt);
    return [x0, y0, x1, y1];
  };
  for (const c of args.candidates) {
    const candArea = (c.bbox[2] - c.bbox[0]) * (c.bbox[3] - c.bbox[1]);
    if (!(candArea > 0)) continue;
    let best: HybridMatch | null = null;
    args.pictures.forEach((p, pi) => {
      if (used.has(pi)) return;
      const pb: [number, number, number, number] = [p.bbox[0] * sx, p.bbox[1] * sy, p.bbox[2] * sx, p.bbox[3] * sy];
      const w = pb[2] - pb[0];
      const h = pb[3] - pb[1];
      if (w <= 0 || h <= 0) return;
      const aspect = w / h;
      if (aspect < opts.minAspect || aspect > opts.maxAspect) return;
      const oversized = w > opts.maxWidthPt || h > opts.maxHeightPt;
      if (oversized && (w > opts.oversizedMaxWidthPt || h > opts.oversizedMaxHeightPt)) return;
      if (!oversized && (w < opts.minWidthPt || h < opts.minHeightPt)) return;
      const pArea = w * h;
      const ov = overlapArea(c.bbox, pb);
      const candCov = ov / candArea;
      if (candCov < opts.minCandidateCoverage) return;
      if (oversized) {
        // 合并大 Picture（免费 OXR 把多图/图注并成一块，常已包含付费已识别的图）：
        // 只按候选簇裁剪，并检查扩边后的裁剪框不压既有 image/qrcode 块；同一大 Picture 可服务多个候选。
        const crop = padCandidate(c.bbox);
        // 扩边底部若戳到下一张既有图的顶边，收窄到其顶边前 1pt（避免把下一张图的轴标/图注切进来，如 p223）
        for (const ib of args.existingImages) {
          const xOv = Math.min(crop[2], ib[2]!) - Math.max(crop[0], ib[0]!);
          if (xOv > 10 && ib[1]! >= c.bbox[3] - 1 && ib[1]! < crop[3]) crop[3] = Math.max(c.bbox[3], ib[1]! - 1);
        }
        const cropArea = (crop[2] - crop[0]) * (crop[3] - crop[1]);
        if (!(cropArea > 0)) return;
        for (const ib of args.existingImages) if (overlapArea(crop, ib) / cropArea >= opts.skipOverlap) return;
        for (const qb of args.qrcodeBoxes ?? []) if (overlapArea(crop, qb) / cropArea >= opts.skipOverlap) return;
        if (!best || candCov > best.coverage) best = { bboxPt: crop, candidateBbox: c.bbox, coverage: candCov };
        return;
      }
      const picCov = ov / pArea;
      if (picCov < opts.minPictureCoverage) return;
      // 跳过已被付费 image 块覆盖的图（重复）
      for (const ib of args.existingImages) if (overlapArea(pb, ib) / pArea >= opts.skipOverlap) return;
      // 跳过二维码块（免费 OXR 只给 Picture，付费 SoMark 的 qrcode 块是更可靠的二维码位置）
      for (const qb of args.qrcodeBoxes ?? []) if (overlapArea(pb, qb) / pArea >= opts.skipOverlap) return;
      if (!best || candCov > best.coverage) best = { bboxPt: pb, candidateBbox: c.bbox, coverage: candCov };
    });
    if (best) {
      out.push(best);
      // 普通 Picture 一个只能匹配一个候选；超大合并 Picture 可拆给多个候选（不标记 used）
      const mat = best as HybridMatch;
      const isOversized = (() => {
        const idx = args.pictures.findIndex((p) => {
          const pb = [p.bbox[0] * sx, p.bbox[1] * sy, p.bbox[2] * sx, p.bbox[3] * sy];
          return pb.every((v, k) => Math.abs(v - mat.bboxPt[k]!) < 1e-6);
        });
        if (idx >= 0) return false; // 与 Picture 原框完全一致 → 普通匹配，不占 used 也行
        return true; // 裁剪框来自候选扩边 → 超大拆分
      })();
      if (!isOversized) {
        const idx = args.pictures.findIndex((p) => {
          const pb = [p.bbox[0] * sx, p.bbox[1] * sy, p.bbox[2] * sx, p.bbox[3] * sy];
          return pb.every((v, k) => Math.abs(v - best!.bboxPt[k]!) < 1e-6);
        });
        if (idx >= 0) used.add(idx);
      }
    }
  }
  return out;
}

/** 从栅格像素 bbox 裁图时的整数裁剪框（含 pad，钳到图内）。 */
export function cropRect(
  bboxPt: number[],
  pageSize: { width: number; height: number },
  rasterSize: { width: number; height: number },
  padPx = 2,
): { x: number; y: number; w: number; h: number } {
  const sx = rasterSize.width / pageSize.width;
  const sy = rasterSize.height / pageSize.height;
  const x0 = Math.max(0, Math.round(bboxPt[0]! * sx) - padPx);
  const y0 = Math.max(0, Math.round(bboxPt[1]! * sy) - padPx);
  const x1 = Math.min(rasterSize.width, Math.round(bboxPt[2]! * sx) + padPx);
  const y1 = Math.min(rasterSize.height, Math.round(bboxPt[3]! * sy) + padPx);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
