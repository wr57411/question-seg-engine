// tests/paper-render-single-source.test.ts
// 红线：纸面重建只有 stages/reconstruct.js 的 renderPaper 一处。
// 判据与实现不同源：本测试不 import 实现，只扫描源码文本找「定义」。
// 扫描前先抹掉注释/字符串/正则字面量，故注释或字符串里写到 renderPaper 不触发。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const CANONICAL = join(ROOT, "stages", "reconstruct.js");
const CANONICAL_DTS = join(ROOT, "stages", "reconstruct.d.ts");
const SCAN_DIRS = ["viewer", "final", "stages", "src", "topic", "profiles"];
const EXTS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"]);

/** 抹掉注释、字符串、模板字面量与正则字面量（换成空格，保留换行以便报行号）。 */
function stripNoise(src: string): string {
  const out = src.split("");
  const blank = (i: number) => {
    if (out[i] !== "\n") out[i] = " ";
  };
  // 模板 ${} 插值栈：每层记录花括号深度，深度归零且遇 } 时回到模板态。
  const tplDepths: number[] = [];
  let state: "code" | "line" | "block" | "single" | "double" | "template" | "regex" | "regexClass" = "code";
  let prevSignificant = ""; // 代码态最近的有效字符（判 / 是除法还是正则起点）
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
        state = "code"; // 未闭合正则字面量：按行恢复，避免整文件失效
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

const DEF_PATTERNS: RegExp[] = [
  /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*renderPaper\s*\(/g,
  /\b(?:const|let|var)\s+renderPaper\s*=/g,
  /\brenderPaper\s*=\s*(?:async\s*)?(?:function\b|\()/g,
  /\bclass\s+renderPaper\b/g,
];

function findDefinitions(stripped: string): number[] {
  // 多条模式可能命中同一定义（如 `const renderPaper = (`）⇒ 按区间合并去重。
  const spans: Array<[number, number]> = [];
  for (const re of DEF_PATTERNS) {
    for (const m of stripped.matchAll(re)) spans.push([m.index, m.index + m[0].length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged: number[] = [];
  let end = -1;
  for (const [s, e] of spans) {
    if (s >= end) merged.push(s);
    end = Math.max(end, e);
  }
  return merged;
}

function* walk(dir: string): Generator<string> {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) yield* walk(p);
    else if (ent.isFile() && EXTS.has(p.slice(p.lastIndexOf(".")))) yield p;
  }
}

const lineOf = (s: string, idx: number) => s.slice(0, idx).split("\n").length;

test("纸面重建单一来源：stages/reconstruct.js 内恰好一个 renderPaper 定义", () => {
  const stripped = stripNoise(readFileSync(CANONICAL, "utf8"));
  const defs = findDefinitions(stripped);
  assert.equal(defs.length, 1, `canonical 应恰有 1 个 renderPaper 定义，实际 ${defs.length} 个（行 ${defs.map((d) => lineOf(stripped, d)).join(",")}）`);
});

test("纸面重建单一来源：canonical 之外不得再定义 renderPaper（注释/字符串不算）", () => {
  const violations: string[] = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(join(ROOT, dir))) {
      if (file === CANONICAL || file === CANONICAL_DTS) continue;
      const stripped = stripNoise(readFileSync(file, "utf8"));
      for (const idx of findDefinitions(stripped)) {
        violations.push(`${relative(ROOT, file).split(sep).join("/")}:${lineOf(stripped, idx)}`);
      }
    }
  }
  assert.deepEqual(violations, [], `发现第二处 renderPaper 定义：${violations.join(", ")}`);
});
