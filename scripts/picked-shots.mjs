// scripts/picked-shots.mjs — 组卷预览页截图 + 页面量数（默认滚动位置，不 scrollIntoView）。
// 用法：node scripts/picked-shots.mjs [url] [outDir]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9337;
const url = process.argv[2] ?? "http://localhost:4188/picked/";
const outDir = process.argv[3] ?? "tmp/picked-review";
const VIEW = { width: 820, height: 1100 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(outDir, { recursive: true });
const chrome = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  "--hide-scrollbars", "--no-first-run",
  `--user-data-dir=/tmp/chrome-picked-cdp`,
  `--remote-debugging-port=${PORT}`,
  `--window-size=${VIEW.width},${VIEW.height}`,
  "about:blank",
], { stdio: "ignore" });

async function rpc(wsUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onopen = () => {
      const send = (m, p) => {
        const mid = ++id;
        pending.set(mid, resolve);
        ws.send(JSON.stringify({ id: mid, method: m, params: p }));
      };
      send(method, params);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        ws.close();
      }
    };
    ws.onerror = reject;
  });
}

async function main() {
  // 等 DevTools 起来
  let targets = null;
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      targets = await r.json();
      if (targets?.length) break;
    } catch {}
    await sleep(300);
  }
  if (!targets?.length) throw new Error("Chrome DevTools 未启动");
  const wsUrl = targets[0].webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    }
  };
  const errors = [];
  const origOnMessage = ws.onmessage;
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      errors.push(JSON.stringify(msg.params.args?.map((a) => a.value ?? a.description) ?? []));
    }
    origOnMessage(ev);
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: VIEW.width, height: VIEW.height, deviceScaleFactor: 2, mobile: true,
  });
  await send("Page.navigate", { url });
  await sleep(3500);

  const measures = await send("Runtime.evaluate", {
    expression: `(() => {
      const q = (s) => [...document.querySelectorAll(s)];
      const btns = q('button, a, select').filter(el => el.offsetParent !== null);
      const small = btns.filter(el => el.getBoundingClientRect().height < 44).map(el => el.textContent.trim().slice(0,20) + ':' + Math.round(el.getBoundingClientRect().height));
      return {
        title: document.title,
        cards: q('.pk-card').length,
        groups: q('.pk-group-title').map(el => el.textContent.trim()),
        poolItems: q('.pk-pool-item').length,
        stats: document.getElementById('pk-stats')?.textContent,
        notice: document.getElementById('notice')?.textContent,
        smallTargets: small.slice(0, 12),
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    })()`,
    returnByValue: true,
  });
  const m = measures?.result?.value ?? {};
  writeFileSync(join(outDir, "measures.json"), JSON.stringify({ ...m, consoleErrors: errors }, null, 2));
  console.log(JSON.stringify(m, null, 2));

  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  if (shot?.data) {
    const { writeFileSync: wf } = await import("node:fs");
    wf(join(outDir, "01-default.png"), Buffer.from(shot.data, "base64"));
    console.log("saved 01-default.png");
  }
  ws.close();
  chrome.kill();
}

main().catch((e) => { console.error(e); chrome.kill(); process.exit(1); });
