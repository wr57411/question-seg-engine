/**
 * reconstruct.d.ts —— 纸面重建共享渲染器的类型声明（实现见同目录 .js）。
 *
 * 为什么要有：`renderPaper` 是成品页与 stages「成品/对比」的**唯一**纸面实现（红线），
 * 「标签层不得改变版式」这类不变量必须在它这一层被锁住，所以它要能被 TS 测试 import。
 * 类型刻意宽松（快照结构由 `viewer/docs/CONTRACT.md` 约定），本文件只描述测试用到的形状。
 */

export interface PaperTag {
  short: string;
  name: string;
  color: string;
}

export interface PaperOptions {
  doc?: string;
  paneW: number;
  diagnostics?: boolean;
  /** 是否画「解析遗漏」标记（仅 diagnostics 为真时生效；默认 true，对比视图另有用户开关）。 */
  uncovered?: boolean;
  /** 是否按列还原被压扁的选项组（见 option-columns.js；默认 false）。 */
  optionLayout?: boolean;
  candidateStyle?: boolean;
  /** 人工已核对修正块（`correction:true`）是否画琥珀虚线框；默认跟随 candidateStyle，成品页传 diagnostics 口径。 */
  correctionStyle?: boolean;
  onChipClick?: ((q: any, p: any) => void) | null;
  /** 标签解析器：返回该题的标签（纸面**只读渲染**，不做增删）。 */
  resolveTags?: ((q: any, p: any) => PaperTag[] | null) | null;
  /** 是否把 OCR 补行画到纸面上（`DECISIONS §91`；默认 false，补行是核查证据不是阅读内容）。 */
  ocrFill?: boolean;
  /** OCR 补入行（`ocr:true` 块）是否真隐藏；默认 true=显示。与 `ocrFill`（区域候选）分开传。 */
  showOcr?: boolean;
  /** 教学归类角标：返回该题的 `{topics,categories}` 计数；`null` = 不画（挑题归类 v2）。 */
  assignmentBadge?: ((q: any, p: any) => { topics: number; categories: number } | null) | null;
}

export const CANVAS_W: number;
export const GUTTER: number;
export const EXP_GUTTER: number;

export function el(tag: string, cls: string, text?: string): any;
export function enc(s: string): string;
export function paperCanvas(p: any): any;
export function posStyle(node: any, bbox: number[], w: number, h: number): any;
export function optionDisplayBboxes(p: any): Map<number, number[]>;
export function blockNode(b: any, p: any, canvasW?: number, baseFont?: number | null, mergeCtx?: any, doc?: string): any;
export function textWidthEm(s: string): number;
export function tableColWidths(rows: any[], cols: number): number[];
export function fitTables(root: any): void;
export function tableNode(b: any, p: any, canvasW?: number, baseFont?: number | null, doc?: string): any;
export function mergeContext(p: any): any;
export function appendBlockNodes(
  c: any,
  p: any,
  canvasW: number,
  baseFont: number | null,
  mergeCtx: any,
  doc?: string,
  candidateStyle?: boolean,
  showOcr?: boolean,
): any[];
/** 单条 OCR 候选 → 节点（纸面与面板裁切共用这一份实现）。 */
export function ocrFillNode(it: any, p: any, canvasW: number, baseFont: number, candidateStyle?: boolean): any;
/** 候选行的落点矩形（窗口优先）。 */
export function ocrRect(it: any): number[];
/** 两个 PDF 点矩形是否相交。 */
export function rectHits(a: number[] | null | undefined, b: number[] | null | undefined): boolean;
export function ocrFillInto(c: any, p: any, canvasW?: number, candidateStyle?: boolean, region?: number[] | null): void;
/** **没被补上的**内容级未覆盖洞（纯函数；纸面标记与面板标记共用同一判据）。 */
export function unfilledContentHoles(p: any): Array<{ bbox: number[]; area: number }>;
export function uncoveredInto(c: any, p: any, canvasW?: number): void;
export function renderDiscardedInto(c: any, p: any, canvasW?: number): void;
export function legend(items: [string, string][]): any;

/** 选项行判据：排除「B、C 错误」这类正文多字母列举。 */
export function isOptionLineText(text?: string | null): boolean;
export function splitInlineOptionRow(text?: string | null): string[] | null;
/** 题内统一字号「不把任何单行块顶出可用宽」的最大目标字号（pt，纯函数）。 */
export function unifiedNoWrapLimitPt(
  lines: Array<{ text?: string; bbox: number[]; em: number; wl?: boolean }>,
  bd: { midEdge: number; rightEdge: number },
): number;
/** 表格保底原图节点（网格解析失败/单元格含插图时用原卷页图按 bbox 裁切，B⑦）。 */
export function tablePageCropNode(b: any, p: any, doc: string): any;
/** 整页重建：返回 `{ wrap, canvas, innerW }`。 */
export function renderPaper(p: any, opts: PaperOptions): { wrap: any; canvas: any; innerW: number };

/** 自适应换行撑高后的页内顺延规划（纯函数）：返回块下标 → 新的 top 百分比。
 *  `rectOf`：重排后的显示几何（px，画布内）；`boxHeightOf`：块框应得高度（px，缺省用原 bbox 高）。 */
export function planOverflowShifts(
  p: any,
  colCtx: { twoCol: boolean; mid: number },
  canvasH: number,
  heightOf: (i: number) => number,
  rectOf?: ((i: number) => number[] | null) | null,
  boxHeightOf?: ((i: number) => number) | null,
): Map<number, number>;
