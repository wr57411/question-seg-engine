// @ts-check
/**
 * picked/picked-store.js — 组卷预览的**纯逻辑**（无 DOM，可被 tsc 检查）。
 *
 * 数据只消费 `data/out/topics/index.json`（`npm run topic:export` 的产物）
 * 与 `stages.json` 的页内归属（`pages[].questions[].blocks` 页内下标）。
 * 解耦红线：本文件不 import 任何模块（更不碰 src/、stages/、final/，
 * 机械门 tests/picked-layout-parity.test.ts 锁）。
 *
 * B-103（2026-12-14）新口径：**不再把题抽成子集页重渲染**——子集页改变了渲染器的
 * 整页统计输入（页基准字号/选项中位数/needsRight 内宽，78% 的块字号与成品页不等，
 * 见 docs/issues/B-103 §2-1），改为**成品页整页渲染的母版上裁窗、整体等比缩放**。
 * 本文件提供该口径的纯逻辑：paneWidthOf（纸宽与成品页同式）、bandsOf（续排题拆段）、
 * fitScale（单一倍数只缩不放）、needsWide（跨栏决策）、stripQuestionNumber（剥行首题号）。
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
 *   answerKey: string;
 *   answerText: string;
 *   answerImages: { doc: string; path: string; bbox?: number[] }[];
 * }} PoolItem
 */
/** @typedef {{ items: PoolItem[]; topics: TopicRef[]; docs: string[] }} Pool */
/** @typedef {{ doc: string; topicId: string; categoryId: string }} Filters */
/** @typedef {{ order: string[]; removed: string[]; filters: Filters; groupBy: "topic" | "doc"; slotWidthPt: number; marginTopPt: number; marginBottomPt: number; marginLeftPt: number; marginRightPt: number; showAnswers: boolean }} PickedState */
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
        // 答案字段（B-105）：导出不连答案时为空 → 无答案题禁止加入组卷（见 hasAnswerOfItem）。
        answerKey: str(it.answerKey),
        answerText: str(it.answerText),
        answerImages: Array.isArray(it.answerImages)
          ? it.answerImages.filter((x) => isRec(x) && str(x.path)).map((x) => ({ doc: str(x.doc), path: str(x.path), bbox: Array.isArray(x.bbox) ? x.bbox.filter((/** @type {unknown} */ n) => typeof n === 'number') : undefined }))
          : [],
      });
    }
  }
  topics.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  return { items: [...byId.values()], topics, docs: [...docSet].sort((a, b) => a.localeCompare(b, 'zh')) };
}

/**
 * 题池条目有没有答案（B-105，2026-12-15 用户定案）：口径与成品页 hasAnswerFor /
 * 导出缺答案判定三字段一致（answerKey || answerText || answerImages.length）。
 * 无答案的题**不能加入组卷**（组卷页池行禁用 + render 排除）。
 * @param {{ answerKey?: unknown, answerText?: unknown, answerImages?: unknown } | null | undefined} item
 * @returns {boolean}
 */
export function hasAnswerOfItem(item) {
  if (!item) return false;
  const imgs = item.answerImages;
  return !!(
    (typeof item.answerKey === 'string' && item.answerKey) ||
    (typeof item.answerText === 'string' && item.answerText) ||
    (Array.isArray(imgs) && imgs.length > 0)
  );
}

/**
 * 答案區高度估算（pt，B-105 打印帶答案）：供片段分頁估高（避免答案溢出欄底被裁）。
 * 口徑：正文字號 10.5pt、行高 1.4（與 paper-flow bodyPt 同源）；每段按換行分段估行數，
 * 每行字數 = 欄寬 / 10.5（全角按 1 字、西文/公式粗略同按 1 字——答案多為中文解析，
 * 誤差在 ±1 行內由 DOM 實測複核兜底）。無答案 → 0。壞輸入（欄寬≤0）按 246pt 默認欄寬。
 * @param {{ answerKey?: unknown, answerText?: unknown, answerImages?: unknown } | null | undefined} item
 * @param {number} columnWidthPt 欄可用寬（pt）
 * @returns {number}
 */
export function estimateAnswerHeightPt(item, columnWidthPt) {
  if (!item || !hasAnswerOfItem(item)) return 0;
  const colW = typeof columnWidthPt === 'number' && Number.isFinite(columnWidthPt) && columnWidthPt > 0 ? columnWidthPt : 246;
  const perLine = Math.max(8, Math.floor(colW / 10.5));
  const text = typeof item.answerText === 'string' ? item.answerText : '';
  let lines = 0;
  if (text.trim()) {
    for (const seg of text.split('\n')) {
      const n = [...seg].length;
      lines += Math.max(1, Math.ceil(n / perLine));
    }
  } else if (typeof item.answerKey === 'string' && item.answerKey) {
    lines = 1;
  }
  let imgH = 0;
  const imgs = Array.isArray(item.answerImages) ? item.answerImages : [];
  for (const im of imgs) {
    const bb = isRec(im) && Array.isArray(im.bbox) && im.bbox.length >= 4 ? im.bbox : null;
    const bw = bb ? Number(bb[2]) - Number(bb[0]) : NaN;
    const bh = bb ? Number(bb[3]) - Number(bb[1]) : NaN;
    imgH += Number.isFinite(bw) && bw > 0 && Number.isFinite(bh) && bh > 0
      ? Math.min(colW * (bh / bw), 220) + 6
      : 60;
  }
  // 6pt 上間距 + 行高 14.7pt/行 + 圖高；純字母答案無文本時至少 1 行
  return 6 + Math.max(1, lines) * 14.7 + imgH;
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
 * ══ B-103 成品页对齐口径（2026-12-14）══
 * 旧的「跨书缩放契约」（SLOT_WIDTH_PT / RIGHT_INSET_PT / scaleContract /
 * effectiveScaleForWindow）已删：那是「抽子集页重渲染 + 双重缩放」的旧架构，
 * 是排版不一致的根因（docs/issues/B-103 §2）。新架构下槽宽不再是缩放参数——
 * 组卷页直接在成品页整页母版上裁窗，倍数只有 fitScale 一个；SLOT_MIN/MAX/STEP
 * 保留，仅作为用户排布密度的偏好输入（见 parseState / stepSlotWidth）。
 */

/** 明显缩小下限：低于此值（<90%）视为异常缩放，调用方须显式标明（2026-12-14 用户补正）。 */
export const SCALE_FLOOR = 0.9;

/**
 * 成品页纸面宽度口径（px，B-103 2026-12-14）：组卷页不再自定 760px 固定基准，
 * 与 final/final.js 的 paperWidth() 同式 max(320, min(760, innerWidth−110))。
 * 为什么必须同式：旧口径字号基准固定按 760px 画布算，成品页画布随窗口变——
 * 窗口越窄，组卷页相对越「放大」（B-103 §2 末）。防漂移：tests/picked-store.test.ts
 * 读 final/final.js 源码锁这三个数字。
 */
export const PANE_W = Object.freeze({ min: 320, max: 760, viewportPad: 110 });

/**
 * @param {number} innerWidth 浏览器视口宽（px）
 * @returns {number} 纸面宽；坏值（非有限数）按「宽屏」处理 ⇒ PANE_W.max
 */
export function paneWidthOf(innerWidth) {
  if (typeof innerWidth !== 'number' || !Number.isFinite(innerWidth)) return PANE_W.max;
  return Math.max(PANE_W.min, Math.min(PANE_W.max, innerWidth - PANE_W.viewportPad));
}

/**
 * 真宽块判定余量（pt）：单块左右两侧各越过栏中线超过该值才算「横跨两栏」。
 * 为什么留余量：贴近中线的块（图注、栏间残留）不算跨栏，避免把窄题误判成整页宽
 * （B-103 §3：真宽块只占片段 4%，误判会把 96% 的窄题塞进整行）。
 */
export const WIDE_CROSS_PT = 12;

/**
 * 把一道题在一页内的块拆成依序的「片段」，每段将来裁一个窗口、整体等比缩放进栏
 * （B-103 2026-12-14）。为什么拆：全库 47 册统计里「块分居两侧」的 1246 例中
 * 1129 例是续排题（左栏底→右栏顶、无单块横跨中线），拆成两段后各段都是普通窄题
 * （宽中位 253pt）；不拆就会被当整页宽片段压到约四成。而真宽块（横跨中线的单块）
 * 与图文交错（左右切换≥2）拆了会把视觉整体切成碎片 ⇒ 一段不拆，是否跨栏之后由
 * 窗口宽决定（needsWide），不在这里判。
 * @param {unknown} page 快照页（只读 width/columns/blocks[].bbox）
 * @param {number[]} blocks 该题在本页的块下标（页内下标，按引擎题序）
 * @returns {number[][]} 段数组（每段是块下标数组，保持相对顺序）；输入为空 ⇒ []
 */
export function bandsOf(page, blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return [];
  const info = columnInfoOf(page);
  if (info.kind !== 'double') return [blocks.slice()]; // 规则 1：单栏页不拆
  const pageBlocks = isRec(page) && Array.isArray(page.blocks) ? page.blocks : [];
  const mid = info.midPt;
  /** @type {("L" | "R" | null)[]} */
  const sides = [];
  let hasWide = false;
  for (const bi of blocks) {
    const b = typeof bi === 'number' && Number.isInteger(bi) && bi >= 0 && bi < pageBlocks.length
      ? pageBlocks[bi]
      : undefined;
    const bbox = isRec(b) && Array.isArray(b.bbox) && b.bbox.length >= 4 ? b.bbox : null;
    const x0 = bbox ? bbox[0] : undefined;
    const x1 = bbox ? bbox[2] : undefined;
    if (typeof x0 !== 'number' || !Number.isFinite(x0) || typeof x1 !== 'number' || !Number.isFinite(x1)) {
      sides.push(null); // 规则 7：无 bbox 的块侧别未知，收进第一段，不参与判宽
      continue;
    }
    if (x0 < mid - WIDE_CROSS_PT && x1 > mid + WIDE_CROSS_PT) hasWide = true; // 规则 2：真宽块
    sides.push((x0 + x1) / 2 < mid ? 'L' : 'R');
  }
  if (hasWide) return [blocks.slice()]; // 规则 3：有真宽块不拆
  const compact = sides.filter((s) => s !== null);
  if (!compact.length) return [blocks.slice()]; // 全无 bbox：无处判侧，一段保全
  let switches = 0;
  for (let i = 1; i < compact.length; i++) if (compact[i] !== compact[i - 1]) switches++;
  if (switches !== 1) return [blocks.slice()]; // 规则 4（全同侧）与规则 5（交错≥2）都不拆
  const first = compact[0];
  /** @type {number[]} */
  const bandA = [];
  /** @type {number[]} */
  const bandB = [];
  blocks.forEach((bi, i) => {
    const s = sides[i];
    (s === null || s === first ? bandA : bandB).push(bi); // 规则 7：无 bbox 并入第一段
  });
  return [bandA, bandB]; // 规则 6：续排拆两段，含 blocks[0] 的段在前
}

/**
 * 单一缩放倍数：只缩不放（B-103 V2「单一倍数」口径，2026-12-14）。
 * 为什么只缩一次：旧双口径（窗口比 × 契约倍数）把字压到成品页约四成（B-103 §2）；
 * 新口径母版裁窗后整体等比缩放，k 同时作用于画布与字号：
 * k = min(1, availW/winW, availH/winH)。
 * 不可用维度（缺省/≤0/非有限）不约束；坏输入 ⇒ 1；返回值恒在 (0,1]。
 * @param {number} availW 可用宽（与窗口同单位）
 * @param {number} winW 窗口内容宽
 * @param {number} availH 可用高
 * @param {number} winH 窗口内容高
 * @returns {number}
 */
export function fitScale(availW, winW, availH, winH) {
  /** @param {number} a @param {number} w */
  const ratio = (a, w) =>
    typeof a === 'number' && Number.isFinite(a) && a > 0 && typeof w === 'number' && Number.isFinite(w) && w > 0
      ? a / w
      : 1; // 不可用维度不约束（按 1 计入 min，不产生缩小）
  return Math.min(1, ratio(availW, winW), ratio(availH, winH));
}

/**
 * 跨栏决策（B-103 2026-12-14）：单栏里要缩到 SCALE_FLOOR 以下才放得下、而跨栏
 * 能拿到更大倍数 ⇒ 该片段走整行（跨栏）。坏值 ⇒ false（按单栏缩放兜底，不猜）。
 * @param {number} kNarrow 单栏可得的倍数（fitScale 结果）
 * @param {number} kWide 跨栏可得的倍数
 * @returns {boolean}
 */
export function needsWide(kNarrow, kWide) {
  return (
    typeof kNarrow === 'number' && Number.isFinite(kNarrow) &&
    typeof kWide === 'number' && Number.isFinite(kWide) &&
    kNarrow < SCALE_FLOOR && kWide > kNarrow
  );
}

/**
 * 剥题干行首的「本题原题号」（B-103 V4：内容齐全但题号有意剥离——组卷页已有独立
 * 题号牌，行首再带一遍「17.」会双重标号）。仅当 text 以 number +（`.` `．` `、`
 * 之一）开头且标点后不是数字时剥掉（`1.2 m/s` 这类小数不是题号）。
 * number 按字面匹配（正则转义）；number 为空 ⇒ 不剥。返回 { text, stripped }。
 * @param {unknown} text 题干文本
 * @param {unknown} number 本题原题号（快照 number 字段）
 * @returns {{ text: string, stripped: boolean }}
 */
export function stripQuestionNumber(text, number) {
  const src = typeof text === 'string' ? text : '';
  const num = typeof number === 'string' ? number : '';
  if (!src || !num) return { text: src, stripped: false };
  const esc = num.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^${esc}[.．、](?!\\d)`).exec(src);
  if (!m || !m[0]) return { text: src, stripped: false };
  return { text: src.slice(m[0].length).replace(/^\s+/, ''), stripped: true };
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
 * 由四向边距算可用内容尺寸（pt）。内容高与 paper-flow 的页高兜底同式（842−2×42）；
 * 内容宽/栏宽供 DOM 层估算可用窗口宽（新口径下不再钳制槽宽，槽宽只是排布偏好）。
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
 * 页边距调节：点一次按 2pt 增减并限幅。纯函数。
 * @param {number} cur
 * @param {1 | -1} dir
 * @returns {number}
 */
export function stepMarginY(cur, dir) {
  const base = typeof cur === 'number' && Number.isFinite(cur) ? cur : MARGIN_DEFAULT;
  return Math.min(MARGIN_MAX, Math.max(MARGIN_MIN, base + dir * MARGIN_STEP));
}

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
  return { order: [], removed: [], filters: { doc: '', topicId: '', categoryId: '' }, groupBy: 'topic', slotWidthPt: SLOT_DEFAULT, marginTopPt: MARGIN_DEFAULT, marginBottomPt: MARGIN_DEFAULT, marginLeftPt: MARGIN_DEFAULT, marginRightPt: MARGIN_DEFAULT, showAnswers: false };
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
    // B-105 grill 定案：组卷页答案开关默认关（只有严格 true 才开）
    showAnswers: parsed.showAnswers === true,
  };
}
