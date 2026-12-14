// @ts-check
/**
 * picked/picked-store.js — 组卷预览的**纯逻辑**（无 DOM，可被 tsc 检查）。
 *
 * 数据只消费 `data/out/topics/index.json`（`npm run topic:export` 的产物）
 * 与 `stages.json` 的页内归属（`pages[].questions[].blocks` 页内下标）。
 * 解耦红线：本文件不 import `src/`，不重建纸面（渲染在 picked.js 调 renderPaper）。
 *
 * 核心纪律（与项目红线一致）：
 * - 筛选只藏不删：`applyFilters` 返回可见子集，隐藏数由调用方「总数 - 可见」如实计数；
 * - 组卷状态（order/removed/筛选/分组键）只存浏览器 localStorage，本文件只管形状
 *   与序列化，**不落服务端**（spec §6：落盘通道另立项）；
 * - 坏数据回缺省而不是抛错整页（单条坏条目在 normalize 阶段已由 topic 侧处理，
 *   这里再兜一层形状）。
 */

/** @typedef {{ id: string; name: string }} TopicRef */
/** @typedef {{ id: string; name: string }} CategoryRef */
/**
 * @typedef {{
 *   questionId: string;
 *   doc: string;
 *   number: string;
 *   page: number;
 *   topics: TopicRef[];
 *   categories: CategoryRef[];
 *   stem: string;
 *   status: string;
 *   reviewFlags: string[];
 * }} PoolItem
 */
/** @typedef {{ items: PoolItem[]; topics: TopicRef[]; docs: string[] }} Pool */
/** @typedef {{ doc: string; topicId: string; categoryId: string }} Filters */
/** @typedef {{ order: string[]; removed: string[]; filters: Filters; groupBy: "topic" | "doc"; slotWidthPt: number; marginTopPt: number; marginBottomPt: number; marginLeftPt: number; marginRightPt: number }} PickedState */
/** @typedef {{ pageIndex: number; startsHere: boolean; blocks: number[] }} Segment */
/** @typedef {{ kind: "single" | "double"; widthPt: number; leftPt: number; midPt: number; rightPt: number }} ColInfo */
/** @typedef {{ key: string; label: string; items: PoolItem[] }} PoolGroup */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === 'string' ? v : '');

/**
 * 从 topics/index.json 建题池：**同题进多专题只一份**，归属（topics 数组）合并。
 * 主键 questionId；doc 清单与专题清单供筛选器渲染（按名排序，稳定）。
 * @param {unknown} raw
 * @returns {Pool}
 */
export function poolFromIndex(raw) {
  /** @type {Map<string, PoolItem>} */
  const byId = new Map();
  /** @type {TopicRef[]} */
  const topics = [];
  /** @type {Set<string>} */
  const docSet = new Set();
  if (!isRec(raw) || !Array.isArray(raw.topics)) return { items: [], topics, docs: [] };
  for (const t of raw.topics) {
    if (!isRec(t)) continue;
    const topic = { id: str(t.id), name: str(t.name).trim() };
    if (topic.id && topic.name && !topics.some((x) => x.id === topic.id)) topics.push(topic);
    if (!Array.isArray(t.items)) continue;
    for (const it of t.items) {
      if (!isRec(it)) continue;
      const qid = str(it.questionId);
      if (!qid) continue;
      const doc = str(it.doc);
      if (doc) docSet.add(doc);
      /** @type {CategoryRef[]} */
      const categories = [];
      if (Array.isArray(it.categories)) {
        for (const c of it.categories) {
          if (isRec(c) && str(c.id) && str(c.name)) categories.push({ id: str(c.id), name: str(c.name) });
        }
      }
      const existing = byId.get(qid);
      if (existing) {
        if (topic.id && !existing.topics.some((x) => x.id === topic.id)) existing.topics.push(topic);
        continue;
      }
      byId.set(qid, {
        questionId: qid,
        doc,
        number: str(it.number),
        page: typeof it.page === 'number' && Number.isFinite(it.page) ? it.page : 0,
        topics: topic.id ? [topic] : [],
        categories,
        stem: str(it.stem),
        status: str(it.status) || 'ok',
        reviewFlags: Array.isArray(it.reviewFlags) ? it.reviewFlags.filter((x) => typeof x === 'string') : [],
      });
    }
  }
  topics.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  return { items: [...byId.values()], topics, docs: [...docSet].sort((a, b) => a.localeCompare(b, 'zh')) };
}

/**
 * 三维筛选叠加（书 × 专题 × 类别）：空串 = 不限。一题多专题/多类别时，
 * 任一命中即可见（与专题页类别单选口径一致）。只过滤不删改——隐藏数由调用方计数。
 * @param {PoolItem[]} items
 * @param {Filters} filters
 * @returns {PoolItem[]}
 */
export function applyFilters(items, filters) {
  const doc = filters.doc || '';
  const topicId = filters.topicId || '';
  const categoryId = filters.categoryId || '';
  if (!doc && !topicId && !categoryId) return items;
  return items.filter(
    (x) =>
      (!doc || x.doc === doc) &&
      (!topicId || x.topics.some((t) => t.id === topicId)) &&
      (!categoryId || x.categories.some((c) => c.id === categoryId)),
  );
}

/**
 * 按组卷序排：order 里有的按序在前，order 外的按池序（index 顺序）跟后。
 * 不在池里的 id 直接忽略（快照漂移时 order 可能含已不存在的题）。
 * @param {PoolItem[]} items
 * @param {string[]} order
 * @returns {PoolItem[]}
 */
export function orderItems(items, order) {
  /** @type {Map<string, number>} */
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...items].sort((a, b) => {
    const ra = rank.get(a.questionId);
    const rb = rank.get(b.questionId);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0; // 同为无序：保持池序（Array.sort 稳定）
  });
}

/**
 * 双分组键：`topic` 按专题名分组、`doc` 按册分组。
 * 一题多专题时在每个所属专题各出现一次（与 topic:export 首版口径一致，
 * 组卷序只决定组内相对序，不决定归属）。组内按组卷序（orderItems 后顺次收）。
 * @param {PoolItem[]} items
 * @param {string[]} order
 * @param {"topic" | "doc"} mode
 * @returns {PoolGroup[]}
 */
export function groupPool(items, order, mode) {
  const ordered = orderItems(items, order);
  /** @type {Map<string, PoolGroup>} */
  const groups = new Map();
  const add = (/** @type {string} */ key, /** @type {PoolItem} */ item) => {
    let g = groups.get(key);
    if (!g) {
      g = { key, label: key, items: [] };
      groups.set(key, g);
    }
    g.items.push(item);
  };
  for (const item of ordered) {
    if (mode === 'doc') {
      add(item.doc || '（来源册未知）', item);
    } else if (item.topics.length) {
      for (const t of item.topics) add(t.name, item);
    } else {
      add('（未归专题）', item);
    }
  }
  // 组标题按名字典序（稳定，与组卷序无关）；组内序由 orderItems 决定。
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'zh'));
}

/**
 * 拖排序：把 id 从当前位置移到 toIndex（语义为目标下标）。
 * 不在序中或越界时原样返回（调用方无需防崩，符合 spec V07）。
 * @param {string[]} order
 * @param {string} id
 * @param {number} toIndex
 * @returns {string[]}
 */
export function reorder(order, id, toIndex) {
  const from = order.indexOf(id);
  if (from < 0) return order;
  const next = [...order];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return order;
  const target = Math.max(0, Math.min(toIndex, next.length));
  next.splice(target, 0, moved);
  return next;
}

/**
 * 移出组卷：从 order 删除，加入 removed（去重）。removed 只记「用户主动藏起」，
 * 不写 teach——切回筛选时计数差异由此对上（零静默丢失）。
 * @param {string[]} order
 * @param {string} id
 * @returns {string[]}
 */
export function removeFromOrder(order, id) {
  return order.filter((x) => x !== id);
}

/**
 * 加回组卷：已在序中不动（不重复）；不在则插到 toIndex（缺省末尾），并从 removed 摘除
 * 的职责归调用方（picked.js 同时维护 removed 数组）。
 * @param {string[]} order
 * @param {string} id
 * @param {number} [toIndex]
 * @returns {string[]}
 */
export function addToOrder(order, id, toIndex) {
  if (order.includes(id)) return order;
  if (toIndex === undefined) return [...order, id];
  const next = [...order];
  const target = Math.max(0, Math.min(toIndex, next.length));
  next.splice(target, 0, id);
  return next;
}

/**
 * 在快照里定位一道题的全部页片段（单页一处、跨页多处）。
 * 同 id 多页是既有事实（`export-stages` 按页各出一行，续段 `startsHere:false`）。
 * 找不到返回 [] —— 调用方必须据此明示定位失败，不许画邻题顶替（spec V09）。
 * @param {unknown} snap stages.json 形状（只读 pages[].questions[].blocks）
 * @param {string} questionId
 * @returns {Segment[]}
 */
export function segmentsOf(snap, questionId) {
  if (!isRec(snap) || !Array.isArray(snap.pages) || !questionId) return [];
  /** @type {Segment[]} */
  const out = [];
  for (const page of snap.pages) {
    if (!isRec(page) || !Array.isArray(page.questions)) continue;
    const pageIndex = typeof page.index === 'number' && Number.isFinite(page.index) ? page.index : out.length;
    for (const q of page.questions) {
      if (!isRec(q) || str(q.id) !== questionId) continue;
      const blocks = Array.isArray(q.blocks) ? q.blocks.filter((n) => typeof n === 'number' && Number.isInteger(n)) : [];
      out.push({ pageIndex, startsHere: q.startsHere !== false, blocks });
    }
  }
  return out;
}

/**
 * 一页的栏几何：左缘/中线/右缘由本页块的 x 推断（与 stages/option-columns.js
 * `columnBounds` 同口径，本文件不 import 它——解耦红线：纯逻辑只消费快照形状）。
 * `columns>=2` 且推得出中线（右半有块起点）才算双栏；推不出 ⇒ 单栏（不猜）。
 * @param {unknown} page 快照页（只读 width/columns/blocks[].bbox）
 * @returns {ColInfo}
 */
export function columnInfoOf(page) {
  const fallback = { kind: /** @type {"single"} */ ('single'), widthPt: 596, leftPt: 0, midPt: 298, rightPt: 596 };
  if (!isRec(page) || !Array.isArray(page.blocks)) return fallback;
  const pageW = typeof page.width === 'number' && page.width > 0 ? page.width : 596;
  /** @type {number[]} */
  const xs = [];
  /** @type {number[]} */
  const rights = [];
  for (const b of page.blocks) {
    if (!isRec(b) || !Array.isArray(b.bbox) || b.bbox.length < 4) continue;
    const x0 = b.bbox[0];
    const x1 = b.bbox[2];
    if (typeof x0 === 'number' && Number.isFinite(x0)) xs.push(x0);
    if (typeof x1 === 'number' && Number.isFinite(x1)) rights.push(x1);
  }
  if (!xs.length || !rights.length) return { ...fallback, widthPt: pageW, midPt: pageW / 2, rightPt: pageW };
  const lefts = xs.filter((x) => x < pageW * 0.5);
  const rightsStart = xs.filter((x) => x >= pageW * 0.5);
  const leftPt = lefts.length ? Math.min(...lefts) : 0;
  const rightPt = Math.max(...rights);
  const midPt = rightsStart.length ? Math.min(...rightsStart) : pageW / 2;
  const declared = typeof page.columns === 'number' ? page.columns : 1;
  const kind = declared >= 2 && rightsStart.length >= 2 ? 'double' : 'single';
  return { kind: /** @type {"double" | "single"} */ (kind), widthPt: pageW, leftPt, midPt, rightPt };
}

/**
 * 双栏在前、单栏在后（稳定排序，组内原序不变）。用户口径（2026-12-10）：
 * 专题组卷混排时单栏题是例外版式，垫底不挡双栏阅读流；拖排序改的是组卷序，
 * 本函数只做展示分区，不改 order 本身。
 * @template T
 * @param {T[]} items
 * @param {(item: T) => "single" | "double"} kindOf
 * @returns {T[]}
 */
export function sortByColumnKind(items, kindOf) {
  const rank = (/** @type {"single" | "double"} */ k) => (k === 'double' ? 0 : 1);
  return items
    .map((item, i) => ({ item, i, r: rank(kindOf(item)) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}

/**
 * 跨书缩放契约（用户 2026-12-10 拍板）：**只缩小不放大**，原比例不变，右对齐。
 * **内部空间关系必须保真**（2026-12-14 用户纠正，取代「A4 流式重排」试版）：
 * 每道题用 `renderPaper` 按原页坐标画成一个整体图幅，图甲/图乙并排、标注、
 * 选项的相对位置一个像素不动；A4 双栏只是「放图幅的位置」，不拆题、不重排块。
 * 字号随整块等比（canvas 与字号同倍数，根治行末裁字）。
 *
 * - 参照原页渲染（`renderPaper` 整页口径，字号/折行/选项还原与原书同源）；
 * - 每道题按其**块 bbox 并集宽**缩放进**组卷槽宽**：`effective = min(1, 槽宽 / 本题并集宽)`
 *   （2026-12-14 保真缩放修正：原口径先「窗裁 ×(w/整页宽)」再乘契约倍数，双重缩放把
 *   字压到成品页约四成。正确口径与成品页同源渲染**只缩一次**：收窗只换原点定画幅，
 *   字号倍数 == 画布倍数 == effective，块百分比不变。无窗（整宽单栏/跨栏/无 bbox）时
 *   effective = min(1, 槽宽 / 原栏宽) 退化为契约倍数，见 `effectiveScaleForWindow`）；
 *   并集宽窄于槽宽时 `effective=1` 原样放下（字号与成品页逐字同 px）；
 * - 槽宽常量（pt，PDF 点）：双栏题 275pt、单栏/跨栏题 540pt。
 *   依据：实测 88 个样本栏宽，槽 275 时约 78% 的栏 scale=1 免缩放（260pt 时仅 45%，
 *   2026-12-14）；左栏中位约 275pt、右栏约 256pt（2026-12-10 实测）亦在此带内；
 * - **90% 下限（2026-12-14 用户补正）**：275pt 槽对最宽的 287pt 左栏给出约 0.958，
 *   ≥90%；右栏 198pt 等窄栏 scale=1 不放大。
 *   只有新高考版左栏 341pt（×0.81）与 2093pt 实验册越界，须在出处/卡上显式标明，
 *   不静默缩小。`scale<0.9` 视为「明显缩小」，由调用方标 ⚠ 并报清单（见 picked.js）。
 * - 对齐：右对齐到槽右缘，右留白 `RIGHT_INSET_PT` = **0.5cm ≈ 14.17pt**
 *   （1cm = 28.3465pt），左留白为剩余空间——不同题大小不一，右缘齐平便于扫读。
 *
 * 本函数只算契约数值（纯逻辑、可测），像素落地在 picked.js 的窗口裁剪里执行。
 */
export const SLOT_WIDTH_PT = { double: 275, single: 540 };
export const RIGHT_INSET_PT = 14.17; // 0.5cm

/**
 * @param {"single" | "double"} kind
 * @param {number} srcColWidthPt 该题所在栏的原宽（pt；single/跨栏传整页可用宽）
 * @returns {{ scale: number; slotPt: number; rightInsetPt: number; displayWidthPt: number }}
 */
/**
 * @param {"single" | "double"} kind
 * @param {number} srcColWidthPt 该题所在栏的原宽（pt；single/跨栏传整页可用宽）
 * @param {number} [doubleSlotPt] 当前双栏槽宽（pt，用户可调；缺省用默认 275）
 * @param {number} [maxSlotPt] 本页可用内容宽上限（pt，左右边距决定；缺省不限）；
 *        单栏路径也受此钳制——左右边距调到 80+80 时单栏题按 540 放必然溢出
 * @returns {{ scale: number; slotPt: number; rightInsetPt: number; displayWidthPt: number }}
 */
export function scaleContract(kind, srcColWidthPt, doubleSlotPt, maxSlotPt) {
  const base = kind === 'double'
    ? (typeof doubleSlotPt === 'number' && Number.isFinite(doubleSlotPt) && doubleSlotPt > 0 ? doubleSlotPt : SLOT_WIDTH_PT.double)
    : SLOT_WIDTH_PT.single;
  const cap = typeof maxSlotPt === 'number' && Number.isFinite(maxSlotPt) && maxSlotPt > 0 ? maxSlotPt : Number.POSITIVE_INFINITY;
  const slotPt = Math.min(base, cap);
  const src = Number.isFinite(srcColWidthPt) && srcColWidthPt > 0 ? srcColWidthPt : slotPt;
  const scale = Math.min(1, slotPt / src);
  return { scale, slotPt, rightInsetPt: RIGHT_INSET_PT, displayWidthPt: src * scale };
}

/**
 * **单一有效倍数**（纯函数，2026-12-14 保真缩放修正）：与成品页同源渲染后整体等比
 * 只缩一次 —— 字号倍数 == 画布倍数 == effective。
 * - 有窗（本题块 bbox 并集窗，windowWidthPt = 并集宽+留白）：effective = min(1, slotPt / windowWidthPt)。
 *   窗裁只换原点定画幅（块百分比不变），**不再**先乘 (window/pageWidth) 再乘契约倍数
 *   （旧双口径把画布乘窗口比、字号却跟不上新画布宽，字被压到约四成且行末越框被裁）；
 * - 无窗（整宽单栏/跨栏/无 bbox，传 null/整页宽）：effective = contractScale
 *   = min(1, slotPt / srcColWidthPt)，纯契约口径退化等值。
 * @param {number | null | undefined} windowWidthPt 裁剪窗口逻辑宽（无窗传页宽或 null）
 * @param {number} pageWidthPt 整页逻辑宽（仅作无窗退化参照，不参与有窗计算）
 * @param {number} contractScale scaleContract 的倍数（无窗退化值）
 * @param {number} [slotPt] 当前槽宽（pt；有窗时 effective = min(1, slotPt / windowWidthPt)）
 * @returns {number}
 */
export function effectiveScaleForWindow(windowWidthPt, pageWidthPt, contractScale, slotPt) {
  void pageWidthPt;
  const scale = typeof contractScale === 'number' && Number.isFinite(contractScale) && contractScale > 0 ? contractScale : 1;
  const w = typeof windowWidthPt === 'number' && Number.isFinite(windowWidthPt) && windowWidthPt > 0 ? windowWidthPt : null;
  const slot = typeof slotPt === 'number' && Number.isFinite(slotPt) && slotPt > 0 ? slotPt : null;
  if (w !== null && slot !== null && w < (pageWidthPt || Number.POSITIVE_INFINITY)) return Math.min(1, slot / w);
  return scale;
}

/** 当前槽宽合法区间（pt）：与服务端 preferences 守卫 SLOT_MIN/MAX 同口径，前后两端锁同一数值。 */
export const SLOT_MIN = 180;
export const SLOT_MAX = 320;
export const SLOT_DEFAULT = 275;
export const SLOT_STEP = 5;

/**
 * 槽宽调节：点一次按步长增减并限幅；明显过小时点「+」自动放大一点（步长已是
 * 自适应：每点 +5pt，直到回到舒适位）。纯函数，给定当前值返回下一步值。
 * @param {number} cur
 * @param {1 | -1} dir
 * @returns {number}
 */
export function stepSlotWidth(cur, dir) {
  const base = typeof cur === 'number' && Number.isFinite(cur) ? cur : SLOT_DEFAULT;
  const next = base + dir * SLOT_STEP;
  return Math.min(SLOT_MAX, Math.max(SLOT_MIN, next));
}

/** 四向页边距（pt）：默认 42、步长 2、范围 20–80，与服务端 preferences 守卫同口径。 */
export const MARGIN_MIN = 20;
export const MARGIN_MAX = 80;
export const MARGIN_DEFAULT = 42;
export const MARGIN_STEP = 2;

/** @param {unknown} v @returns {number} */
export function clampMarginYPt(v) {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(MARGIN_MAX, Math.max(MARGIN_MIN, v))
    : MARGIN_DEFAULT;
}

/**
 * 四向边距的单步调节（纯函数）：任一方向点一次 ±2pt 并限幅。
 * @param {number} cur
 * @param {1 | -1} dir
 * @returns {number}
 */
export function stepMargin(cur, dir) {
  const base = typeof cur === 'number' && Number.isFinite(cur) ? cur : MARGIN_DEFAULT;
  return Math.min(MARGIN_MAX, Math.max(MARGIN_MIN, base + dir * MARGIN_STEP));
}

/**
 * 由四向边距算可用内容尺寸（pt）。左右边距影响双栏槽宽下限（见 scaleContract 的 effective）。
 * @param {{ marginLeftPt: number, marginRightPt: number, marginTopPt: number, marginBottomPt: number }} m
 * @returns {{ contentWidthPt: number, contentHeightPt: number, columnWidthPt: number }}
 */
export function contentBoxPt(m) {
  const contentWidthPt = Math.max(120, 596 - clampMarginYPt(m.marginLeftPt) - clampMarginYPt(m.marginRightPt));
  const contentHeightPt = Math.max(120, 842 - clampMarginYPt(m.marginTopPt) - clampMarginYPt(m.marginBottomPt));
  return {
    contentWidthPt,
    contentHeightPt,
    columnWidthPt: Math.max(80, (contentWidthPt - 16) / 2),
  };
}

/**
 * 有效槽宽（pt）：请求槽宽被左右边距决定的可用栏宽钳制（只缩不放）。
 * 左右边距调大 → 可用栏变窄 → 有效槽宽自动减小，题目整幅等比缩放不溢出。
 * @param {number} requested
 * @param {{ marginLeftPt: number, marginRightPt: number, marginTopPt: number, marginBottomPt: number }} margins
 * @returns {number}
 */
export function effectiveSlotPt(requested, margins) {
  const req = typeof requested === 'number' && Number.isFinite(requested) ? requested : SLOT_DEFAULT;
  return Math.min(req, contentBoxPt(margins).columnWidthPt);
}

/**
 * 页边距调节：点一次按 2pt 增减并限幅。纯函数。
 * @param {number} cur
 * @param {1 | -1} dir
 * @returns {number}
 */
export function stepMarginY(cur, dir) {
  const base = typeof cur === 'number' && Number.isFinite(cur) ? cur : MARGIN_DEFAULT;
  return Math.min(MARGIN_MAX, Math.max(MARGIN_MIN, base + dir * MARGIN_STEP));
}

/** 明显缩小下限：低于此值（<90%）视为异常缩放，调用方须显式标明（2026-12-14）。 */
export const SCALE_FLOOR = 0.9;

/**
 * 双栏版式分栏（用户 2026-12-10 纠正）：所有题从左栏开始往下摆，左栏摆满（约占
 * 总高一半）再进右栏；阅读顺序 = 左栏自上而下 → 右栏自上而下。
 * 左栏题右缘对齐中线、右栏题左缘对齐中线（落地时左右栏内边距各 0.5cm，见 CSS）。
 * 按**累计高度**切分而不是题数：取「累计高度最接近总高一半」的切点——
 * 两题（矮+高）时切在首题后（一左一右），而不是首个过半就全进左栏。
 * 单题永远归左栏；多题时尽量两栏都有（只剩一题超半高时它独占左栏，其余进右栏）。
 * @template T
 * @param {T[]} items 已按组卷序（双栏在前、单栏在后）排好
 * @param {(item: T) => number} heightOf 估算高度（pt；坏值按 0 计）
 * @returns {[T[], T[]]} [左栏, 右栏]
 */
export function splitSheetColumns(items, heightOf) {
  if (!items.length) return [[], []];
  const hs = items.map((x) => {
    const h = heightOf(x);
    return Number.isFinite(h) && h > 0 ? h : 0;
  });
  const total = hs.reduce((a, b) => a + b, 0);
  if (!(total > 0)) {
    const mid = Math.ceil(items.length / 2);
    return [items.slice(0, mid), items.slice(mid)];
  }
  const half = total / 2;
  // 最接近半高的切点：题数≥2 时优先两栏都有（切点限 [1, n-1]），
  // 否则纯按「最接近 half」在 [1..n] 取，可得单栏独大。
  let acc = 0;
  let bestCut = items.length;
  let bestDiff = Number.POSITIVE_INFINITY;
  const lo = items.length >= 2 ? 1 : 1;
  const hi = items.length >= 2 ? items.length - 1 : items.length;
  for (let i = 0; i < items.length; i++) {
    acc += hs[i] ?? 0;
    const cut = i + 1;
    if (cut < lo || cut > hi) continue;
    const diff = Math.abs(acc - half);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestCut = cut;
    }
  }
  // 全部高度为 0（total>0 已排除）或单题：走最接近逻辑（单题 cut=1）
  return [items.slice(0, bestCut), items.slice(bestCut)];
}

/** @returns {PickedState} */
export function defaultState() {
  return { order: [], removed: [], filters: { doc: '', topicId: '', categoryId: '' }, groupBy: 'topic', slotWidthPt: SLOT_DEFAULT, marginTopPt: MARGIN_DEFAULT, marginBottomPt: MARGIN_DEFAULT, marginLeftPt: MARGIN_DEFAULT, marginRightPt: MARGIN_DEFAULT };
}

/**
 * @param {PickedState} state
 * @returns {string}
 */
export function serializeState(state) {
  return JSON.stringify(state);
}

/**
 * localStorage 形状复原：坏 JSON / 旧形状 / 脏字段一律回缺省对应分量（不抛错整页）。
 * @param {string | null | undefined} raw
 * @returns {PickedState}
 */
export function parseState(raw) {
  const dflt = defaultState();
  if (!raw) return dflt;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return dflt;
  }
  if (!isRec(parsed)) return dflt;
  const strArr = (/** @type {unknown} */ v) =>
    Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  /** @type {Filters} */
  const filters = { doc: '', topicId: '', categoryId: '' };
  if (isRec(parsed.filters)) {
    filters.doc = str(parsed.filters.doc);
    filters.topicId = str(parsed.filters.topicId);
    filters.categoryId = str(parsed.filters.categoryId);
  }
  return {
    order: strArr(parsed.order),
    removed: strArr(parsed.removed),
    filters,
    groupBy: parsed.groupBy === 'doc' ? 'doc' : 'topic',
    slotWidthPt: typeof parsed.slotWidthPt === 'number' && Number.isFinite(parsed.slotWidthPt)
      ? Math.min(320, Math.max(180, parsed.slotWidthPt))
      : SLOT_DEFAULT,
    // 旧存档只有 marginYPt（上下统一）：迁移为上下同值，左右取默认，保证不丢用户既有调节
    marginTopPt: clampMarginYPt(typeof parsed.marginTopPt === 'number' ? parsed.marginTopPt : parsed.marginYPt),
    marginBottomPt: clampMarginYPt(typeof parsed.marginBottomPt === 'number' ? parsed.marginBottomPt : parsed.marginYPt),
    marginLeftPt: clampMarginYPt(parsed.marginLeftPt),
    marginRightPt: clampMarginYPt(parsed.marginRightPt),
  };
}
