// scripts/audit-typography.ts —— B② 字号实测聚档（300dpi 原卷像素行 → 每块真实字号，只读统计）。
//
// 为什么需要它：展示层字号靠「bbox 行高推算」，但行高受框/行距/公式撑大，和原卷真实字号有偏差；
// 先用 300dpi 原卷灰度页 + scripts/lib/pixel-lines.ts 的墨迹行高量出每块真实字号（fontPt），
// 再按册聚档：正文档（众数）、标题档（≥1.2×正文）及占比——为 B⑥ 标题层级比例提供像素证据。
// 只读：不改快照；临时 pgm 在 os.tmpdir() 清理。不接入 npm run check（耗时/依赖 pdftoppm）。
//
// 用法：
//   npm run audit:typography                      重点书每册抽 2 页
//   npm run audit:typography -- --doc=<id> --pages-per-book=3
// 退出码：0 成功；2 环境问题（缺 pdftoppm / origin.pdf / stages.json）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { readKeyBooks } from "./key-books.js";
import { parsePgm } from "./export-stages.js";
import { estimateFontPt, extractInkLines, type GrayImg, type PtBox } from "./lib/pixel-lines.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const argOf = (name: string, def: string): string => {
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = argv.indexOf(name);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : def;
};
const PER_BOOK = Math.max(1, Number(argOf("--pages-per-book", "2")) || 2);
const DPI = Number(argOf("--dpi", "300")) || 300;
const DOC_FILTER = argOf("--doc", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const OUT_DIR = join(ROOT, "tmp", "typography-audit");

interface RawBlock {
  i?: number;
  kind?: string;
  bbox?: number[];
  text?: string;
}
interface RawPage {
  index?: number;
  width: number;
  height: number;
  blocks?: RawBlock[];
}

function renderPageGray(pdf: string, page: number, dpi: number): GrayImg {
  const dir = mkdtempSync(join(tmpdir(), "typo-"));
  try {
    execFileSync("pdftoppm", ["-gray", "-r", String(dpi), "-f", String(page), "-l", String(page), "-singlefile", pdf, join(dir, "p")], {
      timeout: 120_000,
    });
    return parsePgm(new Uint8Array(readFileSync(join(dir, "p.pgm"))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function modeBucket(vals: number[], step = 0.5): { bucket: number; count: number } | null {
  if (!vals.length) return null;
  const hist = new Map<number, number>();
  for (const v of vals) {
    const b = Math.round(v / step) * step;
    hist.set(b, (hist.get(b) ?? 0) + 1);
  }
  let best: [number, number] = [-1, 0];
  for (const [b, c] of hist) if (c > best[1]) best = [b, c];
  return { bucket: best[0], count: best[1] };
}

interface DocReport {
  doc: string;
  pages: number[];
  blocks: number;
  bodyPt: number | null;
  bodyCount: number;
  headingRatioMin: number;
  headings: Array<{ page: number; fontPt: number; text: string }>;
  histogram: Array<[number, number]>;
}

function main(): number {
  const docs = readKeyBooks(ROOT).filter((d) => !DOC_FILTER.length || DOC_FILTER.includes(d.id));
  if (!docs.length) {
    console.error("没有可审的重点书（检查 key-books.json / --doc）");
    return 2;
  }
  try {
    execFileSync("pdftoppm", ["-v"], { stdio: "ignore" });
  } catch {
    console.error("找不到 pdftoppm（poppler-utils），无法渲染 300dpi 原卷页");
    return 2;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const reports: DocReport[] = [];
  for (const d of docs) {
    const dir = join(ROOT, "data", "out", d.id);
    const stagesPath = join(dir, "stages.json");
    const pdfPath = join(dir, "origin.pdf");
    if (!existsSync(stagesPath) || !existsSync(pdfPath)) {
      console.log(`· ${d.id} … 缺 stages.json/origin.pdf，跳过`);
      continue;
    }
    const stages = JSON.parse(readFileSync(stagesPath, "utf8")) as { pages?: RawPage[] };
    const pages = (stages.pages ?? []).filter((p) => (p.blocks?.length ?? 0) >= 5);
    if (!pages.length) continue;
    const picked: RawPage[] = [];
    for (let k = 0; k < PER_BOOK; k++) {
      const p = pages[Math.min(pages.length - 1, Math.floor(pages.length * ((k + 0.5) / PER_BOOK)))];
      if (p && !picked.includes(p)) picked.push(p);
    }
    const all: Array<{ page: number; fontPt: number; text: string }> = [];
    const pageNos: number[] = [];
    for (const p of picked) {
      const no = (p.index ?? pages.indexOf(p)) + 1;
      pageNos.push(no);
      const img = renderPageGray(pdfPath, no, DPI);
      for (const b of p.blocks ?? []) {
        if (!["text", "title", "choice"].includes(String(b.kind ?? "text")) || !Array.isArray(b.bbox) || b.bbox.length < 4) continue;
        const text = String(b.text ?? "");
        if (text.trim().length < 2) continue;
        const ink = extractInkLines(img, p.width, p.height, b.bbox as PtBox);
        if (!ink.length) continue;
        const f = estimateFontPt(ink);
        if (f?.fontPt && f.fontPt >= 4 && f.fontPt <= 40) all.push({ page: no, fontPt: f.fontPt, text: text.slice(0, 30) });
      }
    }
    const hist = modeBucket(all.map((x) => x.fontPt));
    const bodyPt = hist?.bucket ?? null;
    const headings = bodyPt
      ? all
          .filter((x) => x.fontPt >= bodyPt * 1.2 && x.text.length <= 24 && !x.text.includes("$") && !/^[A-D][.、]/.test(x.text))
          .sort((a, b) => b.fontPt - a.fontPt)
          .slice(0, 8)
          .map((x) => ({ ...x, fontPt: +x.fontPt.toFixed(1) }))
      : [];
    const h = new Map<number, number>();
    for (const x of all) {
      const b = Math.round(x.fontPt * 2) / 2;
      h.set(b, (h.get(b) ?? 0) + 1);
    }
    const report: DocReport = {
      doc: d.id,
      pages: pageNos,
      blocks: all.length,
      bodyPt,
      bodyCount: hist?.count ?? 0,
      headingRatioMin: 1.2,
      headings,
      histogram: [...h.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    };
    reports.push(report);
    console.log(
      `· ${d.id} p${pageNos.join("/")}：${all.length} 块 ｜ 正文档 ${bodyPt ?? "-"}pt ×${hist?.count ?? 0} ｜ 标题块 ${headings.length}${headings[0] ? `（最大 ${headings[0].fontPt}pt ${headings[0].text}）` : ""}`,
    );
  }
  writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify({ version: 1, dpi: DPI, docs: reports }, null, 1));
  console.log(`\n报告：${join(OUT_DIR, "report.json")}`);
  return 0;
}

process.exit(main());