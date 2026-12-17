// scripts/feedback-collect.ts —— 反馈收集器（2026-11-22 用户需求：自动收集新反馈排进流程）
//
// 扫 data/out/feedback/feedbacks.json，把未处理（status=open）反馈列为**处理队列**；
// 处理闭环 = 逐条看截图 + 回原卷裁定 → 修/登记 → status=working/fixed + reply 回写
// （可 POST /api/feedback {action:"update"} 或直接改 json——数据单一事实源就是它）。
// 开工自检：每轮会话开工先跑 `npm run feedback:collect`（已写进 HANDOFF §9.5 流程）。
//
// ── 用法（2026-12-07：优先级 + 短编号）——**默认只读**，只有 --assign-numbers 会写库 ──
//   npm run feedback:collect                        待处理队列：优先级 高→中→低，同级新的在前
//   npm run feedback:collect -- --priority high     只看一档（high|medium|low；没设优先级的按 medium 计）
//   npm run feedback:collect -- --all               队列含全部状态（已解决 fixed/wontfix 排在后）
//   npm run feedback:collect -- --id "#7"           查单条完整记录（#编号 / 纯数字 / 完整 id 都行）
//   npm run feedback:collect -- --assign-numbers    给缺编号的旧条目补号（先备份 .bak-<时间>，再原子写）
//   npm run feedback:collect -- --help              用法说明
// 退出码：0 正常 · 1 数据有问题（库不是合法 JSON / 形状非法 / 查不到）· 2 参数错误（不静默忽略）。
//
// 排序 / 发号 / 引用查找都取自 feedback-write-guards.ts——与服务端同一份规则，这里不另写一套。
import { constants, copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_FEEDBACK_PRIORITY,
  assignFeedbackNumbers,
  feedbackNoOf,
  findFeedbackByRef,
  isFeedbackPriority,
  isResolvedStatus,
  sortFeedbackQueue,
  validateStoreShape,
  type FeedbackPriority,
} from "./feedback-write-guards.js";

/** 反馈库路径：按**当前工作目录**找（约定在项目根跑 `npm run feedback:collect`）。 */
const FILE = join("data", "out", "feedback", "feedbacks.json");
/** 现象一行的截断长度（全文用 --id 查）。 */
const COMMENT_CLIP = 110;

const USAGE = `反馈收集器：把 ${FILE} 里的反馈列成处理队列。
默认**只读**，不写任何文件；只有 --assign-numbers 会写库（且先备份）。

用法：
  npm run feedback:collect                         待处理(open)队列：优先级 高→中→低，同级新的在前
  npm run feedback:collect -- --priority high      只看一档：high | medium | low（没设优先级的按 medium 计）
  npm run feedback:collect -- --all                队列含全部状态（已解决 fixed/wontfix 排在后）
  npm run feedback:collect -- --id "#7"            查单条完整记录：#编号 / 纯数字 / 完整 id（fb-…）都行
  npm run feedback:collect -- --assign-numbers     给缺编号的旧条目补号【唯一会写库的模式：先备份 .bak-<时间>】
  npm run feedback:collect -- --help               本说明

退出码：0 正常 · 1 数据有问题（库不是合法 JSON / 形状非法 / 查不到该反馈）· 2 参数错误
处理闭环：逐条看截图 + 回原卷裁定 → 修/登记 → status=working/fixed + reply 回写`;

type Item = Record<string, unknown>;
const isRec = (v: unknown): v is Item => !!v && typeof v === "object" && !Array.isArray(v);

const EXIT_DATA = 1;
const EXIT_USAGE = 2;

/* ── 参数解析：手写、从严。非法值/未知参数/自相矛盾的组合一律报错退出，不猜、不静默忽略 ── */

class UsageError extends Error {}

interface Options {
  help: boolean;
  /** --priority：只看这一档。 */
  priority: FeedbackPriority | null;
  /** --all：队列含全部状态。 */
  all: boolean;
  /** --id：查单条（给了就只做查询）。 */
  ref: string | null;
  /** --assign-numbers：唯一会写库的模式。 */
  assign: boolean;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { help: false, priority: null, all: false, ref: null, assign: false };
  const seen = new Set<string>();
  /** 同一选项给两次多半是手误 ⇒ 报错（尤其 --priority high --priority low，静默取后者会悄悄换口径）。 */
  const once = (name: string): void => {
    if (seen.has(name)) throw new UsageError(`${name} 重复出现`);
    seen.add(name);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--help" || a === "-h") {
      opts.help = true; // --help 优先：别的参数一律不看，打印用法即退出
      continue;
    }
    const eq = a.indexOf("=");
    const name = a.startsWith("--") && eq !== -1 ? a.slice(0, eq) : a; // 认 --priority=high 这种写法
    const inline = a.startsWith("--") && eq !== -1 ? a.slice(eq + 1) : null;
    const takeValue = (opt: string): string => {
      once(opt);
      const v = inline ?? argv[++i];
      if (v === undefined || v === "") throw new UsageError(`${opt} 需要一个值`);
      return v;
    };
    const takeFlag = (opt: string): void => {
      if (inline !== null) throw new UsageError(`${opt} 不带值`);
      once(opt);
    };
    if (name === "--priority") {
      const v = takeValue(name);
      if (!isFeedbackPriority(v)) {
        throw new UsageError(`--priority 只认 high | medium | low（收到：${JSON.stringify(v)}）`);
      }
      opts.priority = v;
    } else if (name === "--all") {
      takeFlag(name);
      opts.all = true;
    } else if (name === "--id") {
      opts.ref = takeValue(name);
    } else if (name === "--assign-numbers") {
      takeFlag(name);
      opts.assign = true;
    } else if (name.startsWith("--")) {
      throw new UsageError(`未知参数：${name}`);
    } else {
      throw new UsageError(`未知参数：${a}（按编号/ID 查单条请写 --id <ref>）`);
    }
  }
  // 组合的语义必须唯一：查询就是查询、写库就是写库，不让「顺手多带一个参数」改变行为
  if (opts.ref !== null && (opts.all || opts.priority !== null || opts.assign)) {
    throw new UsageError("--id 只做查询，不能与 --all / --priority / --assign-numbers 同用");
  }
  if (opts.assign && (opts.all || opts.priority !== null)) {
    throw new UsageError("--assign-numbers 只做补号，不能与 --all / --priority 同用");
  }
  return opts;
}

/* ── 读库 ── */

interface Loaded {
  /** items 是 store["items"] 里的**同一批对象**（filter 不复制）⇒ 原地补号后 JSON.stringify(store) 能带出改动。 */
  store: Item;
  items: Item[];
}
type LoadResult = { kind: "ok"; loaded: Loaded } | { kind: "missing" } | { kind: "broken" };

/** 读 + 校验反馈库；出问题时把原因打到 stderr（不带着坏数据往下走，更不写库）。 */
function loadStore(): LoadResult {
  if (!existsSync(FILE)) {
    console.log("（无反馈库——还没有人通过成品页/阶段页的「反馈」窗口提交过）");
    return { kind: "missing" };
  }
  let store: unknown;
  try {
    store = JSON.parse(readFileSync(FILE, "utf8"));
  } catch (e) {
    console.error(`反馈库不是合法 JSON（${FILE}）：${String(e).slice(0, 200)}\n文件未改动——请对照同目录的 .bak-* 备份或手工修复。`);
    return { kind: "broken" };
  }
  const invalid = validateStoreShape(store);
  if (invalid) {
    console.error(`反馈库形状非法（${FILE}）：${invalid}\n文件未改动。`);
    return { kind: "broken" };
  }
  // 走到这里 validateStoreShape 已保证形状；这两句只是让类型跟上（不用 as 硬转）。
  if (!isRec(store) || !Array.isArray(store["items"])) {
    console.error(`反馈库形状非法（${FILE}）：不是对象，或 items 不是数组\n文件未改动。`);
    return { kind: "broken" };
  }
  return { kind: "ok", loaded: { store, items: store["items"].filter(isRec) } };
}

/* ── 展示 ── */

const PRIORITY_LABEL: Record<FeedbackPriority, string> = { high: "高", medium: "中", low: "低" };

/** 读侧口径：缺省/非法 priority 一律按 medium（与排序同一口径）。 */
const priorityOf = (it: Item): FeedbackPriority =>
  isFeedbackPriority(it["priority"]) ? it["priority"] : DEFAULT_FEEDBACK_PRIORITY;

/** createdAt 按本机时区显示成 MM-DD HH:mm（库里存的是 UTC；直接切字符串会差出时区小时数）。 */
function fmtLocalTime(v: unknown): string {
  const d = new Date(typeof v === "string" ? v : "");
  if (Number.isNaN(d.getTime())) return "??-?? ??:??";
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 队列里的一行：[#5] 高 · page-issue · open · <册名或「全站」> p<页码或 ?> [#题号]  (MM-DD HH:mm)。 */
function entryLine(it: Item): string {
  const no = feedbackNoOf(it);
  const kind = typeof it["kind"] === "string" && it["kind"] ? it["kind"] : "page-issue"; // 与读侧缺省一致
  const doc = typeof it["docId"] === "string" && it["docId"] ? it["docId"] : "全站";
  const page = typeof it["page"] === "number" && Number.isFinite(it["page"]) ? `p${it["page"]}` : "p?";
  const qn = typeof it["questionNumber"] === "string" && it["questionNumber"] ? ` #${it["questionNumber"]}` : "";
  return `[#${no ?? "?"}] ${PRIORITY_LABEL[priorityOf(it)]} · ${kind} · ${String(it["status"])} · ${doc} ${page}${qn}  (${fmtLocalTime(it["createdAt"])})`;
}

function printEntry(it: Item): void {
  console.log(entryLine(it));
  const comment = typeof it["comment"] === "string" ? it["comment"] : "";
  console.log(`  现象: ${comment.slice(0, COMMENT_CLIP)}${comment.length > COMMENT_CLIP ? "…" : ""}`);
  const shotRels: string[] = [];
  if (Array.isArray(it["shots"])) {
    for (const s of it["shots"] as unknown[]) if (typeof s === "string" && s) shotRels.push(s);
  }
  if (!shotRels.length && typeof it["shot"] === "string" && it["shot"]) shotRels.push(it["shot"]);
  for (const rel of shotRels) console.log(`  截图: data/out/feedback/${rel}`);
  console.log(`  id: ${String(it["id"])}`); // 完整 id 仍然给出：中台规则按 id 匹配，#编号只是给人看的
}

/** 被不止一条条目占用的编号（升序）。 */
function duplicateNos(items: Item[]): number[] {
  const seen = new Set<number>();
  const dup = new Set<number>();
  for (const it of items) {
    const no = feedbackNoOf(it);
    if (no === null) continue;
    if (seen.has(no)) dup.add(no);
    else seen.add(no);
  }
  return [...dup].sort((a, b) => a - b);
}

function showQueue(opts: Options, { items }: Loaded): number {
  const byStatus = (s: string): number => items.filter((it) => it["status"] === s).length;
  const open = items.filter((it) => it["status"] === "open");
  console.log(
    `反馈库：共 ${items.length} 条 | 待处理(open) ${byStatus("open")} | 处理中(working) ${byStatus("working")} | ` +
      `待澄清 ${byStatus("need-info")} | 已修(fixed) ${byStatus("fixed")} | 不修 ${byStatus("wontfix")}`,
  );
  const byPriority = (p: FeedbackPriority): number => open.filter((it) => priorityOf(it) === p).length;
  console.log(`待处理按优先级：高 ${byPriority("high")} · 中 ${byPriority("medium")} · 低 ${byPriority("low")}`);

  // 缺号/重号只提示、不改库（检测不改写）：补号必须显式跑 --assign-numbers
  const missing = items.filter((it) => feedbackNoOf(it) === null).length;
  if (missing > 0) console.log(`⚠️ ${missing} 条缺编号：npm run feedback:collect -- --assign-numbers 可补号`);
  const dups = duplicateNos(items);
  if (dups.length > 0) console.log(`⚠️ 编号重复：${dups.map((n) => `#${n}`).join(", ")}`);

  const scope = opts.priority ? `仅 ${PRIORITY_LABEL[opts.priority]}` : "优先级 高→低";
  const header = opts.all ? `全部反馈（未解决在前 · ${scope} · 新的在前）` : `待处理队列（${scope} · 新的在前）`;
  const pool = opts.all ? items : open;
  const queue = sortFeedbackQueue(opts.priority ? pool.filter((it) => priorityOf(it) === opts.priority) : pool);
  console.log(`\n== ${header} ==`);
  if (!queue.length) {
    console.log(opts.all || opts.priority ? "（该筛选下没有反馈）" : "✅ 无待处理反馈");
    return 0;
  }
  for (const it of queue) printEntry(it);
  console.log("\n处理方式：逐条看截图+回原卷裁定 → 修/登记台账 → status=working/fixed + reply 回写。");
  return 0;
}

/** --id：只做查询，打印完整记录（全部字段，含 supplements / questions / reply）。 */
function showOne(ref: string, { items }: Loaded): number {
  const hit = findFeedbackByRef(items, ref);
  if (!hit) {
    console.error(`找不到反馈 ${JSON.stringify(ref)}：既不是已发的编号（#N），也不是完整 id（fb-…）。`);
    return EXIT_DATA;
  }
  // 只留一行摘要 + 完整记录：队列里那两行「现象 / id」在下面的 JSON 里都有，不重复
  console.log(entryLine(hit));
  console.log(JSON.stringify(hit, null, 1));
  return 0;
}

/* ── --assign-numbers：唯一会写库的路径 ── */

/** 备份文件名里的时间戳（本机时区，方便人认）：yyyyMMdd-HHmmss。 */
function backupStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  );
}

function assignNumbers({ store, items }: Loaded): number {
  const assigned = assignFeedbackNumbers(items);
  if (!assigned.length) {
    console.log("✅ 全部已有编号（无需补号，未写文件）");
    return 0;
  }
  // 顺序：先备份 → 再写临时文件 → rename。任何一步失败库都还是原样（写库之前不动原文件）。
  const backup = `${FILE}.bak-${backupStamp(new Date())}`;
  try {
    // COPYFILE_EXCL：同一秒内跑两次会撞同一个备份名——宁可报错，也不悄悄覆盖上一份备份
    copyFileSync(FILE, backup, constants.COPYFILE_EXCL);
  } catch (e) {
    console.error(`备份失败，库未改动（${backup}）：${String(e).slice(0, 200)}`);
    return EXIT_DATA;
  }
  console.log(`⚠️ 本次会写 ${FILE}，已备份到 ${backup}`);
  const tmp = `${FILE}.tmp`;
  try {
    // 内容格式必须与服务端一致（view-server.ts 各写分支同款）：缩进 1 + 末尾换行
    writeFileSync(tmp, `${JSON.stringify(store, null, 1)}\n`, "utf8");
    renameSync(tmp, FILE);
  } catch (e) {
    console.error(`写入失败，库未改动（原子写：原文件还在，备份在 ${backup}；${tmp} 若残留可删）：${String(e).slice(0, 200)}`);
    return EXIT_DATA;
  }
  for (const id of assigned) {
    const it = items.find((x) => x["id"] === id);
    console.log(`#${it === undefined ? "?" : (feedbackNoOf(it) ?? "?")} ← ${id}`);
  }
  console.log(`已补号 ${assigned.length} 条。`);
  return 0;
}

/* ── 入口 ── */

function main(): number {
  let opts: Options;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(`参数错误：${e.message}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const result = loadStore();
  if (result.kind === "missing") {
    // 查单条却连库都没有 ⇒ 查不到（exit 1）；其余模式没有库是正常状态（exit 0）
    if (opts.ref !== null) console.error(`找不到反馈 ${JSON.stringify(opts.ref)}：反馈库不存在（${FILE}）`);
    return opts.ref !== null ? EXIT_DATA : 0;
  }
  if (result.kind === "broken") return EXIT_DATA;
  if (opts.assign) return assignNumbers(result.loaded);
  if (opts.ref !== null) return showOne(opts.ref, result.loaded);
  return showQueue(opts, result.loaded);
}

// 用 exitCode 而不是 process.exit()：macOS 上管道输出是异步的，process.exit 会把还没写完的 stdout 截断。
process.exitCode = main();
