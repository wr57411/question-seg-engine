#!/usr/bin/env tsx
/**
 * 单页诊断：把「原卷像素真值行尝试 / OXR 原始块 / stages 成品块 / 几何违规」并排打出来。
 *
 * 用法（在仓库根目录运行）：
 *   npx tsx .workbuddy/skills/qseg-layout-fix/scripts/diagnose-page.ts <docId> <pageNo1based> [keyword]
 *
 * 例：
 *   npx tsx .workbuddy/skills/qseg-layout-fix/scripts/diagnose-page.ts "物理_教材基础连答案6维解析册" 140 "串反并同"
 *
 * 页码是 1-based（与 pages/page-NNN.png 一致）。
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const docId = process.argv[2];
const pageNo = Number(process.argv[3]);
const keyword = process.argv[4] ?? "";
if (!docId || !Number.isInteger(pageNo) || pageNo < 1) {
  console.error("用法: npx tsx .workbuddy/skills/qseg-layout-fix/scripts/diagnose-page.ts <docId> <pageNo1based> [keyword]");
  process.exit(2);
}

const outDir = join(ROOT, "data", "out", docId);
const respPath = join(outDir, "oxr-response.json");
const stagesPath = join(outDir, "stages.json");
if (!existsSync(respPath)) {
  console.error(`缺少 ${respPath}（先确认 docId 是否有 OXR 快照）`);
  process.exit(2);
}
const pdfCandidates = [`${docId}_origin.pdf`, "origin.pdf"].map((f) => join(outDir, f));
const pdfPath = pdfCandidates.find((p) => existsSync(p));

const { renderPageGray } = await import(pathToFileURL(join(ROOT, "scripts/lib/page-pixels.ts")).href);
const { extractInkLines, pruneNonTextLines, estimateFontPt, alignLinesToText, lineWidthsBalanced } = await import(
  pathToFileURL(join(ROOT, "scripts/lib/pixel-lines.ts")).href
);
const { emWidthOf, renderedTextOf } = await import(pathToFileURL(join(ROOT, "stages/font-metrics.js")).href);

const RESPONSE = JSON.parse(readFileSync(respPath, "utf8")) as any;
const page = RESPONSE.pages?.[pageNo - 1];
if (!page) {
  console.error(`oxr-response.json 没有第 ${pageNo} 页（共 ${RESPONSE.pages?.length ?? 0} 页）`);
  process.exit(2);
}
const PAGE_W = 596;
const pageSize = page.page_size ?? { w: 1160, h: 1734 };
const k = PAGE_W / (pageSize.w || 1160);
const PAGE_H = Number(((PAGE_W * (pageSize.h || 1734)) / (pageSize.w || 1160)).toFixed(1));
const norm = (v: string): string => v.replace(/\s+/g, "").replace(/\$/g, "");
const emOf = (s: string): number => Number(emWidthOf(renderedTextOf(s)));

const stage = existsSync(stagesPath) ? (JSON.parse(readFileSync(stagesPath, "utf8")) as any) : null;
const stagePage = stage?.pages?.find((p: any) => p.index === pageNo - 1);
const stageBlocks: any[] = stagePage?.blocks ?? [];
const matches = (s: string | undefined): boolean => (keyword ? String(s ?? "").includes(keyword) : true);

console.log(`\n=== ${docId} · p${pageNo} · page ${PAGE_W}×${PAGE_H}pt (OXR ${pageSize.w}×${pageSize.h}, k=${k.toFixed(4)}) ===`);
console.log(`origin.pdf: ${pdfPath ?? "缺失（不会做像素对齐）"}`);
if (!stagePage) console.log("stages.json: 缺该页或文件不存在（先重导）");

console.log(`\n--- OXR 原始块（${keyword ? `含关键词「${keyword}」` : "前 30 个 text 块"}） ---`);
const gray = pdfPath ? renderPageGray(pdfPath, pageNo, 300) : null;
const blocks: any[] = page.blocks ?? [];
const picked = blocks
  .filter((b) => matches(b.content) && (keyword || /^(text|choice|title)$/i.test(String(b.type ?? ""))))
  .slice(0, keyword ? 12 : 30);
for (const b of picked) {
  const bbox = (b.bbox as number[]).map((v) => v * k) as [number, number, number, number];
  const text = String(b.content ?? "");
  const type = String(b.type ?? "").toLowerCase();
  console.log(`\n[${b.idx ?? "?"}] type=${type} bbox=${JSON.stringify(bbox.map((x) => Number(x.toFixed(1))))} len=${text.length}`);
  console.log(`  text: ${JSON.stringify(text.slice(0, 110))}`);
  if (!gray) continue;
  let ink: any[] = extractInkLines(gray, PAGE_W, PAGE_H, bbox);
  const fontEst = ink.length ? estimateFontPt(ink) : null;
  const fontPt = fontEst?.fontPt ?? null;
  ink = ink.length ? pruneNonTextLines(ink, fontPt) : [];
  const aligned = ink.length ? alignLinesToText(text, ink, fontPt ?? 0) : { cost: null, lines: [] };
  const fs = Math.min(36, Math.max(4, fontPt ?? 9));
  const estW = emOf(text) * fs;
  const inkW = aligned.lines.reduce((acc: number, l: any) => acc + Math.max(0, l.x1 - l.x0), 0);
  const widthOk = inkW > 0 && estW <= inkW * 1.8 + 15;
  const hardLines = text.split(/\n+/).filter((x) => x.trim().length > 0).length;
  const newlineOk = !text.includes("\n") || aligned.lines.length >= hardLines;
  const estWidths: number[] = (aligned as any).estWidths ?? [];
  const lineBalanceOk = lineWidthsBalanced(
    estWidths,
    ink.map((l: any) => Math.max(0, l.x1 - l.x0)),
  );
  const parasOk =
    aligned.cost !== null &&
    aligned.lines.length === ink.length &&
    aligned.lines.every((l: any) => l.text.trim().length > 0 && (l.text.match(/\$/g) ?? []).length % 2 === 0) &&
    norm(aligned.lines.map((l: any) => l.text).join("")) === norm(text);
  console.log(
    `  像素: inkLines=${ink.length} font=${fontPt ? fontPt.toFixed(2) : "?"} alignCost=${aligned.cost} alignedLines=${aligned.lines.length} ` +
      `estW=${estW.toFixed(1)} inkW=${inkW.toFixed(1)} widthOk=${widthOk} newlineOk=${newlineOk} lineBalanceOk=${lineBalanceOk} => ${widthOk && newlineOk && lineBalanceOk && parasOk ? "可接入" : "fallback 旧折行"}`,
  );
  if (ink.length && ink.length <= 8) {
    console.log("  ink: " + ink.map((l: any) => `[y${l.y0.toFixed(1)}-${l.y1.toFixed(1)} x${l.x0.toFixed(1)}-${l.x1.toFixed(1)}]`).join(" "));
    if (estWidths.length) console.log("  行估算宽: " + estWidths.map((w: number) => w.toFixed(0)).join(" / "));
  }
}

console.log(`\n--- stages 成品块（${keyword ? `含关键词「${keyword}」` : "前 30 个"}，共 ${stageBlocks.length} 块） ---`);
const sPicked = stageBlocks.filter((b) => matches(b.text)).slice(0, keyword ? 20 : 30);
for (const b of sPicked) {
  console.log(`i=${b.i} kind=${b.kind} bbox=${JSON.stringify((b.bbox ?? []).map((x: number) => Number(x.toFixed(1))))} ${JSON.stringify(String(b.text ?? "").slice(0, 90))}`);
}

const reportPath = join(ROOT, "tmp", "geometry-audit", "report.json");
if (existsSync(reportPath)) {
  try {
    const rep = JSON.parse(readFileSync(reportPath, "utf8")) as any;
    const vs = (rep.violations ?? []).filter((v: any) => v.doc === docId && v.page === pageNo);
    console.log(`\n--- 最近一次几何审计该页违规（${vs.length} 条） ---`);
    for (const v of vs) console.log(`[${v.rule}] i=${v.i ?? "-"} ${v.detail}`);
  } catch {
    /* 报告损坏忽略 */
  }
}
console.log("");