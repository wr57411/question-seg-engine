// tests/feedback-api.test.ts
//
// 反馈接口的端到端用例（真实 HTTP 打 scripts/view-server.ts），覆盖 2026-12-07「优先级 + 短编号」：
// create 发号 + 给旧条目补号、set-priority、GET 队列序、并发写串行化。
//
// ⚠️ 数据隔离（lessons L5）：view-server 以 process.cwd() 为 ROOT 读写 data/out/feedback/feedbacks.json，
// 所以子进程的 cwd **必须是临时目录**，绝不能是项目根——否则测试会写进用户的真实反馈库。
// 临时目录放在项目 tmp/ 下（已 git 忽略）而不是 os.tmpdir()：`--import tsx` 沿 cwd 向上找
// node_modules，放在 tmp/ 下才解析得到项目的 tsx。
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { validateStoreShape } from "../scripts/feedback-write-guards.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = join(ROOT, "scripts", "view-server.ts");
/** 相对 cwd 的反馈库路径（与服务端 FEEDBACK_DIR 的拼法保持一致）。 */
const STORE_REL = join("data", "out", "feedback", "feedbacks.json");

/* ── 极简 JSON 类型（不引依赖，也不用 any / as 把响应硬转成想要的形状）── */
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type JsonObj = { [k: string]: Json };
const isJsonObj = (v: unknown): v is JsonObj =>
  !!v && typeof v === "object" && !Array.isArray(v) && v.constructor === Object;
const str = (o: JsonObj, k: string): string | null => (typeof o[k] === "string" ? o[k] : null);
const num = (o: JsonObj, k: string): number | null => (typeof o[k] === "number" ? o[k] : null);

interface ApiResult {
  status: number;
  body: JsonObj;
}
/** 列表/磁盘条目：只把用例要读的字段取成具体类型，另带键序（验「no 紧跟 id」）。 */
interface Row {
  id: string;
  no: number | null;
  priority: string | null;
  hasPriority: boolean;
  status: string;
  keys: string[];
}
interface Ctx {
  cwd: string;
  post: (body: unknown) => Promise<ApiResult>;
  /** 同 post，但按纯文本读响应：外层 createServer 的兜底 500 回的是 String(e)，不是 JSON。 */
  postText: (body: unknown) => Promise<{ status: number; text: string }>;
  list: (doc?: string) => Promise<ApiResult>;
  /** 磁盘上的库（经读侧形状校验；非法直接抛，等于断言「服务端没写出坏库」）。 */
  disk: () => Row[];
  /** 磁盘文件的原始文本（验落盘字节格式）。 */
  diskText: () => string;
}

/* ── 夹具 ── */
const T_OLD = "2026-11-20T00:00:00.000Z";
const LEGACY_ID = "fb-20261120T000000-leg1";
/**
 * 功能上线前的旧条目：没有 no、没有 priority、连 kind 都没有（真实库里最早几条就是这种）。
 * 没有 kind 时读侧按 page-issue 处理 ⇒ docId 必须非空，所以夹具带一个册名。
 */
function legacy(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: LEGACY_ID,
    docId: "旧册",
    comment: "旧数据（无编号）",
    shot: null,
    supplements: [],
    status: "open",
    reply: "",
    createdAt: T_OLD,
    updatedAt: T_OLD,
    ...over,
  };
}
/** 带 1×1 PNG 截图的页面问题载荷（截图不是本文件的重点，只验「带截图也不影响发号」）。 */
const PNG_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function seed(cwd: string, items: Record<string, unknown>[]): void {
  // 夹具先过读侧校验：夹具自己不合法时在这里就报清楚，别让它伪装成服务端的 500
  const invalid = validateStoreShape({ version: 1, items });
  if (invalid) throw new Error(`测试夹具不合法：${invalid}`);
  const file = join(cwd, STORE_REL);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 1, items }, null, 1)}\n`);
}

function rowsOf(arr: unknown): Row[] {
  if (!Array.isArray(arr)) throw new Error("响应缺 items 数组");
  return arr.map((x: unknown, i: number) => {
    if (!isJsonObj(x)) throw new Error(`items[${i}] 不是对象`);
    return {
      id: str(x, "id") ?? "",
      no: num(x, "no"),
      priority: str(x, "priority"),
      hasPriority: "priority" in x,
      status: str(x, "status") ?? "",
      keys: Object.keys(x),
    };
  });
}
function byId(rows: Row[], id: string): Row {
  const hit = rows.find((r) => r.id === id);
  if (!hit) throw new Error(`找不到条目 ${id}`);
  return hit;
}
const numsOf = (rows: Row[]): number[] =>
  rows.map((r) => r.no).filter((n): n is number => n !== null).sort((a, b) => a - b);
const listRows = async (c: Ctx, doc?: string): Promise<Row[]> => rowsOf((await c.list(doc)).body["items"]);

/* ── 起服务 ── */
interface Server {
  port: number;
  child: ChildProcess;
  log: () => string;
}

/** 向系统要一个空闲端口：起一个 port 0 的监听、读出端口号、关掉（比随机猜端口不容易撞）。 */
function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.once("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const a = srv.address();
      if (!a || typeof a === "string") {
        rej(new Error("拿不到系统分配的端口"));
        return;
      }
      const port = a.port;
      srv.close(() => res(port));
    });
  });
}

async function waitReady(s: Server): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (s.child.exitCode !== null) throw new Error(`view-server 提前退出（code=${s.child.exitCode}）：\n${s.log()}`);
    try {
      const r = await fetch(`http://127.0.0.1:${s.port}/api/docs`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {
      /* 未就绪，继续轮询 */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`view-server 10 秒内未就绪：\n${s.log()}`);
}

async function startServer(cwd: string): Promise<Server> {
  const port = await freePort();
  // 环境变量显式钉死：FEEDBACK_WRITE=1（不被外层 FEEDBACK_WRITE=0 干扰）；
  // 中台地址/密钥清空——否则外层 shell 若带着它们，测试的假反馈会被 POST 给真实中台。
  const child = spawn(process.execPath, ["--import", "tsx", SERVER], {
    cwd,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      FEEDBACK_WRITE: "1",
      AGENT_AUTOLOOP_URL: "",
      AGENT_AUTOLOOP_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  // 管道必须有人消费：没人读的话子进程输出攒满管道缓冲区就会卡死
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => {
    out += d;
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (d: string) => {
    out += d;
  });
  const s: Server = { port, child, log: () => out };
  try {
    await waitReady(s);
  } catch (e) {
    child.kill("SIGKILL");
    throw e;
  }
  return s;
}

async function stopServer(s: Server): Promise<void> {
  if (s.child.exitCode !== null || s.child.signalCode !== null) return;
  const exited = new Promise<void>((r) => s.child.once("exit", () => r()));
  s.child.kill("SIGKILL");
  await Promise.race([exited, new Promise<void>((r) => setTimeout(r, 2000))]);
}

/**
 * 每个用例一套「临时 cwd + 独立端口的服务」，用例之间互不共享状态；finally 里必杀进程、必删目录。
 * 在途请求都挂在用例的 `signal` 上：用例超时/被取消时请求立即中止，异常冒泡出来 ⇒ finally 一定跑到。
 * 否则服务端一旦回归成「挂住不回」，用例虽然判了超时失败，但 finally 永远等不到，
 * 测试进程被还活着的服务子进程拖住不退出 ⇒ 整套 npm test 卡死。
 */
async function withServer(fn: (c: Ctx) => Promise<void>, signal: AbortSignal): Promise<void> {
  mkdirSync(join(ROOT, "tmp"), { recursive: true });
  const cwd = mkdtempSync(join(ROOT, "tmp", "feedback-api-"));
  let server: Server | null = null;
  try {
    server = await startServer(cwd);
    const base = `http://127.0.0.1:${server.port}/api/feedback`;
    const send = async (url: string, init?: RequestInit): Promise<ApiResult> => {
      const res = await fetch(url, { ...init, signal });
      const raw: unknown = await res.json();
      if (!isJsonObj(raw)) throw new Error(`响应不是 JSON 对象（HTTP ${res.status}）：${String(raw).slice(0, 200)}`);
      return { status: res.status, body: raw };
    };
    await fn({
      cwd,
      post: (body) =>
        send(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      postText: (body) =>
        fetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        }).then(async (res) => ({ status: res.status, text: await res.text() })),
      list: (doc) => send(doc ? `${base}?doc=${encodeURIComponent(doc)}` : base),
      diskText: () => readFileSync(join(cwd, STORE_REL), "utf8"),
      disk: () => {
        const store: unknown = JSON.parse(readFileSync(join(cwd, STORE_REL), "utf8"));
        const invalid = validateStoreShape(store);
        if (invalid) throw new Error(`磁盘上的库形状非法：${invalid}`);
        return rowsOf(isJsonObj(store) ? store["items"] : null);
      },
    });
  } finally {
    if (server) await stopServer(server);
    rmSync(cwd, { recursive: true, force: true });
  }
}

/* ── 用例 ── */
/**
 * 接口用例统一带 30 秒上限：服务端若挂住不回（回归），要在有限时间内红出来，
 * 而不是让整套 npm test 无声卡死。
 */
const apiTest = (
  name: string,
  fn: (signal: AbortSignal, skip: (reason?: string) => void) => Promise<void>,
): void => {
  void test(name, { timeout: 30_000 }, (t) => fn(t.signal, (reason) => t.skip(reason)));
};


apiTest("create：旧条目被补成 #1，新条目拿下一个号并落优先级；GET 是队列序且带 order:\"queue\"", async (signal) => {
  await withServer(async (c) => {
    seed(c.cwd, [legacy()]);
    const r1 = await c.post({ action: "create", item: { kind: "request", comment: "带高优", priority: "high" } });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body["ok"], true);
    assert.equal(num(r1.body, "no"), 2, "旧条目占 #1 ⇒ 新条目是 #2");
    assert.equal(str(r1.body, "priority"), "high");
    const id1 = str(r1.body, "id") ?? "";
    assert.match(id1, /^fb-\d{8}T\d{6}-[a-z0-9]+$/, "旧字段 id 的格式不变（中台按 id 匹配）");

    const r2 = await c.post({ action: "create", item: { kind: "idea", comment: "不带优先级" } });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.equal(num(r2.body, "no"), 3);
    assert.equal(str(r2.body, "priority"), "medium", "载荷不带 priority ⇒ 落默认「中」");
    const id2 = str(r2.body, "id") ?? "";

    const l = await c.list();
    assert.equal(l.status, 200);
    assert.equal(l.body["ok"], true);
    assert.equal(l.body["order"], "queue", "order 是给前端的「服务端已排序」能力标记");
    const rows = await listRows(c);
    assert.equal(rows.length, 3);
    assert.deepEqual(
      rows.map((r) => r.no),
      [2, 3, 1],
      "队列序：高在前；两条「中」按 createdAt 降序（新的在前）——不排序的话会是 1,2,3",
    );
    assert.equal(byId(rows, LEGACY_ID).no, 1, "旧数据被补成 #1");
    assert.equal(byId(rows, LEGACY_ID).hasPriority, false, "补号只补 no，不给旧条目凭空写 priority");

    const d = c.disk();
    assert.deepEqual(
      d.map((r) => [r.id, r.no, r.priority]),
      [
        [LEGACY_ID, 1, null],
        [id1, 2, "high"],
        [id2, 3, "medium"],
      ],
      "磁盘与响应一致",
    );
    assert.deepEqual(byId(d, id1).keys.slice(0, 3), ["id", "no", "priority"], "新记录：no 紧跟 id，再是 priority");
    assert.deepEqual(byId(d, LEGACY_ID).keys.slice(0, 2), ["id", "no"], "被补号的旧记录：no 同样紧跟 id");

    // 落盘字节格式 = 缩进 1 + 末尾恰好一个换行（收集器 --assign-numbers 写的是同一格式，两边必须一致）
    const text = c.diskText();
    assert.equal(text, `${JSON.stringify(JSON.parse(text), null, 1)}\n`, "服务端落盘是规范格式");
  }, signal);
});

apiTest("set-priority：任何状态可改并回 no/priority；非法 400、不存在 404、null 清除；未知 action 列出全部 7 个", async (signal) => {
  const FIXED_ID = "fb-20261121T000000-fix1";
  const OPEN_ID = "fb-20261122T000000-open1";
  const NONUM_ID = "fb-20261120T000000-nonum";
  await withServer(async (c) => {
    seed(c.cwd, [
      legacy({ no: 1 }), // 有号、没 priority
      legacy({ id: FIXED_ID, no: 2, status: "fixed", priority: "medium", reply: "已修" }),
      legacy({ id: NONUM_ID }), // 连号都没有的旧条目
      legacy({ id: OPEN_ID, no: 3, status: "open", priority: "high" }),
    ]);

    const r = await c.post({ action: "set-priority", id: OPEN_ID, priority: "low" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { ok: true, id: OPEN_ID, no: 3, priority: "low" }, "响应恰好是这四个字段");
    let rows = await listRows(c);
    assert.equal(byId(rows, OPEN_ID).priority, "low", "GET 里生效");
    assert.equal(byId(rows, OPEN_ID).status, "open", "改优先级不动状态");

    const rf = await c.post({ action: "set-priority", id: FIXED_ID, priority: "high" });
    assert.equal(rf.status, 200, JSON.stringify(rf.body));
    assert.deepEqual(rf.body, { ok: true, id: FIXED_ID, no: 2, priority: "high" }, "已 fixed 的条目也能改");
    assert.equal(byId(await listRows(c), FIXED_ID).status, "fixed", "改优先级不动「已修」状态");

    const rn = await c.post({ action: "set-priority", id: NONUM_ID, priority: "high" });
    assert.equal(rn.status, 200, JSON.stringify(rn.body));
    assert.deepEqual(rn.body, { ok: true, id: NONUM_ID, no: null, priority: "high" }, "缺号条目 no 回 null");

    const r404 = await c.post({ action: "set-priority", id: "fb-nope", priority: "high" });
    assert.equal(r404.status, 404);
    assert.equal(r404.body["ok"], false);
    assert.match(str(r404.body, "error") ?? "", /反馈不存在/);

    const r400 = await c.post({ action: "set-priority", id: OPEN_ID, priority: "urgent" });
    assert.equal(r400.status, 400);
    assert.match(str(r400.body, "error") ?? "", /priority/);

    const rMiss = await c.post({ action: "set-priority", id: OPEN_ID });
    assert.equal(rMiss.status, 400, "缺 priority 按拒绝处理，不悄悄当成清除");
    assert.equal(byId(await listRows(c), OPEN_ID).priority, "low", "被拒的请求不落盘");

    const rNoAction = await c.post({ item: { comment: "x" } });
    assert.equal(rNoAction.status, 400);
    assert.equal(
      str(rNoAction.body, "error"),
      "action 必须是 create|supplement|update|ask|answer|set-priority|set-status",
      "未知/缺 action 的文案列出全部 7 个动作",
    );

    const rNull = await c.post({ action: "set-priority", id: OPEN_ID, priority: null });
    assert.equal(rNull.status, 200, JSON.stringify(rNull.body));
    assert.deepEqual(rNull.body, { ok: true, id: OPEN_ID, no: 3, priority: null });
    rows = await listRows(c);
    assert.equal(byId(rows, OPEN_ID).hasPriority, false, "null 清除后条目不再带 priority 字段");
    assert.equal(byId(c.disk(), OPEN_ID).hasPriority, false, "磁盘上也没有 priority 键");
  }, signal);
});

apiTest("set-status：用户手工标记已修 / 取消勾选重新打开；非法值 400、不存在 404", async (signal) => {
  const OPEN_ID = "fb-20261122T000000-opn1";
  const DONE_ID = "fb-20261121T000000-fix1";
  await withServer(async (c) => {
    seed(c.cwd, [
      legacy({ id: OPEN_ID, no: 1, status: "open", priority: "medium" }),
      legacy({ id: DONE_ID, no: 2, status: "fixed", priority: "medium", reply: "已修" }),
    ]);

    const r = await c.post({ action: "set-status", id: OPEN_ID, status: "fixed" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { ok: true, id: OPEN_ID, status: "fixed" });
    assert.equal(byId(await listRows(c), OPEN_ID).status, "fixed", "GET 里状态变成 fixed");
    assert.equal(byId(c.disk(), OPEN_ID).status, "fixed", "磁盘上落盘 fixed");

    const back = await c.post({ action: "set-status", id: DONE_ID, status: "open" });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual(back.body, { ok: true, id: DONE_ID, status: "open" });
    assert.equal(byId(c.disk(), DONE_ID).status, "open", "取消勾选可重新打开");

    const bad = await c.post({ action: "set-status", id: OPEN_ID, status: "working" });
    assert.equal(bad.status, 400, "处理侧状态不允许用户手工置");
    assert.match(str(bad.body, "error") ?? "", /status/);
    assert.equal(byId(c.disk(), OPEN_ID).status, "fixed", "被拒请求不落盘");

    const nf = await c.post({ action: "set-status", id: "fb-nope", status: "fixed" });
    assert.equal(nf.status, 404);
    assert.match(str(nf.body, "error") ?? "", /反馈不存在/);
  }, signal);
});

apiTest("并发写串行：6 条 create 同时提交，编号恰为 2..7 不重不丢；列表与磁盘条数一致", async (signal) => {
  await withServer(async (c) => {
    seed(c.cwd, [legacy()]);
    const N = 6;
    const rs = await Promise.all(
      Array.from({ length: N }, (_, i) =>
        c.post({
          action: "create",
          item: { kind: "request", comment: `并发 ${i}`, priority: i === 0 ? "high" : null },
        }),
      ),
    );
    for (const r of rs) assert.equal(r.status, 200, JSON.stringify(r.body));
    const nos = rs.map((r) => num(r.body, "no"));
    assert.deepEqual(
      [...nos].sort((a, b) => (a ?? 0) - (b ?? 0)),
      [2, 3, 4, 5, 6, 7],
      "旧条目占 #1 ⇒ 六条新反馈恰好分到 2..7 的一个排列（重号/丢号都会让这里不相等）",
    );
    const ids = rs.map((r) => str(r.body, "id") ?? "");
    assert.equal(new Set(ids).size, N, "id 唯一");

    const rows = await listRows(c);
    assert.equal(rows.length, N + 1, "GET：7 条都在（没被后写覆盖）");
    assert.deepEqual(numsOf(rows), [1, 2, 3, 4, 5, 6, 7], "GET 里编号 1..7 各一次");
    const d = c.disk();
    assert.equal(d.length, N + 1, "磁盘：7 条都在");
    assert.deepEqual(d.map((r) => r.no), [1, 2, 3, 4, 5, 6, 7], "磁盘插入顺序 = 发号顺序（条目是按拿到号的先后 push 的）");
    assert.deepEqual(ids.map((id) => byId(d, id).no), nos, "每条响应的 no = 磁盘上同 id 条目的 no");
    assert.deepEqual(
      ids.map((id) => byId(d, id).priority),
      ["high", "medium", "medium", "medium", "medium", "medium"],
      "磁盘上每条的 priority 与各自的载荷对上（按 id 对，不按磁盘顺序对——锁内处理顺序 ≠ 请求发起顺序）",
    );
  }, signal);
});

apiTest("一次写入抛错（500）不会拖死后面的写入：串行锁链在异常后继续放行下一个请求", async (signal) => {
  await withServer(async (c) => {
    seed(c.cwd, [legacy()]);
    // 让 atomicWrite 的「写临时文件」确定性失败：在 .tmp 的位置放一个目录
    const tmpDir = join(c.cwd, `${STORE_REL}.tmp`);
    mkdirSync(tmpDir);
    const bad = await c.postText({ action: "create", item: { kind: "request", comment: "这一次会写失败" } });
    assert.equal(bad.status, 500, `应当 500：${bad.text.slice(0, 120)}`);
    assert.match(bad.text, /EISDIR|ENOTDIR|EEXIST/);
    // 用 rmSync(recursive) 而非 rmdirSync：WorkBuddy 沙箱的 safe-delete shim 对单目录 rmdir
    // 走 broker 裁决且项目 tmp/ 无放行规则会 denied；递归 rm 走回收站路径可正常清理（2026-12-10 实测）。
    rmSync(tmpDir, { recursive: true, force: true });

    const ok = await c.post({ action: "create", item: { kind: "request", comment: "后来的要照常成功" } });
    assert.equal(ok.status, 200, "前一个请求抛错后，这个必须照常处理（锁链不能卡死）");
    assert.equal(num(ok.body, "no"), 2);
    const again = await c.post({ action: "set-priority", id: str(ok.body, "id") ?? "", priority: "high" });
    assert.equal(again.status, 200, "再后来的也要能继续");
    assert.equal(c.disk().length, 2, "失败的那次没落盘，成功的那次在");
  }, signal);
});

apiTest("GET ?doc= 过滤后仍是队列序；页面问题仍走 doc 白名单；被拒的写入不落盘、不占号", async (signal) => {
  const DOC_A = "册甲";
  const DOC_B = "册乙";
  const A_ID = "fb-20261121T000000-a1";
  const B_ID = "fb-20261122T000000-b1";
  await withServer(async (c) => {
    mkdirSync(join(c.cwd, "data", "out", DOC_A), { recursive: true });
    writeFileSync(join(c.cwd, "data", "out", DOC_A, "stages.json"), "{}"); // 目录里有 stages.json 才算真实册
    seed(c.cwd, [
      legacy({ id: B_ID, no: 1, docId: DOC_B, comment: "乙册旧条", createdAt: "2026-11-22T00:00:00.000Z" }),
      legacy({ id: A_ID, no: 2, docId: DOC_A, comment: "甲册旧条", createdAt: "2026-11-21T00:00:00.000Z" }),
    ]);

    const r403 = await c.post({ action: "create", item: { kind: "page-issue", docId: "没有这册", comment: "x" } });
    assert.equal(r403.status, 403, "页面问题必须指向真实册");
    const r400 = await c.post({ action: "create", item: { kind: "request", comment: "x", priority: "urgent" } });
    assert.equal(r400.status, 400, "非法优先级拒绝");
    assert.equal(c.disk().length, 2, "两次被拒的写入都没落盘");

    const r = await c.post({
      action: "create",
      item: {
        kind: "page-issue",
        docId: DOC_A,
        page: 6,
        questionNumber: "7",
        comment: "甲册页面问题",
        priority: "high",
        shotDataUrl: PNG_1PX,
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(num(r.body, "no"), 3, "被拒的写入不占号");
    assert.equal(str(r.body, "priority"), "high");
    const id = str(r.body, "id") ?? "";
    assert.ok(existsSync(join(c.cwd, "data", "out", "feedback", "shots", `${id}.png`)), "截图落盘");

    // 不带 doc：高在前；两条「中」按 createdAt 降序（乙册那条更新）——不排序的话会是库里的 1,2,3
    assert.deepEqual(
      (await listRows(c)).map((x) => x.no),
      [3, 1, 2],
    );
    const onlyA = await c.list(DOC_A);
    assert.equal(onlyA.status, 200);
    assert.equal(onlyA.body["order"], "queue");
    assert.deepEqual(
      rowsOf(onlyA.body["items"]).map((x) => x.id),
      [id, A_ID],
      "按 doc 过滤后仍是队列序（先排序再过滤；只过滤不排序会是 A_ID 在前）",
    );
    assert.deepEqual((await listRows(c, "没有这册")).map((x) => x.id), [], "没条目的册 ⇒ 空数组");
  }, signal);
});

apiTest("坏 JSON 反馈库：GET 与全部写动作 500，原文件逐字节不变且不留 .tmp", async (signal) => {
  await withServer(async (c) => {
    const file = join(c.cwd, STORE_REL);
    mkdirSync(dirname(file), { recursive: true });
    const broken = '{"version":1,"items":[';
    writeFileSync(file, broken);

    const get = await c.list();
    assert.equal(get.status, 500, JSON.stringify(get.body));
    assert.match(str(get.body, "error") ?? "", /不是合法 JSON/);

    const writes = [
      { action: "create", item: { kind: "request", comment: "不能写进坏库" } },
      { action: "supplement", id: LEGACY_ID, text: "补充" },
      { action: "update", id: LEGACY_ID, comment: "改写" },
      { action: "ask", id: LEGACY_ID, questions: [{ id: "q1", text: "追问" }] },
      { action: "answer", id: LEGACY_ID, questionId: "q1", answer: "回答" },
      { action: "set-priority", id: LEGACY_ID, priority: "high" },
    ];
    for (const body of writes) {
      const r = await c.post(body);
      assert.equal(r.status, 500, `${body.action} 应拒绝写坏库：${JSON.stringify(r.body)}`);
      assert.equal(r.body["ok"], false);
    }

    assert.equal(readFileSync(file, "utf8"), broken, "坏库一个字节都不能被覆盖");
    assert.equal(existsSync(`${file}.tmp`), false, "失败路径不留临时文件");
  }, signal);
});

apiTest("反馈库权限 000：GET 与全部写动作 500，恢复权限后文件逐字节不变且不留 .tmp", async (signal, skip) => {
  if (process.getuid?.() === 0) {
    skip("root 可读取权限 000 的文件，该用例只在非 root 环境验证权限失败");
    return;
  }
  await withServer(async (c) => {
    seed(c.cwd, [legacy({ no: 1 })]);
    const file = join(c.cwd, STORE_REL);
    const before = readFileSync(file, "utf8");
    chmodSync(file, 0o000);
    try {
      const get = await c.list();
      assert.equal(get.status, 500, JSON.stringify(get.body));
      assert.match(str(get.body, "error") ?? "", /读取失败/);

      const writes = [
        { action: "create", item: { kind: "request", comment: "不能写进不可读库" } },
        { action: "supplement", id: LEGACY_ID, text: "补充" },
        { action: "update", id: LEGACY_ID, comment: "改写" },
        { action: "ask", id: LEGACY_ID, questions: [{ id: "q1", text: "追问" }] },
        { action: "answer", id: LEGACY_ID, questionId: "q1", answer: "回答" },
        { action: "set-priority", id: LEGACY_ID, priority: "high" },
      ];
      for (const body of writes) {
        const r = await c.post(body);
        assert.equal(r.status, 500, `${body.action} 应拒绝写不可读库：${JSON.stringify(r.body)}`);
        assert.equal(r.body["ok"], false);
      }
      assert.equal(existsSync(`${file}.tmp`), false, "失败路径不留临时文件");
    } finally {
      chmodSync(file, 0o600);
    }
    assert.equal(readFileSync(file, "utf8"), before, "不可读库未被覆盖");
  }, signal);
});

apiTest("其余动作经串行锁后行为不变：supplement / update / ask / answer", async (signal) => {
  const ID = "fb-20261123T000000-mut1";
  await withServer(async (c) => {
    seed(c.cwd, [legacy({ id: ID, no: 1, status: "open" })]);

    const rs = await c.post({ action: "supplement", id: ID, text: "补充一句" });
    assert.equal(rs.status, 200, JSON.stringify(rs.body));
    assert.deepEqual(rs.body, { ok: true, id: ID });
    assert.equal(byId(await listRows(c), ID).status, "open", "补充不动状态");

    const ru = await c.post({ action: "update", id: ID, comment: "改正文" });
    assert.equal(ru.status, 200, "open 状态允许改正文");

    const rask = await c.post({ action: "ask", id: ID, questions: [{ id: "q1", text: "要影响哪些书？" }] });
    assert.equal(rask.status, 200, JSON.stringify(rask.body));
    assert.equal(byId(await listRows(c), ID).status, "need-info", "追问 ⇒ 待澄清");

    const rans = await c.post({ action: "answer", id: ID, questionId: "q1", answer: "三本" });
    assert.equal(rans.status, 200, JSON.stringify(rans.body));
    assert.deepEqual(rans.body, { ok: true, id: ID, status: "working" }, "全部答完 ⇒ 回到处理中");

    const r409 = await c.post({ action: "update", id: ID, comment: "再改一次" });
    assert.equal(r409.status, 409, "已不在 open ⇒ 不许再改正文（只能追加补充）");

    const r404 = await c.post({ action: "supplement", id: "fb-nope", text: "x" });
    assert.equal(r404.status, 404);
    assert.equal(byId(c.disk(), ID).no, 1, "这些动作不动编号");
  }, signal);
});

apiTest("多截图 create：shotDataUrls 两张都落盘并保存 shots[]，shot 仍指向第一张；GET 可读回", async (signal) => {
  const DOC = "册多图";
  await withServer(async (c) => {
    mkdirSync(join(c.cwd, "data", "out", DOC), { recursive: true });
    writeFileSync(join(c.cwd, "data", "out", DOC, "stages.json"), "{}");
    seed(c.cwd, [legacy()]);
    const r = await c.post({
      action: "create",
      item: { kind: "page-issue", docId: DOC, page: 16, questionNumber: "5", comment: "多图反馈", shotDataUrls: [PNG_1PX, PNG_1PX] },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const id = str(r.body, "id") ?? "";
    const store = JSON.parse(c.diskText()) as { items: Record<string, unknown>[] };
    const rec = store.items.find((x) => x.id === id);
    assert.ok(rec, "记录已落盘");
    const shots = rec["shots"];
    assert.ok(Array.isArray(shots) && shots.length === 2, "两张截图都在 shots[]");
    assert.equal(rec["shot"], shots[0], "兼容字段 shot = 第一张");
    assert.equal(shots[0], `shots/${id}.png`);
    assert.equal(shots[1], `shots/${id}-2.png`);
    assert.ok(existsSync(join(c.cwd, "data", "out", "feedback", String(shots[0]))), "第一张落盘");
    assert.ok(existsSync(join(c.cwd, "data", "out", "feedback", String(shots[1]))), "第二张落盘");
    const list = await c.list(DOC);
    const row = rowsOf(list.body["items"]).find((x) => x.id === id);
    assert.ok(row, "GET 能读回新形状（validateStoreShape 通过）");
    assert.equal(row!.no, 2, "多图不影响发号");
  }, signal);
});
