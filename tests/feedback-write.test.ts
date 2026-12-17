// tests/feedback-write.test.ts
//
// 反馈写通道守卫的单测（scripts/feedback-write-guards.ts）。
// 与 tag-write-guards 同哲学：守卫拆出来就是为了能被单测打到；
// 「人记得 curl」从来不是回归防护。

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  DEFAULT_FEEDBACK_PRIORITY,
  FEEDBACK_MAX_BODY,
  FEEDBACK_PRIORITIES,
  SHOT_MAX_BYTES,
  assignFeedbackNumbers,
  feedbackNoOf,
  feedbackWriteEnabled,
  findFeedbackByRef,
  isFeedbackPriority,
  isKnownDoc,
  isResolvedStatus,
  nextFeedbackNo,
  parseAction,
  parseShotDataUrl,
  parseShotDataUrls,
  shotFileName,
  SHOT_MAX_COUNT,
  SHOTS_TOTAL_MAX_BYTES,
  sortFeedbackQueue,
  validateCreatePayload,
  validateItemShape,
  validateAskPayload,
  validateAnswerPayload,
  validateMutationPayload,
  validateSetPriorityPayload,
  validateSetStatusPayload,
  validateStoreShape,
} from "../scripts/feedback-write-guards.js";

const PNG_DATAURL =
  "data:image/png;base64," +
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");

test("通道开关：默认开；FEEDBACK_WRITE=0 关闭", () => {
  assert.equal(feedbackWriteEnabled({}), true);
  assert.equal(feedbackWriteEnabled({ FEEDBACK_WRITE: "0" }), false);
});

test("parseAction：只认 create/supplement/update，未知动作拒绝", () => {
  assert.equal(parseAction({ action: "create" }), "create");
  assert.equal(parseAction({ action: "supplement" }), "supplement");
  assert.equal(parseAction({ action: "update" }), "update");
  assert.equal(parseAction({ action: "set-status" }), "set-status");
  assert.equal(parseAction({ action: "delete" }), null);
  assert.equal(parseAction({}), null);
  assert.equal(parseAction(null), null);
});

test("doc 白名单：空/超长/路径字符拒绝（镜像 tag-write-guards 口径）", async () => {
  assert.equal(await isKnownDoc("/root", ""), false);
  assert.equal(await isKnownDoc("/root", "a/b"), false);
  assert.equal(await isKnownDoc("/root", ".."), false);
  assert.equal(await isKnownDoc("/root", 123), false);
  assert.equal(await isKnownDoc("/root", "x".repeat(121)), false);
});

test("doc 白名单：真实 stages.json 存在才放行（目录名即白名单）", async () => {
  const base = mkdtempSync(join(tmpdir(), "fb-doc-guard-"));
  mkdirSync(join(base, "data", "out", "good-doc"), { recursive: true });
  writeFileSync(join(base, "data", "out", "good-doc", "stages.json"), "{}");
  assert.equal(await isKnownDoc(base, "good-doc"), true);
  assert.equal(await isKnownDoc(base, "missing-doc"), false);
});

test("截图 dataURL：png/jpeg 收，其它/空字节/超 8MB 拒", () => {
  const ok = parseShotDataUrl(PNG_DATAURL);
  assert.ok(ok && typeof ok === "object", "png dataURL 应通过并返回对象");
  if (ok && typeof ok === "object") assert.equal(ok.ext, "png");
  assert.equal(parseShotDataUrl("data:text/html;base64,AAAA"), "截图只支持 data:image/png 或 data:image/jpeg");
  const big = parseShotDataUrl("data:image/png;base64," + Buffer.alloc(9 * 1024 * 1024).toString("base64"));
  assert.equal(typeof big, "string");
  if (typeof big === "string") assert.ok(big.includes("上限"));
  assert.equal(parseShotDataUrl("data:image/png;base64,"), "截图内容为空");
  assert.equal(parseShotDataUrl(null), null); // 无截图=合法
});

test("create 载荷：comment 必填有上限，page/questionNumber 形状校验", () => {
  assert.equal(validateCreatePayload({ comment: "选项 B 文本显示异常" }), null);
  assert.equal(validateCreatePayload({ comment: "" }), "comment 不能为空");
  assert.equal(validateCreatePayload({ comment: "x".repeat(4001) }), "comment 超长");
  assert.equal(validateCreatePayload({ comment: "x", page: 6 }), null);
  assert.equal(validateCreatePayload({ comment: "x", page: "6" }), "page 必须是数字");
  assert.equal(validateCreatePayload({ comment: "x", questionNumber: 4 }), "questionNumber 必须是字符串");
  assert.equal(validateCreatePayload({}), "comment 不能为空");
  assert.equal(validateCreatePayload(null), "item 必须是对象");
});

test("mutation 载荷：supplement 用 text，update 用 comment，id 必填", () => {
  assert.equal(validateMutationPayload("supplement", { id: "fb-1", text: "补充一句" }), null);
  assert.equal(validateMutationPayload("supplement", { id: "fb-1", comment: "补充一句" }), "text 不能为空");
  assert.equal(validateMutationPayload("update", { id: "fb-1", comment: "改后的话" }), null);
  assert.equal(validateMutationPayload("update", { id: "", comment: "x" }), "id 必须是非空字符串");
});

test("item/store 形状：status 域受限，shot 类型校验", () => {
  const good = {
    id: "fb-20261122-1", docId: "册", comment: "c", status: "open",
    createdAt: "t", updatedAt: "t", supplements: [],
  };
  assert.equal(validateItemShape(good), null);
  const badStatus = { ...good, status: "archived" };
  assert.equal(validateItemShape(badStatus)?.includes("status"), true);
  assert.equal(validateItemShape({ ...good, id: "fb/../../etc" })?.includes("id"), true);
  assert.equal(validateItemShape({ ...good, supplements: "[]" })?.includes("supplements"), true);
  assert.equal(validateStoreShape({ version: 1, items: [good] }), null);
  assert.equal(validateStoreShape({ version: 2, items: [] }), "version 必须为 1");
});

test("文件名：id 已过字符校验后拼相对路径；多张第 1 张沿用旧名、后续加序号", () => {
  assert.equal(shotFileName("fb-20261122-abc", "png"), "shots/fb-20261122-abc.png");
  assert.equal(shotFileName("fb-20261122-abc", "jpg", 1), "shots/fb-20261122-abc-2.jpg");
  assert.equal(shotFileName("fb-20261122-abc", "png", 5), "shots/fb-20261122-abc-6.png");
});

test("parseShotDataUrls：多张 dataURL 全通过；非数组/非字符串/超张数/超单张/超总量拒绝", () => {
  const ok = parseShotDataUrls([PNG_DATAURL, PNG_DATAURL]);
  assert.ok(ok && typeof ok === "object" && ok.shots.length === 2);
  assert.ok(parseShotDataUrls(null) && typeof parseShotDataUrls(null) === "object");
  assert.equal(parseShotDataUrls("x"), "shotDataUrls 必须是数组");
  assert.equal(parseShotDataUrls([123]), "第 1 张截图必须是 dataURL 字符串");
  assert.match(String(parseShotDataUrls(Array.from({ length: SHOT_MAX_COUNT + 1 }, () => PNG_DATAURL))), /最多/);
  assert.match(String(parseShotDataUrls(["data:text/html;base64,AAAA"])), /第 1 张/);
  const big = "data:image/png;base64," + Buffer.alloc(SHOT_MAX_BYTES + 1).toString("base64");
  assert.match(String(parseShotDataUrls([big])), /超过/);
  assert.equal(SHOTS_TOTAL_MAX_BYTES, 24 * 1024 * 1024);
});

test("create 载荷与 item 形状：shotDataUrls 数组校验 + shots 相对路径校验", () => {
  assert.equal(validateCreatePayload({ comment: "x", shotDataUrls: [PNG_DATAURL] }), null);
  assert.equal(validateCreatePayload({ comment: "x", shotDataUrls: [] }), null);
  assert.equal(validateCreatePayload({ comment: "x", shotDataUrls: "abc" }), "shotDataUrls 必须是数组");
  assert.equal(validateCreatePayload({ comment: "x", shotDataUrls: [1] }), "shotDataUrls[0] 必须是非空字符串");
  assert.match(String(validateCreatePayload({ comment: "x", shotDataUrls: Array(SHOT_MAX_COUNT + 1).fill(PNG_DATAURL) })), /最多/);
  const good = { id: "fb-20261217-1", docId: "册", comment: "c", status: "open", createdAt: "t", updatedAt: "t", supplements: [] };
  assert.equal(validateItemShape({ ...good, shot: "shots/fb-1.png", shots: ["shots/fb-1.png", "shots/fb-1-2.jpg"] }), null);
  assert.equal(validateItemShape({ ...good, shots: "shots/fb-1.png" }), "item.shots 必须是数组");
  assert.equal(validateItemShape({ ...good, shots: ["../evil.png"] }), "item.shots 每项必须是 shots/ 下的安全文件名");
});

test("上限常量：body 36MB（多截图）/ 单张截图 8MB（防无界输入）", () => {
  assert.equal(FEEDBACK_MAX_BODY, 36 * 1024 * 1024);
  assert.equal(SHOT_MAX_BYTES, 8 * 1024 * 1024);
});


// ── ask/answer 追问清单（2026-11-23 双向对话）──
test("ask 载荷：questions 数组校验", () => {
  assert.equal(validateAskPayload({ id: "fb-1", questions: [{ id: "q1", text: "要影响哪些书？" }] }), null);
  assert.ok(validateAskPayload({ id: "fb-1", questions: [] }) === null, "空数组合法（清空调用）");
  assert.ok(validateAskPayload({ id: "fb-1" }), "缺 questions 拒绝");
  assert.ok(validateAskPayload({ id: "fb-1", questions: [{ id: "q1", text: "" }] }), "空问题文本拒绝");
  assert.ok(validateAskPayload({ id: "", questions: [] }), "空 id 拒绝");
});

test("answer 载荷：回答校验", () => {
  assert.equal(validateAnswerPayload({ id: "fb-1", questionId: "q1", answer: "三本新书" }), null);
  assert.ok(validateAnswerPayload({ id: "fb-1", questionId: "q1" }), "缺 answer 拒绝");
  assert.ok(validateAnswerPayload({ id: "fb-1", answer: "x" }), "缺 questionId 拒绝");
  assert.ok(validateAnswerPayload({ id: "", questionId: "q1", answer: "x" }), "空 id 拒绝");
});

test("kind 泛化：类型枚举校验", () => {
  for (const k of ["page-issue", "request", "bug", "idea"]) {
    assert.equal(validateCreatePayload({ comment: "内容", kind: k }), null, `${k} 应合法`);
  }
  assert.ok(validateCreatePayload({ comment: "内容", kind: "bogus" }), "未知 kind 拒绝");
  assert.ok(validateCreatePayload({ comment: "内容", kind: 123 }), "非字符串 kind 拒绝");
});

test("读侧形状：questions 数组与 need-info 状态", () => {
  assert.equal(validateItemShape({
    id: "fb-1", docId: "doc", comment: "x", status: "need-info", createdAt: "t", updatedAt: "t",
    supplements: [], questions: [{ id: "q1", text: "问", answer: null }],
  }), null);
  assert.ok(validateItemShape({
    id: "fb-1", docId: "doc", comment: "x", status: "working", createdAt: "t", updatedAt: "t",
    supplements: [], questions: "not-array",
  }), "questions 非数组拒绝");
});

// ── 优先级 + 短编号（2026-12-07）──
// 口径：priority 缺省/null 一律按 medium 读；no 全库唯一、只增不改、永不复用。
// 旧数据（无 no / 无 priority）零迁移——缺省必须继续放行，否则整库读侧 500。

test("优先级枚举：三档固定顺序，缺省 medium", () => {
  assert.deepEqual(FEEDBACK_PRIORITIES, ["high", "medium", "low"]);
  assert.equal(DEFAULT_FEEDBACK_PRIORITY, "medium");
  for (const p of ["high", "medium", "low"]) assert.equal(isFeedbackPriority(p), true, `${p} 应是合法优先级`);
  for (const bad of ["urgent", "HIGH", "", null, undefined, 0, {}, []]) {
    assert.equal(isFeedbackPriority(bad), false, `${JSON.stringify(bad) ?? String(bad)} 不应是合法优先级`);
  }
});

test("parseAction：认 set-priority；近似写法（下划线/连写/带空格/大小写）一律拒绝", () => {
  assert.equal(parseAction({ action: "set-priority" }), "set-priority");
  assert.equal(parseAction({ action: "set_priority" }), null);
  assert.equal(parseAction({ action: "setpriority" }), null);
  assert.equal(parseAction({ action: "set-priority " }), null);
  assert.equal(parseAction({ action: "SET-PRIORITY" }), null);
  // 六个动作全部可解析（防后来者增删成员时漏掉某一个）
  for (const a of ["create", "supplement", "update", "ask", "answer", "set-priority"]) {
    assert.equal(parseAction({ action: a }), a, `${a} 应可解析`);
  }
});

test("create 载荷：priority 三档合法，非法值拒绝，null/缺省放行", () => {
  for (const p of ["high", "medium", "low"]) {
    assert.equal(validateCreatePayload({ comment: "内容", priority: p }), null, `${p} 应合法`);
  }
  for (const bad of ["urgent", "HIGH", 123, {}, []]) {
    assert.equal(
      validateCreatePayload({ comment: "内容", priority: bad }),
      "priority 必须是 high/medium/low 之一",
      `priority=${JSON.stringify(bad)} 应被拒`,
    );
  }
  assert.equal(validateCreatePayload({ comment: "内容", priority: null }), null, "null = 未设，放行");
  assert.equal(validateCreatePayload({ comment: "内容" }), null, "缺省放行（旧客户端零迁移）");
});

test("item 形状：no 必须是正的安全整数；priority 非法拒绝；两者缺省/null 仍放行", () => {
  const good = {
    id: "fb-20261207-1", docId: "册", comment: "c", status: "open",
    createdAt: "t", updatedAt: "t", supplements: [],
  };
  assert.equal(validateItemShape({ ...good, no: 1 }), null);
  assert.equal(validateItemShape({ ...good, no: Number.MAX_SAFE_INTEGER }), null);
  for (const bad of [0, -1, 1.5, "7", NaN, Infinity, true, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validateItemShape({ ...good, no: bad }), "item.no 必须是正整数", `no=${String(bad)} 应被拒`);
  }
  assert.equal(validateItemShape({ ...good, no: null }), null, "no: null = 缺号待补，读侧不拦");
  for (const p of ["high", "medium", "low"]) {
    assert.equal(validateItemShape({ ...good, priority: p }), null, `priority=${p} 应合法`);
  }
  for (const bad of ["urgent", 0, {}, []]) {
    assert.equal(
      validateItemShape({ ...good, priority: bad }),
      "item.priority 必须是 high/medium/low 之一",
      `priority=${JSON.stringify(bad)} 应被拒`,
    );
  }
  assert.equal(validateItemShape({ ...good, priority: null }), null, "priority: null = 未设，放行");
  assert.equal(validateItemShape(good), null, "旧数据（无 no / 无 priority）零迁移");
  assert.equal(validateStoreShape({ version: 1, items: [{ ...good, no: 3 }, { ...good, id: "fb-x", no: 3 }] }), null,
    "no 重复不算库非法（一个坏条目不该让整个列表 500；重复由收集器只读提示）");
});

test("set-priority 载荷：三档与 null 放行；缺 id / 空 id / 超长 id / 非法枚举 / 缺 priority 拒绝", () => {
  for (const p of ["high", "medium", "low"]) {
    assert.equal(validateSetPriorityPayload({ id: "fb-1", priority: p }), null, `priority=${p} 应合法`);
  }
  assert.equal(validateSetPriorityPayload({ id: "fb-1", priority: null }), null, "null = 清除优先级（显式动作）");
  assert.ok(validateSetPriorityPayload({ priority: "high" }), "缺 id 拒绝");
  assert.equal(validateSetPriorityPayload({ id: "", priority: "high" }), "id 必须是非空字符串");
  assert.equal(validateSetPriorityPayload({ id: 7, priority: "high" }), "id 必须是非空字符串", "id 必须是字符串");
  assert.ok(validateSetPriorityPayload({ id: "x".repeat(81), priority: "high" }), "超长 id 拒绝");
  assert.equal(validateSetPriorityPayload({ id: "x".repeat(80), priority: "high" }), null, "80 字符在上限内");
  assert.equal(
    validateSetPriorityPayload({ id: "fb-1", priority: "urgent" }),
    "priority 必须是 high/medium/low 之一，或 null（清除优先级）",
  );
  assert.ok(validateSetPriorityPayload({ id: "fb-1", priority: 123 }), "非字符串 priority 拒绝");
  assert.ok(validateSetPriorityPayload({ id: "fb-1" }), "缺 priority 拒绝（不把「没传」当成「清除」）");
});

test("feedbackNoOf：只认正的安全整数，其余一律 null", () => {
  assert.equal(feedbackNoOf({ no: 7 }), 7);
  assert.equal(feedbackNoOf({ no: Number.MAX_SAFE_INTEGER }), Number.MAX_SAFE_INTEGER);
  for (const bad of [0, -3, 2.5, "5", null, undefined, NaN, Infinity]) {
    assert.equal(feedbackNoOf({ no: bad }), null, `no=${String(bad)} 应判为缺号`);
  }
  assert.equal(feedbackNoOf({}), null);
});

test("nextFeedbackNo：空库 → 1；现有最大号 + 1；非法 no 不参与；重复号不另占号段", () => {
  assert.equal(nextFeedbackNo([]), 1);
  assert.equal(nextFeedbackNo([{ no: 3 }, { no: 7 }]), 8);
  assert.equal(nextFeedbackNo([{ no: 3 }, { no: "5" }, { no: 0 }, { no: -9 }, {}]), 4, "非法/缺号不当号");
  assert.equal(nextFeedbackNo([{ no: 3 }, { no: 3 }]), 4);
  assert.equal(nextFeedbackNo([{}, { no: null }]), 1, "全是缺号条目 ⇒ 从 1 起");
});

test("assignFeedbackNumbers：按 (createdAt, id) 升序补号、接在现有最大号之后、不动已有 no、幂等", () => {
  const items = [
    { id: "fb-c", createdAt: "2026-11-03T00:00:00.000Z", status: "open" }, // 最新 ⇒ 最后补
    { id: "fb-has7", createdAt: "2026-10-01T00:00:00.000Z", no: 7 },      // 已有号：不动
    { id: "fb-b", createdAt: "2026-11-01T00:00:00.000Z" },                // 最早 ⇒ 先补
    { id: "fb-a", createdAt: "2026-11-02T00:00:00.000Z" },
  ];
  assert.deepEqual(assignFeedbackNumbers(items), ["fb-b", "fb-a", "fb-c"], "按分配顺序返回 id");
  // 读号一律走 feedbackNoOf（原地补的号不在字面量类型里）
  assert.deepEqual(items.map(feedbackNoOf), [10, 7, 8, 9], "数组顺序不变；已有 no 不动；新号从 8 起连续");
  assert.deepEqual(assignFeedbackNumbers(items), [], "幂等：再跑一次无可补");
  assert.deepEqual(items.map(feedbackNoOf), [10, 7, 8, 9], "再跑不改已有 no");
});

test("assignFeedbackNumbers：createdAt 相同按 id 升序；缺 createdAt 当最早；原地修改且 no 紧跟 id", () => {
  const x = { id: "fb-x", createdAt: "2026-11-01T00:00:00.000Z", comment: "其它字段保持原样" };
  const y = { id: "fb-y", createdAt: "2026-11-01T00:00:00.000Z" };
  const z = { id: "fb-z" }; // 缺 createdAt ⇒ 当 "" ⇒ 最先
  const n = { id: "fb-n", no: null }; // no: null 与缺号同义
  const items = [x, y, z, n];
  assert.deepEqual(assignFeedbackNumbers(items), ["fb-n", "fb-z", "fb-x", "fb-y"]);
  assert.equal(items[0], x, "原地修改：数组元素仍是同一个对象（调用方手里的引用不断）");
  assert.deepEqual(items.map(feedbackNoOf), [3, 4, 2, 1]);
  assert.equal(x.comment, "其它字段保持原样");
  assert.deepEqual(Object.keys(x), ["id", "no", "createdAt", "comment"], "补的 no 紧跟 id（与 create 新写的记录同布局）");
  assert.deepEqual(Object.keys(n), ["id", "no"], "原本就有 no 键（值为 null）⇒ 原位覆盖");
});

test("编号越界：再发就会超出安全整数范围时显式抛错，且不留下半截修改（宁可不写，也不落一个读侧会判非法的 no）", () => {
  const MAX = Number.MAX_SAFE_INTEGER;
  assert.equal(nextFeedbackNo([{ no: MAX - 1 }]), MAX, "恰好发到上限仍是合法号");
  assert.throws(() => nextFeedbackNo([{ no: MAX }]), /越界/, "现有最大号已是上限 ⇒ 没有下一个安全整数");
  // 两条缺号、起点离上限只差 1：第二条会越界 ⇒ 整体拒绝，第一条也不能先被改
  const items = [{ id: "fb-1", no: MAX - 1 }, { id: "fb-2" }, { id: "fb-3" }];
  assert.throws(() => assignFeedbackNumbers(items), /越界/);
  assert.deepEqual(items.map(feedbackNoOf), [MAX - 1, null, null], "抛错前一个条目都没动（调用方不会拿着改了一半的库去落盘）");
});

test("isResolvedStatus：只有 fixed / wontfix 算已解决", () => {
  assert.equal(isResolvedStatus("fixed"), true);
  assert.equal(isResolvedStatus("wontfix"), true);
  for (const s of ["open", "working", "need-info", undefined, null, "", "FIXED"]) {
    assert.equal(isResolvedStatus(s), false, `${String(s)} 不应算已解决`);
  }
});

test("sortFeedbackQueue：未解决(open/working/need-info)在前，已解决(fixed/wontfix)在后", () => {
  const items = [
    { id: "r1", status: "fixed", priority: "high", createdAt: "2026-11-09" },
    { id: "u1", status: "open", priority: "low", createdAt: "2026-11-01" },
    { id: "r2", status: "wontfix", priority: "high", createdAt: "2026-11-08" },
    { id: "u2", status: "working", priority: "low", createdAt: "2026-11-02" },
    { id: "u3", status: "need-info", priority: "low", createdAt: "2026-11-03" },
  ];
  assert.deepEqual(sortFeedbackQueue(items).map((it) => it.id), ["u3", "u2", "u1", "r1", "r2"]);
});

test("sortFeedbackQueue：同组内 high → medium → low；缺省/非法 priority 与 medium 同级并按 createdAt 降序", () => {
  const items = [
    { id: "m2", status: "open", priority: "medium", createdAt: "2026-11-01" },
    { id: "lo", status: "open", priority: "low", createdAt: "2026-11-09" }, // 最新但低 ⇒ 仍排最后
    { id: "h", status: "open", priority: "high", createdAt: "2026-11-01" },
    { id: "d1", status: "open", createdAt: "2026-11-05" },                    // 缺省
    { id: "m1", status: "open", priority: "medium", createdAt: "2026-11-03" },
    { id: "d0", status: "open", priority: "urgent", createdAt: "2026-11-09" }, // 非法 ⇒ 按 medium
  ];
  assert.deepEqual(sortFeedbackQueue(items).map((it) => it.id), ["h", "d0", "d1", "m1", "m2", "lo"]);
});

test("sortFeedbackQueue：同级按 createdAt 降序，再按 no 降序（缺号排后），最后按 id 降序兜底", () => {
  const at = "2026-11-01T00:00:00.000Z";
  const items = [
    { id: "a", status: "open", createdAt: at, no: 3 },
    { id: "c", status: "open", createdAt: at },        // 缺号
    { id: "e", status: "open", no: 99 },               // 缺 createdAt ⇒ 当 "" ⇒ 最旧 ⇒ 最后
    { id: "b", status: "open", createdAt: at, no: 10 },
    { id: "d", status: "open", createdAt: at },        // 缺号
  ];
  assert.deepEqual(sortFeedbackQueue(items).map((it) => it.id), ["b", "a", "d", "c", "e"]);
  // 全部字段相同（连 id 也相同）⇒ 结果与输入等长，不丢条目
  const twins = [{ id: "t", status: "open" }, { id: "t", status: "open" }];
  assert.deepEqual(sortFeedbackQueue(twins), twins);
});

test("sortFeedbackQueue：返回新数组，不改入参（元素仍是原对象）", () => {
  const a = Object.freeze({ id: "a", status: "open", priority: "low", createdAt: "2026-11-01" });
  const b = Object.freeze({ id: "b", status: "open", priority: "high", createdAt: "2026-11-01" });
  const input = Object.freeze([a, b]);
  const out = sortFeedbackQueue(input);
  assert.notEqual(out, input, "必须是新数组");
  assert.deepEqual(input.map((it) => it.id), ["a", "b"], "入参顺序不变");
  assert.deepEqual(out.map((it) => it.id), ["b", "a"]);
  assert.equal(out[0], b, "元素是原对象（浅拷贝排序，不重建条目）");
  assert.equal(Object.isFrozen(out), false, "返回值是普通可变数组");
});

test("findFeedbackByRef：#7 / 7 按编号，其余按 id 全等；找不到 null", () => {
  const items = [{ id: "fb-a", no: 7 }, { id: "fb-7", no: 1 }, { id: "fb-b" }, { id: "99" }];
  assert.equal(findFeedbackByRef(items, "#7"), items[0]);
  assert.equal(findFeedbackByRef(items, "7"), items[0]);
  assert.equal(findFeedbackByRef(items, "#1"), items[1]);
  assert.equal(findFeedbackByRef(items, "fb-7"), items[1], "纯数字才当编号：fb-7 是 id");
  assert.equal(findFeedbackByRef(items, "fb-b"), items[2], "缺号条目仍可按 id 查到");
  for (const miss of ["#99", "99", "#0", "#abc", "#", "", "fb-zz", "#99999999999999999999"]) {
    assert.equal(findFeedbackByRef(items, miss), null, `${JSON.stringify(miss)} 应找不到`);
  }
  // 纯数字引用**只**当编号解释，查不到也不回落成 id 查找（否则「#99」和「99」会命中 id 恰好是 99 的条目）
  assert.equal(findFeedbackByRef(items, "#99"), null, "即使有 id 为 \"99\" 的条目，#99 也是编号 99 ⇒ 找不到");
  assert.equal(findFeedbackByRef(items, "99"), null, "同上");
});

test("set-status 载荷：只认 fixed/open，缺 id 或其它状态拒绝", () => {
  assert.equal(validateSetStatusPayload({ id: "fb-1", status: "fixed" }), null);
  assert.equal(validateSetStatusPayload({ id: "fb-1", status: "open" }), null);
  assert.equal(validateSetStatusPayload({ id: "fb-1", status: "working" }), "status 必须是 fixed 或 open");
  assert.equal(validateSetStatusPayload({ id: "fb-1", status: "wontfix" }), "status 必须是 fixed 或 open");
  assert.equal(validateSetStatusPayload({ id: "", status: "fixed" }), "id 必须是非空字符串");
  assert.equal(validateSetStatusPayload({ id: "x".repeat(81), status: "fixed" }), "id 超长");
  assert.equal(validateSetStatusPayload({ status: "fixed" }), "id 必须是非空字符串");
});
