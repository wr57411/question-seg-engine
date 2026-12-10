// frames-toggle.test.ts —— 块边框总开关（fb-20261126T022118-4c03）的回归锁定。
//
// 三层钉死：① resolveFrames 状态解析（URL > storage > 默认关）；
// ② applyFramesToCanvases 只切 class 不重渲染；③ CSS 契约——两类框的
// border/background 规则只能活在 .canvas.frames-on 作用域下，绝不裸露（默认无框）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  FRAMES_KEY,
  FRAMES_ON_CLASS,
  FRAMES_PARAM,
  applyFramesToCanvases,
  resolveFrames,
} from "../stages/frames-toggle.js";

const root = new URL("../", import.meta.url);

/* ── 常量：两页共用同一 URL 参数名与 localStorage 键（跨页一致的记忆） ── */

test("常量：参数名 / 存储键 / class 名与 stages、final 共用的约定一致", () => {
  assert.equal(FRAMES_PARAM, "frames");
  assert.equal(FRAMES_KEY, "stages.frames");
  assert.equal(FRAMES_ON_CLASS, "frames-on");
});

/* ── 状态解析：URL 优先于 storage，非法值穿透到 storage，抛错回落默认关 ── */

test("resolveFrames：param \"1\" 开（压过 storage 关），且不再读 storage", () => {
  let reads = 0;
  assert.equal(
    resolveFrames("1", () => {
      reads += 1;
      return "0";
    }),
    true,
  );
  assert.equal(reads, 0, "URL 已决定时不应再读 storage");
});

test("resolveFrames：param \"0\" 关（压过 storage 开），且不再读 storage", () => {
  let reads = 0;
  assert.equal(
    resolveFrames("0", () => {
      reads += 1;
      return "1";
    }),
    false,
  );
  assert.equal(reads, 0, "URL 已决定时不应再读 storage");
});

test("resolveFrames：param 为 null/undefined/非法值时穿透到 storage", () => {
  for (const param of [null, undefined, "", "2", "yes", "true"] as const) {
    assert.equal(resolveFrames(param, () => "1"), true, `param=${String(param)} 应读到 storage 开`);
    assert.equal(resolveFrames(param, () => "0"), false, `param=${String(param)} 应读到 storage 关`);
    assert.equal(resolveFrames(param, () => null), false, `param=${String(param)} + 无记忆应默认关`);
    assert.equal(resolveFrames(param, () => "yes"), false, `param=${String(param)} + storage 非法值应默认关`);
  }
});

test("resolveFrames：storage getter 抛错时返回 false（默认关，不崩）", () => {
  const boom = () => {
    throw new Error("storage unavailable");
  };
  assert.equal(resolveFrames(null, boom), false);
  assert.equal(resolveFrames(undefined, boom), false);
  assert.equal(resolveFrames("junk", boom), false);
});

/* ── class 落位：开→全画布加，关→全画布去；只切 class 不整页重渲染 ── */

type FakeCanvas = {
  classes: Set<string>;
  calls: Array<[string, boolean | undefined]>;
  classList: { toggle: (name: string, force?: boolean) => boolean };
};

function fakeCanvas(): FakeCanvas {
  const classes = new Set<string>(["canvas"]);
  const calls: FakeCanvas["calls"] = [];
  return {
    classes,
    calls,
    classList: {
      toggle(name: string, force?: boolean) {
        calls.push([name, force]);
        if (force) classes.add(name);
        else classes.delete(name);
        return classes.has(name);
      },
    },
  };
}

test("applyFramesToCanvases：on=true 给所有画布加 FRAMES_ON_CLASS，on=false 全部去掉", () => {
  const canvases = [fakeCanvas(), fakeCanvas(), fakeCanvas()];

  applyFramesToCanvases(canvases, true);
  for (const c of canvases) {
    assert.ok(c.classes.has(FRAMES_ON_CLASS), "开时每张画布都应带 frames-on");
    assert.deepEqual(c.calls, [[FRAMES_ON_CLASS, true]]);
  }

  applyFramesToCanvases(canvases, false);
  for (const c of canvases) {
    assert.equal(c.classes.has(FRAMES_ON_CLASS), false, "关时每张画布的 frames-on 都应去掉");
    assert.deepEqual(c.calls, [
      [FRAMES_ON_CLASS, true],
      [FRAMES_ON_CLASS, false],
    ]);
  }
});

test("applyFramesToCanvases：空集合无副作用、不抛", () => {
  assert.doesNotThrow(() => applyFramesToCanvases([], true));
  assert.doesNotThrow(() => applyFramesToCanvases([], false));
});

/* ── 模块纯度：frames-toggle.js 不得直接引用浏览器全局（浏览器读留入口） ── */

test("frames-toggle.js：剥注释后不得出现 document/window/location/localStorage 引用", () => {
  const src = readFileSync(new URL("stages/frames-toggle.js", root), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /\b(document|window|location|localStorage)\b/);
});

/* ── CSS 契约：两类框的边框只能活在 .canvas.frames-on 作用域下 ── */

type CssRule = { selectors: string[]; body: string };

function parseRules(css: string): CssRule[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (m[1] ?? "")
      .split(",")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    if (selectors.length) rules.push({ selectors, body: m[2] ?? "" });
  }
  return rules;
}

function bodyDeclares(body: string, props: readonly string[]): boolean {
  return props.some((p) => new RegExp(`(?:^|;)\\s*${p}\\s*:`).test(body));
}

const css = readFileSync(new URL("stages/stages.css", root), "utf8");
const rules = parseRules(css);
const finalCss = readFileSync(new URL("final/final.css", root), "utf8");
const finalRules = parseRules(finalCss);

/** 目标框选择器尾巴：一 selector 以「自身或空格 + frag」结尾即命中该框（含 #book 等前缀）。 */
function endsWithTarget(sel: string, frag: string): boolean {
  return sel === frag || sel.endsWith(` ${frag}`);
}

/** 每个目标框：选择器尾巴 + 必须声明的属性（任一命中即视为「该框有边框规则」）。 */
const TARGETS: Array<{ label: string; frag: string; props: readonly string[] }> = [
  { label: ".blk-line .txt（文本长条框）", frag: ".blk-line .txt", props: ["border", "border-color"] },
  { label: ".blk-line.kind-image（图片虚线框）", frag: ".blk-line.kind-image", props: ["border", "background"] },
  { label: ".blk-raw.type-text .txt（原料文本框边）", frag: ".blk-raw.type-text .txt", props: ["border-color", "border"] },
  { label: ".blk-raw.type-image（原料图片框）", frag: ".blk-raw.type-image", props: ["border", "background"] },
  { label: ".blk-raw.type-table（原料表格框）", frag: ".blk-raw.type-table", props: ["border", "background"] },
  { label: ".blk-raw.type-chart（原料图表框）", frag: ".blk-raw.type-chart", props: ["border", "background"] },
];

test("CSS 契约：每个目标框的边框规则只存在于 .canvas.frames-on 作用域下（无裸露规则）", () => {
  for (const t of TARGETS) {
    const scopedSel = `.canvas.frames-on ${t.frag}`;
    const hits = rules.filter((r) => bodyDeclares(r.body, t.props));
    const scopedHits = hits.filter((r) => r.selectors.some((s) => s === scopedSel));
    // 裸露 = 以目标尾巴结尾且选择器完全不含 frames-on（:not(.frames-on) 门控亦豁免）。
    // `.blk-raw .txt` 的 transparent 占位边不命中任何 frag（尾巴含 type-*），不误报。
    const bareHits = hits.filter((r) =>
      r.selectors.some((s) => endsWithTarget(s, t.frag) && !s.includes("frames-on")),
    );

    assert.ok(scopedHits.length >= 1, `${t.label} 缺 .canvas.frames-on 作用域下的边框规则`);
    assert.deepEqual(
      bareHits.map((r) => r.selectors.join(", ")),
      [],
      `${t.label} 存在裸露边框规则（默认关时应无框）`,
    );
  }
});

test("CSS 契约：.canvas.frames-on 作用域确实覆盖全部目标框（开时能恢复显示）", () => {
  const scopedSels = rules.flatMap((r) => r.selectors).filter((s) => s.startsWith(".canvas.frames-on "));
  for (const t of TARGETS) {
    assert.ok(
      scopedSels.some((s) => s === `.canvas.frames-on ${t.frag}`),
      `缺少 .canvas.frames-on ${t.frag} 规则`,
    );
  }
});

/* ── CSS 契约（final.css）：成品页压制边框的规则必须 :not(.frames-on) 门控 ──
 * final.css 在 stages.css 之后加载且带 #book 高特指度；若压制规则无门控，
 * 开框时 stages.css 的 .canvas.frames-on 边框会被压死（Round 1 Critical）。 */

const FINAL_SUPPRESSIONS: Array<{ label: string; sel: string; props: readonly string[] }> = [
  { label: ".blk-line .txt 压制", sel: "#book .canvas:not(.frames-on) .blk-line .txt", props: ["border-color"] },
  {
    label: ".blk-line.kind-image 压制",
    sel: "#book .canvas:not(.frames-on) .blk-line.kind-image",
    props: ["border", "background"],
  },
];

test("CSS 契约：final.css 的两条边框压制规则存在且均以 :not(.frames-on) 门控（默认关仍压制）", () => {
  for (const sup of FINAL_SUPPRESSIONS) {
    const hit = finalRules.filter(
      (r) => r.selectors.includes(sup.sel) && bodyDeclares(r.body, sup.props),
    );
    assert.ok(hit.length >= 1, `final.css 缺门控压制规则 ${sup.sel}（声明 ${sup.props.join("/")}）`);
  }
});

test("CSS 契约：final.css 中没有任何 .blk-line 边框规则是无门控的（不含 frames-on 即裸露）", () => {
  const offenders: string[] = [];
  for (const r of finalRules) {
    if (!bodyDeclares(r.body, ["border", "border-color", "background"])) continue;
    for (const s of r.selectors) {
      if (s.includes(".blk-line") && !s.includes("frames-on")) offenders.push(s);
    }
  }
  assert.deepEqual(offenders, [], "final.css 存在会压死 frames-on 的无门控 .blk-line 边框规则");
});
