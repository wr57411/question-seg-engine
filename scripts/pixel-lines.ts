/**
 * pixel-lines.ts（CLI）—— 只读验证工具：对一页生成「像素真值行」并与现状（快照拆行）对照。
 *
 * 用法：
 *   npx tsx scripts/pixel-lines.ts --doc "<docId>" --page 20 [--dpi 300] [--json <out.json>] [--verbose]
 *
 * 只读：不改 data/out 快照、不写仓库；渲染的 300dpi 灰度页临时文件在 os.tmpdir() 自动清理。
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { renderPageGray } from "./lib/page-pixels.js";
import {
  alignLinesToText,
  clustersOfText,
  estimateFontPt,
  extractInkLines,
  pruneNonTextLines,
  type PtBox,
} from "./lib/pixel-lines.js";

const ROOT = join(import.meta.dirname, "..");

interface OxrBlock {
  type?: string;
  bbox?: number[];
  content?: string;
}

/** 读 OXR 响应页数组（兼容两种外形） */
function readOxrPages(raw: unknown): { blocks?: OxrBlock[]; page_size?: { w: number; h: number } | number[] }[] {
  const r = raw as Record<string, any>;
  if (Array.isArray(r.pages)) return r.pages;
  return r?.data?.result?.outputs?.json?.pages ?? [];
}

function oxrSize(ps: { w: number; h: number } | number[] | undefined): { w: number; h: number } {
  if (Array.isArray(ps)) return { w: Number(ps[0]) || 0, h: Number(ps[1]) || 0 };
  return { w: Number(ps?.w) || 0, h: Number(ps?.h) || 0 };
}

interface CompareStats {
  paragraphs: number;
  lineCountSame: number;
  failedAlign: number;
  inkLines: number;
  stageLines: number;
  x0ok: number;
  x0total: number;
  clustersOk: number;
  clustersTotal: number;
}

/** 删掉 OCR 塞进正文的 Markdown 图片描述（`![…](url)` 是插图，不是文字） */
function stripMarkdownImages(content: string): string {
  return content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[ \t]+\n/g, "\n").trim();
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const flag = (k: string): string | null => {
    const i = argv.indexOf(`--${k}`);
    return i >= 0 ? (argv[i + 1] ?? "") : null;
  };
  const doc = flag("doc");
  const page = Number(flag("page") ?? 0);
  if (!doc || !(page > 0)) {
    console.error('用法: pixel-lines.ts --doc "<docId>" --page <N> [--dpi 300] [--json out.json] [--verbose]');
    process.exit(2);
  }
  const dpi = Number(flag("dpi") ?? 300);
  const jsonOut = flag("json");
  const verbose = argv.includes("--verbose");
  const dir = join(ROOT, "data", "out", doc);
  const stages = JSON.parse(readFileSync(join(dir, "stages.json"), "utf8")) as {
    pages: { index: number; width: number; height: number; blocks?: { i: number; kind: string; bbox: number[]; text?: string }[] }[];
  };
  const pg = stages.pages.find((p) => p.index === page - 1) ?? stages.pages[page - 1]!;
  const img = renderPageGray(join(dir, "origin.pdf"), page, dpi);
  const oxrRaw = JSON.parse(readFileSync(join(dir, "oxr-response.json"), "utf8"));
  const oxrPages = readOxrPages(oxrRaw);
  const op = oxrPages[page - 1];
  const ps = oxrSize(op?.page_size);
  if (!op || !ps.w) {
    console.error(`OXR 响应里没有第 ${page} 页`);
    process.exit(1);
  }
  const sx = pg.width / ps.w;
  const sy = pg.height / ps.h;

  const stats: CompareStats = {
    paragraphs: 0,
    lineCountSame: 0,
    failedAlign: 0,
    inkLines: 0,
    stageLines: 0,
    x0ok: 0,
    x0total: 0,
    clustersOk: 0,
    clustersTotal: 0,
  };
  const records: {
    bi: number;
    type: string;
    bbox: number[];
    contentPreview: string;
    fontPt: number | null;
    inkLineCount: number;
    stageLineCount: number;
    sameCount: boolean;
    cost: number | null;
    lines: { text: string; x0: number; x1: number; y0: number; y1: number; clusterCount: number; stageX0?: number }[];
  }[] = [];

  // 页面上的图片/图表块：从文字块 bbox 的行带投影里挖掉，避免浮动插图把多行正文粘成一条高带。
  // 两处来源：OXR 的 picture/image/figure，以及 stages 里已定位的 image 块（OXR 常把图漏标）。
  const excludeBoxes: PtBox[] = [];
  for (const b of op.blocks ?? []) {
    if (/picture|image|figure/i.test(String(b.type ?? "")) && Array.isArray(b.bbox) && b.bbox.length >= 4) {
      excludeBoxes.push([b.bbox![0]! * sx, b.bbox![1]! * sy, b.bbox![2]! * sx, b.bbox![3]! * sy]);
    }
  }
  for (const b of pg.blocks ?? []) {
    if (/image|picture|figure/i.test(String(b.kind ?? "")) && Array.isArray(b.bbox) && b.bbox.length >= 4) {
      excludeBoxes.push([b.bbox[0]!, b.bbox[1]!, b.bbox[2]!, b.bbox[3]!]);
    }
  }

  for (const [bi, b] of (op.blocks ?? []).entries()) {
    const ty = String(b.type ?? "").toLowerCase();
    const content = String(b.content ?? "");
    if (!["text", "choice", "title"].includes(ty) || !Array.isArray(b.bbox) || b.bbox.length < 4) continue;
    const textContent = stripMarkdownImages(content);
    if (textContent.length < 2) continue;
    const bb: PtBox = [b.bbox[0]! * sx, b.bbox[1]! * sy, b.bbox[2]! * sx, b.bbox[3]! * sy];
    let ink = extractInkLines(img, pg.width, pg.height, bb, { excludeBoxes });
    if (!ink.length) continue;
    const font = estimateFontPt(ink);
    const fontPt = font?.fontPt ?? null;
    // 剔除非文字细带（装饰横线/公式残线/白字色底徽章碎点）；整块没有可用黑墨就跳过，不算对齐失败
    ink = pruneNonTextLines(ink, fontPt);
    if (!ink.length) continue;
    // 即使量不到字号峰（短标题/粗体），也走统一兜底，不再整段返回 cost=null
    const aligned = alignLinesToText(textContent, ink, fontPt ?? 0);
    if (aligned.cost === null) stats.failedAlign++;
    // 现状（快照）同一段落框里的行块：bbox 中心落在 OXR 框内
    const cur = (pg.blocks ?? [])
      .filter((k) => {
        if (k.kind !== "text" || typeof k.text !== "string" || k.text.trim().length < 1) return false;
        const cx = (k.bbox[0]! + k.bbox[2]!) / 2;
        const cy = (k.bbox[1]! + k.bbox[3]!) / 2;
        return cx > bb[0] - 2 && cx < bb[2] + 2 && cy > bb[1] - 2 && cy < bb[3] + 2;
      })
      .sort((a, c) => a.bbox[1]! - c.bbox[1]!);

    stats.paragraphs++;
    stats.inkLines += ink.length;
    stats.stageLines += cur.length;
    const same = ink.length === cur.length;
    if (same) stats.lineCountSame++;
    if (same) {
      for (let i = 0; i < ink.length; i++) {
        const L = ink[i]!;
        const C = cur[i]!;
        stats.x0total++;
        if (Math.abs(L.x0 - C.bbox[0]!) <= 1.5) stats.x0ok++;
        if (aligned.lines[i]) {
          const cu = clustersOfText(aligned.lines[i]!.text);
          stats.clustersTotal++;
          if (Math.abs(L.clusters.length - cu) <= 1) stats.clustersOk++;
        }
      }
    }
    records.push({
      bi,
      type: ty,
      bbox: bb.map((v) => +v.toFixed(1)),
      contentPreview: content.slice(0, 40),
      fontPt,
      inkLineCount: ink.length,
      stageLineCount: cur.length,
      sameCount: same,
      cost: aligned.cost,
      lines: ink.map((L, i) => ({
        text: aligned.lines[i]?.text ?? "",
        x0: +L.x0.toFixed(1),
        x1: +L.x1.toFixed(1),
        y0: +L.y0.toFixed(1),
        y1: +L.y1.toFixed(1),
        clusterCount: L.clusters.length,
        stageX0: cur[i] ? +cur[i]!.bbox[0]!.toFixed(1) : undefined,
      })),
    });
    if (verbose) {
      console.log(
        `\n[${bi}] ${ty} 框 ${bb.map((v) => v.toFixed(0)).join(",")} 字号≈${fontPt?.toFixed(1) ?? "?"}pt  像素行 ${ink.length} / 现状 ${cur.length} ${same ? "同" : "异"}  cost=${aligned.cost?.toFixed(2) ?? "-"}`,
      );
      for (const [i, L] of ink.entries()) {
        const tx = aligned.lines[i]?.text ?? "";
        console.log(
          `   行${i + 1}: y ${L.y0.toFixed(1)}–${L.y1.toFixed(1)} x ${L.x0.toFixed(1)}–${L.x1.toFixed(1)} 字块 ${L.clusters.length} 宽估 ${
            aligned.estWidths[i]?.toFixed(1) ?? "-"
          } 现状x0 ${cur[i]?.bbox[0]?.toFixed(1) ?? "-"} | ${tx}`,
        );
      }
    }
  }

  const summary = {
    doc,
    page,
    dpi,
    pageSize: [pg.width, pg.height],
    ...stats,
    lineCountSameRate: stats.paragraphs ? +(stats.lineCountSame / stats.paragraphs).toFixed(3) : 0,
    x0Rate: stats.x0total ? +(stats.x0ok / stats.x0total).toFixed(3) : 0,
    clusterRate: stats.clustersTotal ? +(stats.clustersOk / stats.clustersTotal).toFixed(3) : 0,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (jsonOut) {
    mkdirSync(dirname(jsonOut), { recursive: true });
    writeFileSync(jsonOut, JSON.stringify({ summary, records }, null, 1));
    console.log("saved", jsonOut);
  }
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  main().catch((e: unknown) => {
    console.error(`✖ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}