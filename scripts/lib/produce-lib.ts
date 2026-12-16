// scripts/lib/produce-lib.ts
/**
 * `npm run produce` 的纯逻辑层（参数 / manifest / 文件校验 / 绑定决策），
 * 与 IO 编排分开便于单测，不碰网络、不写产物目录。
 *
 * 设计口径（见 `.agent/specs/2026-12-16-produce-command.md`）：
 * - 输入只收 PDF（OXR 解析的是 PDF；layout.json 属于既有产物，不是新书入口）；
 * - 配对是显式绑定：用户给了「题册 + 对应答案」即视为显式意图，但不静默覆盖已有绑定 /
 *   excluded / unbound 记录（冲突一律报给人）；
 * - 位置参数与命名参数不能混用，manifest 与单对不能混用。
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, resolve } from "node:path";

export class ProduceArgError extends Error {}

export interface PairInput {
  quiz: string;
  answer: string;
  quizChapter?: string;
  /** 来源（单对命令 / manifest 条目序号），用于报告 */
  source: string;
}

export interface ProduceOptions {
  noOcr: boolean;
  /** 忽略台账已完成记录 / 已有完整产物，重导该册（不会重新调 OXR，除非另给 --force-parse） */
  force: boolean;
  /** 强制重新调用 OXR 解析（计费） */
  forceParse: boolean;
  /** 只用本地 oxr-response.json 重转（不调 API） */
  reuseOxr: boolean;
  dryRun: boolean;
  stateDir: string;
  limit: number | null;
  retry: number;
  delay: number;
}

export interface ParsedCommand {
  mode: "single" | "manifest";
  pair?: { quiz: string; answer: string };
  manifest?: string;
  quizChapter?: string;
  opts: ProduceOptions;
  help: boolean;
}

export const DEFAULT_STATE_DIR = "data/produce";

export function usageText(): string {
  return [
    "用法: npm run produce -- <题册.pdf> <答案.pdf> [选项]",
    "      npm run produce -- --quiz <题册.pdf> --answer <答案.pdf> [选项]",
    "      npm run produce -- --manifest <pairs.json> [选项]",
    "",
    "输入:",
    "  <题册.pdf> <答案.pdf>      单对（位置参数）",
    "  --quiz <file> --answer <file>  单对（命名参数）",
    "  --manifest <file>         批量：JSON 数组 [{quiz,answer[,quizChapter]}] 或 {pairs:[...]}",
    "                            相对路径按 manifest 所在目录解析",
    "",
    "流程: 文件校验 → OXR 生产(scripts/daily.ts --parser oxr) → 绑定登记(bank-bindings.json)",
    "      → 配对(scripts/bank-all.ts) → 人工核查清单(data/out/bank/<quizDoc>.unpaired.json)",
    "",
    "选项:",
    "  --no-ocr          跳过整页 OCR 补行",
    "  --force           重跑已完成/已有产物（默认幂等跳过；不重新调 OXR）",
    "  --force-parse     强制重新调用 OXR 解析（计费；覆盖已有同名 OXR 产物）",
    "  --reuse-oxr       只用本地 oxr-response.json 重转（不调 API；无缓存则失败）",
    "  --dry-run         只校验输入并打印计划，不写文件、不调 API",
    "  --state <dir>     台账/日志目录（默认 data/produce）",
    "  --limit <n>       最多处理前 n 对（按 manifest 顺序）",
    "  --retry <n>       基础设施失败时的总尝试次数（默认 1；429/校验/质检失败不重试）",
    "  --delay <ms>      每对之间的等待毫秒数（默认 0）",
    "  --quiz-chapter <章号>  单对时显式题册章号（写入绑定，仅补空章号题）",
    "  环境变量 PADDLE_JOB_TIMEOUT_MS  整页 OCR 作业轮询上限毫秒（默认 1800000；大扫描件可设 4200000）",
    "  -h, --help        显示本说明",
  ].join("\n");
}

function readHead5(p: string): Buffer {
  const fd = openSync(p, "r");
  try {
    const buf = Buffer.alloc(5);
    const n = readSync(fd, buf, 0, 5, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function needInt(name: string, raw: string | undefined, min = 0): number {
  if (raw === undefined) throw new ProduceArgError(`${name} 缺少数值`);
  if (!/^\d+$/.test(raw)) throw new ProduceArgError(`${name} 必须是非负整数：${raw}`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min) throw new ProduceArgError(`${name} 必须 ≥ ${min}：${raw}`);
  return n;
}

export function parseProduceArgs(argv: string[], cwd: string = process.cwd()): ParsedCommand {
  const flags: {
    quiz?: string;
    answer?: string;
    manifest?: string;
    quizChapter?: string;
    state?: string;
    limit?: string;
    retry?: string;
    delay?: string;
  } = {};
  const bools = {
    noOcr: false,
    force: false,
    forceParse: false,
    reuseOxr: false,
    dryRun: false,
    help: false,
  };
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-h" || a === "--help") {
      bools.help = true;
      continue;
    }
    if (!a.startsWith("--")) {
      if (a.startsWith("-")) throw new ProduceArgError(`不认识的选项：${a}`);
      positional.push(a);
      continue;
    }
    const key = a.slice(2);
    const take = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new ProduceArgError(`${a} 缺少参数值`);
      i++;
      return v;
    };
    switch (key) {
      case "quiz": flags.quiz = take(); break;
      case "answer": flags.answer = take(); break;
      case "manifest": flags.manifest = take(); break;
      case "quiz-chapter": flags.quizChapter = take(); break;
      case "state": flags.state = take(); break;
      case "limit": flags.limit = take(); break;
      case "retry": flags.retry = take(); break;
      case "delay": flags.delay = take(); break;
      case "no-ocr": bools.noOcr = true; break;
      case "force": bools.force = true; break;
      case "force-parse": bools.forceParse = true; break;
      case "reuse-oxr": bools.reuseOxr = true; break;
      case "dry-run": bools.dryRun = true; break;
      default:
        throw new ProduceArgError(`不认识的选项：${a}（--help 看用法）`);
    }
  }

  if (bools.help) {
    return {
      mode: "single",
      opts: {
        noOcr: false, force: false, forceParse: false, reuseOxr: false, dryRun: false,
        stateDir: DEFAULT_STATE_DIR, limit: null, retry: 1, delay: 0,
      },
      help: true,
    };
  }

  if (bools.forceParse && bools.reuseOxr) {
    throw new ProduceArgError("--force-parse 与 --reuse-oxr 互斥（一个重新调用 OXR，一个只用缓存）");
  }
  const limitRaw = flags.limit === undefined ? null : needInt("--limit", flags.limit, 1);
  const retry = flags.retry === undefined ? 1 : needInt("--retry", flags.retry, 1);
  const delay = flags.delay === undefined ? 0 : needInt("--delay", flags.delay, 0);
  if ((flags.quiz !== undefined || flags.answer !== undefined) && (flags.quiz === undefined || flags.answer === undefined)) {
    throw new ProduceArgError("--quiz 与 --answer 必须同时提供");
  }
  const hasNamed = flags.quiz !== undefined;
  const hasManifest = flags.manifest !== undefined;

  const opts: ProduceOptions = {
    noOcr: bools.noOcr,
    force: bools.force,
    forceParse: bools.forceParse,
    reuseOxr: bools.reuseOxr,
    dryRun: bools.dryRun,
    stateDir: flags.state ? resolve(cwd, flags.state) : DEFAULT_STATE_DIR,
    limit: limitRaw,
    retry,
    delay,
  };

  let mode: "single" | "manifest";
  let pair: { quiz: string; answer: string } | undefined;
  if (hasManifest) {
    if (hasNamed || positional.length || flags.quizChapter !== undefined) {
      throw new ProduceArgError("--manifest 不能与 --quiz/--answer/位置参数/--quiz-chapter 混用（章号写在 manifest 条目里）");
    }
    mode = "manifest";
  } else {
    if (hasNamed && positional.length) {
      throw new ProduceArgError("命名参数 --quiz/--answer 与位置参数不能混用");
    }
    if (hasNamed) {
      pair = { quiz: flags.quiz!, answer: flags.answer! };
    } else if (positional.length === 2) {
      pair = { quiz: positional[0]!, answer: positional[1]! };
    } else if (positional.length === 0) {
      throw new ProduceArgError("缺少输入：给「题册.pdf 答案.pdf」，或 --manifest <pairs.json>（--help 看用法）");
    } else {
      throw new ProduceArgError(`位置参数必须恰好 2 个（题册、答案），收到 ${positional.length} 个`);
    }
    mode = "single";
  }

  return {
    mode,
    ...(pair ? { pair } : {}),
    ...(flags.manifest ? { manifest: flags.manifest } : {}),
    ...(flags.quizChapter ? { quizChapter: flags.quizChapter } : {}),
    opts,
    help: false,
  };
}

/** 读 manifest：数组或 `{pairs:[...]}`；相对路径按 manifest 所在目录解析 */
export function loadManifest(manifestPath: string, cwd: string = process.cwd()): PairInput[] {
  const abs = isAbsolute(manifestPath) ? manifestPath : resolve(cwd, manifestPath);
  if (!existsSync(abs)) throw new ProduceArgError(`manifest 不存在：${abs}`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(abs, "utf8"));
  } catch (e) {
    throw new ProduceArgError(`manifest 不是合法 JSON：${abs}（${e instanceof Error ? e.message : e}）`);
  }
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { pairs?: unknown }).pairs)
      ? (raw as { pairs: unknown[] }).pairs
      : null;
  if (!list) throw new ProduceArgError(`manifest 形状非法：需数组或 {pairs:[...]}（${abs}）`);
  if (list.length === 0) throw new ProduceArgError(`manifest 为空：${abs}`);
  const base = dirname(abs);
  const out: PairInput[] = [];
  list.forEach((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ProduceArgError(`manifest 第 ${idx + 1} 项不是对象`);
    }
    const it = item as Record<string, unknown>;
    const quiz = typeof it.quiz === "string" ? it.quiz.trim() : "";
    const answer = typeof it.answer === "string" ? it.answer.trim() : "";
    if (!quiz || !answer) {
      throw new ProduceArgError(`manifest 第 ${idx + 1} 项缺 quiz 或 answer 路径`);
    }
    const qc = typeof it.quizChapter === "string" && it.quizChapter.trim() ? it.quizChapter.trim() : undefined;
    out.push({
      quiz: isAbsolute(quiz) ? quiz : resolve(base, quiz),
      answer: isAbsolute(answer) ? answer : resolve(base, answer),
      ...(qc ? { quizChapter: qc } : {}),
      source: `manifest#${idx + 1}`,
    });
  });
  return out;
}

const PDF_MAGIC = Buffer.from("%PDF-", "ascii");
const MAX_DOC_ID_LEN = 180;
const BAD_DOC_ID = /[/\\\0\r\n]/;

/** 文件名去扩展名作为 docId（与 daily --id 默认同口径） */
export function docIdFromPdf(file: string): string {
  const base = basename(file);
  const ext = extname(base);
  const id = ext ? base.slice(0, -ext.length) : base;
  if (!id || id === "." || id === ".." || id.length > MAX_DOC_ID_LEN || BAD_DOC_ID.test(id)) {
    throw new ProduceArgError(`无法从文件名得到合法 docId：${base}`);
  }
  return id;
}

export interface ValidatedPair {
  quizAbs: string;
  answerAbs: string;
  quizDoc: string;
  answerDoc: string;
  quizChapter?: string;
  source: string;
}

/** 逐项校验两个输入文件（存在/常规文件/非空/PDF 魔数/.pdf 扩展名/非同一文件/非同一 docId） */
export function validatePairFiles(pair: PairInput, cwd: string = process.cwd()): ValidatedPair {
  const quizAbs = isAbsolute(pair.quiz) ? pair.quiz : resolve(cwd, pair.quiz);
  const answerAbs = isAbsolute(pair.answer) ? pair.answer : resolve(cwd, pair.answer);
  const check = (p: string, role: string): void => {
    if (!existsSync(p)) throw new ProduceArgError(`${role}文件不存在：${p}`);
    let st;
    try {
      st = statSync(p);
    } catch (e) {
      throw new ProduceArgError(`${role}文件无法读取：${p}（${e instanceof Error ? e.message : e}）`);
    }
    if (!st.isFile()) throw new ProduceArgError(`${role}不是常规文件：${p}`);
    if (st.size === 0) throw new ProduceArgError(`${role}是空文件：${p}`);
    if (extname(p).toLowerCase() !== ".pdf") {
      throw new ProduceArgError(`${role}不是 .pdf（OXR 解析只收 PDF；docx 请先转 PDF）：${p}`);
    }
    let head: Buffer;
    try {
      head = readHead5(p);
    } catch (e) {
      throw new ProduceArgError(`${role}文件无法读取：${p}（${e instanceof Error ? e.message : e}）`);
    }
    if (head.length < 5 || !head.equals(PDF_MAGIC)) {
      throw new ProduceArgError(`${role}文件头不是 %PDF-（扩展名是 .pdf 但内容不是 PDF）：${p}`);
    }
  };
  check(quizAbs, "题册");
  check(answerAbs, "答案册");
  if (resolve(quizAbs) === resolve(answerAbs)) {
    throw new ProduceArgError(`题册与答案册是同一个文件：${quizAbs}`);
  }
  const quizDoc = docIdFromPdf(quizAbs);
  const answerDoc = docIdFromPdf(answerAbs);
  if (quizDoc === answerDoc) {
    throw new ProduceArgError(`题册与答案册的文件名（去扩展名）相同（docId 冲突）：${quizDoc}`);
  }
  return {
    quizAbs,
    answerAbs,
    quizDoc,
    answerDoc,
    ...(pair.quizChapter ? { quizChapter: pair.quizChapter } : {}),
    source: pair.source,
  };
}

/* ── bank-bindings.json 绑定决策（纯函数） ── */

export interface BindingEntry {
  quiz: string;
  answer: string;
  verified?: boolean;
  metric?: number;
  sample?: string;
  note?: string;
  quizChapter?: string;
  [k: string]: unknown;
}

export interface BindingsFile {
  bindings: BindingEntry[];
  excluded?: { quiz: string; answer?: string; reason?: string; [k: string]: unknown }[];
  unbound?: { quiz: string; reason?: string; [k: string]: unknown }[];
  [k: string]: unknown;
}

export type BindingAction = "exists" | "updated" | "add" | "conflict";

export interface BindingDecision {
  action: BindingAction;
  reason?: string;
  next: BindingsFile;
  /** 写入后的目标条目（conflict 时可能为 undefined） */
  entry?: BindingEntry;
}

/**
 * 计算本次配对对 `bank-bindings.json` 的改动；**不落盘**。
 * - 同题册同答案：已存在；若本次给了 quizChapter 且旧条目没有 → 补上并标 `updated`；
 * - 同题册不同答案 / 题册在 excluded / unbound → conflict，不猜不改；
 * - 否则追加 `verified:false` 的显式绑定（待内容尺子与人工核对）。
 */
export function decideBinding(
  current: BindingsFile,
  pair: { quiz: string; answer: string; quizChapter?: string },
): BindingDecision {
  const next: BindingsFile = JSON.parse(JSON.stringify(current)) as BindingsFile;
  if (!Array.isArray(next.bindings)) throw new ProduceArgError("bank-bindings.json 缺 bindings 数组");
  const excluded = (next.excluded ?? []).find((x) => x.quiz === pair.quiz);
  if (excluded) {
    return {
      action: "conflict",
      reason: `题册在 bank-bindings.json 的 excluded 中（${excluded.reason ?? "未写理由"}）；如确认同书，请先人工把它从 excluded 移出再跑`,
      next: current,
    };
  }
  const unbound = (next.unbound ?? []).find((x) => x.quiz === pair.quiz);
  if (unbound) {
    return {
      action: "conflict",
      reason: `题册在 bank-bindings.json 的 unbound 中（${unbound.reason ?? "未写理由"}）；如确认同书，请先人工把它从 unbound 移出再跑`,
      next: current,
    };
  }
  const found = next.bindings.find((b) => b.quiz === pair.quiz);
  if (found) {
    if (found.answer !== pair.answer) {
      return {
        action: "conflict",
        reason: `题册已绑定「${found.answer}」，与本次答案「${pair.answer}」不同；不覆盖已有绑定`,
        next: current,
      };
    }
    if (pair.quizChapter && found.quizChapter !== pair.quizChapter) {
      if (found.quizChapter === undefined) {
        found.quizChapter = pair.quizChapter;
        return { action: "updated", next, entry: found };
      }
      return {
        action: "conflict",
        reason: `题册绑定里已有 quizChapter=${found.quizChapter}，与本次 --quiz-chapter=${pair.quizChapter} 不同`,
        next: current,
      };
    }
    return { action: "exists", next: current, entry: found };
  }
  const entry: BindingEntry = {
    quiz: pair.quiz,
    answer: pair.answer,
    verified: false,
    ...(pair.quizChapter ? { quizChapter: pair.quizChapter } : {}),
    note: `produce 自动登记（用户指定配对，${new Date().toISOString().slice(0, 10)}）；待内容尺子与人工核对`,
  };
  next.bindings.push(entry);
  return { action: "add", next, entry };
}
