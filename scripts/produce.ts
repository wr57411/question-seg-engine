// scripts/produce.ts
/**
 * 一键数字化生产：题册 PDF + 对应答案册 PDF → OXR 生产源产物 → 配对 → 人工核查清单。
 *
 * 设计契约见 `.agent/specs/2026-12-16-produce-command.md`：
 * - 只做编排：每册仍跑 `scripts/daily.ts --parser oxr`（产 layout/stages/questions/meta）；
 *   配对仍跑 `scripts/bank-all.ts`（配对逻辑唯一实现 `scripts/build-bank.ts`），不在这里重写。
 * - 文件校验：存在/常规文件/非空/.pdf 扩展名 + `%PDF-` 魔数/非同一文件/非同一 docId。
 * - 同名产物保护：已有 `data/out/<docId>` 但原卷副本与输入 hash 不同 / 无可核对副本 / parser 非
 *   OXR ⇒ 拒绝覆盖（除非显式 `--force-parse` 且原卷相同）；重跑同一输入自动复用。
 * - 绑定：用户给出的「题册 + 对应答案」视为显式意图，自动追加 `{quiz, answer, verified:false}`；
 *   已有不同绑定 / excluded / unbound 一律 conflict 报给人，不静默修改。
 * - 失败隔离：单对失败不影响后续对；本对失败若本次新增了绑定则回滚并重跑 bank:all 清合并库。
 * - 断点续跑：台账 `data/produce/ledger.jsonl` + 磁盘产物校验；已有完整 OXR 产物且原卷 hash
 *   一致则跳过该册，不再调用 OXR。
 * - 人工核查：配对产物 `data/out/bank/<quizDoc>.unpaired.json` 由 build-bank 生成（含未配对
 *   与 needs_review 质检项），对比页「人工核查 → 无答案」页签直接消费，无需额外步骤。
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ProduceArgError,
  decideBinding,
  loadManifest,
  parseProduceArgs,
  usageText,
  validatePairFiles,
  type BindingDecision,
  type BindingsFile,
  type PairInput,
  type ProduceOptions,
  type ValidatedPair,
} from "./lib/produce-lib.js";
import { assertPaidChannel } from "./oxr-client.js";
import { PAIR_QUALITY_MIN, pairQualityByDoc } from "./pair-quality.js";
import { repairPair } from "./lib/pair-repair.js";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_ROOT = join(ROOT, "data", "out");
const BANK_DIR = join(OUT_ROOT, "bank");
const BINDINGS_PATH = join(ROOT, "bank-bindings.json");
const REVIEW_URL_BASE = "http://localhost:4173/stages/?doc=";

/* ── 失败分类 ── */

class PairStepError extends Error {
  retryable: boolean;
  quota429: boolean;
  constructor(message: string, opts: { retryable?: boolean; quota429?: boolean } = {}) {
    super(message);
    this.name = "PairStepError";
    this.retryable = opts.retryable === true;
    this.quota429 = opts.quota429 === true;
  }
}

interface DocMeta {
  id?: string;
  label?: string;
  kind?: string;
  source?: { pdf?: boolean; parser?: string; ocr?: string };
  stats?: {
    pages?: number;
    questions?: number;
    groups?: number;
    needsReview?: number;
    ocrFilled?: number;
    missingNumberGroups?: number;
    ocrInputErrors?: number;
    correctionsUnverified?: number;
    inkCoveragePct?: number | null;
    [k: string]: unknown;
  };
  health?: { level?: string; short?: string; issues?: string[] };
  ocrError?: string | null;
  build?: { builtAt?: string; engine?: string };
}

interface DocOutcome {
  role: "quiz" | "answer";
  path: string;
  docId: string;
  hash: string;
  skipped: boolean;
  pages: number;
  questions: number;
  needsReview: number;
  warnings: string[];
  builtAt: string | null;
}

interface PairResult {
  source: string;
  pairId: string;
  quiz: { path: string; docId: string; hash?: string; skipped?: boolean; pages?: number; questions?: number; warnings?: string[] };
  answer: { path: string; docId: string; hash?: string; skipped?: boolean; pages?: number; questions?: number; warnings?: string[] };
  status: "done" | "failed" | "skipped";
  error?: string;
  binding?: { action: string; reason?: string };
  pairing?: {
    ok: boolean;
    metric: number | null;
    matched: number | null;
    total: number | null;
    counts?: { unmatchedQuiz?: number; needsReview?: number; reviewItems?: number; unmatchedAns?: number };
    violations?: string[];
    notes?: string[];
    reviewFile?: string;
  };
  reviewUrl?: string;
  startedAt: string;
  finishedAt: string;
}

interface ProduceEvent {
  at: string;
  pairId: string;
  quizDoc: string;
  answerDoc: string;
  step: "pair-start" | "doc" | "bind" | "pair" | "done" | "pair-failed";
  status?: "ok" | "failed" | "skipped" | "warning";
  docId?: string;
  role?: "quiz" | "answer";
  error?: string;
  detail?: Record<string, unknown>;
}

/* ── 通用工具 ── */

function nowIso(): string {
  return new Date().toISOString();
}

function safeName(s: string): string {
  return s.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 120) || "doc";
}

function tail(s: string, n: number): string {
  const t = s.trim();
  return t.length > n ? `…${t.slice(-n)}` : t;
}

function readMeta(outDir: string): DocMeta | null {
  try {
    return JSON.parse(readFileSync(join(outDir, "meta.json"), "utf8")) as DocMeta;
  } catch {
    return null;
  }
}

function readJsonFile<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (e) {
    throw new PairStepError(`读取/解析失败：${path}（${e instanceof Error ? e.message : e}）`);
  }
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolveHash, reject) => {
    const h = createHash("sha256");
    const s = createReadStream(path);
    s.on("error", reject);
    s.on("data", (chunk) => h.update(chunk));
    s.on("end", () => resolveHash(h.digest("hex")));
  });
}

function appendLedger(path: string, ev: ProduceEvent): void {
  mkdirSync(dirname(path), { recursive: true });
  try {
    appendFileSync(path, `${JSON.stringify(ev)}\n`);
  } catch {
    /* 台账写失败不覆盖主流程；调用方仍有控制台与报告 */
  }
}

function runNodeScript(scriptRel: string, args: string[], logPath: string): { ok: boolean; status: number | null; output: string } {
  const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, scriptRel), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    writeFileSync(logPath, output);
  } catch {
    /* 日志写失败不掩盖子进程结果 */
  }
  return { ok: r.status === 0, status: r.status, output };
}

function hasCommand(cmd: string): boolean {
  const r = spawnSync(cmd, ["-v"], { stdio: "ignore" });
  return !(r.error && (r.error as NodeJS.ErrnoException).code === "ENOENT");
}

function toolStatus(): { ok: boolean; issues: string[] } {
  const required = ["pdfinfo", "pdftoppm", "qpdf"];
  const issues = required.filter((c) => !hasCommand(c)).map((c) => `缺少命令 ${c}（poppler-utils）`);
  return { ok: issues.length === 0, issues };
}

function oxrEnvStatus(): { ok: boolean; error?: string } {
  try {
    assertPaidChannel();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function warningsOf(meta: DocMeta): string[] {
  const w: string[] = [];
  if (meta.ocrError) w.push(`OCR 补行失败：${String(meta.ocrError).slice(0, 160)}`);
  else if (meta.source?.ocr === "failed") w.push("OCR 补行失败");
  else if (meta.source?.ocr === "skipped") w.push("OCR 未跑（凭据缺失或 --no-ocr）");
  const s = meta.stats ?? {};
  if (typeof s.needsReview === "number" && s.needsReview > 0) w.push(`${s.needsReview} 题需人工校对`);
  if (typeof s.missingNumberGroups === "number" && s.missingNumberGroups > 0) w.push(`${s.missingNumberGroups} 组题号不连续`);
  if (typeof s.ocrInputErrors === "number" && s.ocrInputErrors > 0) w.push(`OCR 产物解析错误 ${s.ocrInputErrors} 处`);
  if (typeof s.correctionsUnverified === "number" && s.correctionsUnverified > 0) {
    w.push(`${s.correctionsUnverified} 条人工修正未核对`);
  }
  return w;
}

function findOriginPdf(outDir: string, docId: string): string | null {
  for (const f of [`${docId}_origin.pdf`, "origin.pdf"]) {
    const p = join(outDir, f);
    if (existsSync(p)) return p;
  }
  return null;
}

/* ── 逐册生产 ── */

async function ensureDoc(
  role: "quiz" | "answer",
  fileAbs: string,
  docId: string,
  inputHash: string,
  opts: ProduceOptions,
  stateDir: string,
): Promise<DocOutcome> {
  const outDir = join(OUT_ROOT, docId);
  const metaPath = join(outDir, "meta.json");
  const questionsPath = join(outDir, "questions.json");
  const stagesPath = join(outDir, "stages.json");
  const layoutPath = join(outDir, "layout.json");
  const cachedResponse = join(outDir, "oxr-response.json");

  // 已有同名产物：原卷副本必须与本次输入逐字节一致，否则拒绝覆盖（防同名不同书）
  if (existsSync(outDir)) {
    const origin = findOriginPdf(outDir, docId);
    if (origin) {
      const originHash = await hashFile(origin);
      if (originHash !== inputHash) {
        throw new PairStepError(
          `同名产物冲突：data/out/${docId} 的原卷副本与本次输入 sha256 不同；不覆盖。请改文件名（docId）或先人工处理`,
        );
      }
    } else if (existsSync(metaPath) || existsSync(stagesPath) || existsSync(questionsPath)) {
      throw new PairStepError(
        `同名产物冲突：data/out/${docId} 已有产物但无原卷副本（*_origin.pdf/origin.pdf）可比对；不覆盖。请改文件名或人工确认后处理`,
      );
    }
  }

  const metaExisting = readMeta(outDir);
  const complete =
    existsSync(metaPath) && existsSync(questionsPath) && existsSync(stagesPath) && existsSync(layoutPath);

  if (complete && metaExisting && !opts.force && !opts.forceParse) {
    const parserExisting = metaExisting.source?.parser ?? "unknown";
    if (parserExisting === "oxr") {
      if (metaExisting.kind && metaExisting.kind !== role) {
        throw new PairStepError(
          `同名产物冲突：data/out/${docId} 的 kind=${metaExisting.kind}，本次是 ${role}；不覆盖`,
        );
      }
      let qs: unknown;
      try {
        qs = JSON.parse(readFileSync(questionsPath, "utf8"));
      } catch (e) {
        throw new PairStepError(`已有产物 questions.json 读取失败：${e instanceof Error ? e.message : e}`);
      }
      if (!Array.isArray(qs) || qs.length === 0) {
        throw new PairStepError(`既有产物 0 题（data/out/${docId}），不再重复调用 OXR；请排查切分或原卷后加 --force 重跑`);
      }
      return {
        role,
        path: fileAbs,
        docId,
        hash: inputHash,
        skipped: true,
        pages: Number(metaExisting.stats?.pages ?? 0),
        questions: qs.length,
        needsReview: Number(metaExisting.stats?.needsReview ?? 0),
        warnings: warningsOf(metaExisting),
        builtAt: metaExisting.build?.builtAt ?? null,
      };
    }
    if (!opts.forceParse) {
      throw new PairStepError(
        `已有同名产物 ${docId} 的 parser=${parserExisting}（不是 OXR）；拒绝复用。如确认用 OXR 重建覆盖，加 --force-parse`,
      );
    }
  }

  // 运行 daily（唯一生产入口）
  const args = [fileAbs, "--id", docId, "--kind", role, "--parser", "oxr"];
  if (opts.noOcr) args.push("--no-ocr");
  if (opts.forceParse) {
    args.push("--force-parse");
  } else if (existsSync(cachedResponse)) {
    // 复用缓存响应：不重复计费；也避免 daily 在「layout 已存在」时把 OXR 册误记 prebuilt
    args.push("--reuse-oxr");
  } else if (opts.reuseOxr) {
    throw new PairStepError("指定了 --reuse-oxr 但该册没有 data/out/<docId>/oxr-response.json");
  }
  const logPath = join(stateDir, "logs", `${safeName(docId)}.log`);
  const r = runNodeScript("scripts/daily.ts", args, logPath);
  if (!r.ok) {
    const quota = /HTTP 429/.test(r.output);
    throw new PairStepError(
      `OXR 生产失败（${role} ${docId}，退出码 ${r.status ?? "?"}）：${tail(r.output, 500)}（完整日志 ${logPath}）`,
      { retryable: !quota, quota429: quota },
    );
  }

  // 产物自检（不信退出码 0）
  const meta = readMeta(outDir);
  if (!meta) throw new PairStepError(`生产结束但缺少/损坏 meta.json：${metaPath}`);
  if (meta.source?.parser !== "oxr") {
    throw new PairStepError(
      `生产结束但 parser=${meta.source?.parser ?? "?"}（不是 oxr）——可能命中了已有非 OXR layout；请检查 ${outDir}`,
    );
  }
  if (meta.kind && meta.kind !== role) {
    throw new PairStepError(`生产结束但 meta.kind=${meta.kind}，本次要求 ${role}（${outDir}）`);
  }
  let qs: unknown;
  try {
    qs = JSON.parse(readFileSync(questionsPath, "utf8"));
  } catch (e) {
    throw new PairStepError(`生产结束但 questions.json 读取失败：${e instanceof Error ? e.message : e}`);
  }
  if (!Array.isArray(qs) || qs.length === 0) {
    throw new PairStepError(
      `生产结束但切出 0 题（${docId}）；检查 OXR 响应与版式，日志 ${logPath}`,
    );
  }
  if (!existsSync(stagesPath)) throw new PairStepError(`生产结束但缺少 stages.json：${stagesPath}`);

  return {
    role,
    path: fileAbs,
    docId,
    hash: inputHash,
    skipped: false,
    pages: Number(meta.stats?.pages ?? 0),
    questions: qs.length,
    needsReview: Number(meta.stats?.needsReview ?? 0),
    warnings: warningsOf(meta),
    builtAt: meta.build?.builtAt ?? null,
  };
}

/* ── 绑定读写 ── */

function readBindings(): BindingsFile {
  if (!existsSync(BINDINGS_PATH)) throw new PairStepError(`缺少 ${BINDINGS_PATH}（配对必须显式绑定）`);
  const j = readJsonFile<BindingsFile>(BINDINGS_PATH);
  if (!j || !Array.isArray(j.bindings)) throw new PairStepError(`${BINDINGS_PATH} 缺 bindings 数组`);
  return j;
}

function writeFileAtomic(path: string, content: string): void {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

function applyBinding(decision: BindingDecision, stateDir: string, quizDoc: string): { backupPath?: string } {
  if (decision.action === "exists") return {};
  mkdirSync(join(stateDir, "backups"), { recursive: true });
  const backupPath = join(
    stateDir,
    "backups",
    `bank-bindings-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${safeName(quizDoc)}.json`,
  );
  writeFileSync(backupPath, readFileSync(BINDINGS_PATH, "utf8"));
  writeFileAtomic(BINDINGS_PATH, `${JSON.stringify(decision.next, null, 2)}\n`);
  return { backupPath };
}

function rollbackBinding(backupPath: string): void {
  writeFileAtomic(BINDINGS_PATH, readFileSync(backupPath, "utf8"));
}

/* ── 配对结果评估（不重写配对算法，读 bank-all 产物） ── */

interface PairEvaluation {
  ok: boolean;
  fresh: boolean;
  violations: string[];
  quality: { median: number; ok: boolean; n: number } | null;
  notes: string[];
  unpaired: {
    generatedAt?: string;
    total?: number;
    matched?: number;
    counts?: { unmatchedQuiz?: number; needsReview?: number; reviewItems?: number; unmatchedAns?: number };
    unmatched?: unknown[];
  } | null;
  unpairedPath: string;
  reportPath: string;
}

function evaluatePair(quizDoc: string, pairStartMs: number): PairEvaluation {
  const unpairedPath = join(BANK_DIR, `${quizDoc}.unpaired.json`);
  const reportPath = join(BANK_DIR, `${quizDoc}.report.md`);
  const notes: string[] = [];
  let unpaired: PairEvaluation["unpaired"] = null;
  let fresh = false;
  try {
    const j = JSON.parse(readFileSync(unpairedPath, "utf8")) as NonNullable<PairEvaluation["unpaired"]>;
    unpaired = j;
    const t = Date.parse(String(j.generatedAt ?? ""));
    fresh = Number.isFinite(t) && t >= pairStartMs - 2000;
  } catch {
    unpaired = null;
  }
  let violations: string[] = [];
  if (existsSync(reportPath)) {
    const txt = readFileSync(reportPath, "utf8");
    violations = [...txt.matchAll(/^- ✗ (.+)$/gm)].map((m) => m[1]!.trim());
  }
  let quality: PairEvaluation["quality"] = null;
  try {
    const bank = JSON.parse(readFileSync(join(BANK_DIR, "bank.json"), "utf8")) as {
      quizDoc?: string;
      stem?: string;
      answerText?: string;
    }[];
    const mine = bank.filter((e) => e?.quizDoc === quizDoc);
    const q = pairQualityByDoc(mine).get(quizDoc);
    if (q) quality = { median: q.median, ok: q.ok, n: q.n };
  } catch {
    quality = null;
  }
  const shapeOk = !!unpaired && Array.isArray(unpaired.unmatched);
  if (!fresh) notes.push("unpaired.json 未刷新（build-bank 未产出或提前退出）");
  if (!shapeOk) notes.push("unpaired.json 缺失或形状非法");
  if (!quality) {
    const first = (unpaired?.unmatched?.[0] ?? null) as { reason?: string } | null;
    notes.push(
      first?.reason
        ? `0 条配对（无法用内容尺子复核；未配对原因示例：${String(first.reason).slice(0, 120)}）`
        : "bank.json 中无本对条目（0 条配对，无法用内容尺子复核）",
    );
  }
  const ok = fresh && shapeOk && violations.length === 0 && quality?.ok === true;
  return { ok, fresh, violations, quality, notes, unpaired, unpairedPath, reportPath };
}

/* ── 单对处理 ── */

async function processPair(
  pair: ValidatedPair,
  opts: ProduceOptions,
  stateDir: string,
  ledgerPath: string,
): Promise<PairResult> {
  const startedAt = nowIso();
  const pairId = `${pair.quizDoc} → ${pair.answerDoc}`;
  const emit = (ev: Omit<ProduceEvent, "at" | "pairId" | "quizDoc" | "answerDoc">): void =>
    appendLedger(ledgerPath, { at: nowIso(), pairId, quizDoc: pair.quizDoc, answerDoc: pair.answerDoc, ...ev });

  emit({ step: "pair-start", status: "ok" });
  console.log(`\n=== ${pairId} ===`);
  console.log(`  题册: ${pair.quizAbs}`);
  console.log(`  答案: ${pair.answerAbs}`);

  // 1) 两个输入的 sha256（构建前先算，用于同名保护）
  let quizHash = "";
  let answerHash = "";
  try {
    [quizHash, answerHash] = await Promise.all([hashFile(pair.quizAbs), hashFile(pair.answerAbs)]);
  } catch (e) {
    throw new PairStepError(`计算输入 sha256 失败：${e instanceof Error ? e.message : e}`);
  }

  // 2) 逐册 OXR 生产（已有完整 OXR 产物 + 原卷 hash 一致 ⇒ 跳过）
  const quizDoc = await ensureDoc("quiz", pair.quizAbs, pair.quizDoc, quizHash, opts, stateDir);
  emit({
    step: "doc",
    status: quizDoc.skipped ? "skipped" : "ok",
    docId: quizDoc.docId,
    role: "quiz",
    detail: { pages: quizDoc.pages, questions: quizDoc.questions, needsReview: quizDoc.needsReview, warnings: quizDoc.warnings },
  });
  console.log(
    `  ${quizDoc.skipped ? "· 题册产物已存在且原卷 hash 一致，跳过生产" : "✅ 题册生产完成"}：` +
      `${quizDoc.docId} · ${quizDoc.pages} 页 / ${quizDoc.questions} 题` +
      (quizDoc.warnings.length ? `（提示：${quizDoc.warnings.join("；")}）` : ""),
  );

  const answerDoc = await ensureDoc("answer", pair.answerAbs, pair.answerDoc, answerHash, opts, stateDir);
  emit({
    step: "doc",
    status: answerDoc.skipped ? "skipped" : "ok",
    docId: answerDoc.docId,
    role: "answer",
    detail: { pages: answerDoc.pages, questions: answerDoc.questions, needsReview: answerDoc.needsReview, warnings: answerDoc.warnings },
  });
  console.log(
    `  ${answerDoc.skipped ? "· 答案册产物已存在且原卷 hash 一致，跳过生产" : "✅ 答案册生产完成"}：` +
      `${answerDoc.docId} · ${answerDoc.pages} 页 / ${answerDoc.questions} 题` +
      (answerDoc.warnings.length ? `（提示：${answerDoc.warnings.join("；")}）` : ""),
  );

  // 3) 绑定登记（显式绑定；冲突不覆盖）
  const currentBindings = readBindings();
  const decision = decideBinding(currentBindings, {
    quiz: pair.quizDoc,
    answer: pair.answerDoc,
    ...(pair.quizChapter ? { quizChapter: pair.quizChapter } : {}),
  });
  if (decision.action === "conflict") {
    emit({ step: "bind", status: "failed", error: decision.reason });
    throw new PairStepError(`绑定冲突：${decision.reason ?? "未知原因"}`);
  }
  let backupPath: string | undefined;
  if (decision.action === "add" || decision.action === "updated") {
    backupPath = applyBinding(decision, stateDir, pair.quizDoc).backupPath;
  }
  emit({ step: "bind", status: "ok", detail: { action: decision.action } });
  console.log(
    decision.action === "exists"
      ? "  · 绑定已存在（同题册同答案），复用"
      : decision.action === "updated"
        ? "  · 绑定已更新（补 quizChapter）"
        : "  · 已登记新绑定（verified:false，待人工核对）",
  );

  // 4) 配对（唯一实现 bank-all → build-bank）
  const pairStartMs = Date.now();
  const bankLog = join(stateDir, "logs", `bank-all-${safeName(pair.quizDoc)}.log`);
  const bankRes = runNodeScript("scripts/bank-all.ts", [], bankLog);

  // 5) 按本对产物判定（bank-all 可能因其他旧绑定失败而非 0，本对仍可能通过）
  let ev = evaluatePair(pair.quizDoc, pairStartMs);
  // 5.1) 配对率未到 100%：自动重导两册（复用 layout + OCR 答案条目补回）后重跑配对。
  //      新书首次生产时 daily 已用新导出器；这里覆盖「既有产物被跳过/旧引擎产物」的情况。
  if (ev.ok && ev.unpaired && Number(ev.unpaired.matched ?? 0) < Number(ev.unpaired.total ?? 0)) {
    const repairStart = Date.now();
    const rr = repairPair(pair.quizDoc, pair.answerDoc, { reexport: true, ocrMissing: false });
    const ev2 = evaluatePair(pair.quizDoc, repairStart);
    const prefix = rr.docs.reduce((a, d) => a + d.prefixRepaired, 0);
    const tail = rr.docs.reduce((a, d) => a + d.tailInjected, 0);
    const ghost = rr.docs.reduce((a, d) => a + d.ghostsRemoved, 0);
    const repairNote =
      `自动修复：题号前缀 ${prefix} · 页尾标题 ${tail} · 幽灵块 ${ghost}；` +
      `配对 ${ev.unpaired.matched ?? "?"}/${ev.unpaired.total ?? "?"} → ${ev2.unpaired?.matched ?? "?"}/${ev2.unpaired?.total ?? "?"}`;
    if (ev2.ok) {
      ev = ev2;
      ev.notes.push(repairNote);
    } else {
      ev.notes.push(`${repairNote}（修复后复核未通过，保留修复前结果）`);
    }
    emit({ step: "pair", status: "ok", detail: { repair: repairNote } });
    console.log(`  ↻ ${repairNote}`);
  }
  if (!ev.ok) {
    let cleanup = "";
    if (backupPath) {
      rollbackBinding(backupPath);
      rmSync(ev.unpairedPath, { force: true });
      rmSync(ev.reportPath, { force: true });
      const cleanLog = join(stateDir, "logs", `bank-all-rollback-${safeName(pair.quizDoc)}.log`);
      const cr = runNodeScript("scripts/bank-all.ts", [], cleanLog);
      cleanup = `；已回滚本次新增绑定并重跑 bank:all（${cr.ok ? "清理成功" : `清理退出码 ${cr.status}`}）`;
    }
    const reasons: string[] = [];
    if (ev.violations.length) reasons.push(ev.violations.join("；"));
    if (ev.quality && !ev.quality.ok) {
      reasons.push(
        `内容尺子中位重合 ${Number.isFinite(ev.quality.median) ? ev.quality.median.toFixed(3) : "NaN"} < ${PAIR_QUALITY_MIN}（疑似跨书错配）`,
      );
    }
    for (const n of ev.notes) if (!reasons.includes(n)) reasons.push(n);
    const detail = reasons.join("；") || `bank:all 退出码 ${bankRes.status ?? "?"}：${tail(bankRes.output, 300)}`;
    emit({ step: "pair-failed", status: "failed", error: detail });
    throw new PairStepError(`配对失败：${detail}${cleanup}（完整日志 ${bankLog}）`);
  }

  const notes: string[] = [];
  if (bankRes.status !== 0) {
    notes.push(`bank:all 退出码 ${bankRes.status} —— 本对通过，但其他绑定/校验有失败（见 data/out/bank/report.md）`);
  }
  const counts = ev.unpaired?.counts;
  const metric = ev.quality?.median ?? null;
  const totalQ = Number(ev.unpaired?.total ?? 0);
  const matchedQ = Number(ev.unpaired?.matched ?? 0);
  if (totalQ > 0 && matchedQ / totalQ < 0.5) {
    notes.push(
      `配对覆盖率 ${((100 * matchedQ) / totalQ).toFixed(1)}%（${matchedQ}/${totalQ}）低于 50%：` +
        "疑似答案册缺章/漏识别，建议核查答案册产物（可补 OCR 或回原卷核对）",
    );
  }
  emit({
    step: "pair",
    status: "ok",
    detail: {
      matched: ev.unpaired?.matched ?? null,
      total: ev.unpaired?.total ?? null,
      metric,
      counts,
      violations: ev.violations,
    },
  });
  console.log(
    `  ✅ 配对完成：${ev.unpaired?.matched ?? "?"}/${ev.unpaired?.total ?? "?"} 条` +
      ` · 内容尺子 ${metric != null && Number.isFinite(metric) ? metric.toFixed(3) : "—"}` +
      ` · 待核查条目 ${ev.unpaired?.unmatched?.length ?? 0}` +
      (counts ? `（未配对 ${counts.unmatchedQuiz ?? 0} + 质检待复核 ${counts.needsReview ?? 0}）` : ""),
  );
  for (const n of notes) console.log(`  ⚠ ${n}`);

  emit({ step: "done", status: "ok" });
  return {
    source: pair.source,
    pairId,
    quiz: {
      path: pair.quizAbs,
      docId: quizDoc.docId,
      hash: quizHash,
      skipped: quizDoc.skipped,
      pages: quizDoc.pages,
      questions: quizDoc.questions,
      warnings: quizDoc.warnings,
    },
    answer: {
      path: pair.answerAbs,
      docId: answerDoc.docId,
      hash: answerHash,
      skipped: answerDoc.skipped,
      pages: answerDoc.pages,
      questions: answerDoc.questions,
      warnings: answerDoc.warnings,
    },
    status: "done",
    binding: { action: decision.action },
    pairing: {
      ok: true,
      metric,
      matched: ev.unpaired?.matched ?? null,
      total: ev.unpaired?.total ?? null,
      ...(counts ? { counts } : {}),
      violations: [],
      ...(notes.length ? { notes } : {}),
      reviewFile: `data/out/bank/${pair.quizDoc}.unpaired.json`,
    },
    reviewUrl: `${REVIEW_URL_BASE}${encodeURIComponent(pair.quizDoc)}`,
    startedAt,
    finishedAt: nowIso(),
  };
}

/* ── 报告导出 ── */

function fmtCell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function writeOutputs(results: PairResult[], stateDir: string, meta: { startedAt: string }): { reportPath: string; lastRunPath: string } {
  const reportPath = join(stateDir, "report.md");
  const lastRunPath = join(stateDir, "last-run.json");
  const done = results.filter((r) => r.status === "done").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const skipped = results.filter((r) => r.status === "skipped").length;
  const lines: string[] = [
    "# 书籍数字化生产报告",
    "",
    `生成时间：${nowIso()}（开始 ${meta.startedAt}）`,
    "",
    `共 ${results.length} 对：完成 ${done} · 失败 ${failed} · 未执行 ${skipped}`,
    "",
    "| 来源 | 题册 | 答案册 | 状态 | 题册 页/题 | 答案册 页/题 | 配对 | 未配题 | 质检待复核 | 内容尺子 | 说明 |",
    "|---|---|---|---|---|---:|---|---:|---:|---:|---|",
  ];
  for (const r of results) {
    const q = r.quiz;
    const a = r.answer;
    const notes: string[] = [];
    if (r.error) notes.push(r.error);
    if (q.warnings?.length) notes.push(`题册提示：${q.warnings.join("；")}`);
    if (a.warnings?.length) notes.push(`答案册提示：${a.warnings.join("；")}`);
    if (r.pairing?.notes?.length) notes.push(...r.pairing.notes);
    const metric = r.pairing?.metric;
    lines.push(
      `| ${fmtCell(r.source)} | ${fmtCell(q.docId)} | ${fmtCell(a.docId)} | ${r.status} | ` +
        `${q.pages ?? "—"}/${q.questions ?? "—"} | ${a.pages ?? "—"}/${a.questions ?? "—"} | ` +
        `${r.pairing?.matched ?? "—"}/${r.pairing?.total ?? "—"} | ` +
        `${r.pairing?.counts?.unmatchedQuiz ?? "—"} | ${r.pairing?.counts?.needsReview ?? "—"} | ` +
        `${metric != null && Number.isFinite(metric) ? metric.toFixed(3) : "—"} | ${fmtCell(notes.join("；"))} |`,
    );
  }
  lines.push(
    "",
    "## 人工核查入口",
    "",
    "打开对应题册的对比页 → 右下角「人工核查」→ 下拉选「无答案」逐条核对（清单已自动包含：未配对 + 质检待复核）：",
    "",
    ...results.map((r) =>
      r.status === "done" && r.reviewUrl
        ? `- **${r.quiz.docId}**：${r.reviewUrl}（清单 \`data/out/bank/${r.quiz.docId}.unpaired.json\`）`
        : `- ~~${r.quiz.docId}~~：${r.status === "failed" ? `失败（${r.error ?? "见日志"}）` : "未执行"}`,
    ),
    "",
    "> 面板评论保存在 `data/out/feedback/unpaired-comments.json`；判定另存 `data/out/feedback/ratio-verdicts.json`。",
    "> 报告、台账与日志目录：`data/produce/`（--state 可改）。",
    "",
  );
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(reportPath, lines.join("\n"));
  writeFileSync(
    lastRunPath,
    `${JSON.stringify({ startedAt: meta.startedAt, finishedAt: nowIso(), results }, null, 2)}\n`,
  );
  return { reportPath, lastRunPath };
}

/* ── dry-run ── */

function runDryRun(pairs: PairInput[], opts: ProduceOptions): number {
  const tools = toolStatus();
  const oxr = oxrEnvStatus();
  console.log("[dry-run] 只校验输入与计划，不写文件、不调用 API");
  console.log(`  OXR 配置：${oxr.ok ? "✅ 正式版凭据已配置" : `❌ ${oxr.error}`}`);
  console.log(`  外部命令：${tools.ok ? "✅ pdfinfo / pdftoppm / qpdf" : `❌ ${tools.issues.join("；")}`}`);
  let bad = 0;
  let bindings: BindingsFile | null = null;
  try {
    bindings = readBindings();
  } catch (e) {
    console.log(`  ⚠ 绑定表读取失败：${e instanceof Error ? e.message : e}`);
  }
  for (const raw of pairs) {
    try {
      const v = validatePairFiles(raw, process.cwd());
      const outQ = join(OUT_ROOT, v.quizDoc);
      const outA = join(OUT_ROOT, v.answerDoc);
      const state = (d: string): string => {
        if (!existsSync(d)) return "待生产";
        if (existsSync(join(d, "meta.json"))) {
          const m = readMeta(d);
          return `已有产物(parser=${m?.source?.parser ?? "?"},kind=${m?.kind ?? "?"})`;
        }
        return "已有目录/不完整（将续跑）";
      };
      let bindTxt = "（未检查）";
      if (bindings) {
        const dec = decideBinding(bindings, {
          quiz: v.quizDoc,
          answer: v.answerDoc,
          ...(v.quizChapter ? { quizChapter: v.quizChapter } : {}),
        });
        bindTxt = dec.action === "conflict" ? `❌ 冲突：${dec.reason}` : `${dec.action}`;
        if (dec.action === "conflict") bad++;
      }
      console.log(`\n· [${v.source}] ${v.quizDoc} × ${v.answerDoc}`);
      console.log(`    题册: ${v.quizAbs}\n      → data/out/${v.quizDoc}/ ${state(outQ)}`);
      console.log(`    答案: ${v.answerAbs}\n      → data/out/${v.answerDoc}/ ${state(outA)}`);
      console.log(`    绑定计划: ${bindTxt}`);
    } catch (e) {
      bad++;
      console.log(`\n· [${raw.source}] ❌ 输入校验失败：${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`\n[dry-run] ${pairs.length - bad}/${pairs.length} 对通过`);
  return bad > 0 ? 1 : 0;
}

/* ── main ── */

async function main(): Promise<void> {
  let cmd;
  try {
    cmd = parseProduceArgs(process.argv.slice(2), process.cwd());
  } catch (e) {
    if (e instanceof ProduceArgError) {
      console.error(`参数错误：${e.message}\n`);
      console.error(usageText());
      process.exit(2);
    }
    throw e;
  }
  if (cmd.help) {
    console.log(usageText());
    return;
  }
  const opts = cmd.opts;
  const stateDir = isAbsolute(opts.stateDir) ? opts.stateDir : join(ROOT, opts.stateDir);
  const ledgerPath = join(stateDir, "ledger.jsonl");

  // 解析并校验 manifest 结构（结构性错误直接退出 2，不进入逐对处理）
  let pairInputs: PairInput[];
  try {
    if (cmd.mode === "manifest") {
      pairInputs = loadManifest(cmd.manifest!, process.cwd());
    } else {
      pairInputs = [
        {
          quiz: cmd.pair!.quiz,
          answer: cmd.pair!.answer,
          ...(cmd.quizChapter ? { quizChapter: cmd.quizChapter } : {}),
          source: "cli",
        },
      ];
    }
    if (opts.limit !== null) pairInputs = pairInputs.slice(0, opts.limit);
  } catch (e) {
    if (e instanceof ProduceArgError) {
      console.error(`参数错误：${e.message}`);
      process.exit(2);
    }
    throw e;
  }

  if (opts.dryRun) {
    process.exitCode = runDryRun(pairInputs, opts);
    return;
  }

  // 开跑前环境预检：缺 OXR 正式版凭据 / poppler 命令 → 2，绝不静默降级
  const tools = toolStatus();
  if (!tools.ok) {
    console.error(`环境缺失：${tools.issues.join("；")}`);
    process.exit(2);
  }
  const oxr = oxrEnvStatus();
  if (!oxr.ok) {
    console.error(`OXR 配置不可用：${oxr.error}`);
    process.exit(2);
  }
  try {
    const b = readBindings();
    if (!b) throw new Error("bank-bindings.json 为空");
  } catch (e) {
    console.error(`绑定表不可用：${e instanceof Error ? e.message : e}`);
    process.exit(2);
  }

  mkdirSync(join(stateDir, "logs"), { recursive: true });
  const startedAt = nowIso();
  const results: PairResult[] = [];
  let stopBatch = false;

  for (let idx = 0; idx < pairInputs.length; idx++) {
    const raw = pairInputs[idx]!;
    if (stopBatch) {
      results.push({
        source: raw.source,
        pairId: `${raw.quiz} → ${raw.answer}`,
        quiz: { path: raw.quiz, docId: basename(raw.quiz) },
        answer: { path: raw.answer, docId: basename(raw.answer) },
        status: "skipped",
        startedAt: nowIso(),
        finishedAt: nowIso(),
      });
      continue;
    }
    let pair: ValidatedPair;
    try {
      pair = validatePairFiles(raw, process.cwd());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const res: PairResult = {
        source: raw.source,
        pairId: `${raw.quiz} → ${raw.answer}`,
        quiz: { path: raw.quiz, docId: basename(raw.quiz) },
        answer: { path: raw.answer, docId: basename(raw.answer) },
        status: "failed",
        error: msg,
        startedAt: nowIso(),
        finishedAt: nowIso(),
      };
      results.push(res);
      appendLedger(ledgerPath, {
        at: nowIso(),
        pairId: res.pairId,
        quizDoc: res.quiz.docId,
        answerDoc: res.answer.docId,
        step: "pair-failed",
        status: "failed",
        error: msg,
      });
      console.error(`\n❌ [${raw.source}] ${msg}`);
      continue;
    }

    let res: PairResult | null = null;
    let lastErr: PairStepError | null = null;
    for (let attempt = 1; attempt <= Math.max(1, opts.retry); attempt++) {
      try {
        res = await processPair(pair, opts, stateDir, ledgerPath);
        break;
      } catch (e) {
        const err = e instanceof PairStepError ? e : new PairStepError(e instanceof Error ? e.message : String(e));
        lastErr = err;
        if (err.quota429 || !err.retryable || attempt >= opts.retry) break;
        console.warn(`  ↻ 第 ${attempt} 次失败（可重试）：${err.message}`);
        await new Promise((r) => setTimeout(r, Math.max(500, opts.delay)));
      }
    }
    if (res) {
      results.push(res);
    } else {
      const err = lastErr ?? new PairStepError("未知错误");
      const failed: PairResult = {
        source: pair.source,
        pairId: `${pair.quizDoc} → ${pair.answerDoc}`,
        quiz: { path: pair.quizAbs, docId: pair.quizDoc },
        answer: { path: pair.answerAbs, docId: pair.answerDoc },
        status: "failed",
        error: err.message,
        startedAt: nowIso(),
        finishedAt: nowIso(),
      };
      results.push(failed);
      appendLedger(ledgerPath, {
        at: nowIso(),
        pairId: failed.pairId,
        quizDoc: pair.quizDoc,
        answerDoc: pair.answerDoc,
        step: "pair-failed",
        status: "failed",
        error: err.message,
      });
      console.error(`\n❌ ${failed.pairId} 失败：${err.message}`);
      if (err.quota429) {
        stopBatch = true;
        console.error("⏸ OXR 限流（HTTP 429）：本批剩余书籍不再执行，稍后重跑会接着来。");
      }
    }
    if (opts.delay > 0 && idx < pairInputs.length - 1) {
      await new Promise((r) => setTimeout(r, opts.delay));
    }
  }

  const { reportPath, lastRunPath } = writeOutputs(results, stateDir, { startedAt });
  const failed = results.filter((r) => r.status === "failed");
  const done = results.filter((r) => r.status === "done");
  console.log(`\n===== 生产汇总 =====`);
  console.log(`完成 ${done.length} / ${results.length} 对；失败 ${failed.length}`);
  for (const r of done) {
    console.log(
      `  ✅ ${r.quiz.docId} × ${r.answer.docId}：配对 ${r.pairing?.matched}/${r.pairing?.total}，` +
        `待核查 ${r.pairing?.counts?.unmatchedQuiz ?? 0} 未配 + ${r.pairing?.counts?.needsReview ?? 0} 质检；入口 ${r.reviewUrl}`,
    );
  }
  for (const r of failed) console.log(`  ❌ ${r.quiz.docId} × ${r.answer.docId}：${r.error}`);
  console.log(`\n报告：${reportPath}\n机器可读：${lastRunPath}\n台账：${ledgerPath}`);
  if (failed.length > 0) process.exitCode = 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((e) => {
    console.error(`❌ produce 未捕获错误：${e instanceof Error ? e.stack ?? e.message : e}`);
    process.exit(1);
  });
}
