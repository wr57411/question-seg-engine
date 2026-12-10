/**
 * option-columns.d.ts —— 「选项组被压成一列」的识别与列布局还原的类型声明（实现见同目录 .js）。
 * 供 TS 测试与 reconstruct.js 消费；红线：本目录不 import 引擎代码。
 */

/** 判定所需的最小块形状。 */
export interface OCBlock {
  i?: number;
  text?: string;
  bbox: number[];
}

/** 一个可还原的选项组：`start` 是 A 块在页内 blocks 的下标，方向 A/B/C/D 顺序。 */
export interface OCGroup {
  start: number;
  cols: 2 | 4;
  ratio: number;
  blocks: OCBlock[];
}

/** T02 注入的每页判定清单条目（展示层只读 groupStart / decision / ratio）。 */
export interface OCMiddleGroup {
  page?: number;
  groupStart?: number;
  midX?: number;
  bbox?: number[];
  ratio?: number;
  rate?: number;
  /** v2 组内水平墨迹间隙（可选；展示层不消费、更不二次裁决，旧快照无此字段）。 */
  hgap?: number;
  decision?: "cols4" | "cols2" | "keep";
}

/** T02 注入的每页判定清单（`StagePage.optionMiddle`）。 */
export interface OCMiddlePage {
  page?: number;
  groups?: OCMiddleGroup[];
}

/** 4 列阈值：宽高比 ≥ 此值判一行四个（无清单时的回退判据，与 scripts/option-middle.ts 同源）。 */
export const COLS4_RATIO: number;

/** 「这一栏」的左右边界（用同页其它块的 x 推断）。 */
export function columnBounds(p: { width: number; blocks?: OCBlock[] }): {
  leftEdge: number;
  midEdge: number;
  rightEdge: number;
};

/**
 * 找出本页可还原的选项组。优先消费每页清单 `p.optionMiddle`（decision 为
 * cols2/cols4 才返回组、keep 跳过）；清单缺失/畸形时回退 ratio≥5 只认 4 列。
 */
export function detectOptionGroups(p: {
  width: number;
  height: number;
  /** 页面 0-based 下标（`StagePage.index`）；缺失时不做清单条目页码校验。 */
  index?: number;
  blocks?: OCBlock[];
  /**
   * T02 注入的每页判定清单。声明为 `OCMiddlePage | unknown`（即 unknown）是刻意的：
   * 运行时快照可能畸形，消费层必须容忍并回退旧判据，类型放宽只为承载这条路径，
   * 合法形状见 `OCMiddlePage`。
   */
  optionMiddle?: OCMiddlePage | unknown;
}): OCGroup[];

/** 算一组选项「重排后」每块的 bbox（pt，同快照坐标系）；按 A/B/C/D 顺序，i 为 blocks 下标。 */
export function layoutOptionGroup(
  group: OCGroup,
  bounds: { leftEdge: number; midEdge: number; rightEdge: number },
  pageW: number,
): Array<{ i: number; bbox: number[] }>;
