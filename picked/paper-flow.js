// @ts-check
/**
 * picked/paper-flow.js — 组卷页「行式」分页**纯逻辑**（无 DOM，可被 tsc 检查）。
 *
 * 2026-12-14 B-103 新口径：成品页整页母版上裁窗等比缩放后，每个片段是一个固定
 * 估高的图幅；本模块只决定图幅落位——每页是**行序列**，行要么是「左右双栏」
 * （各放若干窄片段），要么是「一个跨栏片段」（占满整行；是否跨栏由
 * picked-store.needsWide 决定，传入前已定）。
 *
 * 为什么是「单向通道」：窄项只走 左 → 右 的单向流（右栏一旦开启不再回左栏），
 * 否则矮题会倒灌回左栏打乱阅读序（评审 fuzz 10,000 组里「先试左再试右」的朴素
 * 写法 61.5% 乱序，2026-12-14 对抗性审查结论）。遇到跨栏片段关闭双栏行时做一次
 * rebalance（保序二分），把已收的窄项按高度均分到左右，行高更矮且题序不变。
 *
 * 与旧「左满进右、右满翻页」（paginateQuestions，已删）的等价性由测试锁死：
 * 无跨栏片段时逐项 bit 级一致（tests/paper-flow.test.ts I8，固定种子随机 ≥10,000 组，
 * 参考实现内联在测试里）。比较一律 eps=0 严格不等式，与现行口径逐 bit 一致。
 *
 * 解耦红线：不 import 任何模块，不碰 DOM（机械门 tests/picked-layout-parity.test.ts 锁）。
 */

/** @typedef {{ wide: string[], left: string[], right: string[], overflow: boolean }} FlowRow */
/** @typedef {{ pageNo: number, rows: FlowRow[] }} FlowPage */
/** @typedef {{ key: string, questionId: string, heightPt: number, wide: boolean }} FlowItem */
/** @typedef {{ pages: FlowPage[] }} FlowResult */

/**
 * 片段间距（pt）：同一栏内相邻片段、以及相邻行之间，同值
 * （取代旧 QUESTION_GAP_PT=10，等价性基准的 gap 口径由此常量锁定）。
 */
export const BAND_GAP_PT = 10;

/** 页高兜底（pt）：A4 高 842 − 上下边距 2×42，与 picked-store.contentBoxPt 同式。 */
const FALLBACK_PAGE_H_PT = 842 - 2 * 42;

/**
 * 行式分页：每页 = 行序列；一行要么是「左右双栏」（各放若干窄片段），
 * 要么是「一个跨栏片段」（占满整行）。
 * - 缺 key 或缺 questionId 的项跳过（与旧口径一致）；heightPt 非有限/≤0 按 1 计；
 * - 超高片段照放不丢：页首（或翻页后）无条件收容，所在行标 `overflow:true`，
 *   由 DOM 层显式等比缩到放得下（不再裁切）；
 * - 同 questionId 可多条（跨页题每段一条），各段独立落位、段序保持。
 * @param {FlowItem[]} items 已按组卷序（同 questionId 可多条 = 多段）
 * @param {{ pageHeightPt: number, gapPt?: number }} opts
 * @returns {FlowResult}
 */
export function paginateFlow(items, opts) {
  const opt = opts && typeof opts === 'object' ? opts : /** @type {{ pageHeightPt: number, gapPt?: number }} */ ({});
  const rawCap = opt.pageHeightPt;
  const cap = typeof rawCap === 'number' && Number.isFinite(rawCap) && rawCap > 0 ? rawCap : FALLBACK_PAGE_H_PT;
  const rawGap = opt.gapPt;
  const gap = typeof rawGap === 'number' && Number.isFinite(rawGap) && rawGap > 0 ? rawGap : BAND_GAP_PT;

  /** @type {FlowPage[]} */
  const pages = [];
  /** @type {FlowRow[]} */
  const rows = [];
  let pageUsed = 0; // 本页已占高（行间 gap 在行关闭/落位时各计一次；本页首行前不计）
  /** @type {{ left: { key: string, h: number }[], right: { key: string, h: number }[], hL: number, hR: number } | null} */
  let cur = null;
  const rowH = () => Math.max(cur ? cur.hL : 0, cur ? cur.hR : 0);

  /**
   * 仅在「遇到 wide 项而关闭当前双栏行」时调用：把 cur.left+cur.right（保序）
   * 重新二分，取 max(左高,右高) 最小的切点；平局取 |左高−右高| 最小；仍平局取 cut 小者。
   * 展平后的 key 顺序不变（left∪right 拼接即输入序），所以题序不变。
   */
  const rebalance = () => {
    if (!cur) return;
    const all = cur.left.concat(cur.right);
    if (all.length <= 1) return;
    /** @param {{ key: string, h: number }[]} part 首项不加 gap、其后每项前加 gap 的累计高 */
    const hOf = (part) => part.reduce((acc, it, i) => acc + (i > 0 ? gap : 0) + it.h, 0);
    let bestCut = 1;
    let bestMax = Number.POSITIVE_INFINITY;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let cut = 1; cut <= all.length; cut++) {
      const hl = hOf(all.slice(0, cut));
      const hr = hOf(all.slice(cut));
      const mx = Math.max(hl, hr);
      const df = Math.abs(hl - hr);
      if (mx < bestMax || (mx === bestMax && df < bestDiff)) {
        bestCut = cut;
        bestMax = mx;
        bestDiff = df;
      }
    }
    cur.left = all.slice(0, bestCut);
    cur.right = all.slice(bestCut);
    cur.hL = hOf(cur.left);
    cur.hR = hOf(cur.right);
  };

  /** 关闭当前双栏行并入页：行间 gap 只在此计一次；本页首行不计。 */
  const closeRow = (/** @type {boolean} */ beforeWide) => {
    if (!cur) return;
    if (beforeWide) rebalance();
    // 本行预算 = 页高 − 本页已占 − 行间 gap（cur 存续期 rows/pageUsed 不变，此刻计算即行起点预算）
    const budget = cap - pageUsed - (rows.length > 0 ? gap : 0);
    const overflow = rowH() > budget; // 超额行照放不丢，标记给 DOM 层显式缩放
    rows.push({
      wide: [],
      left: cur.left.map((x) => x.key),
      right: cur.right.map((x) => x.key),
      overflow,
    });
    pageUsed += (rows.length > 1 ? gap : 0) + rowH();
    cur = null;
  };

  const newPage = () => {
    closeRow(false);
    if (rows.length === 0) return; // 空页抑制
    pages.push({ pageNo: pages.length + 1, rows: rows.slice() }); // 压副本：rows 数组还要复用
    rows.length = 0;
    pageUsed = 0;
  };

  if (Array.isArray(items)) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const key = typeof item.key === 'string' ? item.key : '';
      const qid = typeof item.questionId === 'string' ? item.questionId : '';
      if (!key || !qid) continue; // 缺 key 或 !questionId 的项跳过（与旧口径一致）
      const rawH = item.heightPt;
      const h = typeof rawH === 'number' && Number.isFinite(rawH) && rawH > 0 ? rawH : 1;
      if (item.wide) {
        // ── 跨栏片段：关双栏行 → 放不下翻页 → 独占整行 ──
        closeRow(true);
        if (rows.length > 0 && pageUsed + gap + h > cap) newPage();
        const budget = cap - pageUsed - (rows.length > 0 ? gap : 0);
        rows.push({ wide: [key], left: [], right: [], overflow: h > budget });
        pageUsed += (rows.length > 1 ? gap : 0) + h;
      } else {
        // ── 窄片段：单向通道 左 → 右 → 下一页 ──
        if (!cur) {
          if (rows.length > 0 && pageUsed + gap + h > cap) newPage(); // 新行整体放不下 ⇒ 翻页
          cur = { left: [], right: [], hL: 0, hR: 0 };
        }
        const capNow = cap - pageUsed - (rows.length > 0 ? gap : 0); // 本行可用高
        const needL = (cur.hL > 0 ? gap : 0) + h;
        if (cur.right.length === 0) {
          // 右栏未开启
          if (cur.hL === 0 && rows.length === 0) {
            cur.left.push({ key, h }); // 页首项无条件收容（含超高，不丢）
            cur.hL += needL;
          } else if (cur.hL + needL <= capNow) {
            cur.left.push({ key, h });
            cur.hL += needL;
          } else if (h <= capNow || rows.length === 0) {
            cur.right.push({ key, h }); // 空右栏无条件收容 = 旧 advance 语义（首项不加 gap）
            cur.hR += h;
          } else {
            newPage(); // wide 行之后剩余不足 ⇒ 翻页；新页页首照放
            cur = { left: [{ key, h }], right: [], hL: h, hR: 0 };
          }
        } else {
          // 右栏已开启：只试右栏（不再回左栏，保阅读序）
          if (cur.hR + gap + h <= capNow) {
            cur.right.push({ key, h });
            cur.hR += gap + h;
          } else {
            newPage();
            cur = { left: [{ key, h }], right: [], hL: h, hR: 0 };
          }
        }
      }
    }
  }
  closeRow(false);
  if (rows.length > 0 || pages.length === 0) pages.push({ pageNo: pages.length + 1, rows: rows.slice() });
  return { pages };
}
