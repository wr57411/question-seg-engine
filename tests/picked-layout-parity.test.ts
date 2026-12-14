// tests/picked-layout-parity.test.ts — T2 门（B-103，2026-12-14）：组卷页排版与成品页对齐的
// 架构红线。DOM 层新实现是「成品页整页母版上裁窗 + 整体等比缩放」，不是「改数补丁」。
// 防回退到旧症状层补丁：块级 fontSize / aspectRatio / whiteSpace / wordBreak /
// .canvas 暗压（max-width）这些写法一旦出现，字与框的等比关系又被破坏（B-103 §2-2/§2-3）。
//
// 注意：本门当前对 picked/picked.js 为红是**预期**——DOM 层重写由另一个代理进行中，
// 旧 picked.js 注释/代码里大量命中这些词；门在 DOM 层重写完成前保持红，
// 重写落地后应转绿（见 docs/issues/B-103 §5-P3）。本测试不 import 实现、不 import
// picked.js，只做源码文本扫描（先剥注释/字符串/正则字面量，参考 paper-render-single-source
// 的 stripNoise，否则注释里出现的 fontSize 会误伤）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const PICKED_JS = join(ROOT, "picked", "picked.js");
const PICKED_CSS = join(ROOT, "picked", "picked.css");
const STORE_JS = join(ROOT, "picked", "picked-store.js");
const FLOW_JS = join(ROOT, "picked", "paper-flow.js");

/** 抹掉注释、字符串、模板字面量与正则字面量（换成空格，保留换行便于报行号）。 */
function stripNoise(src: string): string {
  const out = src.split("");
  const blank = (i: number) => {
    if (out[i] !== "\n") out[i] = " ";
  };
  const tplDepths: number[] = [];
  let state: "code" | "line" | "block" | "single" | "double" | "template" | "regex" | "regexClass" = "code";
  let prevSignificant = "";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    const next = src[i + 1] ?? "";
    if (state === "line") {
      blank(i);
      if (ch === "\n") state = "code";
      continue;
    }
    if (state === "block") {
      blank(i);
      if (ch === "*" && next === "/") {
        blank(i + 1);
        i++;
        state = "code";
      }
      continue;
    }
    if (state === "single" || state === "double") {
      blank(i);
      if (ch === "\\") {
        blank(i + 1);
        i++;
      } else if (ch === (state === "single" ? "'" : '"') || ch === "\n") {
        state = "code";
      }
      continue;
    }
    if (state === "template") {
      blank(i);
      if (ch === "\\") {
        blank(i + 1);
        i++;
      } else if (ch === "`") {
        state = "code";
        prevSignificant = "`";
      } else if (ch === "$" && next === "{") {
        blank(i + 1);
        i++;
        tplDepths.push(0);
        state = "code";
        prevSignificant = "{";
      }
      continue;
    }
    if (state === "regex" || state === "regexClass") {
      blank(i);
      if (ch === "\\") {
        blank(i + 1);
        i++;
      } else if (state === "regex" && ch === "[") {
        state = "regexClass";
      } else if (state === "regexClass" && ch === "]") {
        state = "regex";
      } else if (state === "regex" && ch === "/") {
        state = "code";
        prevSignificant = "/";
      } else if (ch === "\n") {
        state = "code";
      }
      continue;
    }
    // code 态
    if (ch === "/" && next === "/") {
      blank(i);
      blank(i + 1);
      i++;
      state = "line";
      continue;
    }
    if (ch === "/" && next === "*") {
      blank(i);
      blank(i + 1);
      i++;
      state = "block";
      continue;
    }
    if (ch === "'" || ch === '"') {
      blank(i);
      state = ch === "'" ? "single" : "double";
      continue;
    }
    if (ch === "`") {
      blank(i);
      state = "template";
      continue;
    }
    if (ch === "/") {
      const division = /[\w$\)\]\}]/.test(prevSignificant);
      blank(i);
      if (!division) state = "regex";
      else prevSignificant = "/";
      continue;
    }
    if (tplDepths.length) {
      const top = tplDepths.length - 1;
      if (ch === "{") tplDepths[top] = (tplDepths[top] ?? 0) + 1;
      else if (ch === "}") {
        if ((tplDepths[top] ?? 0) === 0) {
          tplDepths.pop();
          blank(i);
          state = "template";
          continue;
        }
        tplDepths[top] = (tplDepths[top] ?? 0) - 1;
      }
    }
    if (!/\s/.test(ch)) prevSignificant = ch;
  }
  return out.join("");
}

const lineOf = (s: string, idx: number) => s.slice(0, idx).split("\n").length;

test("picked-layout-parity: picked.js 不得出现改数补丁写法（fontSize/aspectRatio/whiteSpace/wordBreak）", () => {
  const stripped = stripNoise(readFileSync(PICKED_JS, "utf8"));
  const BAD = [/\bfontSize\b/g, /\baspectRatio\b/g, /\bwhiteSpace\b/g, /\bwordBreak\b/g];
  const hits: string[] = [];
  for (const re of BAD) {
    for (const m of stripped.matchAll(re)) {
      hits.push(`${re.source} @line ${lineOf(stripped, m.index ?? 0)}`);
    }
  }
  assert.deepEqual(hits, [], `picked.js 出现改数补丁写法（DOM 层重写完成后应转绿）：\n${hits.join("\n")}`);
});

test("picked-layout-parity: renderPaper( 在 picked.js 中调用点恰好 1 处", () => {
  const stripped = stripNoise(readFileSync(PICKED_JS, "utf8"));
  const calls = [...stripped.matchAll(/\brenderPaper\s*\(/g)];
  assert.equal(calls.length, 1, `renderPaper 调用点应恰 1 处（母版缓存唯一入口），实际 ${calls.length}：${calls.map((m) => "line " + lineOf(stripped, m.index ?? 0)).join(", ")}`);
});

test("picked-layout-parity: picked.css 不得有 [data-reflow-dy-pt]，且 .canvas 规则块不得含 max-width（防暗压回流）", () => {
  const css = readFileSync(PICKED_CSS, "utf8");
  assert.ok(!css.includes("[data-reflow-dy-pt]"), "CSS 不得再出现 data-reflow-dy-pt（顺延增高补丁已删）");
  // 逐规则块简单解析：按 } 切块，块内选择器含 .canvas 且块体含 max-width ⇒ 违规
  const violations: string[] = [];
  css.split("}").forEach((block, i) => {
    const brace = block.indexOf("{");
    if (brace < 0) return;
    const sel = block.slice(0, brace);
    const body = block.slice(brace + 1);
    if (/\.canvas\b/.test(sel) && /\bmax-width\b/.test(body)) {
      violations.push(`规则块 #${i + 1} 选择器「${sel.trim()}」含 .canvas 且声明块含 max-width`);
    }
  });
  assert.deepEqual(violations, [], `CSS 暗压规则残留：\n${violations.join("\n")}`);
});

test("picked-layout-parity: picked-store.js / paper-flow.js 不得 import 任何带 DOM 的模块", () => {
  // 解耦红线已有 decoupling.test.ts 覆盖「viewer/stages/final 不得 import 引擎 src/」（反向：
  // 展示层→引擎）；本条是另一方向——纯逻辑文件不得反向伸手进展示层（stages/、final/、src/）。
  const IMPORT_RE = /(?:from\s*|import\s*\(|require\s*\()\s*["']([^"']+)["']/g;
  for (const f of [STORE_JS, FLOW_JS]) {
    const src = readFileSync(f, "utf8");
    const bad: string[] = [];
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1]!;
      if (spec === "./paper-flow.js" || spec === "./picked-store.js") continue; // 同层互调（允许）
      if (/^(?:stages|final|src)\//.test(spec)) bad.push(spec);
    }
    assert.deepEqual(bad, [], `${f.replace(ROOT + "/", "")} 不得 import stages//final//src/：${bad.join(", ")}`);
  }
});
