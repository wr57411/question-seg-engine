/**
 * oxr-client.ts —— OXR（SoMark）解析 API 客户端 + 自动分片
 *
 * 免费档限制（docs/oxr-evaluation.md §0）：**单文件 ≤10MB、≤20 页**，免注册、`api_key` 不校验。
 * 实测原卷普遍超标（「1 直线运动」16 页却 11.5MB；答案册 187 页 61.9MB）⇒
 * **分片是通用解**：拆分同时压低页数与体积，不必依赖用户 key 走正式版。
 *
 * 分片用 qpdf 按页段提取（pdfseparate+pdfunite 批量拼接会产出损坏 PDF，已弃用）→
 * 逐片上传 → 按页序合并 pages[]，并把 `page_num` 重写为全局序号；返回页数与请求不符直接失败。
 *
 * 不引入任何新依赖（Node 内置 fetch / FormData / Blob）。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { OxrResponse } from "./oxr-convert.js";

/**
 * 解析通道：**只允许 SoMark 正式版**（2026-12-07 用户定案）。
 *
 * 为什么删掉免费档默认值：旧代码在没配 `OXR_BASE_URL` 时**静默降级**到免费档
 * （`free-oxr.somark.cn`，key 不校验），而免费档与正式版的响应形态、块类型都不同
 * （实测同一批书：免费档只有 Title/Text/Table/Formula/Picture/Caption，正式版另有
 * blank/choice/header/footer 等）。静默换通道正是项目红线「不静默失败」禁止的形态，
 * 且会让「这本书为什么切得差」无法归因。
 *
 * ⇒ 现要求显式配置；缺配置就在调用时**响亮失败**，不回退。
 */
const BASE_URL_RAW = (process.env.OXR_BASE_URL ?? "").trim();
const API_KEY = (process.env.OXR_API_KEY ?? "").trim();
/** 未配置，或配置指向免费档，一律视为不可用 */
const FREE_CHANNEL = BASE_URL_RAW === "" || BASE_URL_RAW.includes("free-oxr");
const BASE_URL = BASE_URL_RAW.replace(/\/$/, "");
const FORMAL = !FREE_CHANNEL;
const ENDPOINT = `${BASE_URL}/parse/sync`;
/** 免费档硬限制；正式版单文件上限 200MB / 300 页（2026-12-16 服务端 code=1132 实测） */
const MAX_BYTES = FORMAL ? 200 * 1024 * 1024 : 10 * 1024 * 1024;
// 正式版实测上限：2026-12-16 答案册 328 页/107.7MB 单片直传被服务端 code=1132 拒：
// 「文件最大支持 200M/300 页,请分割后解析」⇒ 页数上限 300（此前误写 2000）。
const MAX_PAGES = FORMAL ? 300 : 20;
/** 单片上传超时（免费档排队，实测 15 页约 2 分钟） */
const TIMEOUT_MS = 420_000;

/** 是否需要分片（导出给单测：正式版 200MiB/300 页；免费档 10MiB/20 页） */
export function shouldSplitPdf(totalPages: number, bytes: number, formal: boolean = FORMAL): boolean {
  const maxBytes = formal ? 200 * 1024 * 1024 : 10 * 1024 * 1024;
  const maxPages = formal ? 300 : 20;
  return totalPages > maxPages || bytes > maxBytes;
}

interface Page {
  page_num?: number;
  page_size?: { w?: number; h?: number } | number[];
  blocks?: unknown[];
}

export interface ParseOptions {
  /** 进度回调 */
  onProgress?: (msg: string) => void;
  /** 最多重试次数（默认 2，共 3 次尝试） */
  retries?: number;
}

function pdfPageCount(pdfPath: string): number {
  const out = execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" });
  const m = /^Pages:\s+(\d+)/m.exec(out);
  if (!m?.[1]) throw new Error(`读不到页数：${pdfPath}`);
  return Number(m[1]);
}

/**
 * 用 qpdf 精确提取 [from, to]（1-based，含两端）页。
 *
 * ⚠️ 2026-12-16 实测：旧实现 pdfseparate 拆页 + pdfunite 合批，253 页的大批会被
 * pdfunite 写成损坏 PDF（qpdf --check：page 236.. 报 ignoring non-stream in an array of
 * streams），OXR 仍 200 返回但 148 页 blocks=[]（静默丢页）。qpdf 提取产物无语法错误。
 * 无 qpdf 且需要分片时直接响亮失败，不再退回会产出坏文件的老路径。
 */
function slicePdf(pdfPath: string, from: number, to: number, tmpDir: string): { path: string; bytes: number } {
  const out = join(tmpDir, `part-${from}-${to}.pdf`);
  try {
    execFileSync("qpdf", ["--empty", "--pages", pdfPath, `${from}-${to}`, "--", out], { stdio: "ignore" });
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      throw new Error("分片需要 qpdf（pdfunite 大数据量会产出损坏 PDF、导致 OXR 静默丢页；请安装 qpdf）");
    }
    throw new Error(`qpdf 切片失败（第 ${from}–${to} 页）：${err?.message ?? e}`);
  }
  return { path: out, bytes: statSync(out).size };
}

/** 上传单片并解析 */
async function parseOne(pdfPath: string, retries: number): Promise<Page[]> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const form = new FormData();
      form.append("api_key", API_KEY);
      form.append("file", new Blob([readFileSync(pdfPath)], { type: "application/pdf" }), basename(pdfPath));
      form.append(FORMAL ? "output_formats[]" : "formats[]", "json");
      // ── 显式声明输出口径（2026-12-07，依据 docs/refs/somark/api/sync.md）──────────
      // 为什么不依赖服务端默认值：`feature_config` 的 `enable_inline_image` 直接决定
      // 「正文里的图还给不给你」—— 实测 false 会让《磁场》的正文图从 20 张掉到 15 张
      // （figure 块恒为 33，减少的是**被丢弃**，不是转为独立块）。
      // 不显式传就等于把内容是否丢失交给别人的默认值，属于「静默失败」，
      // 故此处逐项写死（`DECISIONS §127` 同一条思路）。
      //
      // 注意：这两个字段的值必须是 **JSON 字符串**（multipart 扁平字段），
      // 写成 `feature_config[enable_inline_image]=false` 这种嵌套键会被服务端静默忽略。
      form.append(
        "element_formats",
        JSON.stringify({ image: "url", formula: "latex", table: "html", cs: "image" }),
      );
      form.append(
        "feature_config",
        JSON.stringify({
          enable_inline_image: true, // 必须 true：false 会丢掉正文里的图
          enable_table_image: true, // 表格内图必须保留
          enable_image_understanding: true, // 生成 alt 描述（图注/可检索性依赖它）
          keep_header_footer: false, // 页眉页脚丢弃（放入 discarded_blocks，不静默删）
        }),
      );

      const resp = await fetch(ENDPOINT, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as OxrResponse & { code?: number; message?: string };
      if (typeof json.code === "number" && json.code !== 0) {
        throw new Error(`业务错误 code=${json.code} ${json.message ?? ""}`);
      }
      const pages =
        json.data?.result?.outputs?.json?.pages ??
        json.result?.outputs?.json?.pages ??
        json.pages ??
        [];
      if (pages.length === 0) throw new Error("响应里没有 pages[]");
      return pages;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
  throw new Error(`解析失败（已重试 ${retries} 次）：${lastErr instanceof Error ? lastErr.message : lastErr}`);
}

/**
 * 解析 PDF（自动分片），返回合并后的 OXR 响应。
 * 合并后 `page_num` 为**全局页序**（从 1 开始），与输入 PDF 页序一致。
 */
/**
 * 通道守卫：没有正式版配置就**失败**，绝不静默回退免费档。
 * 导出为纯函数便于测试（不需要真发请求）。
 */
export function assertPaidChannel(): void {
  if (FREE_CHANNEL) {
    throw new Error(
      "拒绝使用免费 OXR 通道（项目规定：解析一律走 SoMark 正式版）。\n" +
        "请设置 OXR_BASE_URL（正式版地址）与 OXR_API_KEY 后重试。\n" +
        "免费档与正式版响应形态不同，静默降级会让切分结果无法归因。",
    );
  }
  if (API_KEY === "") {
    throw new Error("已配置 OXR_BASE_URL 但缺少 OXR_API_KEY（正式版必须带 key）。");
  }
}

export async function parsePdfWithOxr(pdfPath: string, opts: ParseOptions = {}): Promise<OxrResponse> {
  assertPaidChannel();
  const log = opts.onProgress ?? (() => {});
  const retries = opts.retries ?? 2;
  const total = pdfPageCount(pdfPath);
  const bytes = statSync(pdfPath).size;
  log(
    `原卷 ${total} 页 / ${(bytes / 1024 / 1024).toFixed(1)}MB` +
      `（${FORMAL ? "正式版" : `免费档限 ${MAX_PAGES} 页 / 10MB`}）`,
  );

  const needsSplit = shouldSplitPdf(total, bytes);
  if (!needsSplit) {
    log("单片直传…");
    const pages = await parseOne(pdfPath, retries);
    return { pages: pages as never };
  }

  // ---- 分片 ----
  const tmpDir = join("data", "_oxr-split");
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  try {
    log("拆分 PDF（qpdf 按页段提取）…");
    const merged: Page[] = [];
    let from = 1;
    let part = 0;
    while (from <= total) {
      // 先按上限切，若体积超限就减半重试（下限 1 页）
      let size = Math.min(MAX_PAGES, total - from + 1);
      let piece = slicePdf(pdfPath, from, from + size - 1, tmpDir);
      while (piece.bytes > MAX_BYTES && size > 1) {
        size = Math.max(1, Math.floor(size / 2));
        piece = slicePdf(pdfPath, from, from + size - 1, tmpDir);
      }
      if (piece.bytes > MAX_BYTES) {
        throw new Error(
          `即使单片 1 页仍超 10MB（第 ${from} 页，${(piece.bytes / 1024 / 1024).toFixed(1)}MB）` +
            `——该页可能是高分辨率扫描图，需先降采样。`,
        );
      }
      part++;
      log(`  第 ${part} 片：第 ${from}–${from + size - 1} 页（${(piece.bytes / 1024 / 1024).toFixed(1)}MB）上传…`);
      const pages = await parseOne(piece.path, retries);
      if (pages.length !== size) {
        throw new Error(
          `OXR 分片返回页数不符：第 ${from}–${from + size - 1} 页请求 ${size} 页，实回 ${pages.length} 页（不静默接受残缺响应）`,
        );
      }
      // 全局页序重写
      pages.forEach((p, i) => merged.push({ ...p, page_num: from + i }));
      from += size;
    }
    log(`合并 ${part} 片 ⇒ ${merged.length} 页`);
    return { pages: merged as never };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
