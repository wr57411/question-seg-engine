// tests/floating-panel.test.ts —— stages/floating-panel.js 纯几何（拖动/缩放/持久化形状）单测。
// 两块浮动面板（反馈 final/feedback.js、人工核查 stages/ratio-review.js）共用这一份数学；
// DOM 绑指针/写内联样式留给各面板自己（本测只钉纯函数契约，另有 wiring 契约测锁调用面）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  DRAG_SLOP,
  applyResize,
  clampPanelRect,
  parsePanelRect,
  passedSlop,
  serializePanelRect,
} from "../stages/floating-panel.js";

const ROOT = join(import.meta.dirname, "..");
const LIM = { minW: 300, minH: 220 };
const VP = { w: 1000, h: 800 };

test("clampPanelRect: 位置夹回视口（8px 边距），无尺寸时只动坐标", () => {
  assert.deepEqual(clampPanelRect({ x: -50, y: -90 }, VP, LIM), { x: 8, y: 8 });
  assert.deepEqual(clampPanelRect({ x: 500, y: 400 }, VP, LIM), { x: 500, y: 400 });
});

test("clampPanelRect: 自定义尺寸先夹到视口可用区再夹位置（大面板小视口不留屏外）", () => {
  // 900x700 的大 rect 塞进 1000x800 视口（可用 984x784）：尺寸能留，位置右下夹住
  assert.deepEqual(
    clampPanelRect({ x: 500, y: 400, w: 900, h: 700 }, VP, LIM),
    { x: 92, y: 92, w: 900, h: 700 },
  );
  // 超过可用区：尺寸缩到可用区，位置回边距
  assert.deepEqual(
    clampPanelRect({ x: 500, y: 400, w: 5000, h: 5000 }, VP, LIM),
    { x: 8, y: 8, w: 984, h: 784 },
  );
  // 低于下限：抬到下限
  assert.deepEqual(
    clampPanelRect({ x: 10, y: 10, w: 100, h: 50 }, VP, LIM),
    { x: 10, y: 10, w: 300, h: 220 },
  );
});

test("applyResize se: 右边/下边拉大，左上角不动", () => {
  assert.deepEqual(
    applyResize({ x: 100, y: 100, w: 400, h: 300 }, "se", 50, 30, VP, LIM),
    { x: 100, y: 100, w: 450, h: 330 },
  );
});

test("applyResize nw: 左/上边拉，右下边锚住不动", () => {
  // 原右=500 下=400；dx=+40（左缘右移）⇒ w=360，x=140，右仍 500
  assert.deepEqual(
    applyResize({ x: 100, y: 100, w: 400, h: 300 }, "nw", 40, 20, VP, LIM),
    { x: 140, y: 120, w: 360, h: 280 },
  );
  // 拉过头（w 小于 min）：停在 min，锚边仍在原位，x 随之
  assert.deepEqual(
    applyResize({ x: 100, y: 100, w: 400, h: 300 }, "nw", 500, 500, VP, LIM),
    { x: 200, y: 180, w: 300, h: 220 },
  );
});

test("applyResize: 触到视口边停住，尺寸不越可用区", () => {
  const r = applyResize({ x: 900, y: 700, w: 50, h: 50 }, "se", 500, 500, VP, { minW: 10, minH: 10 });
  assert.deepEqual(r, { x: 900, y: 700, w: 92, h: 92 }); // 右边 992 = 1000-8
});

test("parse/serialize: 老 {x,y} 向后兼容，完整 rect 往返，损坏一律 null", () => {
  assert.deepEqual(parsePanelRect('{"x":10,"y":20}'), { x: 10, y: 20 });
  assert.deepEqual(parsePanelRect('{"x":10,"y":20,"w":430,"h":520}'), { x: 10, y: 20, w: 430, h: 520 });
  assert.equal(serializePanelRect({ x: 10, y: 20 }), '{"x":10,"y":20}');
  assert.equal(serializePanelRect({ x: 10, y: 20, w: 430, h: 520 }), '{"x":10,"y":20,"w":430,"h":520}');
  assert.deepEqual(parsePanelRect(serializePanelRect({ x: 1, y: 2, w: 3, h: 4 })), { x: 1, y: 2, w: 3, h: 4 });

  for (const bad of [
    null,
    "",
    "not json",
    "null",
    "{}",
    '{"x":1}',
    '{"x":"1","y":2}',
    '{"x":1e999,"y":2}',
    '{"x":1,"y":2,"w":0,"h":10}',
    '{"x":1,"y":2,"w":-5,"h":10}',
    '{"x":1,"y":2,"w":100}', // 只存一半尺寸 = 损坏
    "[1,2]",
    "42",
  ]) {
    assert.equal(parsePanelRect(bad), null, `损坏值应判 null: ${String(bad)}`);
  }
});

test("slop: 微动不算拖，超过阈值算拖", () => {
  assert.equal(DRAG_SLOP, 4);
  assert.equal(passedSlop(0, 0), false);
  assert.equal(passedSlop(3, 0), false);
  assert.equal(passedSlop(4, 0), true);
  assert.equal(passedSlop(3, 3), true); // hyp(3,3)=4.24 ≥ 4
});

test("wiring 契约: 两面板都 import 本模块且挂指针/持久化（防任一面板悄悄脱钩）", () => {
  const fb = readFileSync(join(ROOT, "final/feedback.js"), "utf8");
  const rv = readFileSync(join(ROOT, "stages/ratio-review.js"), "utf8");
  for (const [name, src] of [["feedback", fb], ["ratio-review", rv]] as const) {
    assert.match(src, /floating-panel\.js/, `${name} 应 import 共享几何模块`);
    assert.match(src, /applyResize\(/, `${name} 应有缩放调用`);
    assert.match(src, /clampPanelRect\(/, `${name} 应有夹取调用`);
    assert.match(src, /parsePanelRect\(/, `${name} 应有持久化读`);
    assert.match(src, /serializePanelRect\(/, `${name} 应有持久化写`);
    assert.match(src, /addEventListener\("pointerdown"/, `${name} 应绑 pointerdown`);
    assert.match(src, /lostpointercapture/, `${name} 应有捕获丢失收尾`);
  }
  // 存储键：反馈沿用既有键（老存档可读），核查是新键 + 浮标键
  const fbKey = /POS_KEY\s*=\s*"([^"]+)"/.exec(fb)?.[1];
  assert.ok(fbKey && fbKey.length >= 8, "feedback 应保留既有 POS_KEY 存储键");
  assert.match(rv, /qseg\.rvPanelRect/);
  assert.match(rv, /qseg\.rvFabPos/);
  // feedback 老形状迁移读：parsePanelRect 读 {x,y} 是其在 feedback 的实际调用面
  assert.match(fb, /parsePanelRect\(lsGet\(POS_KEY\)\)/);
  // Important-1 回归锁：四角（se/sw/ne/nw）不能吃边条的纵/横拉满修正——
  // endsWith("e"/"s") 会误中四角，把南角全部顶到 r.top+18（底角够不着）。
  // 守卫必须是单字符边才做 span 修正（length===1），四角只走 includes() 落位。
  const syncBody = /function syncRzHandles\(\) \{([\s\S]*?)\n\}/.exec(rv)?.[1] ?? "";
  assert.ok(syncBody, "syncRzHandles 应可定位");
  assert.match(syncBody, /edge\.length === 1 && \(edge === "e" \|\| edge === "w"\)/, "横边条 span 修正仅单字符边");
  assert.match(syncBody, /edge\.length === 1 && \(edge === "n" \|\| edge === "s"\)/, "纵边条 span 修正仅单字符边");
  assert.doesNotMatch(syncBody, /endsWith\(/, "syncRzHandles 不得再用 endsWith 判边（误中四角）");
  assert.match(syncBody, /edge\.includes\("s"\)\) y = r\.bottom - hh \/ 2/, "南角/南边 y 应落底边（r.bottom）");
  assert.match(syncBody, /edge\.includes\("e"\)\) x = r\.right - w \/ 2/, "东角/东边 x 应落右边（r.right）");
  // Minor-1：只有 pointerup 路径设 suppressFabClick，cancel 路径清掉不残留吞下一次真点击
  assert.match(rv, /suppressFabClick = e\.type === "pointerup"/);
  // Minor-2：加/删类型重建内容后把手要跟面板新尺寸同步；RO 在 panelRect 为 null 时也要同步把手
  assert.match(rv, /drawTypes\(checks\.filter[\s\S]*?syncRzHandles\(\)/);
  assert.match(rv, /else syncRzHandles\(\); \}/, "RO 在 panelRect 为 null 时也要同步把手");
  assert.match(rv, /\(\(\) => \{ if \(!panel\.hidden\) \{ if \(panelRect\)/, "RO 回调先判可见再分支");
  // Minor-3：fabRect 只存 x/y（旧存档带 w/h 时读后剥掉，尺寸不参与落位）
  assert.doesNotMatch(rv, /fabRect\?\.\w|fabRect\.w|fabRect\.h/, "fabRect 不应再存/读 w/h");
});
