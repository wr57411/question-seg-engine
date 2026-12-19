// scripts/hybrid-figures.ts —— 混合补图：付费 SoMark 主结构 + 免费 OXR Picture 补漏图。
//
// 流程（2026-12-18 用户批准「混合补图」方向，对比实验见
// docs/evidence/2026-12-18-oxr-free-vs-paid-figure-recall.md）：
//   1. 用 scripts/lib/missing-figures.ts 在重点册页图上找「疑似漏图簇」→ 只对有候选的页调免费 OXR；
//   2. 用 qpdf 把候选页按批（默认 10 页/批，<10MB）拼成小 PDF 调
//      https://free-oxr.somark.cn/api/v1/parse/sync（免鉴权、同一时间只允许 1 个任务），
//      缓存到 data/out/<doc>/free-oxr-cache.json（重跑不再消耗请求）；
//   3. scripts/lib/hybrid-figures.ts 纯几何匹配：Picture 与候选簇重叠 ≥25% 且未被付费 image/qrcode 块覆盖；
//   4. 按 Picture bbox 从 pages/page-NNN.png 裁图（sips）落盘 images/hybrid-pNNN-k.png；
//   5. --apply 时把这些图以 corrections insert img（imgPlaced:true, auto:"free-oxr"）写入
//      corrections/<doc>.json，随后重导快照即生效（不改导出管线代码，天然可审计/可撤销）。
//
// 用法：
//   npm run hybrid:figures -- --doc=<docId>              # 拉取+匹配+写清单（不写 corrections）
//   npm run hybrid:figures -- --doc=<docId> --apply      # 同时写入 corrections/<doc>.json（幂等：先清旧 auto 条目）
//   npm run hybrid:figures -- --doc=<docId> --batch=10 --limit=20 --refresh
// 产物：data/out/<doc>/free-figures.json（匹配清单与统计）；data/out/<doc>/free-oxr-cache.json（API 缓存）
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { decodePngInk } from "./lib/inline-image-place.js";
import { MISSING_FIGURE_DEFAULTS, findMissingFigures } from "./lib/missing-figures.js";
import { cropRect, matchHybridPictures } from "./lib/hybrid-figures.js";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_ROOT = join(ROOT, "data", "out");
const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`);
const argOf = (name: string, def = ""): string => {
  const pref = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(pref));
  if (eq) return eq.slice(pref.length);
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : def;
};

const FREE_ENDPOINT = "https://free-oxr.somark.cn/api/v1/parse/sync";
/** 本脚本此前写入的自动补图块（corrections auto:"free-oxr"）：计算候选/既有图时忽略，保证重跑幂等可复现 */
const HYBRID_IMG_RE = /^hybrid-p\d+-\d+\.png$/;
const withoutHybrid = <T extends { kind?: string; img?: string }>(blocks: T[] | undefined): T[] =>
  (blocks ?? []).filter((b) => !(b.kind === "image" && typeof b.img === "string" && HYBRID_IMG_RE.test(b.img)));
const FREE_MAX_BYTES = 9_800_000; // 免费档单文件上限 10MB（留余量）
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface FreePage {
  /** 免费 OXR 响应里的 page_size（栅格像素，PDF 输入为 150dpi 光栅尺寸） */
  pageSize: { w: number; h: number };
  pictures: Array<[number, number, number, number]>;
  fetchedAt: string;
}
interface CacheFile {
  doc: string;
  pages: Record<string, FreePage>;
}

async function fetchFreeFiles(files: string[]): Promise<FreePage[]> {
  let lastErr = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const fd = new FormData();
      for (const f of files) {
        const buf = readFileSync(f);
        const type = f.endsWith(".pdf") ? "application/pdf" : "image/png";
        fd.append("file", new Blob([buf], { type }), f.split("/").pop() ?? "file");
      }
      fd.append("output_formats", "json");
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 120_000);
      const r = await fetch(FREE_ENDPOINT, { method: "POST", body: fd, signal: ctrl.signal });
      clearTimeout(timer);
      const text = await r.text();
      if (r.status === 429 || r.status >= 500) {
        lastErr = `HTTP ${r.status}: ${text.slice(0, 160)}`;
        await sleep(5000 * (attempt + 1));
        continue;
      }
      if (!r.ok) throw new Error(`免费 OXR HTTP ${r.status}: ${text.slice(0, 200)}`);
      const j = JSON.parse(text) as {
        code?: number;
        message?: string;
        data?: { result?: { outputs?: { json?: { pages?: Array<{ page_size?: { w: number; h: number }; blocks?: Array<{ type?: string; bbox?: number[] }> }> } } } };
      };
      if (j.code !== 0) {
        // 1133 = 上一任务仍在进行（免费档单并发），退避重试
        lastErr = `code=${j.code} ${j.message ?? ""}`;
        await sleep(4000 * (attempt + 1));
        continue;
      }
      const pages = j.data?.result?.outputs?.json?.pages;
      if (!pages?.length) throw new Error("免费 OXR 响应缺少 pages");
      return pages.map((pg) => ({
        pageSize: pg.page_size ?? { w: 0, h: 0 },
        pictures: (pg.blocks ?? [])
          .filter((b) => /^picture$/i.test(String(b.type ?? "")) && Array.isArray(b.bbox) && b.bbox.length >= 4)
          .map((b) => [b.bbox![0]!, b.bbox![1]!, b.bbox![2]!, b.bbox![3]!] as [number, number, number, number]),
        fetchedAt: new Date().toISOString(),
      }));
    } catch (e) {
      lastErr = String(e instanceof Error ? e.message : e);
      await sleep(3000 * (attempt + 1));
    }
  }
  throw new Error(`免费 OXR 解析失败（重试 6 次）：${lastErr}`);
}

function sipsCrop(src: string, dst: string, rect: { x: number; y: number; w: number; h: number }): void {
  // macOS 自带 sips：-c 高 宽 --cropOffset 顶 左（保留原图颜色，无需引入图像库）
  execFileSync("sips", ["-c", String(rect.h), String(rect.w), "--cropOffset", String(rect.y), String(rect.x), src, "--out", dst], {
    stdio: "ignore",
  });
}

async function main(): Promise<void> {
  const doc = argOf("doc");
  if (!doc) {
    console.error("用法：npm run hybrid:figures -- --doc=<docId> [--apply] [--batch=10] [--limit=N] [--refresh]");
    process.exit(2);
  }
  const dir = join(OUT_ROOT, doc);
  const stagesPath = join(dir, "stages.json");
  if (!existsSync(stagesPath)) {
    console.error(`缺少快照：${stagesPath}`);
    process.exit(2);
  }
  const stages = JSON.parse(readFileSync(stagesPath, "utf8")) as {
    pages?: Array<{ index: number; width: number; height: number; blocks?: Array<{ kind?: string; bbox?: number[]; text?: string; img?: string }> }>;
  };
  const pages = stages.pages ?? [];
  const batchSize = Math.max(1, Math.min(20, Number(argOf("batch", "10")) || 10));
  const limit = Number(argOf("limit", "0")) || 0;
  const refresh = flag("refresh");

  // 1) 疑似漏图簇（逐页，页栅格已解码）
  const candsByPage = new Map<number, Array<{ bbox: [number, number, number, number] }>>();
  for (const p of pages) {
    const pgPath = join(dir, "pages", `page-${String(p.index + 1).padStart(3, "0")}.png`);
    if (!existsSync(pgPath)) continue;
    const raster = decodePngInk(readFileSync(pgPath));
    const found = findMissingFigures(
      raster,
      { width: p.width, height: p.height, blocks: withoutHybrid(p.blocks) },
      MISSING_FIGURE_DEFAULTS,
    );
    if (found.length) candsByPage.set(p.index, found.map((f) => ({ bbox: f.bbox })));
  }
  console.log(
    `[hybrid] ${doc}: ${pages.length} 页，其中 ${candsByPage.size} 页有疑似漏图候选（共 ${[...candsByPage.values()].reduce((a, b) => a + b.length, 0)} 簇）`,
  );

  // 2) 免费 OXR 拉取（只拉有候选的页；缓存复用；qpdf 拼批减少请求）
  const cachePath = join(dir, "free-oxr-cache.json");
  let cache: CacheFile = { doc, pages: {} };
  if (existsSync(cachePath) && !refresh) {
    try {
      cache = JSON.parse(readFileSync(cachePath, "utf8")) as CacheFile;
    } catch {
      cache = { doc, pages: {} };
    }
  }
  const originPdf = [join(dir, "origin.pdf"), join(dir, `${doc}_origin.pdf`)].find((f) => existsSync(f));
  const todo = [...candsByPage.keys()].filter((idx) => !cache.pages[String(idx)]).sort((a, b) => a - b);
  const targets = limit > 0 ? todo.slice(0, limit) : todo;
  console.log(`[hybrid] 免费 OXR 待拉取 ${targets.length} 页（缓存命中 ${candsByPage.size - todo.length} 页，批量 ${batchSize} 页/请求）`);
  const tmpDir = join(ROOT, "tmp", "hybrid");
  mkdirSync(tmpDir, { recursive: true });
  let batchNo = 0;
  /** 处理一个候选页批次：必要时对半拆小直到 PDF <= 10MB；返回实际已缓存页数。 */
  const processBatch = async (batch: number[]): Promise<void> => {
    batchNo++;
    if (originPdf) {
      let cur = batch;
      for (;;) {
        const pdfPath = join(tmpDir, `${doc.replace(/[^\w\u4e00-\u9fa5-]/g, "_")}-b${batchNo}.pdf`);
        execFileSync("qpdf", ["--empty", "--pages", originPdf, cur.map((i) => i + 1).join(","), "--", pdfPath]);
        const sz = statSync(pdfPath).size;
        if (sz <= FREE_MAX_BYTES || cur.length === 1) {
          const results = await fetchFreeFiles([pdfPath]);
          rmSync(pdfPath, { force: true });
          cur.forEach((idx, k) => {
            const fp = results[k];
            if (fp) cache.pages[String(idx)] = fp;
          });
          writeFileSync(cachePath, JSON.stringify(cache));
          console.log(`[hybrid] 批完成 ${cur.length} 页（末页 p${cur[cur.length - 1]! + 1}），缓存 ${Object.keys(cache.pages).length} 页`);
          if (cur.length < batch.length) {
            // 拆小后剩下未请求的半批继续处理
            const rest = batch.filter((i) => !cur.includes(i));
            if (rest.length) await processBatch(rest);
          }
          return;
        }
        rmSync(pdfPath, { force: true });
        cur = cur.slice(0, Math.max(1, Math.floor(cur.length / 2)));
      }
    }
    // 无 origin.pdf 时退回逐页 PNG
    for (const idx of batch) {
      const pgPath = join(dir, "pages", `page-${String(idx + 1).padStart(3, "0")}.png`);
      const [fp] = await fetchFreeFiles([pgPath]);
      if (fp) cache.pages[String(idx)] = fp;
      writeFileSync(cachePath, JSON.stringify(cache));
    }
    console.log(`[hybrid] 批完成 ${batch.length} 页（PNG 逐页），缓存 ${Object.keys(cache.pages).length} 页`);
  };
  for (let off = 0; off < targets.length; off += batchSize) {
    await processBatch(targets.slice(off, off + batchSize));
  }

  // 3) 付费 SoMark qrcode 块（过滤二维码，不当作配图补）
  const qrcodeByPage = new Map<number, number[][]>();
  const oxrPath = join(dir, "oxr-response.json");
  if (existsSync(oxrPath)) {
    try {
      const ox = JSON.parse(readFileSync(oxrPath, "utf8")) as {
        pages?: Array<{ page_num?: number; page_size?: { w?: number; h?: number }; blocks?: Array<{ type?: string; bbox?: number[] }> }>;
      };
      const oxPages = ox.pages ?? [];
      const base = oxPages[0]?.page_num === 0 ? 0 : 1;
      for (const op of oxPages) {
        const pIdx = (op.page_num ?? 0) - base;
        const stPg = pages.find((p) => p.index === pIdx);
        if (!stPg || !op.page_size?.w || !op.page_size?.h) continue;
        const sx = stPg.width / op.page_size.w;
        const sy = stPg.height / op.page_size.h;
        const boxes = (op.blocks ?? [])
          .filter((b) => /^qrcode$/i.test(String(b.type ?? "")) && Array.isArray(b.bbox))
          .map((b) => [b.bbox![0]! * sx, b.bbox![1]! * sy, b.bbox![2]! * sx, b.bbox![3]! * sy]);
        if (boxes.length) qrcodeByPage.set(pIdx, boxes);
      }
    } catch {
      /* 无付费响应也能跑（只是不过滤二维码） */
    }
  }

  // 4) 匹配 + 裁图
  mkdirSync(join(dir, "images"), { recursive: true });
  const items: Array<{ page: number; index: number; img: string; bbox: number[]; candidateBbox: number[]; coverage: number; crop: string }> = [];
  for (const p of pages) {
    const cands = candsByPage.get(p.index);
    const fp = cache.pages[String(p.index)];
    if (!cands?.length || !fp || !fp.pageSize?.w || !fp.pageSize?.h) continue;
    const pgPng = join(dir, "pages", `page-${String(p.index + 1).padStart(3, "0")}.png`);
    const raster = decodePngInk(readFileSync(pgPng));
    const existing = withoutHybrid(p.blocks)
      .filter((b) => b.kind === "image" && Array.isArray(b.bbox))
      .map((b) => b.bbox as number[]);
    const matches = matchHybridPictures({
      candidates: cands,
      pictures: fp.pictures.map((bbox) => ({ bbox })),
      existingImages: existing,
      qrcodeBoxes: qrcodeByPage.get(p.index) ?? [],
      pageSize: { width: p.width, height: p.height },
      rasterSize: { width: fp.pageSize.w, height: fp.pageSize.h },
    });
    let k = 0;
    for (const m of matches) {
      k++;
      const imgName = `hybrid-p${String(p.index + 1).padStart(3, "0")}-${k}.png`;
      const rect = cropRect(m.bboxPt, { width: p.width, height: p.height }, { width: raster.width, height: raster.height }, 2);
      sipsCrop(pgPng, join(dir, "images", imgName), rect);
      const bboxPt = [
        Math.round(((rect.x * p.width) / raster.width) * 10) / 10,
        Math.round(((rect.y * p.height) / raster.height) * 10) / 10,
        Math.round((((rect.x + rect.w) * p.width) / raster.width) * 10) / 10,
        Math.round((((rect.y + rect.h) * p.height) / raster.height) * 10) / 10,
      ];
      items.push({
        page: p.index + 1,
        index: p.index,
        img: imgName,
        bbox: bboxPt,
        candidateBbox: m.candidateBbox.map((v) => Math.round(v * 10) / 10),
        coverage: Math.round(m.coverage * 100) / 100,
        crop: `${rect.w}x${rect.h}+${rect.x}+${rect.y}`,
      });
    }
  }
  const manifest = {
    doc,
    generatedAt: new Date().toISOString(),
    stats: {
      pagesScanned: pages.length,
      pagesWithCandidates: candsByPage.size,
      freePagesFetched: Object.keys(cache.pages).length,
      matched: items.length,
    },
    items,
  };
  writeFileSync(join(dir, "free-figures.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`[hybrid] 匹配到 ${items.length} 张漏图（清单 data/out/${doc}/free-figures.json）`);

  // 5) --apply：写入 corrections/<doc>.json（先清旧的 auto:"free-oxr" 条目，幂等）
  if (flag("apply")) {
    const corrPath = join(ROOT, "corrections", `${doc}.json`);
    if (!existsSync(corrPath)) {
      // 该册此前没有 corrections 清单：自动创建（只含 auto:free-oxr 条目，后续人工修正可继续追加）
      writeFileSync(
        corrPath,
        `${JSON.stringify({ docId: doc, generatedAt: new Date().toISOString(), basis: "混合补图自动生成（auto:free-oxr）；人工修正可继续追加", counts: { replace: 0, replace_text: 0, split: 0, replaceRegion: 0, insert: 0, total: 0 }, items: [] }, null, 2)}\n`,
      );
    }
    const corr = JSON.parse(readFileSync(corrPath, "utf8")) as {
      items: Array<Record<string, unknown>>;
      counts?: Record<string, number>;
      generatedAt?: string;
    };
    const manual = (corr.items ?? []).filter((it) => it.auto !== "free-oxr");
    // 保留上一轮被人工禁用（disabled:true）的自动条目：重跑 --apply 不得把它们复活
    const disabledAuto = new Map<string, Record<string, unknown>>();
    for (const it of corr.items ?? []) {
      if (it.auto === "free-oxr" && it.disabled === true && typeof it.img === "string") disabledAuto.set(it.img, it);
    }
    const autoItems = items.map((it) => {
      const prev = disabledAuto.get(it.img);
      return {
        page: it.page,
        kind: "insert",
        img: it.img,
        bbox: it.bbox,
        imgPlaced: true,
        auto: "free-oxr",
        ...(prev ? { disabled: true, disabledReason: prev.disabledReason ?? "人工禁用（重跑 hybrid --apply 保持禁用）" } : {}),
        from: "混合补图：付费 SoMark 漏图，免费 OXR Picture 检出并匹配疑似漏图簇（自动匹配，2026-12-18 对比实验 7/7 vs 0/7）",
        evidence: `free OXR Picture bbox→pt ${JSON.stringify(it.bbox)}；从原卷页图 pages/page-${String(it.page).padStart(3, "0")}.png 裁图 ${it.crop}（候选簇重叠 ${it.coverage}）`,
        verified: true,
      };
    });
    corr.items = [...manual, ...autoItems];
    const countBy = (k: string): number => corr.items.filter((it) => it.kind === k).length;
    corr.counts = {
      replace: countBy("replace"),
      replaceText: countBy("replace_text"),
      split: countBy("split"),
      replaceRegion: countBy("replace_region"),
      insert: countBy("insert"),
      total: corr.items.length,
      disabled: corr.items.filter((it) => it.disabled === true).length,
    };
    corr.generatedAt = new Date().toISOString();
    writeFileSync(corrPath, `${JSON.stringify(corr, null, 2)}\n`);
    console.log(`[hybrid] 已写入 ${autoItems.length} 条 auto:"free-oxr" insert → corrections/${doc}.json（保留人工条目 ${manual.length} 条）`);
  }
}

main().catch((e) => {
  console.error(String(e instanceof Error ? e.stack ?? e.message : e));
  process.exit(1);
});
