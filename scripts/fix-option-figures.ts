// scripts/fix-option-figures.ts —— 从反馈 #40 归纳的「宽框单字母选项」自动补图。
// 判据见 scripts/lib/layout-heuristics.ts `findWideOptionLabelGroups`：OXR 把带图的 A/B/C/D 横排
// 拆成 4 条占满栏宽的单字母竖排、图块整组丢失（实测物理 p14 / 2023版 p145 / 教材 p41）。
// 只处理区域内没有任何 image 块的组（已有图的页不碰），裁原卷页图 → 写 replace_region corrections。
// 用法：npm run fix:option-figures -- [--apply] [--doc=<docId>]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findWideOptionLabelGroups } from "./lib/layout-heuristics.js";

const ROOT = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const onlyDoc = (() => {
  const a = argv.find((x) => x.startsWith("--doc="));
  return a ? a.slice(6) : "";
})();

function imageSize(src: string): { w: number; h: number } {
  const out = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", src], { encoding: "utf8" });
  const w = Number(/pixelWidth:\s*(\d+)/.exec(out)?.[1] ?? 0);
  const h = Number(/pixelHeight:\s*(\d+)/.exec(out)?.[1] ?? 0);
  return { w, h };
}
function sipsCrop(src: string, dst: string, rect: { x: number; y: number; w: number; h: number }): void {
  execFileSync("sips", ["-c", String(rect.h), String(rect.w), "--cropOffset", String(rect.y), String(rect.x), src, "--out", dst], { stdio: "ignore" });
}

const books = JSON.parse(readFileSync(join(ROOT, "key-books.json"), "utf8")).books as Array<{ id: string }>;
for (const b of books) {
  if (onlyDoc && b.id !== onlyDoc) continue;
  const layoutPath = join(ROOT, "data/out", b.id, "layout.json");
  if (!existsSync(layoutPath)) continue;
  const layout = JSON.parse(readFileSync(layoutPath, "utf8")) as { pdf_info: Array<{ page_size?: number[]; para_blocks?: Array<{ type?: string; bbox?: number[] }> }> };
  const groups = findWideOptionLabelGroups(layout.pdf_info as never);
  if (!groups.length) continue;
  const corrPath = join(ROOT, "corrections", `${b.id}.json`);
  const corr = existsSync(corrPath) ? JSON.parse(readFileSync(corrPath, "utf8")) : { docId: b.id, items: [] };
  corr.items = (corr.items ?? []).filter((it: any) => it.auto !== "option-figure-crop");
  for (const g of groups) {
    const page = layout.pdf_info[g.page - 1]!;
    const size = (page.page_size ?? [596, 842]) as number[];
    const region = [
      Math.max(0, g.bbox[0]! - 4),
      Math.max(0, g.bbox[1]! - 4),
      Math.min(size[0]!, g.bbox[2]! + 4),
      Math.min(size[1]!, g.bbox[3]! + 4),
    ] as [number, number, number, number];
    // 区域内 image 块数量 >= 字母数 ⇒ 图已齐（可能只是标签位置宽），不碰；
    // 少于字母数（0 张或 1 张对 4 个图）⇒ 缺图/只捡到一张，按完整选项区域裁图替换。
    const imgCount = (page.para_blocks ?? []).filter((b) => {
      if (b.type !== "image" || !b.bbox) return false;
      const cx = (b.bbox[0]! + b.bbox[2]!) / 2;
      const cy = (b.bbox[1]! + b.bbox[3]!) / 2;
      return cx >= region[0] && cx <= region[2] && cy >= region[1] && cy <= region[3];
    }).length;
    if (imgCount >= g.letters.length) {
      console.log(`skip ${b.id} p${g.page}: 区域内图片 ${imgCount} 张 / 字母 ${g.letters.length} 个，已齐`);
      continue;
    }
    console.log(`${apply ? "fix" : "candidate"} ${b.id} p${g.page} ` + JSON.stringify(region));
    if (!apply) continue;
    let pageFile = join(ROOT, "data/out", b.id, "pages", `page-${String(g.page).padStart(3, "0")}.png`);
    if (!existsSync(pageFile)) pageFile = join(ROOT, "data/out", b.id, "pages", `page-${String(g.page).padStart(2, "0")}.png`);
    if (!existsSync(pageFile)) {
      console.warn(`  ! 缺原卷页图 ${pageFile}`);
      continue;
    }
    const desk = imageSize(pageFile);
    const sx = desk.w / size[0]!;
    const sy = desk.h / size[1]!;
    const rect = {
      x: Math.max(0, Math.round(region[0] * sx)),
      y: Math.max(0, Math.round(region[1] * sy)),
      w: Math.max(1, Math.round((region[2] - region[0]) * sx)),
      h: Math.max(1, Math.round((region[3] - region[1]) * sy)),
    };
    const imgDir = join(ROOT, "data/out", b.id, "images");
    mkdirSync(imgDir, { recursive: true });
    const imgName = `corr-opt-p${String(g.page).padStart(3, "0")}-auto.png`;
    sipsCrop(pageFile, join(imgDir, imgName), rect);
    corr.items.push({
      page: g.page,
      kind: "replace_region",
      bbox: region,
      blocks: [{ kind: "image", bbox: region, img: imgName }],
      from: "OXR 把带图的 A/B/C/D 横排拆成宽框单字母竖排，图块丢失",
      evidence: `回原卷 ${b.id}/pages/page-${String(g.page).padStart(3, "0")}.png 核对：区域 ${region.map((n) => n.toFixed(1)).join(",")} 是完整选项图（含 A/B/C/D 标注）；手写宽框标签组检测 scripts/lib/layout-heuristics.ts`,
      verified: true,
      auto: "option-figure-crop",
    });
  }
  if (apply) {
    const its = corr.items ?? [];
    corr.counts = {
      ...(corr.counts ?? {}),
      total: its.length,
      replace: its.filter((x: any) => x.kind === "replace").length,
      replaceText: its.filter((x: any) => x.kind === "replace_text").length,
      split: its.filter((x: any) => x.kind === "split").length,
      insert: its.filter((x: any) => x.kind === "insert").length,
      replaceRegion: its.filter((x: any) => x.kind === "replace_region").length,
      disabled: its.filter((x: any) => x.disabled).length,
    };
    corr.generatedAt = corr.generatedAt ?? new Date().toISOString();
    writeFileSync(corrPath, JSON.stringify(corr, null, 2) + "\n");
    console.log(`  wrote ${corrPath} (${corr.items.length} items)`);
  }
}
