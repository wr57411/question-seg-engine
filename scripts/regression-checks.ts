// scripts/regression-checks.ts —— 回归问题检查（重点维护书籍 × 已知问题类型）。
//
// 定位（2026-12-17 用户需求）：把「已有问题」与「已修问题」都登记成可执行的检查项，
// 在全部重点维护书籍上跑一遍并与基线对比：
//   - 命中数 **增加** ⇒ 回归（红，列出新增的册/页）；
//   - 命中数 **减少** ⇒ 改善（提示可 `--update-baseline` 收紧基线）；
//   - 持平 ⇒ 通过（既有问题仍记在基线里，不假装已修）。
// 基线文件 `scripts/regression-baseline.json` 记录每项检查在每本重点书上的既有命中数。
//
// 纯数据检查（读 data/out/<doc>/stages.json 与 bank/<quiz>.unpaired.json，不启浏览器），
// 秒级可跑；渲染层行为另有单测（tests/render-feedback-fixes.test.ts 等）与截图审板。
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readKeyBooks } from "./key-books.js";
import { PageContentIndex, normOcrContent } from "./lib/ocr-fill-guard.js";
import { findFormulaDupImages } from "./lib/formula-image-dup.js";

export interface RegressionHit {
  doc: string;
  page: number;
  detail: string;
}

export interface CheckResult {
  id: string;
  title: string;
  description: string;
  hits: RegressionHit[];
}

export interface BaselineFile {
  version: 1;
  updatedAt?: string;
  note?: string;
  /** checkId → docId → 基线命中数（缺省按 0） */
  perDoc: Record<string, Record<string, number>>;
}

export interface CompareResult extends CheckResult {
  baseline: number;
  current: number;
  status: "ok" | "regressed" | "improved";
  /** 回归时：命中数增加的册（`doc（基线→当前）`） */
  regressedDocs: string[];
  /** 改善时：命中数减少的册（`doc（基线→当前）`） */
  improvedDocs: string[];
}

interface StageBlockLike {
  i?: number;
  kind?: string;
  bbox?: number[];
  text?: string;
  img?: string;
  ocr?: boolean;
  correction?: boolean;
  /** 已按原卷页图校准的内嵌图（imgPlaced=true；选项绕排由展示层处理） */
  imgPlaced?: boolean;
}

interface StagePageLike {
  index: number;
  width: number;
  height: number;
  columns?: number;
  blocks?: StageBlockLike[];
  ocrFill?: { accepted?: boolean; bbox?: number[]; text?: string; raw?: string }[];
}

interface StageSnapLike {
  pages?: StagePageLike[];
}

interface KeyBookDoc {
  id: string;
  role: "quiz" | "answer";
  title: string;
}

/** 图片块与文本块的重叠量（pt）。 */
function overlap(a: number[], b: number[]): { ox: number; oy: number } {
  const ox = Math.min(a[2] ?? 0, b[2] ?? 0) - Math.max(a[0] ?? 0, b[0] ?? 0);
  const oy = Math.min(a[3] ?? 0, b[3] ?? 0) - Math.max(a[1] ?? 0, b[1] ?? 0);
  return { ox, oy };
}

const isOption = (t: string): boolean => /^[A-D][.．、]/.test(t.trim());
const isQuestionStart = (t: string): boolean => /^\d+[.．、]/.test(t.trim());
const isImage = (b: StageBlockLike): boolean => b.kind === "image" && Array.isArray(b.bbox) && b.bbox.length >= 4;
const isText = (b: StageBlockLike): boolean => b.kind === "text" && Array.isArray(b.bbox) && b.bbox.length >= 4;

/** 读取一册的 stages.json（不存在返回 null）。 */
function readSnapshot(outRoot: string, doc: string): StageSnapLike | null {
  const p = join(outRoot, doc, "stages.json");
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as StageSnapLike;
  } catch {
    return null;
  }
}

/** 数据管线源文件（改了它们 ⇒ 快照应重导；渲染层 stages/*.js 是运行时加载、不算）。 */
export function pipelineSourceMtimes(root: string, doc: string): { file: string; mtime: number }[] {
  const out: { file: string; mtime: number }[] = [];
  const addFile = (rel: string): void => {
    const p = join(root, rel);
    if (!existsSync(p)) return;
    try {
      out.push({ file: rel, mtime: statSync(p).mtimeMs });
    } catch {
      /* 忽略不可读 */
    }
  };
  const walk = (relDir: string, exts: string[]): void => {
    const dir = join(root, relDir);
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${relDir}/${name.name}`;
      if (name.isDirectory()) walk(rel, exts);
      else if (exts.some((e) => name.name.endsWith(e))) addFile(rel);
    }
  };
  walk("src", [".ts"]);
  // 展示层显示几何不变量（纯审计/测试用，不产出快照数据）：不计入管线新鲜度，
  // 否则只改审计规则也会要求重导全部重点书快照。
  walk("scripts/lib", [".ts"]);
  // 从清单中剔除审计专用文件（保持 walk 简洁；如需排除更多审计文件在此列出）
  const AUDIT_ONLY = new Set([
    "scripts/lib/geometry-invariants.ts",
    "scripts/lib/missing-figures.ts",
    "scripts/lib/hybrid-figures.ts",
    // 像素保真审计与像素真值行（2026-12-22）：只读审计/原型，不产出快照数据
    "scripts/lib/fidelity-rules.ts",
    "scripts/lib/pixel-lines.ts",
  ]);
  for (let i = out.length - 1; i >= 0; i--) if (AUDIT_ONLY.has(out[i]?.file ?? "")) out.splice(i, 1);
  walk("profiles/oxr-nomineru-v1/src", [".ts"]);
  walk("profiles/oxr-nomineru-v1/scripts", [".ts"]);
  addFile("scripts/export-stages.ts");
  addFile("scripts/oxr-convert.ts");
  addFile("scripts/ocr-page-fill.ts");
  addFile(join("corrections", `${doc}.json`));
  return out;
}

/** 跑全部数据级检查，返回逐项命中（不读基线）。 */
export function runChecks(root: string = process.cwd()): CheckResult[] {
  const outRoot = join(root, "data", "out");
  const books: KeyBookDoc[] = readKeyBooks(root).map((b) => ({ id: b.id, role: b.role, title: b.title }));
  const checks: CheckResult[] = [
    {
      id: "missing-image",
      title: "图片块引用的文件必须存在",
      description: "image 块 img 为空或 images/<img> 不存在（缺图/占位符）",
      hits: [],
    },
    {
      id: "formula-image-duplicate",
      title: "公式裁图不得与文本 LaTeX 重复（#33 双绘重影）",
      description:
        "免费 OXR Picture 把行内公式裁成图、同时又有带 LaTeX 的文本行 ⇒ 画两遍。判据同 scripts/lib/formula-image-dup.ts（行内公式尺码 + 严格公式文本重叠 ≥35% + 非校准图/非内嵌图）；导出阶段应已移除，本项必须为 0",
      hits: [],
    },
    {
      id: "option-image-overlap",
      title: "图片不得压住选项文字",
      description:
        "image 块与选项文本块（A./B./C./D. 开头）纵向重叠 > 50% 行高、文字起点在图片左侧且横向压入图片 > 10pt（fb #21/#22/#23 类）",
      hits: [],
    },
    {
      id: "inline-image-at-origin",
      title: "内嵌图不得被估到选项块左上角",
      description: "image 块与文本块 bbox 左上角重合（±3pt）且相交 —— oxr-convert 把 choice 块内嵌图放到块左上角（fb #20 类）",
      hits: [],
    },
    {
      id: "marker-icon-overlap",
      title: "题目标注小图标不得压题号行",
      description: "小图（≤30×22pt）与题号开头文本块重叠（未启用 question-marker-icon 规则的卷仍会压字）",
      hits: [],
    },
    {
      id: "option-cross-midline",
      title: "双栏页选项不得越过栏中线",
      description: "双栏页选项块右缘越过栏中线 > 1cm（渲染层应自适应换行，数据侧先标出，fb #15 类）",
      hits: [],
    },
    {
      id: "stale-ocr-fill",
      title: "OCR 候选不得叠在已覆盖的原生块上",
      description: "accepted 的 ocrFill 证据框 >50% 被原生块覆盖（布局修正后过时的候选，应作废）",
      hits: [],
    },
    {
      id: "ocr-fill-false-positive",
      title: "OCR 补行候选不得把已有内容当补行（假阳性）",
      description:
        "accepted ocrFill 的 raw/text 归一化后已在本页块文本中（含仅标点/全半角差异），或文本归一化 < 3 字碎片（fb-20261217T041926-o6hu 类）；几何覆盖另由 stale-ocr-fill 判",
      hits: [],
    },
    {
      id: "unpaired",
      title: "重点题册配对不得倒退",
      description: "bank/<quiz>.unpaired.json 的 total - matched（未配对数）；增加=配对回归",
      hits: [],
    },
    {
      id: "stale-snapshot",
      title: "重点书快照必须是当前数据管线版本",
      description: "meta.build.builtAt 早于最新数据管线源文件（src/scripts/lib/oxr-convert/export-stages/corrections）mtime",
      hits: [],
    },
  ];
  const byId = new Map(checks.map((c) => [c.id, c]));
  const push = (id: string, doc: string, page: number, detail: string): void => {
    byId.get(id)?.hits.push({ doc, page, detail });
  };

  for (const book of books) {
    const doc = book.id;
    const snap = readSnapshot(outRoot, doc);
    if (snap) {
      const pages = snap.pages ?? [];
      for (const pg of pages) {
        const blocks = pg.blocks ?? [];
        const images = blocks.filter(isImage);
        const texts = blocks.filter(isText);
        const pageNo = pg.index + 1;
        // missing-image
        for (const im of images) {
          const img = String(im.img ?? "").trim();
          if (!img || !existsSync(join(outRoot, doc, "images", img))) {
            push("missing-image", doc, pageNo, `块 ${im.i ?? "?"} 图片缺失：${img || "(空)"}`);
          }
        }
        // formula-image-duplicate（#33）：快照里不得残留与公式文本重复的公式裁图
        for (const h of findFormulaDupImages(blocks)) {
          push(
            "formula-image-duplicate",
            doc,
            pageNo,
            `图片块 ${blocks[h.index]?.i ?? h.index} 与公式文本重复（重叠 ${Math.round(h.coverage * 100)}%）：${h.text}`,
          );
        }
        // option-image-overlap
        // 已按原卷页图校准的内嵌图（`imgPlaced`，反馈 #29）：选项文字由展示层绕排收窄成多行，
        // 数据里的「选项 bbox 整栏宽」与原卷真实图片位置重叠是预期（文字不会画到图上）；
        // 真实显示框是否压字由 `audit:geometry` 的 new-overlap / wrap-growth 判，不在此按 bbox 误报。
        for (const im of images) {
          if (im.imgPlaced === true) continue;
          const ib = im.bbox!;
          for (const t of texts) {
            const txt = String(t.text ?? "");
            if (!isOption(txt)) continue;
            const tb = t.bbox!;
            const { ox, oy } = overlap(ib, tb);
            const h = (tb[3] ?? 0) - (tb[1] ?? 0);
            if (oy > h * 0.5 && ox > 10 && (tb[0] ?? 0) < (ib[0] ?? 0) - 2) {
              push(
                "option-image-overlap",
                doc,
                pageNo,
                `图片块 ${im.i ?? "?"} 与选项块 ${t.i ?? "?"} 重叠 ${Math.round(ox)}×${Math.round(oy)}pt：${txt.slice(0, 24)}`,
              );
              break;
            }
          }
        }
        // inline-image-at-origin
        // 已按原卷页图校准/混合补图的 `imgPlaced` 图几何是真实原卷位置，不是 oxr-convert 的左上角估算
        // （2026-12-18 混合补图 p126 真实配图与「#4」文本块左上角巧合重合被误报）；跳过。
        for (const im of images) {
          if (im.imgPlaced === true) continue;
          const ib = im.bbox!;
          for (const t of texts) {
            const tb = t.bbox!;
            const { ox, oy } = overlap(ib, tb);
            if (Math.abs((ib[0] ?? 0) - (tb[0] ?? 0)) <= 3 && Math.abs((ib[1] ?? 0) - (tb[1] ?? 0)) <= 3 && ox > 5 && oy > 3) {
              push(
                "inline-image-at-origin",
                doc,
                pageNo,
                `图片块 ${im.i ?? "?"} 与文本块 ${t.i ?? "?"} 左上角重合：${String(t.text ?? "").slice(0, 24)}`,
              );
              break;
            }
          }
        }
        // marker-icon-overlap
        for (const im of images) {
          const ib = im.bbox!;
          if ((ib[2] ?? 0) - (ib[0] ?? 0) > 30 || (ib[3] ?? 0) - (ib[1] ?? 0) > 22) continue;
          for (const t of texts) {
            const txt = String(t.text ?? "");
            if (!isQuestionStart(txt)) continue;
            const { ox, oy } = overlap(ib, t.bbox!);
            if (ox > 2 && oy > 2) {
              push("marker-icon-overlap", doc, pageNo, `小图块 ${im.i ?? "?"} 与题号行 ${t.i ?? "?"} 重叠：${txt.slice(0, 24)}`);
              break;
            }
          }
        }
        // option-cross-midline
        if (pg.columns === 2) {
          const mid = pg.width / 2;
          const CM = 28.35;
          for (const t of texts) {
            const txt = String(t.text ?? "");
            if (!isOption(txt)) continue;
            const tb = t.bbox!;
            if ((tb[0] ?? 0) < mid && (tb[2] ?? 0) > mid + CM) {
              push("option-cross-midline", doc, pageNo, `选项块 ${t.i ?? "?"} 越过中线 ${Math.round((tb[2] ?? 0) - mid)}pt：${txt.slice(0, 24)}`);
            }
          }
        }
        // stale-ocr-fill
        for (const it of pg.ocrFill ?? []) {
          if (!it.accepted || !Array.isArray(it.bbox)) continue;
          const bb = it.bbox;
          const area = ((bb[2] ?? 0) - (bb[0] ?? 0)) * ((bb[3] ?? 0) - (bb[1] ?? 0));
          if (area <= 0) continue;
          for (const b of blocks) {
            if (b.ocr || !Array.isArray(b.bbox)) continue;
            const { ox, oy } = overlap(bb, b.bbox);
            if (ox > 0 && oy > 0 && (ox * oy) / area > 0.5) {
              push("stale-ocr-fill", doc, pageNo, `OCR 候选「${String(it.text ?? "").slice(0, 20)}」被块 ${b.i ?? "?"} 覆盖`);
              break;
            }
          }
        }
        // ocr-fill-false-positive：内容已在页面块中 / 过短碎片（2026-12-17 假阳性治理回归锁）
        const contentIdx = new PageContentIndex(blocks.map((b) => String(b.text ?? "")).join(""));
        for (const it of pg.ocrFill ?? []) {
          if (!it.accepted) continue;
          const text = String(it.text ?? "");
          const raw = String(it.raw ?? "").trim() || text.trim();
          if (normOcrContent(text).length < 3) {
            push("ocr-fill-false-positive", doc, pageNo, `OCR 碎片候选「${text.slice(0, 20)}」`);
            continue;
          }
          if (
            (raw && contentIdx.isCovered(raw, 0.68, 4)) ||
            (normOcrContent(text).length >= 4 && contentIdx.isCovered(text, 0.78, 4))
          ) {
            push("ocr-fill-false-positive", doc, pageNo, `OCR 候选「${text.slice(0, 20)}」内容已在页面块中`);
          }
        }
      }
    }
    // unpaired（题册）
    if (book.role === "quiz") {
      const up = join(outRoot, "bank", `${doc}.unpaired.json`);
      if (existsSync(up)) {
        try {
          const j = JSON.parse(readFileSync(up, "utf8")) as {
            total?: number;
            matched?: number;
            unmatched?: { page?: number; number?: string; reason?: string }[];
          };
          const total = Number(j.total ?? 0);
          const matched = Number(j.matched ?? 0);
          const missing = Math.max(0, total - matched);
          const unmatched = Array.isArray(j.unmatched) ? j.unmatched : [];
          for (let k = 0; k < missing; k++) {
            const u = unmatched[k];
            push(
              "unpaired",
              doc,
              Number(u?.page ?? 0) + 1,
              `${matched}/${total} 未配对${u ? `：p${Number(u.page ?? 0) + 1} 题 ${u.number ?? "?"}（${String(u.reason ?? "").slice(0, 40)}）` : ""}`,
            );
          }
        } catch {
          /* 坏文件不静默：当作一项回归 */
          push("unpaired", doc, 0, "unpaired.json 解析失败");
        }
      }
    }
    // stale-snapshot
    const metaPath = join(outRoot, doc, "meta.json");
    if (existsSync(metaPath)) {
      try {
        const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { build?: { builtAt?: string } };
        const builtAt = Date.parse(meta.build?.builtAt ?? "");
        if (Number.isFinite(builtAt)) {
          const srcs = pipelineSourceMtimes(root, doc);
          const newest = srcs.reduce((a, b) => (b.mtime > a.mtime ? b : a), { file: "", mtime: 0 });
          if (newest.mtime > builtAt + 1000) {
            push(
              "stale-snapshot",
              doc,
              0,
              `快照 ${meta.build?.builtAt} 早于 ${newest.file}（${new Date(newest.mtime).toISOString()}）—— 跑 npm run key-books:update`,
            );
          }
        }
      } catch {
        push("stale-snapshot", doc, 0, "meta.json 解析失败");
      }
    }
  }
  return checks;
}

export function readBaseline(file: string): BaselineFile | null {
  if (!existsSync(file)) return null;
  try {
    const j = JSON.parse(readFileSync(file, "utf8")) as Partial<BaselineFile>;
    if (!j || typeof j !== "object" || typeof j.perDoc !== "object" || !j.perDoc) return null;
    return { version: 1, updatedAt: j.updatedAt, note: j.note, perDoc: j.perDoc as BaselineFile["perDoc"] };
  } catch {
    return null;
  }
}

export function baselineOf(baseline: BaselineFile | null, checkId: string, doc: string): number {
  const n = baseline?.perDoc?.[checkId]?.[doc];
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

/** 与基线对比：每册命中数增加即回归；减少即改善；持平 ok。 */
export function compareToBaseline(checks: CheckResult[], baseline: BaselineFile | null): CompareResult[] {
  return checks.map((c) => {
    const counts = new Map<string, number>();
    for (const h of c.hits) counts.set(h.doc, (counts.get(h.doc) ?? 0) + 1);
    const docs = new Set<string>([...counts.keys(), ...Object.keys(baseline?.perDoc?.[c.id] ?? {})]);
    const regressedDocs: string[] = [];
    const improvedDocs: string[] = [];
    let baselineTotal = 0;
    for (const doc of docs) {
      const b = baselineOf(baseline, c.id, doc);
      const cur = counts.get(doc) ?? 0;
      baselineTotal += b;
      if (cur > b) regressedDocs.push(`${doc}（${b}→${cur}）`);
      else if (cur < b) improvedDocs.push(`${doc}（${b}→${cur}）`);
    }
    const current = c.hits.length;
    const status: CompareResult["status"] = regressedDocs.length
      ? "regressed"
      : improvedDocs.length || !baseline
        ? "improved"
        : "ok";
    return {
      ...c,
      baseline: baselineTotal,
      current,
      status: baseline ? status : "regressed",
      regressedDocs,
      improvedDocs,
    };
  });
}

/** 从当前检查结果生成基线（只写 >0 的册，减小文件）。 */
export function makeBaseline(checks: CheckResult[], now: string): BaselineFile {
  const perDoc: Record<string, Record<string, number>> = {};
  for (const c of checks) {
    const counts: Record<string, number> = {};
    for (const h of c.hits) counts[h.doc] = (counts[h.doc] ?? 0) + 1;
    const nonZero = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
    if (Object.keys(nonZero).length) perDoc[c.id] = nonZero;
  }
  return {
    version: 1,
    updatedAt: now,
    note: "回归检查基线（scripts/regression-check.ts）：记录重点维护书籍上各检查项的既有命中数；增加=回归，减少=改善（可 --update-baseline 收紧）。",
    perDoc,
  };
}
