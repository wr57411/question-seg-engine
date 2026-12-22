// scripts/key-books-update.ts —— 重点维护书籍「随算法自动更新」一键命令。
//
// 背景（2026-12-17 用户需求）：反馈修复/算法更新后，重点维护书籍的快照不应停留在旧版本；
// 以前渲染的内容不会自动跟着更新。本命令把「重点书清单（key-books.json）」上的每一册按
// 当前代码重做一遍，并写报告：
//
//   ① 重转 layout：复用 `data/out/<doc>/oxr-response.json`（不调 OXR API、不花额度），
//      把当前 `oxr-convert.ts` 的修复应用到全册；先写到临时目录，图片下载失败（imageFail>0）
//      则整册放弃、保留旧 layout/images（绝不拿 missing.png 覆盖好图）。
//   ② 重导快照：调当前导出器（OXR 走 profile 导出器，其它走主链导出器），自动应用
//      corrections / ocr-headings / ocr-answer-repair / box-note-guard / ocrFill 过时过滤。
//   ③ 刷新 meta：`daily.ts --meta-only` 重算体检摘要（题数/页数/覆盖率等）。
//   ④ 重跑配对：全部册完成后跑一次 `bank-all.ts`（配对逻辑唯一实现在 build-bank）。
//   ⑤ 落报告：`data/key-books/report.md` + `last-run.json`。
//
// 用法：
//   npm run key-books:update                # 更新全部重点书
//   npm run key-books:update -- --only <docId>[,<docId>]   # 只更新指定册
//   npm run key-books:update -- --no-convert   # 跳过重转 layout（只重导快照+配对）
//   npm run key-books:update -- --no-bank      # 不重跑配对（调试单册时用）
//   npm run key-books:update -- --list         # 只打印重点书清单与新鲜度
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readKeyBooks, type KeyBook } from "./key-books.js";
import { convertOxrResponse, type OxrResponse } from "./oxr-convert.js";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_ROOT = join(ROOT, "data", "out");
const REPORT_DIR = join(ROOT, "data", "key-books");

const argv = process.argv.slice(2);
const hasFlag = (name: string): boolean => argv.includes(`--${name}`);
const argOf = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

interface DocRunResult {
  doc: string;
  title: string;
  converted: boolean;
  convertStats?: { pages: number; blocks: number; lines: number; imageOk: number; imageFail: number };
  exported: boolean;
  metaRefreshed: boolean;
  pages?: number;
  questions?: number;
  needsReview?: number;
  builtAt?: string;
  error?: string;
  ms: number;
}

function runNode(scriptRel: string, args: string[], env?: Record<string, string>): { ok: boolean; status: number | null; output: string } {
  const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, scriptRel), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, ...(env ?? {}) },
  });
  return { ok: r.status === 0, status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** 异步版（多册并行导出用：导出器是 CPU 密集，独立进程可吃多核）。 */
function runNodeAsync(
  scriptRel: string,
  args: string[],
  env?: Record<string, string>,
): Promise<{ ok: boolean; status: number | null; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, ["--import", "tsx", join(ROOT, scriptRel), ...args], {
      cwd: ROOT,
      env: { ...process.env, ...(env ?? {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => {
      out += d;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d: string) => {
      out += d;
    });
    child.on("error", (e) => resolvePromise({ ok: false, status: null, output: `${out}${String(e)}` }));
    child.on("close", (code) => resolvePromise({ ok: code === 0, status: code, output: out }));
  });
}

function originPdfOf(docId: string): string | null {
  const dir = join(OUT_ROOT, docId);
  for (const f of [`${docId}_origin.pdf`, "origin.pdf"]) {
    const p = join(dir, f);
    if (existsSync(p)) return p;
  }
  return null;
}

function readMetaStats(docId: string): { pages?: number; questions?: number; needsReview?: number; builtAt?: string } {
  try {
    const m = JSON.parse(readFileSync(join(OUT_ROOT, docId, "meta.json"), "utf8")) as {
      stats?: { pages?: number; questions?: number; needsReview?: number };
      build?: { builtAt?: string };
    };
    return { pages: m.stats?.pages, questions: m.stats?.questions, needsReview: m.stats?.needsReview, builtAt: m.build?.builtAt };
  } catch {
    return {};
  }
}

/** 用缓存 oxr-response 重转 layout（不调 API）；图片下载失败则整册放弃，不覆盖旧产物。 */
async function reconvertOxr(docId: string): Promise<{ ok: boolean; skipped?: boolean; stats?: DocRunResult["convertStats"]; error?: string }> {
  const respPath = join(OUT_ROOT, docId, "oxr-response.json");
  if (!existsSync(respPath)) return { ok: false, skipped: true };
  const tmpDir = join(ROOT, "tmp", "keybooks-convert", docId.replace(/[\\/:*?"<>|]/g, "_"));
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  try {
    const resp = JSON.parse(readFileSync(respPath, "utf8")) as OxrResponse;
    const conv = await convertOxrResponse(resp, { docId, outDir: tmpDir, originPdf: originPdfOf(docId) });
    const s = conv.stats;
    if (s.imageFail > 0) {
      return { ok: false, error: `图片下载失败 ${s.imageFail} 张，保留旧 layout/images（不覆盖好图）` };
    }
    writeFileSync(join(OUT_ROOT, docId, "layout.json"), JSON.stringify(conv.layout, null, 1));
    const srcImg = join(tmpDir, "images");
    const dstImg = join(OUT_ROOT, docId, "images");
    if (existsSync(srcImg)) {
      mkdirSync(dstImg, { recursive: true });
      for (const f of readdirSync(srcImg)) copyFileSync(join(srcImg, f), join(dstImg, f));
    }
    if (existsSync(join(tmpDir, "oxr-dedupe.json"))) {
      copyFileSync(join(tmpDir, "oxr-dedupe.json"), join(OUT_ROOT, docId, "oxr-dedupe.json"));
    }
    return { ok: true, stats: { pages: s.pages, blocks: s.blocks, lines: s.lines, imageOk: s.imageOk, imageFail: s.imageFail } };
  } catch (e) {
    return { ok: false, error: `重转失败：${String(e instanceof Error ? e.message : e).slice(0, 300)}` };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** 导出快照：OXR 册走 profile 导出器（受控差异），其它走主链导出器。 */
async function exportDoc(docId: string): Promise<{ ok: boolean; output: string; status: number | null }> {
  const outDir = join(OUT_ROOT, docId);
  const layoutPath = join(outDir, "layout.json");
  if (!existsSync(layoutPath)) return { ok: false, output: `缺少 layout.json：${layoutPath}`, status: null };
  let useProfile = true;
  try {
    const meta = JSON.parse(readFileSync(join(outDir, "meta.json"), "utf8")) as { source?: { parser?: string } };
    const parser = meta.source?.parser;
    if (parser && parser !== "oxr") useProfile = false;
  } catch {
    /* 缺 meta 按 OXR 处理 */
  }
  const r = useProfile
    ? await runNodeAsync("profiles/oxr-nomineru-v1/scripts/export-stages.ts", [docId, layoutPath, "--engine", "oxr"], { QSE_ENGINE: "oxr" })
    : await runNodeAsync("scripts/export-stages.ts", [docId, layoutPath]);
  return { ok: r.ok, output: r.output, status: r.status };
}

async function refreshMeta(docId: string): Promise<boolean> {
  const pdf = originPdfOf(docId);
  if (!pdf) return false;
  const r = await runNodeAsync("scripts/daily.ts", [pdf, "--id", docId, "--meta-only"]);
  return r.ok;
}

function printList(books: KeyBook[]): void {
  console.log(`重点维护书籍（key-books.json，${books.length} 本）：`);
  for (const b of books) {
    const exists = existsSync(join(OUT_ROOT, b.id, "stages.json"));
    const m = exists ? readMetaStats(b.id) : {};
    console.log(
      `  ${b.role === "answer" ? "答" : "题"} ${b.title}  [${b.id}]` +
        (exists ? `  ${m.pages ?? "?"}页 / ${m.questions ?? "?"}题 · builtAt ${m.builtAt ?? "?"}` : "  ⚠ 无快照"),
    );
  }
}

async function main(): Promise<void> {
  const books = readKeyBooks(ROOT);
  if (!books.length) {
    console.error(`读不到重点书清单（${join(ROOT, "key-books.json")}）：请先创建并填写 books[]`);
    process.exit(2);
  }
  if (hasFlag("list")) {
    printList(books);
    return;
  }
  const onlyArg = argOf("only");
  const only = onlyArg ? new Set(onlyArg.split(",").map((s) => s.trim()).filter(Boolean)) : null;
  const targets = only ? books.filter((b) => only.has(b.id)) : books;
  if (only && targets.length !== only.size) {
    const missing = [...only].filter((id) => !books.some((b) => b.id === id));
    console.error(`--only 里有不在重点书清单里的 docId：${missing.join("、")}`);
    process.exit(2);
  }
  const doConvert = !hasFlag("no-convert");
  const doBank = !hasFlag("no-bank");
  const jobs = Math.max(1, Math.min(6, Number(argOf("jobs") ?? 3) || 3));

  console.log(
    `[key-books:update] 目标 ${targets.length}/${books.length} 本（convert=${doConvert}，bank=${doBank}，并行=${jobs}）\n`,
  );
  const results: DocRunResult[] = new Array(targets.length);
  let next = 0;
  const processOne = async (b: KeyBook, slot: number): Promise<void> => {
    const t0 = Date.now();
    const res: DocRunResult = { doc: b.id, title: b.title, converted: false, exported: false, metaRefreshed: false, ms: 0 };
    const done = (): void => {
      res.ms = Date.now() - t0;
      results[slot] = res;
      console.log(
        res.error
          ? `· ${b.title}：⚠ ${res.error}`
          : `· ${b.title}：✓ 重转 ${res.converted ? `${res.convertStats?.lines ?? "?"} 行/图 ${res.convertStats?.imageOk ?? "?"}` : "跳过"}` +
              ` · ${res.pages ?? "?"} 页 / ${res.questions ?? "?"} 题 · 需校对 ${res.needsReview ?? "?"} · ${Math.round(res.ms / 1000)}s`,
      );
    };
    if (!existsSync(join(OUT_ROOT, b.id, "layout.json"))) {
      res.error = "缺少 layout.json（未生产过？）";
      done();
      return;
    }
    if (doConvert) {
      const c = await reconvertOxr(b.id);
      if (c.skipped) {
        res.convertStats = undefined;
      } else if (!c.ok) {
        res.error = c.error;
        done();
        return;
      } else {
        res.converted = true;
        res.convertStats = c.stats;
      }
    }
    const ex = await exportDoc(b.id);
    if (!ex.ok) {
      res.error = `重导失败（退出码 ${ex.status}）：${ex.output.slice(-240)}`;
      done();
      return;
    }
    res.exported = true;
    // B-129 彩色还原后处理：读原卷页图给 stages.json 块补 color 字段（失败不阻断导出，但要出声）
    const cr = await runNodeAsync("scripts/export-colors.ts", [b.id]);
    if (!cr.ok) console.log(`  ⚠ ${b.id} 颜色后处理失败（退出码 ${cr.status}）：${(cr.output ?? "").slice(-160)}`);
    res.metaRefreshed = await refreshMeta(b.id);
    Object.assign(res, readMetaStats(b.id));
    done();
  };
  await Promise.all(
    Array.from({ length: Math.min(jobs, targets.length) }, async () => {
      while (next < targets.length) {
        const idx = next++;
        const b = targets[idx];
        if (b) await processOne(b, idx);
      }
    }),
  );

  let bank: { ok: boolean; status: number | null; output: string } | null = null;
  if (doBank) {
    console.log("\n[key-books:update] 重跑配对 bank:all …");
    bank = runNode("scripts/bank-all.ts", []);
    console.log(bank.ok ? "  配对完成 ✓" : `  ⚠ 配对失败（退出码 ${bank.status}）：${bank.output.slice(-300)}`);
  }

  mkdirSync(REPORT_DIR, { recursive: true });
  const finishedAt = new Date().toISOString();
  const failed = results.filter((r) => r.error);
  const lines = [
    "# 重点维护书籍自动更新报告",
    "",
    `生成时间：${finishedAt}`,
    "",
    "| 书 | 重转 layout | 重导快照 | 页 / 题 | 需校对 | 耗时 | 结果 |",
    "|---|---|---|---:|---:|---:|---|",
  ];
  for (const r of results) {
    lines.push(
      `| ${r.title} | ${r.converted ? `✓ ${r.convertStats?.lines ?? "?"} 行` : r.error ? "—" : "跳过（无缓存）"} | ` +
        `${r.exported ? "✓" : "—"} | ${r.pages ?? "—"} / ${r.questions ?? "—"} | ${r.needsReview ?? "—"} | ` +
        `${Math.round(r.ms / 1000)}s | ${r.error ?? "成功"} |`,
    );
  }
  lines.push("", `配对（bank:all）：${bank ? (bank.ok ? "✓ 成功" : `⚠ 失败（退出码 ${bank.status}）`) : "未运行"}`, "");
  lines.push("> 重转复用 `data/out/<doc>/oxr-response.json`，不调 OXR API；产物明细见 `data/out/<doc>/stages.json`。", "");
  writeFileSync(join(REPORT_DIR, "report.md"), lines.join("\n"));
  writeFileSync(
    join(REPORT_DIR, "last-run.json"),
    `${JSON.stringify({ finishedAt, results, bankOk: bank?.ok ?? null }, null, 2)}\n`,
  );
  console.log(`\n报告：${join(REPORT_DIR, "report.md")}`);
  if (failed.length || (bank && !bank.ok)) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
