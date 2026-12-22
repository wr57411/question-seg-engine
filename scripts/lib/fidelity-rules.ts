// scripts/lib/fidelity-rules.ts —— 成品页保真「像素尺子」判据（纯函数，无 I/O，可单测）。
//
// 指标由 `scripts/lib/fidelity_metrics.py` 从「原卷页图 vs 成品页截图」量出（口径见该文件头）。
// 基线存 `scripts/fidelity-baseline.json`（docId → 页码 → 指标）。对比规则：与基线相比**变坏** → 红；
// 无基线的新页按绝对底线判（栏沟被压没 / 页底溢出 / 彩色全丢 / 行位覆盖率过低）。

export interface FidelityMetrics {
  /** 原卷页图墨迹像素占比 */
  origInk?: number;
  /** 成品页墨迹占比 / 原卷墨迹占比 */
  inkRatio: number | null;
  /** 成品页彩色像素占比 / 原卷彩色像素占比（原卷无彩色时为 null） */
  colorRatio: number | null;
  /** 原卷行带中心被成品页墨迹覆盖的比例 0..1 */
  rowCoverage: number;
  rowBands?: number;
  /** 成品页页底 1.5% 页高内墨迹占比 − 原卷同区（>0 = 页底多出墨迹） */
  bottomInk: number;
  /** 原卷中央栏沟宽度占页宽比例（非双栏/未检测到 = 0） */
  gutterW?: number;
  /** 成品页在栏沟带内的墨迹占比（应为 ≈0） */
  gutterInk?: number;
  gutterOrigInk?: number;
}

export interface FidelityBaselineFile {
  version: 1;
  updatedAt?: string;
  note?: string;
  /** docId → 页码字符串 → 指标 */
  docs: Record<string, Record<string, FidelityMetrics>>;
}

export interface FidelityJudgement {
  level: "red" | "info";
  detail: string;
}

const pct = (v: number): string => `${(v * 100).toFixed(2)}%`;

/**
 * 与基线对比判一页。`base` 缺失 = 新页（按绝对底线判）。
 * 返回空数组 = 通过；含 level="red" = 回归红。
 */
export function judgeFidelity(base: FidelityMetrics | undefined, cur: FidelityMetrics): FidelityJudgement[] {
  const out: FidelityJudgement[] = [];
  const gutterW = cur.gutterW ?? 0;
  const curGut = cur.gutterInk ?? 0;

  if (base) {
    // 1) 栏沟：原卷有栏沟的页，成品页栏沟进墨相对基线放大即红（允许 1.5pt 级抖动）
    if (gutterW > 0 && (base.gutterW ?? 0) > 0) {
      const bg = base.gutterInk ?? 0;
      if (curGut > Math.max(bg * 1.5, bg + 0.015)) {
        out.push({ level: "red", detail: `栏沟进墨 ${pct(curGut)}（基线 ${pct(bg)}）：文字压进栏沟/跨栏` });
      }
    }
    // 2) 墨量比：整体字号/密度突变
    if (base.inkRatio != null && cur.inkRatio != null) {
      const r = cur.inkRatio / base.inkRatio;
      if (r > 1.25 || r < 0.8) {
        out.push({ level: "red", detail: `墨量比 ${cur.inkRatio}（基线 ${base.inkRatio}）：整体字号/密度漂移` });
      }
    }
    // 3) 行位覆盖率
    if (base.rowCoverage - cur.rowCoverage > 0.08) {
      out.push({
        level: "red",
        detail: `行位覆盖率 ${pct(cur.rowCoverage)}（基线 ${pct(base.rowCoverage)}）：行位偏移超 8 个百分点`,
      });
    }
    // 4) 页底溢出
    if (cur.bottomInk - base.bottomInk > 0.01) {
      out.push({
        level: "red",
        detail: `页底墨迹 +${pct(cur.bottomInk)}（基线 ${pct(base.bottomInk)}）：页底溢出/多排内容`,
      });
    }
    // 5) 彩色丢失（B⑤ 徽章/底色/彩色题号）
    if (base.colorRatio != null && cur.colorRatio != null && base.colorRatio > 0.2) {
      if (cur.colorRatio < base.colorRatio * 0.6) {
        out.push({
          level: "red",
          detail: `彩色墨量比 ${cur.colorRatio}（基线 ${base.colorRatio}）：徽章/底色/彩色题号丢失`,
        });
      }
    }
    return out;
  }

  // —— 无基线新页：绝对底线（只抓明显失真，不误伤正常页） ——
  if (gutterW > 0 && curGut > 0.03) {
    out.push({ level: "red", detail: `栏沟进墨 ${pct(curGut)}（原卷栏沟宽 ${pct(gutterW)}）：明显压栏` });
  }
  if (cur.inkRatio != null && (cur.inkRatio < 0.65 || cur.inkRatio > 1.5)) {
    out.push({ level: "red", detail: `墨量比 ${cur.inkRatio}（新页绝对底线 0.65–1.5）` });
  }
  if (cur.rowCoverage < 0.6) {
    out.push({ level: "red", detail: `行位覆盖率 ${pct(cur.rowCoverage)}（新页绝对底线 60%）` });
  }
  if (cur.bottomInk > 0.02) {
    out.push({ level: "red", detail: `页底墨迹 +${pct(cur.bottomInk)}（新页绝对底线 2%）` });
  }
  if (cur.colorRatio != null && cur.colorRatio < 0.3) {
    out.push({ level: "red", detail: `彩色墨量比 ${cur.colorRatio}（新页绝对底线 0.3）：彩色几乎全丢` });
  }
  return out;
}

/** 指标与基线的数值指纹，便于控制台打印 */
export function fidelitySummary(m: FidelityMetrics): string {
  const g = (m.gutterW ?? 0) > 0 ? ` gutter=${pct(m.gutterInk ?? 0)}` : "";
  return `ink=${m.inkRatio ?? "-"} row=${pct(m.rowCoverage)} bottom=${pct(m.bottomInk)} color=${m.colorRatio ?? "-"}${g}`;
}