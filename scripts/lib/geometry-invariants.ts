// scripts/lib/geometry-invariants.ts —— 展示层「显示几何不变量」检查器（纯函数，无 DOM / 无浏览器）。
//
// 定位：防止「展示层某个变换改了位置、下游另一个消费者还按原坐标算」这类**未知回归**
// （典型：2026-12-17 fb-20261217T051638-6kcr —— 选项列布局把 4 个选项从竖排搬到同行，
// 整页顺延仍按原 bbox 判「下方重叠」→ 把同行 B/C/D 逐级推下、D 压住下一题）。
// 不变量不依赖具体案例：任何「重排 / 顺延 / 布局」改动只要破坏了下列布局性质，
// 真实浏览器几何审计（scripts/audit-geometry.ts）就会红。
//
// 输入是「数据坐标（stages.json：原 bbox / 组声明）+ 真实浏览器渲染后的显示框（DOM rect → pt）」。
// 说明：这里全是**性质**断言（同行/下移最低限制/顺序单调/无新重叠/未改宽不得横移），
// 不复算 layoutOptionGroup 的具体槽位公式 —— 期望值来自「原书几何即期望」的独立口径，
// 因此不会出现「检查跟着实现一起错」的循环论证。
//
// 判据阈值（TOL 1.5pt / OVERLAP_MIN 0.5）取自本轮实测：正常页位置残差中位数 0.7pt、
// p90 大偏移只来自合法重排源（options/绕排/统一字号/让位）；未知位移通常 >4pt。

/** 位置比较容差（pt）。DOM 百分比换算 + 像素取整的噪声在本环境实测 ≤1pt。 */
export const GEOM_TOL_PT = 1.5;
/** 两块显示框「重叠」的最小比例（相对较窄/较矮者）。 */
export const GEOM_OVERLAP_MIN = 0.5;
/** 「未改宽」判据：显示宽与原 bbox 宽差 ≤ 此值时，才要求左缘不得横移。 */
export const GEOM_SAME_WIDTH_TOL = 1.0;
/** 原同物理行聚类容差（pt）：同物理行内 bbox top 差实测 ≤3.9pt，行间距 ≥~11pt。 */
export const GEOM_ROW_TOL_PT = 4.0;
/** 图片块显示框长宽比 vs 图片自然长宽比 的最大相对偏差（fb #34：偏差大 ⇒ contain 内嵌留白、图显小）。 */
export const IMAGE_ASPECT_TOL = 0.02;

export interface GeomBlockInput {
  i: number;
  kind?: string | undefined;
  bbox: number[];
  text?: string | undefined;
}

export interface GeomOptionGroupDecl {
  start: number;
  decision?: string | undefined;
}

/** 单页检查输入：原数据几何 + 渲染后显示框（pt，同 stages.json 坐标系）。 */
export interface GeomPageInput {
  doc: string;
  pageNo: number;
  width: number;
  height: number;
  columns?: number | undefined;
  /** 按卷规则「题目标注小图标排版」启用（小徽标图会被移到题行最左、垂直居中，合法） */
  markerIconRule?: boolean | undefined;
  blocks: GeomBlockInput[];
  optionGroups?: GeomOptionGroupDecl[] | undefined;
  /** 块 i → 显示框 [x0,y0,x1,y1]（pt）；缺项 = 该块未渲染（被覆盖/去重合并/开关隐藏等，合法）。 */
  rendered: Map<number, number[]>;
  /** 图片块 i → 图片自然长宽比（naturalWidth/naturalHeight）；缺项 = 无数据（非图片/未加载），跳过 image-aspect 判 */
  imageAspect?: Map<number, number> | undefined;
  /** 文本块 i → 渲染后文字**墨迹**框 [x0,y0,x1,y1]（pt，Range 实测，比 bbox 显示框更贴真实文字右缘）；缺项跳过 */
  textInk?: Map<number, number[]> | undefined;
}

export interface GeometryViolation {
  rule: string;
  doc: string;
  page: number;
  i?: number;
  j?: number;
  detail: string;
}

/** 规则清单（报告分桶 / 基线键 / 文档引用以此为准）。 */
export const GEOMETRY_RULES = [
  "option-rows",
  "option-missing",
  "no-upward-shift",
  "x-shift-without-resize",
  "order-monotonic",
  "new-overlap",
  "wrap-growth",
  "page-overflow",
  "image-aspect",
  "column-gutter",
] as const;

const fx = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

function overlapMetrics(a: number[], b: number[]): { ratioW: number; ratioH: number } {
  const ox = Math.min(a[2] ?? 0, b[2] ?? 0) - Math.max(a[0] ?? 0, b[0] ?? 0);
  const oy = Math.min(a[3] ?? 0, b[3] ?? 0) - Math.max(a[1] ?? 0, b[1] ?? 0);
  if (ox <= 0 || oy <= 0) return { ratioW: 0, ratioH: 0 };
  const minW = Math.min((a[2] ?? 0) - (a[0] ?? 0), (b[2] ?? 0) - (b[0] ?? 0));
  const minH = Math.min((a[3] ?? 0) - (a[1] ?? 0), (b[3] ?? 0) - (b[1] ?? 0));
  if (!(minW > 0) || !(minH > 0)) return { ratioW: 0, ratioH: 0 };
  return { ratioW: ox / minW, ratioH: oy / minH };
}

/**
 * 检查单页显示几何。纯函数、确定性、无 IO。
 * @param page
 * @returns 违规列表（空 = 通过）
 */
export function checkPageGeometry(page: GeomPageInput): GeometryViolation[] {
  const out: GeometryViolation[] = [];
  /** @param {string} rule @param {string} detail @param {number | undefined} [i] @param {number | undefined} [j] */
  const add = (rule: string, detail: string, i?: number, j?: number): void => {
    out.push({
      rule,
      doc: page.doc,
      page: page.pageNo,
      ...(i !== undefined ? { i } : {}),
      ...(j !== undefined ? { j } : {}),
      detail,
    });
  };
  const blocks = (page.blocks ?? []).filter((b) => Array.isArray(b.bbox) && b.bbox.length >= 4);
  const byI = new Map<number, GeomBlockInput>();
  for (const b of blocks) byI.set(b.i, b);

  // ── 有效选项组声明（4 个成员块都存在才算一组；缺成员的组单独按 option-missing 报） ──
  const groups: Array<{ start: number; decision: "cols2" | "cols4" }> = [];
  const optSet = new Set<number>();
  for (const g of page.optionGroups ?? []) {
    if (typeof g.start !== "number" || !Number.isInteger(g.start)) continue;
    const idx = [0, 1, 2, 3].map((k) => g.start + k);
    if (g.decision !== "cols2" && g.decision !== "cols4") continue;
    if (!idx.every((i) => byI.has(i))) continue;
    groups.push({ start: g.start, decision: g.decision });
    for (const i of idx) optSet.add(i);
  }

  // ── I1 option-rows：选项组必须按声明的列数成行/成列还原 ──
  for (const g of groups) {
    const idx = [0, 1, 2, 3].map((k) => g.start + k);
    const rs = idx.map((i) => page.rendered.get(i));
    if (rs.some((r) => !r)) {
      const miss = idx.filter((i) => !page.rendered.get(i));
      add("option-missing", `选项组（${g.decision}）有成员未渲染：i=${miss.join(",")}`, g.start);
      continue;
    }
    const r = rs as number[][];
    const top = (k: number): number => r[k]?.[1] ?? 0;
    const left = (k: number): number => r[k]?.[0] ?? 0;
    if (g.decision === "cols4") {
      const tops = [0, 1, 2, 3].map(top);
      const span = Math.max(...tops) - Math.min(...tops);
      if (span > GEOM_TOL_PT) {
        add("option-rows", `cols4 四选项未成一行：tops=${tops.map((t) => fx(t)).join("/")}（span ${fx(span)}pt）`, g.start);
      }
      for (let k = 0; k < 3; k++) {
        if (left(k + 1) <= left(k)) {
          add("option-rows", `cols4 选项 x 非递增：x[${k}]=${fx(left(k))} → x[${k + 1}]=${fx(left(k + 1))}`, idx[k + 1] ?? g.start);
          break;
        }
        const prev = r[k] ?? [];
        const cur = r[k + 1] ?? [];
        if ((prev[2] ?? 0) > (cur[0] ?? 0) + GEOM_TOL_PT) {
          add("option-rows", `cols4 选项水平重叠：i${idx[k]} 右缘 ${fx(prev[2] ?? 0)} > i${idx[k + 1]} 左缘 ${fx(cur[0] ?? 0)}`, idx[k + 1] ?? g.start);
          break;
        }
      }
    } else {
      if (Math.abs(top(0) - top(1)) > GEOM_TOL_PT) {
        add("option-rows", `cols2 A/B 未同一行：A.top=${fx(top(0))} B.top=${fx(top(1))}`, idx[0] ?? g.start);
      }
      if (Math.abs(top(2) - top(3)) > GEOM_TOL_PT) {
        add("option-rows", `cols2 C/D 未同一行：C.top=${fx(top(2))} D.top=${fx(top(3))}`, idx[2] ?? g.start);
      }
      if (Math.abs(left(0) - left(2)) > GEOM_TOL_PT) {
        add("option-rows", `cols2 A/C 未同一列：A.left=${fx(left(0))} C.left=${fx(left(2))}`, idx[2] ?? g.start);
      }
      if (Math.abs(left(1) - left(3)) > GEOM_TOL_PT) {
        add("option-rows", `cols2 B/D 未同一列：B.left=${fx(left(1))} D.left=${fx(left(3))}`, idx[3] ?? g.start);
      }
      const row2Min = Math.min(top(2), top(3));
      const row1Max = Math.max(top(0), top(1));
      if (row2Min < row1Max - GEOM_TOL_PT) {
        add("option-rows", `cols2 第二行（C/D）跑到第一行（A/B）上方：${fx(row2Min)} < ${fx(row1Max)}`, idx[2] ?? g.start);
      }
    }
  }

  // ── 非选项组成员的普通块：绝对位移性质 ──
  /** @type {Array<{ b: GeomBlockInput, r: number[] }>} */
  const plain: Array<{ b: GeomBlockInput; r: number[] }> = [];
  for (const b of blocks) {
    if (optSet.has(b.i)) continue;
    const r = page.rendered.get(b.i);
    if (!r) continue;
    plain.push({ b, r });
    const x0 = b.bbox[0] ?? 0;
    const y0 = b.bbox[1] ?? 0;
    const x1 = b.bbox[2] ?? 0;
    // 题目标注小图标：按卷规则启用时，小图（≤30×22pt，同 findMarkerIcons）被垂直居中到题行左侧
    const isMarkerIcon =
      page.markerIconRule === true &&
      b.kind === "image" &&
      (b.bbox[2] ?? 0) - (b.bbox[0] ?? 0) <= 30 &&
      (b.bbox[3] ?? 0) - (b.bbox[1] ?? 0) <= 22;
    // I2 no-upward-shift：任何非选项块不得向上漂移（合法机制只有向下顺延/归位到行首）
    if (!isMarkerIcon && (r[1] ?? 0) < y0 - GEOM_TOL_PT) {
      add("no-upward-shift", `显示 top ${fx(r[1] ?? 0)} 比原 bbox top ${fx(y0)} 上移 ${fx(y0 - (r[1] ?? 0))}pt`, b.i);
    }
    // I3 x-shift-without-resize：文本块宽度没变（±1pt）却横移 >TOL ⇒ 未声明的横向重排。
    // 只对 text：图片可被绕排 reflowAroundImages 缩图/左移让位（图宽常不变），属合法让位。
    const dw = Math.abs(((r[2] ?? 0) - (r[0] ?? 0)) - (x1 - x0));
    if ((b.kind ?? "text") === "text" && dw <= GEOM_SAME_WIDTH_TOL && Math.abs((r[0] ?? 0) - x0) > GEOM_TOL_PT) {
      add("x-shift-without-resize", `宽未变（Δw ${fx(dw)}pt）却横移 ${fx((r[0] ?? 0) - x0)}pt（原 x0 ${fx(x0)} → ${fx(r[0] ?? 0)}）`, b.i);
    }
    // I6 wrap-growth：单行原块（bbox 高 ≤ 22pt）渲染后高度 >1.55× 原高（折成多行）且宽度未被收窄。
    // 合法换行只有「图旁/跨栏收窄后撑高」（显示宽 < 原宽 92%，见 reflowAroundImages 的 autoHeight）
    // 或显式选项列布局（optSet 已在上面跳过）。反例：2026-12-17 p16 q4 D 选项在字号统一后被
    // KaTeX 公式略宽 1% 触发折行 → 同栏后续块阶梯下移 → q6 被页底裁掉（反馈 #30）。
    const origW = x1 - x0;
    const origH = y0 === undefined ? 0 : (b.bbox[3] ?? 0) - (b.bbox[1] ?? 0);
    const dispW = (r[2] ?? 0) - (r[0] ?? 0);
    const dispH = (r[3] ?? 0) - (r[1] ?? 0);
    if (
      (b.kind ?? "text") === "text" &&
      origH > 0 &&
      origH <= 22 &&
      dispH > Math.max(origH * 1.55, origH + 5) &&
      dispW >= origW * 0.92
    ) {
      add("wrap-growth", `单行块折成多行：高 ${fx(origH)} → ${fx(dispH)}pt（原宽 ${fx(origW)}，显示宽 ${fx(dispW)} 未收窄）`, b.i);
    }
    // I8 image-aspect（fb #34，2026-12-21）：图片块显示框长宽比必须与图片自然长宽比一致（±2%）。
    // 展示层 img 是 width/height:100% + object-fit:contain —— 框比图「瘦/胖」时整图被缩进框内、四周留白（图显小）。
    // 反例：2026 p68 q1「图让位」只移左缘（102×81.5 → 42×81.5pt），框比 0.52 vs 图自然比 1.26。
    if (b.kind === "image" && page.imageAspect && dispW > 0 && dispH > 0) {
      const nat = page.imageAspect.get(b.i) ?? 0;
      if (nat > 0) {
        const boxAspect = dispW / dispH;
        const dev = Math.abs(boxAspect / nat - 1);
        if (dev > IMAGE_ASPECT_TOL) {
          add(
            "image-aspect",
            `图片框 ${fx(dispW)}×${fx(dispH)}pt 长宽比 ${fx(boxAspect)} 与图自然比 ${fx(nat)} 偏差 ${fx(dev * 100)}%（contain 内嵌留白/图变小）`,
            b.i,
          );
        }
      }
    }
  }

  // ── 分栏（原数据 columns>=2 时按原 bbox 中心分左右；否则整页一栏） ──
  const twoCol = (page.columns ?? 1) >= 2;
  const cols: [typeof plain, typeof plain] = [[], []];
  for (const item of plain) {
    const cx = ((item.b.bbox[0] ?? 0) + (item.b.bbox[2] ?? 0)) / 2;
    cols[twoCol && cx >= page.width / 2 ? 1 : 0].push(item);
  }

  for (const g of cols) {
    if (!g.length) continue;
    // I4 order-monotonic：同栏**不同原始行**之间，显示 top 不得整体回退。
    // 原始同一行的兄弟块（如行内空格块/图/公式与文字）可能因绕排/顺延各自微移，组内不比较；
    // 行按原 top 容差 4pt 聚类（实测同物理行内 bbox top 差 ≤3.9pt，行间距 ≥~11pt）。
    const sorted = [...g].sort(
      (a, b) => (a.b.bbox[1] ?? 0) - (b.b.bbox[1] ?? 0) || (a.b.bbox[0] ?? 0) - (b.b.bbox[0] ?? 0),
    );
    /** @type {Array<{ anchorY: number, items: typeof sorted, minDisp: number, minI: number | undefined }>} */
    const rows = [];
    for (const it of sorted) {
      const oy = it.b.bbox[1] ?? 0;
      const lastRow = rows[rows.length - 1];
      const t = it.r[1] ?? 0;
      if (lastRow && oy - lastRow.anchorY <= GEOM_ROW_TOL_PT) {
        lastRow.items.push(it);
        if (t < lastRow.minDisp) {
          lastRow.minDisp = t;
          lastRow.minI = it.b.i;
        }
      } else {
        rows.push({ anchorY: oy, items: [it], minDisp: t, minI: it.b.i });
      }
    }
    let maxPrevDisp = -Infinity;
    let maxPrevI: number | undefined;
    for (const row of rows) {
      if (row.minDisp < maxPrevDisp - GEOM_TOL_PT) {
        add(
          "order-monotonic",
          `整行显示 top ${fx(row.minDisp)} 回退到上一原始行块 ${fx(maxPrevDisp)} 之上（跨度 ${fx(maxPrevDisp - row.minDisp)}pt）`,
          row.minI,
          maxPrevI,
        );
      }
      for (const it of row.items) {
        const t = it.r[1] ?? 0;
        if (t > maxPrevDisp) {
          maxPrevDisp = t;
          maxPrevI = it.b.i;
        }
      }
    }
    // I5 new-overlap：原 bbox 不重叠/不严重重叠的两块，渲染后显示框大面积重叠
    for (let a = 0; a < g.length; a++) {
      const A = g[a];
      if (!A) continue;
      for (let b = a + 1; b < g.length; b++) {
        const B = g[b];
        if (!B) continue;
        const disp = overlapMetrics(A.r, B.r);
        if (!(disp.ratioW > GEOM_OVERLAP_MIN && disp.ratioH > GEOM_OVERLAP_MIN)) continue;
        const orig = overlapMetrics(A.b.bbox, B.b.bbox);
        // 原本就基本重叠（含边界 0.5 附近，实测 49.9%×100% 这类同排填空块）不算「新」重叠
        if (orig.ratioW > 0.4 && orig.ratioH > 0.4) continue;
        add(
          "new-overlap",
          `显示框重叠 ${fx(disp.ratioW * 100)}%×${fx(disp.ratioH * 100)}%（原 bbox ${fx(orig.ratioW * 100)}%×${fx(orig.ratioH * 100)}%）`,
          A.b.i,
          B.b.i,
        );
      }
    }
  }
  // I9 column-gutter（栏边界红线，成品页保真 #7/#3，2026-12-21）：双栏页左栏文字**墨迹**右缘不得越过右栏左缘。
  // 原卷两栏间有空白栏沟；成品页字号被宽度模型放大 / 溢出时文字越过栏沟压住右栏（60 页样本 17 页栏沟消失）。
  // 口径：右栏左缘 R = 右栏块原 bbox 的最小 x0；左栏块（bbox 中心 < 页宽/2）渲染文字墨迹右缘 > R + 1pt ⇒ 违规。
  // 用 Range 实测墨迹（不是 bbox 显示框）：bbox 宽可能合法未越界而文字溢出（.txt 无裁切）。
  if ((page.columns ?? 1) >= 2 && page.textInk && page.textInk.size) {
    const mid = page.width / 2;
    const LOOSE = 2; // 容差：栏线/亚像素取整
    let leftMax = 0;
    let rightMin = Infinity;
    for (const b of blocks) {
      const x0 = b.bbox[0] ?? 0;
      const x1 = b.bbox[2] ?? 0;
      const cx = (x0 + x1) / 2;
      // 只统计「完全落在本栏」的块：跨栏通栏块（bbox 越过中线）两边都不算，避免把整页宽块当右栏
      if (cx < mid && x1 <= mid + LOOSE) leftMax = Math.max(leftMax, x1);
      else if (cx >= mid && x0 >= mid - 6) rightMin = Math.min(rightMin, x0);
    }
    if (leftMax > 0 && Number.isFinite(rightMin) && rightMin - leftMax >= 4) {
      for (const b of blocks) {
        if ((b.kind ?? "text") !== "text") continue;
        const ink = page.textInk.get(b.i);
        if (!ink) continue;
        const r = page.rendered.get(b.i);
        // 左栏且渲染显示框也留在左半（排除通栏/跨栏长选项等有意跨栏块）
        if (!r || (r[2] ?? 0) > mid + LOOSE) continue;
        const cx = ((b.bbox[0] ?? 0) + (b.bbox[2] ?? 0)) / 2;
        if (cx >= mid) continue;
        if ((ink[2] ?? 0) > rightMin + LOOSE) {
          add(
            "column-gutter",
            `左栏文字墨迹右缘 ${fx(ink[2] ?? 0)} 越过右栏左缘 ${fx(rightMin)}（压栏 ${fx((ink[2] ?? 0) - rightMin)}pt）`,
            b.i,
          );
        }
      }
    }
  }

  // I7 page-overflow：任何块的显示框不得越出页面底边/右边（页底裁切=内容丢失，G1）。
  // 允许 1.5pt 容差；页眉/页脚等贴边块仍按真实显示框判。文本下移顺延把块推出页底即违规。
  for (const b of blocks) {
    const r = page.rendered.get(b.i);
    if (!r) continue;
    if ((r[3] ?? 0) > page.height + GEOM_TOL_PT) {
      add("page-overflow", `显示块越出页底：bottom ${fx(r[3] ?? 0)} > 页高 ${fx(page.height)}（超出 ${fx((r[3] ?? 0) - page.height)}pt）`, b.i);
    }
    if ((r[2] ?? 0) > page.width + GEOM_TOL_PT) {
      add("page-overflow", `显示块越出页右：right ${fx(r[2] ?? 0)} > 页宽 ${fx(page.width)}（超出 ${fx((r[2] ?? 0) - page.width)}pt）`, b.i);
    }
  }

  return out;
}

/** 违规的稳定身份键（用于基线对比；不含细节数值）。 */
export function violationKey(v: GeometryViolation): string {
  return `${v.rule}|p${v.page}|i${v.i ?? "-"}|j${v.j ?? "-"}`;
}
