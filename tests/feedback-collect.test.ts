// tests/feedback-collect.test.ts
//
// 反馈收集器 CLI 的用例（scripts/feedback-collect.ts），2026-12-07「优先级 + 短编号」。
// 两条红线：① 默认**只读**——跑完文件字节必须完全不变；② `--assign-numbers` 是唯一会写库的模式，
// 必须先备份、幂等（第二次不再写、不再多出备份），且落盘格式与服务端逐字节一致。
//
// 隔离：脚本按 process.cwd() 找 data/out/feedback/feedbacks.json，所以用例在项目 tmp/ 下建临时目录
// 当 cwd、往里放夹具（tmp/ 已 git 忽略；放 tmp/ 下 `--import tsx` 才解析得到项目的 tsx）。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "feedback-collect.ts");
const STORE_REL = join("data", "out", "feedback", "feedbacks.json");

interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * 跑一次收集器。
 * - TZ 钉死为 Asia/Shanghai：输出里的时间按本机时区格式化，不钉死断言会随机器漂移。
 * - `preload`（可选）：额外 --import 一个把子进程时钟钉死的预加载脚本，用于需要确定性时间的用例。
 */
function run(cwd: string, args: string[], preload?: string): Promise<Run> {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [...(preload ? ["--import", preload] : []), "--import", "tsx", SCRIPT, ...args], {
      cwd,
      env: { ...process.env, TZ: "Asia/Shanghai" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    // 看门狗：子进程 30 秒不退出就杀掉（status 记为 -1 让断言红），不让一次回归卡死整套 npm test
    const watchdog = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      stdout += d;
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d: string) => {
      stderr += d;
    });
    child.once("error", (e) => {
      clearTimeout(watchdog);
      rej(e);
    });
    child.once("close", (code) => {
      clearTimeout(watchdog);
      res({ status: code ?? -1, stdout, stderr });
    });
  });
}

/**
 * 钉死的时刻：2026-12-07T20:30:00Z ⇒ 上海时间 2026-12-08 04:30:00。
 * 特意选一个跨日的时刻：本机时区与 UTC 在这里连日期都不同，备份名/显示时间若错用 UTC 立刻能看出来。
 */
const FROZEN_NOW = "2026-12-07T20:30:00.000Z";

/** 写一个预加载脚本：让子进程里的 `new Date()` / `Date.now()` 永远返回 FROZEN_NOW（只在测试里用）。 */
function writeClockFreeze(cwd: string): string {
  const file = join(cwd, "freeze-clock.mjs");
  writeFileSync(
    file,
    [
      `const FIXED = Date.parse(${JSON.stringify(FROZEN_NOW)});`,
      "const RealDate = Date;",
      "class FrozenDate extends RealDate {",
      "  constructor(...args) { super(...(args.length ? args : [FIXED])); }",
      "  static now() { return FIXED; }",
      "}",
      "globalThis.Date = FrozenDate;",
      "",
    ].join("\n"),
    "utf8",
  );
  return file;
}

function makeDir(prefix: string): string {
  mkdirSync(join(ROOT, "tmp"), { recursive: true });
  return mkdtempSync(join(ROOT, "tmp", prefix));
}

/* ── 夹具 ── */
/** 01:00Z ⇒ 上海时间 09:00（断言时间格式化是按本机时区而不是直接切 UTC 串）。 */
const T = (day: string): string => `2026-11-${day}T01:00:00.000Z`;
const LONG_COMMENT = "甲".repeat(150); // 超过 110 字 ⇒ 验截断

function entry(over: Record<string, unknown>): Record<string, unknown> {
  // id 放第一个键：与服务端 create 写出的记录同布局（...over 覆盖值但不挪键位）
  return {
    id: "",
    kind: "page-issue",
    docId: "册甲",
    page: null,
    questionNumber: "",
    comment: "（夹具默认现象）",
    shot: null,
    supplements: [],
    questions: [],
    status: "open",
    reply: "",
    ...over,
  };
}

/**
 * 覆盖面：缺 no 缺 priority 的旧条目 / 高 / 已修(低) / 待澄清 / 中 / 处理中(高) / 不修。
 * 故意不按时间、不按号排列（号是 1,2,6,4,5,7），输出顺序只能来自排序规则。
 */
function fixture(): Record<string, unknown>[] {
  return [
    entry({
      id: "fb-old",
      page: 3,
      comment: LONG_COMMENT,
      shot: "shots/fb-old.png",
      supplements: [{ at: T("20"), text: "补充一句" }],
      questions: [{ id: "q1", text: "哪个选项？", answer: null, answeredAt: null }],
      createdAt: T("20"),
      updatedAt: T("20"),
    }),
    entry({
      id: "fb-high",
      no: 1,
      priority: "high",
      page: 9,
      questionNumber: "7",
      comment: "高的那条",
      shot: "shots/fb-high.png",
      createdAt: T("21"),
      updatedAt: T("21"),
    }),
    entry({
      id: "fb-fixed",
      no: 2,
      priority: "low",
      kind: "bug",
      docId: "",
      comment: "已修的那条",
      status: "fixed",
      reply: "已修复说明",
      createdAt: T("22"),
      updatedAt: T("23"),
    }),
    entry({
      id: "fb-ask",
      no: 6,
      kind: "request",
      docId: "",
      comment: "待澄清那条",
      status: "need-info",
      questions: [{ id: "q1", text: "要影响哪些书？", answer: null, answeredAt: null }],
      createdAt: T("23"),
      updatedAt: T("23"),
    }),
    entry({ id: "fb-mid", no: 4, kind: "idea", docId: "", comment: "中的新条", createdAt: T("25"), updatedAt: T("25") }),
    entry({
      id: "fb-work",
      no: 5,
      priority: "high",
      comment: "处理中那条",
      status: "working",
      createdAt: T("26"),
      updatedAt: T("26"),
    }),
    entry({
      id: "fb-wont",
      no: 7,
      priority: "medium",
      comment: "不修那条",
      status: "wontfix",
      reply: "不做，原因见台账",
      createdAt: T("27"),
      updatedAt: T("27"),
    }),
  ];
}

/** 写夹具，返回写下去的字节（后面用来断言「文件完全没被改」）。 */
function seed(cwd: string, items: Record<string, unknown>[] = fixture()): Buffer {
  const file = join(cwd, STORE_REL);
  mkdirSync(dirname(file), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify({ version: 1, items }, null, 1)}\n`, "utf8");
  writeFileSync(file, bytes);
  return bytes;
}
const bytesOf = (cwd: string): Buffer => readFileSync(join(cwd, STORE_REL));
/** 文件的修改时间（毫秒）。「只读」要求连重写都没有：字节相同但 mtime 变了也不算只读。 */
const mtimeOf = (cwd: string): number => statSync(join(cwd, STORE_REL)).mtimeMs;
function assertUntouched(cwd: string, before: Buffer, mtime: number, why: string): void {
  assert.deepEqual(bytesOf(cwd), before, `${why}：文件字节完全不变`);
  assert.equal(mtimeOf(cwd), mtime, `${why}：文件没被重写（mtime 不变）`);
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** 磁盘库里的条目（只取对象元素；夹具全是对象，非对象说明库被写坏了）。 */
function itemsOnDisk(cwd: string): Record<string, unknown>[] {
  const store: unknown = JSON.parse(bytesOf(cwd).toString("utf8"));
  if (!isObj(store) || !Array.isArray(store["items"])) throw new Error("库不是预期形状");
  return store["items"].filter(isObj);
}
const backups = (cwd: string): string[] =>
  readdirSync(dirname(join(cwd, STORE_REL))).filter((f) => /^feedbacks\.json\.bak-\d{8}-\d{6}$/.test(f)).sort();
/** 队列里每一行的编号标记，按出现顺序：[#1] → "1"，[#?] → "?"。 */
const markers = (stdout: string): string[] =>
  [...stdout.matchAll(/^\[#(\d+|\?)\] /gm)].map((m) => m[1] ?? "");

/** 补号后库应有的样子（独立构造：fb-old 的 no 紧跟 id，其余键原序；别的条目一字不动）。 */
function expectedAfterAssign(no: number): string {
  const items = fixture();
  const old = items[0];
  if (!old) throw new Error("夹具为空");
  const rebuilt: Record<string, unknown> = { id: old["id"], no };
  for (const [k, v] of Object.entries(old)) if (k !== "id") rebuilt[k] = v;
  return `${JSON.stringify({ version: 1, items: [rebuilt, ...items.slice(1)] }, null, 1)}\n`;
}

/* ── 用例 ── */
/**
 * CLI 用例统一带 60 秒上限（一个用例里最多并行起 9 个子进程）：挂住也要在有限时间内红出来。
 */
const cliTest = (name: string, fn: (t: TestContext) => Promise<void>): void => {
  void test(name, { timeout: 60_000 }, fn);
};


cliTest("默认模式只读：汇总 + 队列（高→中→低，同级新的在前）+ 缺号提示；文件字节完全不变", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const mtime = mtimeOf(cwd);
    const r = await run(cwd, []);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
      r.stdout.includes("反馈库：共 7 条 | 待处理(open) 3 | 处理中(working) 1 | 待澄清 1 | 已修(fixed) 1 | 不修 1"),
      true,
      `汇总行不符：\n${r.stdout}`,
    );
    assert.equal(r.stdout.includes("待处理按优先级：高 1 · 中 2 · 低 0"), true, "待处理(open) 按优先级计数");
    assert.equal(r.stdout.includes("⚠️ 1 条缺编号：npm run feedback:collect -- --assign-numbers 可补号"), true);

    // 只列 open；顺序只能来自排序规则（夹具里号是 1,2,6,4,5,7、时间也乱序）
    assert.deepEqual(markers(r.stdout), ["1", "4", "?"], "高在前；两条「中」按时间新的在前；缺号显示 #?");
    assert.match(r.stdout, /^\[#1\] 高 · page-issue · open · 册甲 p9 #7  \(11-21 09:00\)$/m);
    assert.match(r.stdout, /^\[#4\] 中 · idea · open · 全站 p\?  \(11-25 09:00\)$/m, "docId 为空 ⇒ 全站；page 为空 ⇒ ?");
    assert.match(r.stdout, /^\[#\?\] 中 · page-issue · open · 册甲 p3  \(11-20 09:00\)$/m, "缺 priority 按中；时间按本机时区");
    assert.equal(r.stdout.includes(`  现象: ${"甲".repeat(110)}…`), true, "现象截断到 110 字并加省略号");
    assert.equal(r.stdout.includes("  截图: data/out/feedback/shots/fb-high.png"), true);
    assert.equal(r.stdout.includes("  id: fb-high"), true, "完整 id 仍要给出（中台按 id 匹配）");
    for (const hidden of ["fb-fixed", "fb-work", "fb-ask", "fb-wont"]) {
      assert.equal(r.stdout.includes(hidden), false, `非 open 的 ${hidden} 不该出现在默认队列`);
    }
    assertUntouched(cwd, before, mtime, "默认模式只读");
    assert.deepEqual(backups(cwd), [], "只读模式不留备份");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("--all 含全部状态且已解决排后；--priority 只看一档（缺省 priority 按中）", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const mtime = mtimeOf(cwd);
    // 都是只读模式，共用同一份夹具并行跑
    const [all, high, medium, allLow] = await Promise.all([
      run(cwd, ["--all"]),
      run(cwd, ["--priority", "high"]),
      run(cwd, ["--priority", "medium"]),
      run(cwd, ["--all", "--priority", "low"]),
    ]);
    assert.equal(all.status, 0, all.stderr);
    assert.deepEqual(
      markers(all.stdout),
      ["5", "1", "4", "6", "?", "7", "2"],
      "--all：未解决(处理中高/高/中…)在前，已解决(不修/已修)在后；同级按时间新的在前",
    );
    assert.equal(all.stdout.includes("fb-fixed"), true);
    assert.equal(all.stdout.includes("fb-wont"), true);

    assert.equal(high.status, 0, high.stderr);
    assert.deepEqual(markers(high.stdout), ["1"], "--priority high：只出 open 里的高");
    assert.equal(high.stdout.includes("fb-old"), false, "缺省按中 ⇒ 不算高");
    assert.equal(high.stdout.includes("fb-work"), false, "处理中的高不属于默认队列（状态仍是 open）");

    assert.equal(medium.status, 0, medium.stderr);
    assert.deepEqual(markers(medium.stdout), ["4", "?"], "--priority medium：显式中 + 缺省按中");

    assert.equal(allLow.status, 0, allLow.stderr);
    assert.deepEqual(markers(allLow.stdout), ["2"], "--all --priority low：只有已修那条是低");
    assertUntouched(cwd, before, mtime, "--all / --priority 都只读");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("--id：#编号 / 纯数字 / 完整 id 都能查并打印完整记录；找不到 exit 1；给了 --id 就只做查询", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const mtime = mtimeOf(cwd);
    const [byHash, byDigits, byId, miss] = await Promise.all([
      run(cwd, ["--id", "#1"]),
      run(cwd, ["--id", "6"]),
      run(cwd, ["--id", "fb-old"]),
      run(cwd, ["--id", "999"]),
    ]);
    assert.equal(byHash.status, 0, byHash.stderr);
    assert.equal(byHash.stdout.includes('"id": "fb-high"'), true);
    assert.equal(byHash.stdout.includes("fb-old"), false, "只打印查到的那条");

    assert.equal(byDigits.status, 0, byDigits.stderr);
    assert.equal(byDigits.stdout.includes('"id": "fb-ask"'), true, "纯数字按编号查");

    assert.equal(byId.status, 0, byId.stderr);
    for (const part of ['"id": "fb-old"', '"supplements"', "补充一句", '"questions"', "哪个选项？", '"reply"', "shots/fb-old.png"]) {
      assert.equal(byId.stdout.includes(part), true, `完整记录应包含 ${part}`);
    }
    // 给了 --id 就只做查询：不出队列、不出缺号提示
    assert.deepEqual(markers(byId.stdout), ["?"], "只有一条条目行");
    assert.equal(byId.stdout.includes("缺编号"), false);

    assert.equal(miss.status, 1, "找不到 ⇒ exit 1");
    assert.equal(miss.stdout.includes("fb-"), false, "找不到时不打印任何条目");
    assert.match(miss.stderr + miss.stdout, /999/);
    assertUntouched(cwd, before, mtime, "--id 查询只读");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("--assign-numbers：先备份再原子写；只补缺号条目且接在最大号之后；格式与服务端一致；幂等", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const first = await run(cwd, ["--assign-numbers"]);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout.includes("本次会写"), true, "开头醒目说明会写库");
    assert.equal(first.stdout.includes("已备份到"), true);
    assert.equal(first.stdout.includes("#8 ← fb-old\n"), true, "最大号是 7 ⇒ 旧条目补成 #8（不复用小号）");

    const baks = backups(cwd);
    assert.equal(baks.length, 1, "恰好一份备份");
    assert.deepEqual(readFileSync(join(dirname(join(cwd, STORE_REL)), baks[0] ?? "")), before, "备份 = 原文件逐字节");
    assert.equal(
      readdirSync(dirname(join(cwd, STORE_REL))).some((f) => f.endsWith(".tmp")),
      false,
      "rename 之后不留 .tmp",
    );
    // 落盘格式与服务端完全一致（缩进 1 + 末尾换行；no 紧跟 id）。不相等时打出两条 fb-old 记录便于定位
    const actual = bytesOf(cwd).toString("utf8");
    const expected = expectedAfterAssign(8);
    if (actual !== expected) {
      const firstEntry = (s: string): string => (s.split("\n").slice(0, 22).join("\n"));
      assert.fail(`落盘格式与服务端不一致\n--- 实际 ---\n${firstEntry(actual)}\n--- 期望 ---\n${firstEntry(expected)}`);
    }

    const after = itemsOnDisk(cwd);
    assert.equal(after.find((it) => it["id"] === "fb-old")?.["no"], 8, "缺号条目有了 no");
    assert.deepEqual(
      after.filter((it) => it["id"] !== "fb-old").map((it) => it["no"]),
      [1, 2, 6, 4, 5, 7],
      "已有 no 的条目一个不动",
    );
    const firstBytes = bytesOf(cwd);

    const second = await run(cwd, ["--assign-numbers"]);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(second.stdout.includes("全部已有编号"), true, "第二次提示无需补号");
    assert.deepEqual(bytesOf(cwd), firstBytes, "第二次不写文件");
    assert.equal(backups(cwd).length, 1, "第二次不再新增备份");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("备份失败就拒绝写库（exit 1、文件不动）；只读模式在只读目录下照常工作", async (t) => {
  if (process.getuid?.() === 0) {
    t.skip("root 不受目录权限约束，构造不出「备份失败」");
    return;
  }
  const cwd = makeDir("feedback-collect-");
  // 目录设成只读来模拟备份失败：这是唯一能确定性触发的备份错误
  //（真实成因是同一秒内备份名相撞 COPYFILE_EXCL，需要控制时钟才能复现，不在这里硬凑）
  const dir = dirname(join(cwd, STORE_REL));
  const restore = (): void => chmodSync(dir, 0o700);
  try {
    const before = seed(cwd);
    const mtime = mtimeOf(cwd);
    chmodSync(dir, 0o500);
    // 默认模式本来就不写 ⇒ 没有写权限也必须正常出队列
    const ro = await run(cwd, []);
    assert.equal(ro.status, 0, `只读模式不该需要写权限：${ro.stderr}`);
    assert.deepEqual(markers(ro.stdout), ["1", "4", "?"]);
    assertUntouched(cwd, before, mtime, "只读目录下的默认模式");

    const r = await run(cwd, ["--assign-numbers"]);
    restore();
    assert.equal(r.status, 1, "备份失败 ⇒ exit 1");
    assert.match(r.stderr + r.stdout, /备份失败/);
    assert.match(r.stderr + r.stdout, /未改动/);
    assert.equal(r.stdout.includes("本次会写"), false, "备份都没成功就不许宣布要写库（必须在写之前停住）");
    assert.equal(r.stdout.includes("#"), false, "没有打印任何补号结果");
    assertUntouched(cwd, before, mtime, "备份失败时库必须原样");
    assert.deepEqual(backups(cwd), [], "没有产生半截备份");
  } finally {
    restore(); // 先恢复权限，否则下面的 rmSync 删不掉目录里的文件
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("落盘失败：库原样、备份仍在、exit 1，且不谎称成功", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const mtime = mtimeOf(cwd);
    // 让「写临时文件」这一步确定性地失败：在 .tmp 的位置放一个目录（备份不受影响，照常成功）
    mkdirSync(`${join(cwd, STORE_REL)}.tmp`);
    const r = await run(cwd, ["--assign-numbers"]);
    assert.equal(r.status, 1, "写入失败 ⇒ exit 1，不能报成功");
    assert.match(r.stderr + r.stdout, /写入失败/);
    assert.equal(r.stdout.includes("已补号"), false, "没写成就不许说补号完成");
    assert.equal(r.stdout.includes("#8 ←"), false);
    assertUntouched(cwd, before, mtime, "原子写：临时文件写不进去 ⇒ 原文件一个字节没动");
    assert.equal(backups(cwd).length, 1, "备份在写之前已经做好");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("备份名 = 本机时间 yyyyMMdd-HHmmss；时钟钉死时重名 ⇒ 拒绝覆盖上一份备份（exit 1、不写）", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const preload = writeClockFreeze(cwd);
    const first = await run(cwd, ["--assign-numbers"], preload);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(backups(cwd), ["feedbacks.json.bak-20261208-043000"], "备份名格式 yyyyMMdd-HHmmss（本机时区）");
    assert.equal(
      first.stdout.includes("已备份到 data/out/feedback/feedbacks.json.bak-20261208-043000"),
      true,
    );

    // 库里又多了一条缺号条目（外部写入者加的），而时钟还钉在同一秒 ⇒ 备份名必然相撞
    const withNew = [...itemsOnDisk(cwd), entry({ id: "fb-new", createdAt: T("28"), updatedAt: T("28") })];
    writeFileSync(join(cwd, STORE_REL), `${JSON.stringify({ version: 1, items: withNew }, null, 1)}\n`);
    const secondBefore = bytesOf(cwd);
    const secondMtime = mtimeOf(cwd);
    const second = await run(cwd, ["--assign-numbers"], preload);
    assert.equal(second.status, 1, "备份名相撞 ⇒ exit 1（宁可报错，也不悄悄覆盖上一份备份）");
    assert.match(second.stderr + second.stdout, /备份失败/);
    assert.equal(second.stdout.includes("本次会写"), false, "没写成备份就不进写入阶段");
    assertUntouched(cwd, secondBefore, secondMtime, "备份相撞时库必须原样（新条目仍未补号）");
    assert.deepEqual(backups(cwd), ["feedbacks.json.bak-20261208-043000"], "上一份备份原封不动");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("库有问题时拒绝补号：JSON 损坏 / 条目形状非法 ⇒ exit 1，不写、不留备份", async () => {
  const corrupt = makeDir("feedback-collect-");
  const badShape = makeDir("feedback-collect-");
  try {
    const file = join(corrupt, STORE_REL);
    mkdirSync(dirname(file), { recursive: true });
    const broken = Buffer.from('{"version":1,"items":[{"id":"fb-a"', "utf8");
    writeFileSync(file, broken);
    const r1 = await run(corrupt, ["--assign-numbers"]);
    assert.equal(r1.status, 1, "JSON 损坏 ⇒ exit 1");
    assert.match(r1.stderr + r1.stdout, /JSON/);
    assert.deepEqual(bytesOf(corrupt), broken, "损坏文件原样留着，等人来修");

    const before = seed(badShape, [entry({ id: "fb-x", no: "5", createdAt: T("20"), updatedAt: T("20") })]);
    const r2 = await run(badShape, []);
    assert.equal(r2.status, 1, "默认模式也把形状问题显式报出来，而不是带着坏数据出队列");
    assert.match(r2.stderr + r2.stdout, /item\.no 必须是正整数/);
    const r3 = await run(badShape, ["--assign-numbers"]);
    assert.equal(r3.status, 1, "形状非法 ⇒ 不补号");
    assert.deepEqual(bytesOf(badShape), before, "不写");
    assert.deepEqual(backups(badShape), [], "校验在备份之前 ⇒ 连备份都不留");
  } finally {
    rmSync(corrupt, { recursive: true, force: true });
    rmSync(badShape, { recursive: true, force: true });
  }
});

cliTest("参数错误明确报错 exit 2（不静默忽略），且一律不动文件", async () => {
  const cwd = makeDir("feedback-collect-");
  try {
    const before = seed(cwd);
    const mtime = mtimeOf(cwd);
    const cases: Array<{ args: string[]; why: string; hint: RegExp }> = [
      { args: ["--priority", "bogus"], why: "非法优先级", hint: /priority/ },
      { args: ["--priority", "HIGH"], why: "大小写不宽容", hint: /priority/ },
      { args: ["--foo"], why: "未知参数", hint: /未知参数/ },
      { args: ["5"], why: "裸位置参数（查单条必须写 --id）", hint: /--id/ },
      { args: ["--priority"], why: "--priority 缺值", hint: /--priority/ },
      { args: ["--id"], why: "--id 缺值", hint: /--id/ },
      { args: ["--id", "#1", "--all"], why: "--id 与其它选项互斥", hint: /--id/ },
      { args: ["--assign-numbers", "--priority", "high"], why: "补号模式不吃筛选参数", hint: /--assign-numbers/ },
      { args: ["--priority", "high", "--priority", "low"], why: "同一选项重复给值", hint: /--priority/ },
    ];
    const rs = await Promise.all(cases.map((c) => run(cwd, c.args)));
    rs.forEach((r, i) => {
      const c = cases[i];
      if (!c) throw new Error("用例缺失");
      assert.equal(r.status, 2, `${c.why} ⇒ exit 2；实际 stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr)}`);
      assert.match(r.stderr, c.hint, `${c.why}：报错要说清是哪个参数`);
      assert.equal(r.stdout.includes("[#"), false, `${c.why}：报错时不输出队列`);
    });
    assertUntouched(cwd, before, mtime, "参数错误");
    assert.deepEqual(backups(cwd), []);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

cliTest("--help 打印用法 exit 0；无反馈库 exit 0；编号重复只提示不改库", async () => {
  const helpDir = makeDir("feedback-collect-");
  const emptyDir = makeDir("feedback-collect-");
  const dupDir = makeDir("feedback-collect-");
  try {
    seed(helpDir);
    const help = await run(helpDir, ["--help"]);
    assert.equal(help.status, 0, help.stderr);
    for (const opt of ["--priority", "--all", "--id", "--assign-numbers", "只读"]) {
      assert.equal(help.stdout.includes(opt), true, `用法里应有 ${opt}`);
    }

    const none = await run(emptyDir, []);
    assert.equal(none.status, 0, none.stderr);
    assert.equal(none.stdout.includes("无反馈库"), true);

    const before = seed(dupDir, [
      entry({ id: "fb-d1", no: 3, createdAt: T("20"), updatedAt: T("20") }),
      entry({ id: "fb-d2", no: 3, createdAt: T("21"), updatedAt: T("21") }),
      entry({ id: "fb-d3", no: 5, createdAt: T("22"), updatedAt: T("22") }),
      entry({ id: "fb-d4", no: 5, createdAt: T("23"), updatedAt: T("23") }),
    ]);
    const dupMtime = mtimeOf(dupDir);
    const dup = await run(dupDir, []);
    assert.equal(dup.status, 0, "重复编号只提示，不算错误");
    assert.equal(dup.stdout.includes("⚠️ 编号重复：#3, #5"), true, `应提示重复的号（升序）：\n${dup.stdout}`);
    assert.equal(dup.stdout.includes("缺编号"), false, "没有缺号就不提缺号");
    assertUntouched(dupDir, before, dupMtime, "重复编号只提示");
  } finally {
    for (const d of [helpDir, emptyDir, dupDir]) rmSync(d, { recursive: true, force: true });
  }
});
