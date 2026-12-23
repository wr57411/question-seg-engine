// scripts/lib/bank-align.ts
/**
 * 题库配对的**题级单调对齐**纯函数（可测，无 I/O）。
 *
 * ## 为什么从「块级对齐」改成「题级单调对齐」（2026-12-15）
 *
 * 旧实现先把两册各自按 `(chapter, sectionSeq)` 切块，再在章内对块做 DP，
 * 要求**两册的块边界一一对应**。实测 `2026《高考必刷题•》新高考版 × 深度解析`：
 *  - 答案册第 6 章章标题被 OCR 漏读 ⇒ 整章被归到第 5 章（数据缺陷，已在数据侧修）；
 *  - 更普遍的是答案册小节标题比题册少/多读几行（两册都常缺小节标题）⇒ 一侧把
 *    两节并成一块、另一侧拆成三块，块尺寸失配 ⇒ 块 DP 宁可不配（96/1049 未配）；
 *  - 个别长题跨栏/跨页被上游拆成两段（碎片）⇒ 块内按题号配时整块错位。
 *
 * 第一性事实：**两册同章内的题目顺序一致**（同一套书的题册与答案册按同一顺序编排），
 * 而题号、节标题都会因 OCR 丢/错。所以对齐应该直接作用在**题序列**上：
 * 同章内对两册题序列做全局单调 DP，得分 =
 *   `内容重合×1（仅破平）+ 题号一致 2 + 节标题一致 2（包含关系 1）− 匹配成本 4.5`；
 * 跳过一侧一条扣 `gapCost 2.0`。匹配成本 4.5 > 两侧各跳过的 4.0 ⇒ 没有任何证据
 * （题号不同、节标题不同、内容不重合）的两条残余**必然选择跳过**，不会互相硬配
 * （2026-12-15 实测：2.5 会把题册碎片 `p238:q980` 硬配给答案册多出的「原子结构 #5」）。
 * 内容权重刻意压到 1 以下（≤ 结构差的最小单位 2），
 * 只做**结构打平时的破平**，不让弱内容信号盖过题号/节标题（内容重合中位仅 ~0.20，
 * 随机配对的 P90 也有 0.13，单靠内容不足以判对错）。
 *
 * 答案侧输入顺序需先归一：`questions.json` 的数组顺序在**同一页内**可能被上游颠倒
 * （实测 2026 深度解析 p119 的 #13 排在 #12 前）。`orderAnswerQuestions` 只归一
 * 「同 (chapter, sectionSeq) 组内按 (页码, 题号)」的微序，组间宏序按首次出现不动。
 */

export interface AlignQuestion {
  id: string;
  number: string;
  chapter?: string;
  section?: string;
  sectionSeq?: number;
  stem: string;
  source?: { pageIndex?: number; blockIndexes?: number[] };
}

export interface AlignOptions {
  /** 内容重合权重（只应 ≤ 结构最小差 2，保持「仅破平」） */
  simWeight: number;
  /** 题号一致加分 */
  numEqualBonus: number;
  /** 节标题一致加分 */
  sectionEqualBonus: number;
  /** 节标题互相包含加分 */
  sectionPartialBonus: number;
  /** 每条匹配统一减分：**必须 > 2×gapCost**（否则「两侧各留一个不相干残余」时，零证据硬配 −2.5 反而好过跳过两条 −4.0） */
  matchCost: number;
  /** 跳过一条的扣分（两侧同价） */
  gapCost: number;
}

export const ALIGN_DEFAULTS: AlignOptions = {
  simWeight: 1,
  numEqualBonus: 2,
  sectionEqualBonus: 2,
  sectionPartialBonus: 1,
  matchCost: 4.5,
  gapCost: 2.0,
};

/** 节标题归一：去空白、去「第N节」前缀与标点，只留正文（如 `专题 7 功能关系` → `专题7功能关系`） */
export function normalizeSection(s?: string): string {
  return String(s ?? "")
    .replace(/\s+/g, "")
    .replace(/^第\d+节/, "")
    .replace(/[·．()（）\-—:：、]/g, "");
}

function segments(s: string): string[] {
  const noMath = String(s ?? "").replace(/\$[^$]*\$/g, " ");
  return noMath
    .replace(/[\\{}^_]/g, " ")
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** 题干的中文二元组集合（去掉公式段与数字/字母，与 `scripts/pair-quality.ts` 同口径） */
export function stemBigrams(stem: string): Set<string> {
  const out = new Set<string>();
  for (const seg of segments(stem)) {
    const t = seg.replace(/[A-Za-z0-9]/g, "");
    for (let i = 0; i + 2 <= t.length; i++) out.add(t.slice(i, i + 2));
  }
  return out;
}

/** containment：a 的二元组有多大比例落在 b 里（0..1） */
export function contentOverlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const g of a) if (b.has(g)) hit++;
  return hit / a.size;
}

const numOf = (q: AlignQuestion): number => {
  const n = Number.parseInt(String(q.number ?? ""), 10);
  return Number.isInteger(n) ? n : Number.MAX_SAFE_INTEGER;
};

/**
 * 答案侧阅读顺序（只修页内微序）：
 * 组 = `(chapter, sectionSeq)`，组间顺序按它们在原数组里**首次出现**的次序；
 * 组内按 `(pageIndex, 题号数字, 原下标)` 排。
 *
 * 为什么只归一组内：`sectionSeq` 是「题号回到 1 就开新组」的组计数器，
 * 一个组天然是一段递增题号；页内提取颠倒（#13 在 #12 前）只发生在同一组同一页里。
 * 不跨页按题号排 —— 否则组内混进的 OCR 碎片（如 p75 的 `#5`）会被搬到前面。
 */
export function orderAnswerQuestions<T extends AlignQuestion>(rows: T[]): T[] {
  const groups = new Map<string, { q: T; raw: number }[]>();
  rows.forEach((q, raw) => {
    const k = `${q.chapter ?? ""}|${q.sectionSeq ?? -1}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push({ q, raw });
  });
  const out: T[] = [];
  // 组间顺序：页码 → 章号（数字）→ 首次出现位置。单看首次出现会把「同页后半
  // 才开始的新章」排到同页前面续列的老章之前（教材 6 维答案册 p48：第 9 章 #1
  // 排在页底左栏，第 8 章 #11/#12 在右栏，原数组把 9 章组插在 8 章两段之间）。
  const ordered = [...groups.values()].sort((a, b) => {
    const pg = (l: { q: T }[]) => Math.min(...l.map((x) => x.q.source?.pageIndex ?? 999999));
    const pa = pg(a), pb = pg(b);
    if (pa !== pb) return pa - pb;
    const ca = Number.parseInt(String(a[0]?.q.chapter ?? ""), 10);
    const cb = Number.parseInt(String(b[0]?.q.chapter ?? ""), 10);
    if (Number.isInteger(ca) && Number.isInteger(cb) && ca !== cb) return ca - cb;
    return (a[0]?.raw ?? 0) - (b[0]?.raw ?? 0);
  });
  for (const list of ordered) {
    list.sort((x, y) => {
      const px = x.q.source?.pageIndex ?? -1;
      const py = y.q.source?.pageIndex ?? -1;
      if (px !== py) return px - py;
      // 无章号册（如物理_高考基础练答案）同页会在新专题处题号复位，按题号排会把
      // 后段 #2 排到前段 #5 前面；这类册优先按原始块号（真实阅读顺序）。
      // 有章号的册维持原题号口径，避免打乱已对齐的 2026/27 版。
      if (!x.q.chapter && !y.q.chapter) {
        const bx = x.q.source?.blockIndexes?.[0];
        const by = y.q.source?.blockIndexes?.[0];
        if (bx !== undefined && by !== undefined && bx !== by) return bx - by;
      }
      const nx = numOf(x.q);
      const ny = numOf(y.q);
      if (nx !== ny) return nx - ny;
      return x.raw - y.raw;
    });
    for (const { q } of list) out.push(q);
  }
  return out;
}

export interface AlignPair<Q> {
  quiz: Q;
  ans: Q;
  score: number;
  sim: number;
}

export interface SeqAlignment<Q> {
  pairs: AlignPair<Q>[];
  skippedQuiz: Q[];
  skippedAns: Q[];
}

/**
 * 同章内题序列全局单调对齐（Needleman–Wunsch 变体，全部确定性）。
 *
 * 选项：匹配（diag）、跳过题册一条（up）、跳过答案一条（left）；取最大总分。
 * 匹配成本 > 单侧跳过扣分，但**两册都跳过同一对**才扣两份 —— 一道真无答案的题
 * 若硬配到邻题，后续整段会因题号/节标题失配损失更多，DP 自然选「跳过」。
 */
export function alignQuestionSequence<T extends AlignQuestion>(
  quiz: T[],
  ans: T[],
  options: Partial<AlignOptions> = {},
): SeqAlignment<T> {
  const opt: AlignOptions = { ...ALIGN_DEFAULTS, ...options };
  const n = quiz.length;
  const m = ans.length;
  if (!n && !m) return { pairs: [], skippedQuiz: [], skippedAns: [] };
  if (!n) return { pairs: [], skippedQuiz: [], skippedAns: [...ans] };
  if (!m) return { pairs: [], skippedQuiz: [...quiz], skippedAns: [] };

  const qBag = quiz.map((q) => stemBigrams(q.stem));
  const aBag = ans.map((a) => stemBigrams(a.stem));
  const simCache = new Map<number, number>();
  const simOf = (i: number, j: number): number => {
    const k = i * m + j;
    let v = simCache.get(k);
    if (v === undefined) {
      v = contentOverlap(qBag[i]!, aBag[j]!);
      simCache.set(k, v);
    }
    return v;
  };
  const secRel = (q: T, a: T): number => {
    const qs = normalizeSection(q.section);
    const as = normalizeSection(a.section);
    if (!qs || !as) return 0;
    if (qs === as) return opt.sectionEqualBonus;
    if (qs.length >= 2 && as.length >= 2 && (qs.includes(as) || as.includes(qs))) return opt.sectionPartialBonus;
    return 0;
  };
  const matchScore = (i: number, j: number): number => {
    const q = quiz[i]!;
    const a = ans[j]!;
    let s = simOf(i, j) * opt.simWeight;
    if (String(q.number) === String(a.number)) s += opt.numEqualBonus;
    s += secRel(q, a);
    return s - opt.matchCost;
  };

  // 回溯方向表：0=diag 1=up(跳过题册) 2=left(跳过答案)
  const tb = new Uint8Array((n + 1) * (m + 1));
  let prev = new Float64Array(m + 1);
  let cur = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) {
    prev[j] = -j * opt.gapCost;
    tb[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    cur[0] = -i * opt.gapCost;
    tb[i * (m + 1)] = 1;
    for (let j = 1; j <= m; j++) {
      let best = prev[j - 1]! + matchScore(i - 1, j - 1);
      let dir = 0;
      const up = prev[j]! - opt.gapCost;
      if (up > best) {
        best = up;
        dir = 1;
      }
      const left = cur[j - 1]! - opt.gapCost;
      if (left > best) {
        best = left;
        dir = 2;
      }
      cur[j] = best;
      tb[i * (m + 1) + j] = dir;
    }
    [prev, cur] = [cur, prev];
  }

  const pairs: AlignPair<T>[] = [];
  const skippedQuiz: T[] = [];
  const skippedAns: T[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const dir = i === 0 ? 2 : j === 0 ? 1 : tb[i * (m + 1) + j]!;
    if (dir === 0) {
      pairs.push({
        quiz: quiz[i - 1]!,
        ans: ans[j - 1]!,
        score: matchScore(i - 1, j - 1),
        sim: simOf(i - 1, j - 1),
      });
      i--;
      j--;
    } else if (dir === 1) {
      skippedQuiz.push(quiz[i - 1]!);
      i--;
    } else {
      skippedAns.push(ans[j - 1]!);
      j--;
    }
  }
  pairs.reverse();
  skippedQuiz.reverse();
  skippedAns.reverse();
  return { pairs, skippedQuiz, skippedAns };
}


/**
 * 残余内容配对（2026-12-16）：DP 因题号/节标题失配跳过、但两侧残余里**互为最佳且内容重合足够高**的条目。
 * 典型：题册按大题连续编号（如 #14）而答案册按题组重新编号（如 #4），结构分不够、内容重合 ≥0.25。
 * 判据保守：互为主最佳（mutual best）+ sim ≥ 阈值（默认 0.25），且配对保持原有顺序（不交叉）。
 */
export function pairResidualByContent<T extends AlignQuestion>(
  skippedQuiz: T[],
  skippedAns: T[],
  threshold = 0.25,
): { pairs: AlignPair<T>[]; skippedQuiz: T[]; skippedAns: T[] } {
  if (!skippedQuiz.length || !skippedAns.length) return { pairs: [], skippedQuiz, skippedAns };
  const qBag = skippedQuiz.map((q) => stemBigrams(q.stem));
  const aBag = skippedAns.map((a) => stemBigrams(a.stem));
  const simAt = (i: number, j: number): number => contentOverlap(qBag[i]!, aBag[j]!);
  const usedQ = new Set<number>();
  const usedA = new Set<number>();
  const picked: { qi: number; aj: number; sim: number }[] = [];
  for (let i = 0; i < skippedQuiz.length; i++) {
    let bestJ = -1;
    let bestSim = -1;
    for (let j = 0; j < skippedAns.length; j++) {
      const s = simAt(i, j);
      if (s > bestSim) {
        bestSim = s;
        bestJ = j;
      }
    }
    if (bestJ < 0 || bestSim < threshold) continue;
    // 答案侧也要认为 i 是最佳（互为主最佳）
    let bestI = -1;
    let bestISim = -1;
    for (let k = 0; k < skippedQuiz.length; k++) {
      const s = simAt(k, bestJ);
      if (s > bestISim) {
        bestISim = s;
        bestI = k;
      }
    }
    if (bestI !== i) continue;
    if (usedQ.has(i) || usedA.has(bestJ)) continue;
    usedQ.add(i);
    usedA.add(bestJ);
    picked.push({ qi: i, aj: bestJ, sim: bestSim });
  }
  // 保序：按答案位置排序后过滤交叉（只保留单调递增的配对）
  picked.sort((x, y) => x.aj - y.aj);
  const pairs: AlignPair<T>[] = [];
  const keptQ = new Set<number>();
  const keptA = new Set<number>();
  let lastQi = -1;
  for (const p of picked) {
    if (p.qi <= lastQi) continue;
    lastQi = p.qi;
    keptQ.add(p.qi);
    keptA.add(p.aj);
    pairs.push({ quiz: skippedQuiz[p.qi]!, ans: skippedAns[p.aj]!, score: p.sim, sim: p.sim });
  }
  pairs.sort((x, y) => skippedQuiz.indexOf(x.quiz) - skippedQuiz.indexOf(y.quiz));
  return {
    pairs,
    skippedQuiz: skippedQuiz.filter((_, i) => !keptQ.has(i)),
    skippedAns: skippedAns.filter((_, j) => !keptA.has(j)),
  };
}

/**
 * 残余结构配对（2026-12-23）：DP/内容残余都漏掉，但题号一致 + 节标题互相包含 + 内容重合 >= 阈值。
 * 只收「同号候选唯一」的一对一结果（例如物理_高考基础练 p8#5 高铁路 / 答案 #5，
 * p116#6 喷壶 / 答案 #6），不猜多义候选。
 */
export function pairResidualByStructure<T extends AlignQuestion>(
  skippedQuiz: T[],
  skippedAns: T[],
  threshold = 0.15,
): { pairs: AlignPair<T>[]; skippedQuiz: T[]; skippedAns: T[] } {
  if (!skippedQuiz.length || !skippedAns.length) return { pairs: [], skippedQuiz, skippedAns };
  const qBag = skippedQuiz.map((q) => stemBigrams(q.stem));
  const aBag = skippedAns.map((a) => stemBigrams(a.stem));
  const qSec = skippedQuiz.map((q) => normalizeSection(q.section));
  const aSec = skippedAns.map((a) => normalizeSection(a.section));
  const secOk = (qs: string, as: string): boolean => {
    if (!qs || !as) return false;
    if (qs === as) return true;
    // 两字以内的「专题」是 OCR 截断残片，不能当包含通配
    if (qs.length >= 3 && as.includes(qs)) return true;
    if (as.length >= 3 && qs.includes(as)) return true;
    // OCR 把「专题一 质点的直线运动」截成「专题一」：只认带编号的短节名，避免「专题」这种无编号前缀乱通配
    if (/^(专题|第)[一二三四五六七八九十0-9]+(章|节)?$/.test(qs)) return as.startsWith(qs);
    if (/^(专题|第)[一二三四五六七八九十0-9]+(章|节)?$/.test(as)) return qs.startsWith(as);
    return false;
  };
  const candsForQ = skippedQuiz.map((q, i) => {
    const out: { j: number; sim: number }[] = [];
    for (let j = 0; j < skippedAns.length; j++) {
      const a = skippedAns[j]!;
      if (String(q.number) !== String(a.number)) continue;
      if (!secOk(qSec[i]!, aSec[j]!)) continue;
      const sim = contentOverlap(qBag[i]!, aBag[j]!);
      if (sim >= threshold) out.push({ j, sim });
    }
    out.sort((x, y) => y.sim - x.sim);
    return out;
  });
  const picked: { qi: number; aj: number; sim: number }[] = [];
  const usedA = new Set<number>();
  for (let i = 0; i < skippedQuiz.length; i++) {
    const cs = candsForQ[i]!;
    if (cs.length !== 1) continue;
    const { j } = cs[0]!;
    if (usedA.has(j)) continue;
    // 答案侧同号候选也只能是这一题
    const rivals = skippedQuiz.filter((_, k) => k !== i && candsForQ[k]!.some((c) => c.j === j));
    if (rivals.length) continue;
    usedA.add(j);
    picked.push({ qi: i, aj: j, sim: cs[0]!.sim });
  }
  picked.sort((x, y) => x.aj - y.aj);
  const keptQ = new Set<number>();
  const keptA = new Set<number>();
  const pairs: AlignPair<T>[] = [];
  let lastQi = -1;
  for (const p of picked) {
    if (p.qi <= lastQi) continue;
    lastQi = p.qi;
    keptQ.add(p.qi);
    keptA.add(p.aj);
    pairs.push({ quiz: skippedQuiz[p.qi]!, ans: skippedAns[p.aj]!, score: p.sim, sim: p.sim });
  }
  pairs.sort((x, y) => skippedQuiz.indexOf(x.quiz) - skippedQuiz.indexOf(y.quiz));
  return {
    pairs,
    skippedQuiz: skippedQuiz.filter((_, i) => !keptQ.has(i)),
    skippedAns: skippedAns.filter((_, j) => !keptA.has(j)),
  };
}
