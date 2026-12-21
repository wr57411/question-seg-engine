// tests/katex-display.test.ts —— 展示层数学公式改用 KaTeX（vendored）的回归锁（fb-20261217T051638-6kcr）
//
// 口径分家（2026-12-17 决策，见 docs/DECISIONS.md §143）：
//   · 展示给用户的 HTML 走 prettifyLatexForDisplay（$...$ 段 → KaTeX；解析失败回退旧 desugar）
//   · 宽度/字号模型与渲染审计口径仍走 prettifyLatex（自研线性投影，不动）
// 本文件锁：KaTeX 渲染生效、非法公式回退不出源码、文本区变换保持、口径分家、vendor 资源完整。
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..");
const { prettifyLatex, prettifyLatexForDisplay } = await import("../stages/latex-display.js");

test("展示公式走 KaTeX：嵌套根号/分式（p16 题2 D 形态）输出 katex HTML，不再是自研 frac/sqrt span", () => {
  const tex = "$\\sqrt{\\frac{D^{2}v_{0}}{\\sqrt{v_{0}^{2}+2gH}}}$";
  const shown = prettifyLatexForDisplay(tex);
  assert.ok(shown.includes('class="katex"'), "应含 .katex 根节点");
  assert.ok(shown.includes("katex-html"), "output:html 形态（无 MathML 重复）");
  assert.ok(!shown.includes("mathml"), "不应输出 MathML");
  assert.ok(!/<span class="sqrt">/.test(shown), "不应再落到自研 sqrt span");
  // 同公式走缓存（再次调用结果相同）
  assert.equal(prettifyLatexForDisplay(tex), shown);
});

test("展示层：普通文本段的选项标记间距 / 空括号补距保持旧口径", () => {
  const paren = prettifyLatexForDisplay("正确的是()");
  assert.ok(paren.includes("(\u2003\u2003)"), `空括号应补 2 个 EM SPACE：${JSON.stringify(paren)}`);
  const opt = prettifyLatexForDisplay("A.0.20B.0.30C.0.35D.0.45");
  assert.ok(opt.includes("\u2003"), "选项标记粘连应补分隔");
  const plain = prettifyLatexForDisplay("没有公式的普通文本");
  assert.equal(plain, "没有公式的普通文本");
});

test("展示层：KaTeX 解析失败的公式回退旧渲染，不漏 LaTeX 源码、不出红字报错", () => {
  const bad = prettifyLatexForDisplay("$\\unknowncmd{x}+y$");
  assert.ok(!bad.includes("katex"), "失败时不应留下半截 katex 结构");
  assert.ok(!bad.includes("\\"), "不得漏出反斜杠源码");
  assert.ok(!bad.includes("katex-error"), "不得输出 KaTeX 错误红字");
  assert.equal(bad, "x+y", "应与旧 desugar 退化一致");
});

test("展示层：无 $ 的裸公式整块也走 KaTeX；含非公式文本仍按段切分", () => {
  const raw = prettifyLatexForDisplay("\\frac{E}{m}");
  assert.ok(raw.includes('class="katex"'), "裸公式块应 KaTeX 渲染");
  const mix = prettifyLatexForDisplay("$v_0$和$\\sqrt{\\frac{a}{b}}$匀速");
  assert.ok(mix.includes('class="katex"'));
  assert.ok(mix.includes("和") && mix.includes("匀速"), "非公式文本保留");
});

test("口径分家：宽度/审计模型 prettifyLatex 不改走 KaTeX（renderedTextOf 口径不被牵动）", () => {
  const model = prettifyLatex("$\\frac{1}{2}$");
  assert.ok(model.includes('class="frac"'), "旧函数仍是自研 span（宽度模型口径）");
  assert.ok(!model.includes("katex"), "旧函数不得引 KaTeX");
});

test("vendor 资源与页面引用完整（离线可用，无 CDN）", () => {
  const v = join(ROOT, "stages/vendor/katex");
  assert.ok(existsSync(join(v, "katex.js")), "katex.js 必须存在");
  assert.ok(existsSync(join(v, "katex.min.css")), "katex.min.css 必须存在");
  assert.ok(existsSync(join(v, "LICENSE")), "LICENSE 必须保留（MIT）");
  const fonts = readdirSync(join(v, "fonts")).filter((f) => f.endsWith(".woff2"));
  assert.ok(fonts.length >= 20, `woff2 字体应齐（实到 ${fonts.length}）`);
  const css = readFileSync(join(v, "katex.min.css"), "utf8");
  assert.ok(css.includes("fonts/KaTeX_"), "CSS 字体路径相对 css 文件");
  const pages = ["stages/index.html", "final/index.html", "templates/display-page.html", "picked/index.html"];
  for (const rel of pages) {
    const html = readFileSync(join(ROOT, rel), "utf8");
    assert.ok(html.includes("/stages/vendor/katex/katex.min.css"), `${rel} 应加载 vendored KaTeX 样式`);
    assert.ok(!/cdn|jsdelivr|unpkg/i.test(html), `${rel} 不得引 CDN（离线/局域网可用）`);
  }
});

test("展示层 innerHTML 不再直接使用宽度口径 prettifyLatex（结构锁）", () => {
  const files = ["stages/reconstruct.js", "stages/stages.js", "final/final.js", "picked/picked.js"];
  for (const rel of files) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    assert.ok(src.includes("prettifyLatexForDisplay"), `${rel} 必须用展示渲染函数`);
    const bad = src.match(/innerHTML\s*=\s*[^;\n]*\bprettifyLatex\(/g);
    assert.equal(bad, null, `${rel} 不得把宽度口径 prettifyLatex 挂到 innerHTML：${bad}`);
  }
});


test("OXR 残留 \\smiles{} 包装：展示层剥离命令并正常渲染内部公式", async () => {
  const { stripSmilesWrapper } = await import("../stages/latex-display.js");
  const src = "$\\smiles{x\\sqrt{\\frac{g}{y_{2}-y_{1}}}}$";
  assert.equal(stripSmilesWrapper(src), "$x\\sqrt{\\frac{g}{y_{2}-y_{1}}}$");
  const html = prettifyLatexForDisplay(src);
  assert.ok(html.includes("katex"), "应交给 KaTeX 渲染");
  assert.ok(!html.includes("smiles"), "不得露出 smiles 命令名");
});
