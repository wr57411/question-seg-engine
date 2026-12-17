// scripts/feedback-write-guards.ts
/**
 * 反馈写通道的守卫（B-60/反馈窗口功能，2026-11-22）。
 *
 * 与 tag-write-guards.ts 同一哲学：判据取最严，宁可拒掉合法写入（用户重试），
 * 也不让未校验的路径/载荷拼进 fs.writeFile。拆出来是为了**能被单测打到**。
 *
 * 通道开关语义与 tags 不同：反馈的核心场景是 **iPad 真机验收**（N13），
 * 用户在局域网设备上报告缺陷正是本功能的全部意义 ⇒ 默认允许 LAN 写；
 * `FEEDBACK_WRITE=0` 才整体关闭（只读预览，POST 返回 403）。
 *
 * 2026-12-07 起还承载**优先级 + 短编号**的纯逻辑（枚举、发号/补号、队列排序 `sortFeedbackQueue`、
 * `#编号` 引用查找）：服务端 GET 与收集器 CLI 都从这里取同一份规则——排序规则只此一处。
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";

/** 一条反馈最多几张截图（2026-12-17 多截图支持）。 */
export const SHOT_MAX_COUNT = 6;
/** 单条反馈全部截图解码后的总大小上限：24MB（防无界输入）。 */
export const SHOTS_TOTAL_MAX_BYTES = 24 * 1024 * 1024;
/** 反馈载荷上限（base64 截图是大头，支持多张）：原始 body ≤ 36MB。 */
export const FEEDBACK_MAX_BODY = 36 * 1024 * 1024;
/** 解码后的单张截图上限：8MB（超出拒绝——截图工具不至于产 8MB PNG）。 */
export const SHOT_MAX_BYTES = 8 * 1024 * 1024;
const DOC_MAX_LEN = 120;
const ID_MAX_LEN = 80;
const TEXT_MAX_LEN = 4000;
const SUPPLEMENT_MAX = 50; // 单条反馈的补充条数上限（防无界增长）
const BAD_DOC_CHARS = /[/\\]|\.\.|[\0-\u001f\u007f]/;
const BAD_ID_CHARS = /[^a-zA-Z0-9_-]/;

const isStr = (v: unknown): v is string => typeof v === "string";
const isRec = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** 反馈写通道开关：默认开；FEEDBACK_WRITE=0 关闭（POST 返回 403，GET 仍可读）。 */
export function feedbackWriteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEEDBACK_WRITE !== "0";
}

/** doc 白名单：必须是 `data/out/<doc>/stages.json` 真实存在的目录名：目录名即白名单。 */
export async function isKnownDoc(root: string, doc: unknown): Promise<boolean> {
  if (typeof doc !== "string" || !doc || doc.length > DOC_MAX_LEN) return false;
  if (BAD_DOC_CHARS.test(doc)) return false;
  const info = await stat(join(root, "data", "out", doc, "stages.json")).catch(() => null);
  return !!info?.isFile();
}

export type FeedbackAction = "create" | "supplement" | "update" | "ask" | "answer" | "set-priority" | "set-status";

/** 用户手工可置的状态（2026-12-17）：勾选「已修复」→ fixed，取消勾选 → open（重新打开）。 */
export const FEEDBACK_USER_STATUSES = ["fixed", "open"] as const;
export type FeedbackUserStatus = (typeof FEEDBACK_USER_STATUSES)[number];

/** 反馈类型（2026-11-23 泛化）：入口不再只收页面问题。 */
export type FeedbackKind = "page-issue" | "request" | "bug" | "idea";
export const FEEDBACK_KINDS: FeedbackKind[] = ["page-issue", "request", "bug", "idea"];

/**
 * 优先级三档（2026-12-07）。缺省/null **一律按 medium 读**——「没设过」与「设成中」同义，
 * 所以库里不落默认值：旧条目不带 priority 字段也能正确排序，零迁移。
 */
export type FeedbackPriority = "high" | "medium" | "low";
export const FEEDBACK_PRIORITIES: FeedbackPriority[] = ["high", "medium", "low"];
export const DEFAULT_FEEDBACK_PRIORITY: FeedbackPriority = "medium";
const PRIORITY_SET: ReadonlySet<string> = new Set(FEEDBACK_PRIORITIES);
const PRIORITY_RANK: Record<FeedbackPriority, number> = { high: 0, medium: 1, low: 2 };

/** 严格匹配三档（大小写/前后缀都不宽容）：非法值在读侧按 medium，但在写入侧一律拒绝。 */
export function isFeedbackPriority(v: unknown): v is FeedbackPriority {
  return typeof v === "string" && PRIORITY_SET.has(v);
}

/** 动作判定：未知动作直接拒绝（不猜）。 */
export function parseAction(body: unknown): FeedbackAction | null {
  if (!isRec(body) || !isStr(body.action)) return null;
  if (
    body.action === "create" ||
    body.action === "supplement" ||
    body.action === "update" ||
    body.action === "ask" ||
    body.action === "answer" ||
    body.action === "set-priority" ||
    body.action === "set-status"
  ) {
    return body.action;
  }
  return null;
}

/**
 * 解析多张 dataURL 截图（create.shotDataUrls）：数组、最多 SHOT_MAX_COUNT 张、单张 ≤ SHOT_MAX_BYTES、
 * 总计 ≤ SHOTS_TOTAL_MAX_BYTES。返回 {shots} 或错误说明。空数组合法（无截图）。
 */
export function parseShotDataUrls(
  value: unknown,
): { shots: { ext: "png" | "jpg"; bytes: Buffer }[] } | string {
  if (value === null || value === undefined) return { shots: [] };
  if (!Array.isArray(value)) return "shotDataUrls 必须是数组";
  if (value.length > SHOT_MAX_COUNT) return `截图最多 ${SHOT_MAX_COUNT} 张（收到 ${value.length} 张）`;
  const shots: { ext: "png" | "jpg"; bytes: Buffer }[] = [];
  let total = 0;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "string" || !item) return `第 ${i + 1} 张截图必须是 dataURL 字符串`;
    const parsed = parseShotDataUrl(item);
    if (typeof parsed === "string") return `第 ${i + 1} 张：${parsed}`;
    if (!parsed) continue;
    total += parsed.bytes.length;
    if (total > SHOTS_TOTAL_MAX_BYTES) {
      return `截图总大小超过 ${Math.round(SHOTS_TOTAL_MAX_BYTES / 1024 / 1024)}MB 上限`;
    }
    shots.push(parsed);
  }
  return { shots };
}

/** 解析 dataURL 截图：只收 png/jpeg；返回 {ext, bytes} 或错误说明。 */
export function parseShotDataUrl(
  dataUrl: unknown,
): { ext: "png" | "jpg"; bytes: Buffer } | string | null {
  if (dataUrl === null || dataUrl === undefined || dataUrl === "") return null; // 无截图=合法
  if (!isStr(dataUrl)) return "截图必须是 dataURL 字符串";
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=\s]*)$/.exec(dataUrl);
  if (!m) return "截图只支持 data:image/png 或 data:image/jpeg";
  const bytes = Buffer.from((m[2] ?? "").replace(/\s+/g, ""), "base64");
  if (!bytes.length) return "截图内容为空";
  if (bytes.length > SHOT_MAX_BYTES) return `截图超过 ${Math.round(SHOT_MAX_BYTES / 1024 / 1024)}MB 上限`;
  return { ext: m[1] === "jpeg" ? "jpg" : "png", bytes };
}

/** feedbacks.json 的形状校验（读侧）；返回错误说明或 null。 */
export function validateStoreShape(store: unknown): string | null {
  if (!isRec(store)) return "feedbacks.json 必须是对象";
  if (store["version"] !== 1) return "version 必须为 1";
  if (!Array.isArray(store["items"])) return "items 必须是数组";
  for (const it of store["items"] as unknown[]) {
    const e = validateItemShape(it);
    if (e) return e;
  }
  return null;
}

/** 单条反馈的形状校验（create 时由字段拼装，读侧逐条校验）。 */
export function validateItemShape(it: unknown): string | null {
  if (!isRec(it)) return "item 必须是对象";
  for (const k of ["id", "comment", "status", "createdAt", "updatedAt"] as const) {
    if (!isStr(it[k]) || !(it[k] as string).length) return `item.${k} 必须是非空字符串`;
    if (isStr(it[k]) && (it[k] as string).length > ID_MAX_LEN * 8) return `item.${k} 超长`;
  }
  // docId 必须是非空字符串，**但只有页面问题**才要求（2026-11-23 泛化）：需求/想法/缺陷
  // 不指向某一册，服务端会写空串；若这里仍按「非空」卡，整条库读侧 500（实测）。
  const docId = it["docId"];
  if (!isStr(docId) || docId.length > DOC_MAX_LEN || BAD_DOC_CHARS.test(docId)) {
    return "item.docId 必须是字符串";
  }
  const kindOf = typeof it["kind"] === "string" ? (it["kind"] as string) : "page-issue";
  if (kindOf === "page-issue" && !docId) return "item.docId 必须是非空字符串";
  if (isStr(it["id"]) && BAD_ID_CHARS.test(it["id"])) return "item.id 含非法字符";
  if (!["open", "working", "need-info", "fixed", "wontfix"].includes(it["status"] as string)) {
    return "item.status 非法";
  }
  // no / priority 都可缺省（旧数据零迁移）；一旦出现就必须合法。
  // no **重复**不在这里拦：一个坏条目不该让整个列表 500——重复/缺号由收集器只读提示、补号。
  if (it["no"] !== undefined && it["no"] !== null && feedbackNoOf(it) === null) {
    return "item.no 必须是正整数";
  }
  if (it["priority"] !== undefined && it["priority"] !== null && !isFeedbackPriority(it["priority"])) {
    return `item.priority 必须是 ${FEEDBACK_PRIORITIES.join("/")} 之一`;
  }
  if (it["shot"] !== undefined && it["shot"] !== null && !isStr(it["shot"])) {
    return "item.shot 必须是字符串";
  }
  if (it["shots"] !== undefined && it["shots"] !== null) {
    if (!Array.isArray(it["shots"])) return "item.shots 必须是数组";
    if ((it["shots"] as unknown[]).length > SHOT_MAX_COUNT) return "item.shots 超出上限";
    for (const s of it["shots"] as unknown[]) {
      if (!isStr(s) || !/^shots\/[A-Za-z0-9._-]+$/.test(s)) return "item.shots 每项必须是 shots/ 下的安全文件名";
    }
  }
  if (it["kind"] !== undefined && it["kind"] !== null) {
    if (!isStr(it["kind"]) || !FEEDBACK_KINDS.includes(it["kind"] as FeedbackKind)) {
      return `item.kind 必须是 ${FEEDBACK_KINDS.join("/")} 之一`;
    }
  }
  if (it["questions"] !== undefined && it["questions"] !== null) {
    if (!Array.isArray(it["questions"])) return "item.questions 必须是数组";
    for (const q of it["questions"] as unknown[]) {
      if (!isRec(q)) return "item.questions 每条必须是对象";
      for (const k of ["id", "text"] as const) {
        if (!isStr(q[k]) || !(q[k] as string).length) return `item.questions.${k} 必须是非空字符串`;
      }
      if (q["answer"] !== undefined && q["answer"] !== null && !isStr(q["answer"])) {
        return "item.questions.answer 必须是字符串";
      }
    }
  }
  if (!Array.isArray(it["supplements"])) return "item.supplements 必须是数组";
  if ((it["supplements"] as unknown[]).length > SUPPLEMENT_MAX) return "supplements 超出上限";
  return null;
}

/* ── 短编号 no（2026-12-07）：全库唯一、只增不改、永不复用 ──
 * 旧字段 id（fb-20261124T035637-0jvo）完全不动——外部中台规则按 id 匹配；
 * no 只是给用户看的短号（#1 #2…），所以它必须：① 永远是正整数；② 只往后发，不回收。 */

/** 条目的合法 no（正的安全整数）；缺号 / null / 非法一律 null。 */
export function feedbackNoOf(it: Record<string, unknown>): number | null {
  const no = it["no"];
  return typeof no === "number" && Number.isSafeInteger(no) && no > 0 ? no : null;
}

/**
 * 下一个可用编号 = 现有合法 no 的最大值 + 1（空库 → 1）。
 * 非法 no 不参与（它们本来就不是号）；发过的号不回收——前提是条目不被删除
 * （当前没有删除动作；若将来加删除，须改成库级计数器，否则被删条目的号会被重用）。
 */
export function nextFeedbackNo(items: readonly Record<string, unknown>[]): number {
  let max = 0;
  for (const it of items) {
    const no = feedbackNoOf(it);
    if (no !== null && no > max) max = no;
  }
  requireNumberRange(max + 1, 1);
  return max + 1;
}

/**
 * 越出安全整数范围就抛：宁可不写，也不落一个读侧（validateItemShape）会判非法的 no
 * ——那等于亲手把整库写成 500。实际上只有人手把 no 改到 2^53 附近才可能触发。
 */
function requireNumberRange(start: number, count: number): void {
  // 先算 (count - 1) 再加：若写成 start + count - 1，2^53 + 1 会先被浮点舍入成 2^53、再减 1 又变回
  // 合法值，检查就被绕过了（单测抓到过）。真值 ≤ 上限时这个写法一定精确。
  const end = start + (count - 1);
  if (!Number.isSafeInteger(end)) {
    throw new Error(`反馈编号越界：从 #${start} 起连取 ${count} 个已超出安全整数范围`);
  }
}

/**
 * 原地补号：给「缺合法 no」的条目发号，返回被补号条目的 id（按分配顺序）。
 * - 补号顺序 = 这些条目按 (createdAt 升序, id 升序)：谁先提交谁号小；号从 nextFeedbackNo 起连续分配，
 *   永远接在现有最大号之后（不填补空缺 = 不复用）。
 * - 已有合法 no 的条目一个字节都不动；幂等（再跑返回空数组）。
 * - 只改条目对象本身，不动 items 的数组顺序（排的是 filter 出来的副本）。
 *
 * 服务端 create 前与收集器 `--assign-numbers` 都会调：外部写入者（人手改 json / Agent 直接落盘）
 * 可能绕过服务端，这里不补的话新号会跟「看起来缺号」的旧条目错位。
 */
export function assignFeedbackNumbers(items: Record<string, unknown>[]): string[] {
  const missing = items.filter((it) => feedbackNoOf(it) === null);
  if (!missing.length) return [];
  missing.sort((a, b) => asc(createdAtOf(a), createdAtOf(b)) || asc(idOf(a), idOf(b)));
  const start = nextFeedbackNo(items);
  requireNumberRange(start, missing.length);
  const assigned: string[] = [];
  missing.forEach((it, i) => {
    setNoAfterId(it, start + i);
    assigned.push(idOf(it));
  });
  return assigned;
}

/**
 * 原地把 no 写到 id 之后：对象身份不变（调用方手里的引用不断），
 * 磁盘上「id / no 相邻」与 create 新写的记录同一布局——这个 json 是人/Agent 直接读改的单一事实源。
 * 本来就有 no 键（值为 null/undefined）⇒ 原位覆盖，不挪位。
 */
function setNoAfterId(it: Record<string, unknown>, no: number): void {
  if ("no" in it) {
    it["no"] = no;
    return;
  }
  const keys = Object.keys(it);
  const at = keys.indexOf("id") + 1; // 没有 id 键 ⇒ 0 ⇒ no 放最前
  const tail: Array<[string, unknown]> = keys.slice(at).map((k): [string, unknown] => [k, it[k]]);
  for (const [k] of tail) delete it[k];
  it["no"] = no;
  for (const [k, v] of tail) it[k] = v;
}

/* ── 队列排序与引用（2026-12-07）：排序规则**只此一处**，服务端 GET 与收集器 CLI 共用 ── */

/** 已解决 = fixed / wontfix；其余（含未知状态）都算未解决，排在前。 */
export function isResolvedStatus(status: unknown): boolean {
  return status === "fixed" || status === "wontfix";
}

const idOf = (it: Record<string, unknown>): string => (isStr(it["id"]) ? it["id"] : "");
const createdAtOf = (it: Record<string, unknown>): string => (isStr(it["createdAt"]) ? it["createdAt"] : "");
const asc = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
const desc = (x: string, y: string): number => (x < y ? 1 : x > y ? -1 : 0);

/** 排序用的优先级档位：缺省/非法一律按 medium（与「读侧缺省按 medium」是同一条口径）。 */
function priorityRankOf(it: Record<string, unknown>): number {
  return isFeedbackPriority(it["priority"]) ? PRIORITY_RANK[it["priority"]] : PRIORITY_RANK[DEFAULT_FEEDBACK_PRIORITY];
}

/** no 降序；缺号排后；都缺号 ⇒ 0（交给下一级 id 兜底）。 */
function descByNo(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const na = feedbackNoOf(a);
  const nb = feedbackNoOf(b);
  if (na === null || nb === null) return na === nb ? 0 : na === null ? 1 : -1;
  return nb - na;
}

/**
 * 处理队列的**唯一权威**排序（返回新数组，不改入参；元素仍是原对象）：
 *   ① 未解决(open/working/need-info) 在前，已解决(fixed/wontfix) 在后；
 *   ② 优先级 high → medium → low（缺省/非法按 medium）；
 *   ③ createdAt 字符串降序（新的在前；缺省当 ""）；
 *   ④ no 降序（缺号排后），再以 id 降序兜底——保证同一份库永远排成同一个样。
 * 字符串比较用码元序而不是 localeCompare：createdAt 是 ISO-8601 定宽串，码元序即时间序，
 * 且不受运行机器的区域设置影响。
 */
export function sortFeedbackQueue<T extends Record<string, unknown>>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      Number(isResolvedStatus(a["status"])) - Number(isResolvedStatus(b["status"])) ||
      priorityRankOf(a) - priorityRankOf(b) ||
      desc(createdAtOf(a), createdAtOf(b)) ||
      descByNo(a, b) ||
      desc(idOf(a), idOf(b)),
  );
}

/**
 * 按「#7」「7」查编号，其它写法（如 fb-…）按 id 全等查；找不到 null。
 * 只有**纯数字**（可带 #）才当编号：id 里也含数字段（fb-7），不能前缀匹配。
 */
export function findFeedbackByRef<T extends Record<string, unknown>>(items: readonly T[], ref: string): T | null {
  const key = ref.trim();
  const m = /^#?(\d{1,16})$/.exec(key);
  if (m) {
    const no = Number(m[1] ?? "");
    // 0 / 超出安全整数的「编号」没有条目的合法 no 能等于它 ⇒ 自然找不到，不回落成 id 查找
    return items.find((it) => feedbackNoOf(it) === no) ?? null;
  }
  return items.find((it) => it["id"] === key) ?? null;
}

/**
 * create 载荷校验：返回错误说明或 null（通过）。
 * create.item 由服务端补 id/时间戳/状态（客户端只给内容字段）。
 */
export function validateCreatePayload(item: unknown): string | null {
  if (!isRec(item)) return "item 必须是对象";
  if (!isStr(item["comment"]) || !(item["comment"] as string).trim()) {
    return "comment 不能为空";
  }
  if ((item["comment"] as string).length > TEXT_MAX_LEN) return "comment 超长";
  if (item["questionNumber"] !== undefined && item["questionNumber"] !== null && !isStr(item["questionNumber"])) {
    return "questionNumber 必须是字符串";
  }
  if (item["questionNumber"] !== undefined && isStr(item["questionNumber"]) && (item["questionNumber"] as string).length > 40) {
    return "questionNumber 超长";
  }
  if (item["page"] !== undefined && item["page"] !== null && !Number.isFinite(item["page"])) {
    return "page 必须是数字";
  }
  if (item["kind"] !== undefined && item["kind"] !== null && !isStr(item["kind"])) {
    return "kind 必须是字符串";
  }
  if (isStr(item["kind"]) && !FEEDBACK_KINDS.includes(item["kind"] as FeedbackKind)) {
    return `kind 必须是 ${FEEDBACK_KINDS.join("/")} 之一`;
  }
  if (item["priority"] !== undefined && item["priority"] !== null && !isFeedbackPriority(item["priority"])) {
    return `priority 必须是 ${FEEDBACK_PRIORITIES.join("/")} 之一`;
  }
  if (item["shotDataUrls"] !== undefined && item["shotDataUrls"] !== null) {
    const arr = item["shotDataUrls"];
    if (!Array.isArray(arr)) return "shotDataUrls 必须是数组";
    if (arr.length > SHOT_MAX_COUNT) return `截图最多 ${SHOT_MAX_COUNT} 张（收到 ${arr.length} 张）`;
    for (let i = 0; i < arr.length; i++) {
      if (!isStr(arr[i]) || !(arr[i] as string)) return `shotDataUrls[${i}] 必须是非空字符串`;
    }
  }
  return null;
}

/**
 * **ask 载荷**（Agent 写追问清单）：整体覆盖 questions（幂等，重写安全）。
 * 每条追问必须是非空问题文本；answer 初始为 null（等用户在网页组件里答）。
 */
export function validateAskPayload(body: Record<string, unknown>): string | null {
  if (!isStr(body["id"]) || !(body["id"] as string).length || (body["id"] as string).length > ID_MAX_LEN) {
    return "id 必须是非空字符串";
  }
  const qs = body["questions"];
  if (!Array.isArray(qs)) return "questions 必须是数组";
  if (qs.length > 10) return "questions 超过 10 条上限";
  for (const q of qs) {
    if (!isRec(q)) return "questions 每条必须是对象";
    const text = q["text"];
    if (!isStr(text) || !(text as string).trim()) return "questions.text 不能为空";
    if ((text as string).length > TEXT_MAX_LEN) return "questions.text 超长";
  }
  return null;
}

/** **answer 载荷**（用户回答某条追问）：answer 非空。 */
export function validateAnswerPayload(body: Record<string, unknown>): string | null {
  if (!isStr(body["id"]) || !(body["id"] as string).length) return "id 必须是非空字符串";
  if (!isStr(body["questionId"]) || !(body["questionId"] as string).length) {
    return "questionId 必须是非空字符串";
  }
  const answer = body["answer"];
  if (!isStr(answer) || !(answer as string).trim()) return "answer 不能为空";
  if ((answer as string).length > TEXT_MAX_LEN) return "answer 超长";
  return null;
}

/**
 * **set-priority 载荷**（改优先级）：priority 必须是三档之一，或 null（= 清除，条目回到「按中」的缺省态）。
 * 「没传 priority」**不等于**清除——缺字段按拒绝处理，防客户端漏传时把优先级悄悄抹掉。
 * 任何状态都允许改优先级（已修的条目也能改，便于回溯复盘），所以这里不看状态。
 */
export function validateSetPriorityPayload(body: Record<string, unknown>): string | null {
  const id = body["id"];
  if (!isStr(id) || !id.length) return "id 必须是非空字符串";
  if (id.length > ID_MAX_LEN) return "id 超长";
  if (body["priority"] === null) return null;
  if (!isFeedbackPriority(body["priority"])) {
    return `priority 必须是 ${FEEDBACK_PRIORITIES.join("/")} 之一，或 null（清除优先级）`;
  }
  return null;
}

/**
 * **set-status 载荷**（用户手工标记已修复 / 重新打开）：status 只能是 fixed 或 open。
 * 只允许用户置这两个值：working/need-info/wontfix 是处理侧状态，不开放手工勾选。
 */
export function validateSetStatusPayload(body: Record<string, unknown>): string | null {
  const id = body["id"];
  if (!isStr(id) || !id.length) return "id 必须是非空字符串";
  if (id.length > ID_MAX_LEN) return "id 超长";
  const s = body["status"];
  if (s !== "fixed" && s !== "open") return "status 必须是 fixed 或 open";
  return null;
}

/** supplement/update 载荷校验。 */
export function validateMutationPayload(
  action: "supplement" | "update",
  body: Record<string, unknown>,
): string | null {
  if (!isStr(body["id"]) || !(body["id"] as string).length || (body["id"] as string).length > ID_MAX_LEN) {
    return "id 必须是非空字符串";
  }
  const field = action === "supplement" ? "text" : "comment";
  if (!isStr(body[field]) || !(body[field] as string).trim()) return `${field} 不能为空`;
  if ((body[field] as string).length > TEXT_MAX_LEN) return `${field} 超长`;
  return null;
}

/** 落盘文件名（id 已过 BAD_ID_CHARS 校验）：第 1 张保持旧名 `shots/<id>.<ext>`，后续加序号。 */
export function shotFileName(id: string, ext: "png" | "jpg", index = 0): string {
  return index <= 0 ? `shots/${id}.${ext}` : `shots/${id}-${index + 1}.${ext}`;
}
