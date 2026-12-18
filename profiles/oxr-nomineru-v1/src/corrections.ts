/**
 * corrections.ts —— 应用「人工已核对的上游识别错误修正」清单
 *
 * 定位：本模块做的是**显式的数据清洗**，不是启发式猜测。
 * 清单（`corrections/<docId>.json`）里的每一条都必须满足：
 *   ① 来自两源交叉核对（scripts/oxr-crosscheck.ts 的判据）；
 *   ② 已**逐条回原卷页图核对**（docs/oxr-evaluation.md §4.9）。
 * 未经核对的候选不得进入清单 —— 宁缺勿滥（红线：不静默改写内容）。
 *
 * 两类修正：
 * - `replace`：MinerU 把字母 O 读成数字 0。按**整块原文**精确匹配后替换，
 *   不做模糊匹配，避免改到真的数字 0。
 * - `insert`：MinerU 完全漏读的图注（甲/乙/曲辕犁…），按核对过的 bbox 插回块序列，
 *   插在该页最近的图片块之后（图注跟着图）。补入的块带 `fromCorrection` 标记，
 *   展示层可据此区分「引擎原文」与「人工修正」。
 *
 * 注意：引擎默认**不**应用修正 —— 只有 `scripts/export-stages.ts` 在导出快照时显式调用。
 * 这样 `segmentFromLayout` 等纯引擎接口的行为保持不变，修正可整体撤销（删清单即可）。
 *
 * ⚠️ 2026-10-28 起：清单允许 `verified: false` / 缺省的条目存在（正文补行先按双重判据落地，
 * 待逐条回原卷核对）。这类条目**仍会应用**，但会记入 `ApplyReport.unverified`；
 * 调用方（export-stages / meta 体检）必须显示，不能把它们当成“已核对”。
 * 取舍与理由见 DECISIONS §48。
 */
import type { BBox, ParsedBlock, ParsedDocument } from "./types.js";

/** `replace_region` 的替换块：显式给出 kind/bbox 与文本或图片名（人工回原卷核对） */
export interface RegionBlock {
  kind: "text" | "image";
  /** pt 坐标 [x0,y0,x1,y1] */
  bbox: number[];
  /** kind=text 必填 */
  text?: string;
  /** kind=image 必填：相对 doc 的 images/ 目录文件名 */
  img?: string;
}

export interface CorrectionItem {
  /** 1-based 页号（与 JSON 清单一致） */
  page: number;
  kind: "replace" | "replace_text" | "insert" | "split" | "replace_region";
  /**
   * replace_region：待替换区域（pt 矩形 [x0,y0,x1,y1]）；**中心落入区域**的现有块全部被移除，
   * 由 `blocks` 按给定顺序替换（用于上游把整组选项/插图识别错位、需按原卷页图局部重排的页面）。
   */
  blocks?: RegionBlock[];
  /** replace / replace_text：整块原文（精确匹配用） */
  blockText?: string;
  /**
   * split：**切分点标记** —— 从该子串起算第二块（第一块 = 标记之前，第二块 = 标记原样起头）。
   * 必须在 `blockText` 里**出现且不在开头**（开头等于没切）。
   */
  splitAt?: string;
  /** insert：图注文本与 pt 坐标（bbox 已在生成阶段换算为 pt） */
  text?: string;
  /** insert：图片文件名（相对 doc 的 images/ 目录）。提供时插入 image 块而非文本块（缺图补回） */
  img?: string;
  /** insert+img：图片几何直接来自原卷页图（页图裁图）→ 标 imgPlaced（展示层不缩图、文字绕排换行） */
  imgPlaced?: boolean;
  bbox?: number[];
  /** replace_text：替换后的完整整块文本（人工已核对） */
  to?: string;
  /** 人工可读的来源/证据说明（O→0 等条目已有此字段） */
  evidence?: string;
  /** 人工可读的替换说明（O→0 等条目已有此字段；代码不用它做匹配） */
  from?: string;
  /** true = 已逐条回原卷页图核对；false/缺省 = 未逐条核对（仍应用，但计入 unverified） */
  verified?: boolean;
  /** true = 保留清单但**不应用**（人工核对为重复/不再适用）；可审计、可回滚，不删除条目 */
  disabled?: boolean;
  /** disabled 的原因/证据（可审计） */
  disabledReason?: string;
  /**
   * 插入来源，决定**插到哪**：
   * - `caption`（默认）：图注 → 插在该页最近的**图片块之后**（图注跟着图）
   * - `body-hole`：MinerU 整块漏读的**正文行** → 按 bbox 的 y 位置插入，
   *   否则会跑到某张图后面、与阅读顺序错位
   */
  source?: "caption" | "body-hole";
}

export interface CorrectionFile {
  docId: string;
  items: CorrectionItem[];
}

export interface ApplyReport {
  /** O→0 的实际替换块数 */
  replace: number;
  /** `replace_text` 的整块替换块数（人工已核对；单独计数便于审计） */
  replaceText: number;
  /** `split` 的切分块数（一个块切两半，计 1 次） */
  split: number;
  /** `replace_region` 的命中次数（每替换一个区域计 1） */
  replaceRegion: number;
  /** 实际插入的块数 */
  insert: number;
  /** 清单里没能命中的条目下标（不静默：调用方应打印出来） */
  missed: number[];
  /** 已应用但 `verified !== true` 的条目下标（未逐条回原卷核对；调用方必须显示） */
  unverified: number[];
  /** 已标记 disabled、**未应用**的条目下标（人工核对为重复/不再适用；保留可审计） */
  disabled: number[];
}

/** O/0 修正：只替换**紧跟「点/角」**的那个 0，避免改到真正的数字 0 */
const O2ZERO = /[0０](?=[点角])/g;

function centerY(b: ParsedBlock): number {
  return (b.bbox[1] + b.bbox[3]) / 2;
}

function center(b: ParsedBlock): [number, number] {
  return [(b.bbox[0] + b.bbox[2]) / 2, centerY(b)];
}

/** 在页面块序列里找离给定 bbox 最近的图片块下标（没有则 -1） */
function nearestImageIndex(blocks: ParsedBlock[], bbox: BBox): number {
  const [tx, ty] = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  let best = -1;
  let bestD = Infinity;
  blocks.forEach((b, i) => {
    if (b.kind !== "image") return;
    const [bx, by] = center(b);
    const d = Math.hypot(tx - bx, ty - by);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/**
 * 应用修正（**原地修改** doc，返回统计）。调用方负责决定是否应用。
 * replace 按「整块原文」精确匹配：同一段原文在同一卷里重复出现时，
 * 会**全部**替换（图注/公式同文重复的情况在正文里罕见，且语义一致）。
 */
export function applyCorrections(doc: ParsedDocument, file: CorrectionFile): ApplyReport {
  const report: ApplyReport = {
    replace: 0,
    replaceText: 0,
    split: 0,
    replaceRegion: 0,
    insert: 0,
    missed: [],
    unverified: [],
    disabled: [],
  };

  file.items.forEach((item, idx) => {
    if (item.disabled) {
      report.disabled.push(idx);
      return;
    }
    const page = doc.pages[item.page - 1];
    if (!page) {
      report.missed.push(idx);
      return;
    }

    if (item.kind === "replace") {
      const target = item.blockText ?? "";
      if (target.length === 0) {
        report.missed.push(idx);
        return;
      }
      let hit = 0;
      for (const b of page.blocks) {
        if (b.kind !== "text" || b.text !== target) continue;
        const fixed = b.text.replace(O2ZERO, "O");
        if (fixed === b.text) continue;
        b.text = fixed;
        // firstLine 用于题号/选项判定，必须同步，否则修正只在正文生效、判定仍看旧值
        b.firstLine = b.firstLine.replace(O2ZERO, "O");
        b.fromCorrection = true;
        hit++;
      }
      if (hit === 0) report.missed.push(idx);
      else {
        report.replace += hit;
        if (item.verified !== true) report.unverified.push(idx);
      }
      return;
    }

    // replace_text：整块精确替换（人工已核对；用于修补半行，不新增重复行）
    if (item.kind === "replace_text") {
      const target = item.blockText ?? "";
      const to = item.to ?? "";
      if (!target || !to) {
        report.missed.push(idx);
        return;
      }
      let hit = 0;
      for (const b of page.blocks) {
        if (b.kind !== "text" || b.text !== target) continue;
        b.text = to;
        b.firstLine = to.split("\n")[0] ?? to;
        b.fromCorrection = true;
        hit++;
      }
      if (hit === 0) report.missed.push(idx);
      else {
        report.replaceText += hit;
        if (item.verified !== true) report.unverified.push(idx);
      }
      return;
    }

    /**
     * split：把一个块**切成两个**（`DECISIONS §101`）。
     *
     * 用途：上游把「上一题的知识点末段」与「下一题的题号」粘在**同一行**里 ——
     * 实测《电路》p5 block[4] =
     * `②当$P_{出}<P_{max}$时…且$R_{1}R_{2}=r^{2}$1[多选][鲁科版必修三P133第10题模型变式]如图,…`。
     * 切题只看**块首行**，所以题号在行中等于不存在 ⇒ 该题整题不入库（红线级）。
     *
     * 与 `replace_text` 的区别：`replace_text` 只能改文本，改完题号仍在行中；
     * 必须**拆成两块**，题号才能落到第二块的块首。
     * 几何：第二块 bbox 在原块基础上**下移半行高**，保证阅读顺序稳定在其后
     * （原块只有一行高的框，两块共用同一 y 会让排序依赖插入位置以外的因素）。
     */
    if (item.kind === "split") {
      const target = item.blockText ?? "";
      const marker = item.splitAt ?? "";
      if (!target || !marker) {
        report.missed.push(idx);
        return;
      }
      let hit = 0;
      for (let i = 0; i < page.blocks.length; i++) {
        const b = page.blocks[i];
        if (!b || b.kind !== "text" || b.text !== target) continue;
        const at = b.text.indexOf(marker);
        if (at <= 0) continue; // 标记必须在中间；在开头等于没切
        const head = b.text.slice(0, at).trimEnd();
        const tail = b.text.slice(at).trimStart();
        if (!head || !tail) continue;
        const h = Math.max(1, (b.bbox[3] - b.bbox[1]) / 2);
        const nb: ParsedBlock = {
          kind: "text",
          bbox: [b.bbox[0], b.bbox[1] + h, b.bbox[2], b.bbox[3] + h],
          text: tail,
          firstLine: tail,
          lineCount: 1,
          maxFontSize: b.maxFontSize,
          fromCorrection: true,
        };
        b.text = head;
        b.firstLine = head;
        b.fromCorrection = true;
        page.blocks.splice(i + 1, 0, nb);
        i++; // 跳过刚插入的块，避免同一块被反复匹配
        hit++;
      }
      if (hit === 0) report.missed.push(idx);
      else {
        report.split += hit;
        if (item.verified !== true) report.unverified.push(idx);
      }
      return;
    }

    // replace_region：局部区域重排（回原卷页图核对；移除区域内现有块，按 blocks 顺序放回）
    if (item.kind === "replace_region") {
      const reg = item.bbox;
      const repl = item.blocks ?? [];
      if (!reg || reg.length < 4 || !reg.every((n) => typeof n === "number" && Number.isFinite(n)) || !repl.length) {
        report.missed.push(idx);
        return;
      }
      const rx0 = reg[0] ?? 0;
      const ry0 = reg[1] ?? 0;
      const rx1 = reg[2] ?? 0;
      const ry1 = reg[3] ?? 0;
      const inside = (b: ParsedBlock): boolean => {
        const cx = (b.bbox[0] + b.bbox[2]) / 2;
        const cy = (b.bbox[1] + b.bbox[3]) / 2;
        return cx >= rx0 && cx <= rx1 && cy >= ry0 && cy <= ry1;
      };
      const created: ParsedBlock[] = [];
      let bad = false;
      for (const rb of repl) {
        const bb = rb.bbox;
        if (!Array.isArray(bb) || bb.length < 4 || !bb.every((n) => typeof n === "number" && Number.isFinite(n))) {
          bad = true;
          break;
        }
        const bbox: BBox = [bb[0] ?? 0, bb[1] ?? 0, bb[2] ?? 0, bb[3] ?? 0];
        if (rb.kind === "image") {
          const img = (rb.img ?? "").trim();
          if (!img) {
            bad = true;
            break;
          }
          created.push({ kind: "image", bbox, path: img });
        } else {
          const text = (rb.text ?? "").trim();
          if (!text) {
            bad = true;
            break;
          }
          created.push({
            kind: "text",
            bbox,
            text,
            firstLine: text.split("\n")[0] ?? text,
            lineCount: Math.max(1, text.split("\n").length),
            maxFontSize: Math.max(1, bbox[3] - bbox[1]),
            fromCorrection: true,
          });
        }
      }
      if (bad) {
        report.missed.push(idx);
        return;
      }
      const next: ParsedBlock[] = [];
      let removed = 0;
      let placed = false;
      for (const b of page.blocks) {
        if (inside(b)) {
          if (!placed) {
            next.push(...created);
            placed = true;
          }
          removed++;
        } else {
          next.push(b);
        }
      }
      if (!removed) {
        report.missed.push(idx);
        return;
      }
      page.blocks = next;
      report.replaceRegion++;
      if (item.verified !== true) report.unverified.push(idx);
      return;
    }

    // insert
    const img = (item.img ?? "").trim();
    const bb = item.bbox;
    if (img.length > 0) {
      if (!bb || bb.length < 4) {
        report.missed.push(idx);
        return;
      }
      const ibbox: BBox = [bb[0] ?? 0, bb[1] ?? 0, bb[2] ?? 0, bb[3] ?? 0];
      const iblock: ParsedBlock = {
        kind: "image",
        bbox: ibbox,
        path: img,
        ...(item.imgPlaced === true ? { imgPlaced: true } : {}),
      };
      // 缺图补回：按 y 中心插入，保证落在原题块序列内（同 body-hole 口径）
      const icy = (ibbox[1] + ibbox[3]) / 2;
      let iat = page.blocks.findIndex((b) => (b.bbox[1] + b.bbox[3]) / 2 > icy);
      if (iat < 0) iat = page.blocks.length;
      page.blocks.splice(iat, 0, iblock);
      report.insert++;
      if (item.verified !== true) report.unverified.push(idx);
      return;
    }
    const text = (item.text ?? "").trim();
    if (text.length === 0 || !bb || bb.length < 4) {
      report.missed.push(idx);
      return;
    }
    const bbox: BBox = [bb[0] ?? 0, bb[1] ?? 0, bb[2] ?? 0, bb[3] ?? 0];
    const block: ParsedBlock = {
      kind: "text",
      bbox,
      text,
      firstLine: text,
      lineCount: 1,
      // 图注是小字：用 bbox 高作字号上界，避免被当成大题标题
      maxFontSize: Math.max(1, bbox[3] - bbox[1]),
      fromCorrection: true,
    };
    const imgIdx = nearestImageIndex(page.blocks, bbox);
    if (item.source === "body-hole") {
      // 正文漏读行：**按阅读顺序（y 中心）插入**。
      // 用「图片块之后」会错位 —— 图注跟着图是对的，正文行必须落在它原来的位置。
      const cy = (bbox[1] + bbox[3]) / 2;
      let at = page.blocks.findIndex((b) => {
        const by = (b.bbox[1] + b.bbox[3]) / 2;
        return by > cy;
      });
      if (at < 0) at = page.blocks.length;
      page.blocks.splice(at, 0, block);
    } else if (imgIdx >= 0) {
      page.blocks.splice(imgIdx + 1, 0, block);
    } else {
      page.blocks.push(block);
    }
    report.insert++;
    if (item.verified !== true) report.unverified.push(idx);
  });

  return report;
}
