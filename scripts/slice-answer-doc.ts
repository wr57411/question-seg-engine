// scripts/slice-answer-doc.ts
/**
 * 多合一答案册拆出独立答案分册（可复用脚本，2026-12-16）。
 *
 * 场景：一本解析册同时包含两本/多本题册的答案（如《基础双练 6维解析册》p83–173 是
 * 《高考基础练》的答案，p2–81 是《教材基础练》的答案）。配对按「一个题册 doc × 一个答案 doc」
 * 做，需要把后半本拆成独立答案册产物。
 *
 * 做法（不重调 OXR API）：
 *  - 从源 `layout.json` 切出指定页范围并重排 `page_idx`；
 *  - 从源 `ocr-page-fill.json` 切出对应页并重排 `page`（供 OCR 补行/结构兜底继续生效）；
 *  - qpdf 切出对应页 PDF 作为原卷副本（页图/墨迹覆盖继续可算）；复制 images/；
 *  - 写最小 meta.json（kind=answer），调用 profile 导出器生成 questions/stages/meta。
 *
 * 用法：
 *   npm run answer:slice -- --from <源docId> --to <新docId> --pages 83-173 [--label "答案册 · …"] [--force]
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_ROOT = join(ROOT, "data", "out");

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const has = (name: string): boolean => process.argv.includes(`--${name}`);

function main(): void {
  const from = flag("from");
  const to = flag("to");
  const pagesArg = flag("pages");
  if (!from || !to || !pagesArg) {
    console.error('用法：npm run answer:slice -- --from <源docId> --to <新docId> --pages 83-173 [--label "…"] [--force]');
    process.exit(2);
  }
  const m = /^(\d+)-(\d+)$/.exec(pagesArg);
  if (!m) {
    console.error("--pages 需要 1-based 闭区间，如 83-173");
    process.exit(2);
  }
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (!(start >= 1 && end >= start)) {
    console.error("--pages 范围非法");
    process.exit(2);
  }
  const srcDir = join(OUT_ROOT, from);
  const dstDir = join(OUT_ROOT, to);
  const layoutPath = join(srcDir, "layout.json");
  if (!existsSync(layoutPath)) {
    console.error(`源产物缺少 layout.json：${layoutPath}`);
    process.exit(2);
  }
  if (existsSync(dstDir) && !has("force")) {
    console.error(`目标已存在：${dstDir}（加 --force 覆盖）`);
    process.exit(2);
  }
  mkdirSync(dstDir, { recursive: true });

  // 1) layout 子集（page_idx 重排为 0..n-1）
  const lay = JSON.parse(readFileSync(layoutPath, "utf8")) as { pdf_info?: Record<string, unknown>[] };
  const all = Array.isArray(lay.pdf_info) ? lay.pdf_info : [];
  if (end > all.length) {
    console.error(`页范围超出源页数：${end} > ${all.length}`);
    process.exit(2);
  }
  const sub = all.slice(start - 1, end).map((pg, i) => ({ ...pg, page_idx: i }));
  writeFileSync(join(dstDir, "layout.json"), JSON.stringify({ pdf_info: sub }));

  // 2) OCR 子集（page 重排为原 page-(start-1)）
  const ocrPath = join(srcDir, "ocr-page-fill.json");
  if (existsSync(ocrPath)) {
    const ocr = JSON.parse(readFileSync(ocrPath, "utf8")) as { pages?: { page: number }[] };
    const pages = (ocr.pages ?? [])
      .filter((p) => p.page >= start - 1 && p.page <= end - 1)
      .map((p) => ({ ...p, page: p.page - (start - 1) }));
    writeFileSync(join(dstDir, "ocr-page-fill.json"), JSON.stringify({ ...ocr, pages }));
  }

  // 3) 原卷 PDF 子集（qpdf）
  const srcPdf = [join(srcDir, `${from}_origin.pdf`), join(srcDir, "origin.pdf")].find((p) => existsSync(p));
  if (srcPdf) {
    const dstPdf = join(dstDir, `${to}_origin.pdf`);
    const r = spawnSync("qpdf", ["--empty", "--pages", srcPdf, `${start}-${end}`, "--", dstPdf], { encoding: "utf8" });
    if (r.status !== 0) {
      console.error(`qpdf 切片失败：${r.stderr || r.stdout}`);
      process.exit(2);
    }
  } else {
    console.warn("⚠ 源目录没有原卷 PDF，跳过原卷副本（墨迹/页图会降级）");
  }

  // 4) images 复制（保留 layout 中图片引用）
  const srcImg = join(srcDir, "images");
  if (existsSync(srcImg)) cpSync(srcImg, join(dstDir, "images"), { recursive: true });

  // 5) 最小 meta + 导出
  const label = flag("label") ?? `答案册 · ${to}`;
  writeFileSync(
    join(dstDir, "meta.json"),
    `${JSON.stringify(
      {
        id: to,
        label,
        kind: "answer",
        importedAt: new Date().toISOString(),
        source: { pdf: true, parser: "oxr", ocr: existsSync(ocrPath) ? "page" : "skipped" },
        stats: {},
        health: { level: "ok", short: "", issues: [] },
      },
      null,
      2,
    )}\n`,
  );
  const exp = spawnSync(
    process.execPath,
    ["--import", "tsx", join(ROOT, "profiles", "oxr-nomineru-v1", "scripts", "export-stages.ts"), to, join(dstDir, "layout.json"), "--engine", "oxr"],
    { cwd: ROOT, encoding: "utf8", stdio: "inherit", env: { ...process.env, QSE_ENGINE: "oxr" } },
  );
  if (exp.status !== 0) {
    console.error(`导出失败（退出码 ${exp.status}）`);
    process.exit(1);
  }
  // 刷新 meta 统计
  const pdf = join(dstDir, `${to}_origin.pdf`);
  if (existsSync(pdf)) {
    spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "scripts", "daily.ts"), pdf, "--id", to, "--meta-only"], {
      cwd: ROOT,
      encoding: "utf8",
    });
  }
  const q = JSON.parse(readFileSync(join(dstDir, "questions.json"), "utf8")) as unknown[];
  console.log(`✅ 已生成 ${to}：${start}-${end} 页 → ${q.length} 条`);
}

main();
