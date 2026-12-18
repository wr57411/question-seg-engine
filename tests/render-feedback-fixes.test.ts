// render-feedback-fixes.test.ts —— 对比页反馈修复的回归锁：
//   ① 图注/图内文字（起点在图左缘右侧）不得触发图片绕排与缩图（fb-20261210T085004-1sxa）
//   ② 双栏页选择题选项跨栏中线 ⇒ 自适应换行（fb-20261126T022715-ogef）
import assert from "node:assert/strict";
import { test } from "node:test";

interface Stub {
  tagName: string;
  children: Stub[];
  style: Record<string, string>;
  className: string;
  textContent: string;
  innerHTML: string;
  title: string;
  dataset: Record<string, string>;
  classList: { add: (c: string) => void; contains: (c: string) => boolean };
  append: (...n: Stub[]) => void;
  addEventListener: () => void;
}

function makeNode(tagName: string): Stub {
  const n: Stub = {
    tagName,
    children: [],
    style: {},
    className: "",
    textContent: "",
    innerHTML: "",
    title: "",
    dataset: {},
    classList: {
      add: (c: string) => {
        if (!n.className.split(" ").includes(c)) n.className = `${n.className} ${c}`.trim();
      },
      contains: (c: string) => n.className.split(" ").includes(c),
    },
    append: (...kids: Stub[]) => {
      n.children.push(...kids);
    },
    addEventListener: () => {},
  };
  return n;
}

(globalThis as unknown as { document: unknown }).document = {
  createElement: (t: string) => makeNode(t),
  createTextNode: (t: string) => Object.assign(makeNode("#text"), { textContent: t }),
};

const { renderPaper } = await import("../stages/reconstruct.js");

function findBlk(node: Stub, pred: (n: Stub) => boolean, out: Stub[] = []): Stub[] {
  if (node.classList.contains("blk") && pred(node)) out.push(node);
  for (const c of node.children) findBlk(c, pred, out);
  return out;
}

test("图注起点在图内/图下方：不得把配图当成并排文字压窄", () => {
  const page = {
    index: 0,
    width: 596,
    height: 851,
    columns: 2,
    blocks: [
      { i: 0, kind: "image", bbox: [443.6, 335.6, 553.7, 427.3] },
      { i: 1, kind: "text", bbox: [468.5, 424.5, 520.5, 431.7], text: "汽车前进方向" },
    ],
    questions: [{ id: "q", number: "13", blocks: [0, 1], startsHere: true }],
    discarded: [],
    uncovered: [],
    ocrFill: [],
  };
  const { wrap } = renderPaper(page as never, { paneW: 460 } as never);
  const img = findBlk(wrap as never, (n) => n.className.includes("kind-image"))[0]!;
  const left = (443.6 / 596) * 100;
  const width = ((553.7 - 443.6) / 596) * 100;
  assert.ok(Math.abs(parseFloat(img.style.left ?? "0") - left) < 0.01, `图片左缘被改动：${img.style.left}`);
  assert.ok(Math.abs(parseFloat(img.style.width ?? "0") - width) < 0.01, `图片宽度被压窄：${img.style.width}`);
});

test("双栏页选项跨栏中线：自适应换行；未越界选项不换行", () => {
  const page = {
    index: 0,
    width: 596,
    height: 851,
    columns: 2,
    blocks: [
      // 左栏 3 个普通块 + 选项块
      { i: 0, kind: "text", bbox: [40, 60, 285, 72], text: "题干第一行" },
      { i: 1, kind: "text", bbox: [40, 80, 285, 92], text: "题干第二行" },
      { i: 2, kind: "text", bbox: [40, 100, 285, 112], text: "题干第三行" },
      { i: 3, kind: "text", bbox: [47.6, 636.4, 294.8, 646.5], text: "C. 水滴 1、2 的落地时间差大于水滴 2、3 的落地时间差" },
      { i: 4, kind: "text", bbox: [47.6, 659.8, 294.8, 669.8], text: "D. 落地前,水滴 1、2 之间的距离" },
      // 右栏 3 个普通块，保证双栏判定成立
      { i: 5, kind: "text", bbox: [305, 60, 550, 72], text: "右栏第一行" },
      { i: 6, kind: "text", bbox: [305, 80, 550, 92], text: "右栏第二行" },
      { i: 7, kind: "text", bbox: [305, 100, 550, 112], text: "右栏第三行" },
    ],
    questions: [{ id: "q", number: "2", blocks: [0, 1, 2, 3, 4], startsHere: true }],
    discarded: [],
    uncovered: [],
    ocrFill: [],
  };
  const { wrap } = renderPaper(page as never, { paneW: 460 } as never);
  const long = findBlk(wrap as never, (n) => n.dataset.bi === "3")[0]!;
  const short = findBlk(wrap as never, (n) => n.dataset.bi === "4")[0]!;
  assert.equal(long.style.whiteSpace, "normal", "跨中线长选项必须允许换行");
  assert.equal(long.style.height, "auto", "换行后高度需自适应");
  assert.notEqual(short.style.whiteSpace, "normal", "未越界选项保持原样");
});

test("题目标注小图标排版（按卷启用）：小徽标挪到所属题目文本框最左边，文本右移让位", () => {
  const page = {
    index: 0,
    width: 596,
    height: 851,
    columns: 2,
    blocks: [
      { i: 0, kind: "text", bbox: [304.2, 671.1, 554.4, 682.2], text: "5.[江苏部分学校2025联考]☑ 传送带是建筑工地常见" },
      { i: 1, kind: "image", bbox: [452.7, 670.6, 469.7, 683.6], img: "icon.png" },
      { i: 2, kind: "text", bbox: [304.2, 689.4, 554.4, 700.5], text: "的运输装置,如图所示为某传送带的简易示意图" },
    ],
    questions: [{ id: "q", number: "5", blocks: [0, 1, 2], startsHere: true }],
    discarded: [],
    uncovered: [],
    ocrFill: [],
  };
  const { wrap } = renderPaper(page as never, {
    paneW: 460,
    doc: "2026《高考必刷题•》新高考版",
  } as never);
  const icon = findBlk(wrap as never, (n) => n.dataset.bi === "1")[0]!;
  const text = findBlk(wrap as never, (n) => n.dataset.bi === "0")[0]!;
  const iconLeft = (304.2 / 596) * 100;
  const iconWidth = (17 / 596) * 100;
  assert.ok(Math.abs(parseFloat(icon.style.left ?? "0") - iconLeft) < 0.01, `图标未移到文本框最左：${icon.style.left}`);
  assert.ok(Math.abs(parseFloat(icon.style.width ?? "0") - iconWidth) < 0.01, `图标宽度被压窄：${icon.style.width}`);
  assert.ok(
    parseFloat(text.style.left ?? "0") > iconLeft + 1,
    `文本应右移让位，实际 left=${text.style.left}`,
  );
});

test("同一题内行高不一致：正文字号统一（fb-20261217T000234-gqpc）", () => {
  // 模拟 p17 q5：同一题两行 bbox 高度一紧一松（9.4pt vs 12.3pt），旧实现会给出 11.6px / 15.2px 两种字号
  const page = {
    index: 0,
    width: 596,
    height: 822,
    columns: 2,
    blocks: [
      { i: 0, kind: "text", bbox: [298.2, 624.3, 542.8, 633.7], text: "5.[江西重点中学协作体2022联考]为检测汽车的基本性能," },
      { i: 1, kind: "text", bbox: [311.2, 682.8, 437.8, 695.1], text: "汽车做匀减速直线运动" },
      { i: 2, kind: "text", bbox: [311.2, 700.6, 437.8, 713.0], text: "直到速度减为0,然后马" },
    ],
    questions: [{ id: "q", number: "5", blocks: [0, 1, 2], startsHere: true }],
    discarded: [],
    uncovered: [],
    ocrFill: [],
  };
  const { wrap } = renderPaper(page as never, {
    paneW: 760,
    doc: "【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR",
  } as never);
  const txt = findBlk(wrap as never, (n) => n.dataset.bi === "0")[0]!.children.find((c) => c.tagName === "span")!;
  const fonts = [0, 1, 2].map((bi) => {
    const node = findBlk(wrap as never, (n) => n.dataset.bi === String(bi))[0]!;
    const span = node.children.find((c) => c.tagName === "span");
    return span ? span.style.fontSize : node.style.fontSize;
  });
  assert.ok(txt, "块节点应含 .txt span");
  assert.equal(fonts[0], fonts[1], `同行字号应一致：${fonts[0]} vs ${fonts[1]}`);
  assert.equal(fonts[1], fonts[2], `同行字号应一致：${fonts[1]} vs ${fonts[2]}`);
  assert.ok(parseFloat(fonts[0] ?? "0") > 0);
});

test("自适应换行撑高后：页内后续块（含下一题）整体顺延，不再压上去（fb-20261217T000713-14yi）", async () => {
  const { planOverflowShifts } = await import("../stages/reconstruct.js");
  const page = {
    width: 596,
    height: 822,
    blocks: [
      { i: 0, kind: "text", bbox: [60.4, 36.4, 298.2, 45.0] },
      { i: 1, kind: "text", bbox: [60.4, 55.0, 298.2, 63.6] },
      { i: 2, kind: "text", bbox: [60.4, 73.6, 298.2, 82.1] }, // 撑高成两行
      { i: 3, kind: "text", bbox: [60.4, 92.2, 298.2, 100.7] }, // 同题尾行
      { i: 4, kind: "text", bbox: [53.2, 112.7, 296.8, 124.9] }, // 下一题题干（不在同题）
    ],
  };
  const canvasH = 1000;
  const heightOf = (i: number): number => {
    const b = page.blocks.find((x) => x.i === i)!;
    const orig = (((b.bbox[3] ?? 0) - (b.bbox[1] ?? 0)) / page.height) * canvasH;
    return i === 2 ? orig * 4 : orig; // 第 2 块折行撑高（远超行距）
  };
  const tops = planOverflowShifts(page as never, { twoCol: false, mid: 298 }, canvasH, heightOf);
  const origPct = (y: number): number => (y / page.height) * 100;
  const s3 = (tops.get(3) ?? origPct(92.2)) - origPct(92.2);
  const s4 = (tops.get(4) ?? origPct(112.7)) - origPct(112.7);
  assert.ok(s3 > 0.3, `同题尾行应下移，实际 Δ=${s3.toFixed(2)}%`);
  assert.ok(s4 > 0.3, `下一题题干也应随之下移，实际 Δ=${s4.toFixed(2)}%`);
  assert.ok(Math.abs(s3 - s4) < 0.01, `同栏后续块应整体等量下移：${s3.toFixed(2)}% vs ${s4.toFixed(2)}%`);
  assert.equal(tops.has(0), false, "撑高块之前的块不动");
  assert.equal(tops.has(1), false, "撑高块之前的块不动");
});

test("选项列布局（cols4）之后顺延按显示几何：同行四个选项不得互推成阶梯压下一题（fb-20261217T051638-6kcr）", async () => {
  const { planOverflowShifts, optionDisplayBboxes } = await import("../stages/reconstruct.js");
  // blocks 数组下标 = 块下标 i（optionMiddle.groupStart=16 指向数组第 16 项）
  const filler = Array.from({ length: 16 }, (_, k) => ({
    i: k, kind: "text", bbox: [52.7, 60 + k * 15, 296.8, 70 + k * 15], text: `前文行${k}`,
  }));
  const page = {
    index: 15,
    width: 596,
    height: 819.9,
    columns: 2,
    optionMiddle: { page: 16, groups: [{ page: 16, groupStart: 16, decision: "cols4" }] },
    blocks: [
      ...filler,
      { i: 16, kind: "text", bbox: [62.8, 305, 287.2, 310], text: "A. 3" },
      { i: 17, kind: "text", bbox: [62.8, 309.3, 287.2, 314.3], text: "B. 8" },
      { i: 18, kind: "text", bbox: [62.8, 313.6, 287.2, 318.6], text: "C. 9" },
      { i: 19, kind: "text", bbox: [62.8, 317.9, 287.2, 322.9], text: "D. 10" },
      { i: 20, kind: "text", bbox: [52.7, 325.6, 296.8, 338.1], text: "2.下一题题干" },
      { i: 21, kind: "text", bbox: [317.9, 131.4, 555.7, 199.6], text: "右栏块" },
    ],
    questions: [],
  };
  const disp = optionDisplayBboxes(page as never);
  assert.equal(disp.size, 4, "应有 4 个选项显示框");
  assert.equal(new Set([...disp.values()].map((b) => b[1])).size, 1, "4 个选项显示框应同一行");
  const canvasH = 1000;
  const ky = canvasH / page.height;
  const kx = (canvasH * page.width) / page.height / page.width; // 等比缩放，px/pt
  const toPx = (b: number[]): number[] => [b[0]! * kx, b[1]! * ky, b[2]! * kx, b[3]! * ky];
  const rectOf = (i: number): number[] | null => {
    const r = disp.get(i);
    return r ? toPx(r) : null;
  };
  const heightOf = (i: number): number => {
    const d = disp.get(i);
    if (d) return (d[3]! - d[1]!) * ky;
    const b = page.blocks.find((x) => x.i === i)!;
    return (b.bbox[3]! - b.bbox[1]!) * ky;
  };
  const boxHeightOf = (i: number): number => {
    const d = disp.get(i);
    return d ? (d[3]! - d[1]!) * ky : 0;
  };
  const tops = planOverflowShifts(page as never, { twoCol: true, mid: 298 }, canvasH, heightOf, rectOf, boxHeightOf);
  assert.equal(tops.size, 0, `选项列布局行高合法（rowH=2×行距），不应顺延任何块：${[...tops.keys()].join(",")}`);
  // 旧调用（不传显示几何 / 框高）必须能复现阶梯顺延 —— 说明上面的参数才是 bug 的锁
  const legacy = planOverflowShifts(page as never, { twoCol: true, mid: 298 }, canvasH, heightOf);
  assert.ok(legacy.size > 0, "未传显示几何时旧调用应复现阶梯（回归锁应保持有效）");
});

test("根号内是二维分式：.rad 必须块级化（inline-flex），上划线不得横穿分子（fb-20261217T051638-6kcr）", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../stages/stages.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const sqrtRule = css.match(/\.blk \.sqrt\s*\{([^}]*)\}/);
  assert.ok(sqrtRule && /display:\s*inline-flex/.test(sqrtRule[1] ?? ""), ".blk .sqrt 应为 inline-flex");
  const radRule = css.match(/\.blk \.sqrt \.rad\s*\{([^}]*)\}/);
  assert.ok(radRule && /display:\s*inline-block/.test(radRule[1] ?? ""), ".rad 应块级化（border-top 位于内容整体顶部）");
});

test("图片绕排行约束下题内字号仍一致（fb-20261217T052418-y0da：p22 第5题 A/B 绕图压小）", () => {
  // 真实 p22 q5 块（2023 合订本）：图 [468,436,553,494] 与 A/B/A尾行 横向重叠 ⇒ reflowAroundImages 把它们压到 9pt；
  // 旧 unifiedBodyFonts 目标只看原 bbox 宽/中位数且下夹 mn，统一目标大于 9pt 又被顶回 ⇒ A/B 10.81px、C/D 15.06px。
  const page = {
    index: 21,
    width: 596,
    height: 822.8,
    columns: 2,
    // 块下标 i 必须与数组位置一致（与真实快照同形；data-bi 取的是数组位置）
    blocks: [
      { i: 0, kind: "text", bbox: [307.8, 365.4, 552.8, 380], text: "5.[黑龙江双鸭山一中2022期末]一质点" },
      { i: 1, kind: "text", bbox: [307.8, 386.6, 552.8, 401.3], text: "沿x轴正方向做直线运动,通过坐标原点" },
      { i: 2, kind: "text", bbox: [307.8, 407.9, 552.8, 422.5], text: "时开始计时,其$\\frac{x}{t}-t$图像如图所示,则()" },
      { i: 3, kind: "text", bbox: [316, 431.5, 496.7, 441.2], text: "A. 质点做匀加速直线运动，加速度为 " },
      { i: 4, kind: "text", bbox: [316, 454, 496.7, 463.6], text: "$0.75 \\, m/s^2$" },
      { i: 5, kind: "image", bbox: [468, 435.9, 552.8, 494.3], img: "x.png" },
      { i: 6, kind: "text", bbox: [316, 476.4, 496.7, 486.1], text: "B. 质点做匀速直线运动，速度为 $3 \\, m/s$" },
      { i: 7, kind: "text", bbox: [316, 498.9, 496.7, 508.5], text: "C. 质点在第 4 s 末速度为 $6 \\, m/s$" },
      { i: 8, kind: "text", bbox: [316, 521.3, 496.7, 531], text: "D. 质点在前 4 s 内的位移为 $24 \\, m$" },
    ],
    questions: [{ id: "q5", number: "5", blocks: [0, 1, 2, 3, 4, 5, 6, 7, 8], startsHere: true }],
    discarded: [],
    uncovered: [],
    ocrFill: [],
  };
  const { wrap } = renderPaper(page as never, {
    paneW: 760,
    doc: "【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR",
  } as never);
  const fonts = [0, 1, 2, 3, 4, 6, 7, 8].map((bi) => {
    const node = findBlk(wrap as never, (n) => n.dataset.bi === String(bi))[0]!;
    const span = node.children.find((c) => c.tagName === "span");
    assert.equal(node.style.whiteSpace, undefined, `块 ${bi} 不应新增自适应换行`);
    return span?.style.fontSize ?? "";
  });
  const uniq = [...new Set(fonts)];
  assert.equal(uniq.length, 1, `同一题内正文/选项字号应一致，实际：${fonts.join(" / ")}`);
  const fs = parseFloat(uniq[0] ?? "0");
  assert.ok(fs > 9 && fs < 12, `统一字号应落在绕排行上限附近（约 10.8px），实际 ${fs}`);
});

test("已按原卷页图校准的内嵌图（imgPlaced）：不缩图，文字收窄换行绕排（反馈 #29 p26 q7）", () => {
  const page = {
    index: 25,
    width: 596,
    height: 820.4,
    columns: 2,
    blocks: [
      { i: 0, kind: "text", bbox: [61.4, 92.1, 300.6, 105], text: "A. 第 1 张白纸受到滚轮的摩擦力向左" },
      { i: 1, kind: "image", bbox: [165.01, 94.08, 297.49, 160.32], img: "x.png", inline: true, imgPlaced: true },
      { i: 2, kind: "text", bbox: [61.4, 113.5, 300.6, 126.4], text: "B. 最后一张白纸受到纸槽底座的摩擦力向" },
      { i: 3, kind: "text", bbox: [61.4, 199.3, 300.6, 212.2], text: "D. 正常情况下单张纸打印必须满足 $\\mu_1>\\mu_2$" },
    ],
    questions: [{ id: "q7", number: "7", blocks: [0, 1, 2, 3], startsHere: true }],
    discarded: [],
    uncovered: [],
    ocrFill: [],
  };
  const { wrap } = renderPaper(page as never, {
    paneW: 760,
    doc: "【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR",
  } as never);
  const img = findBlk(wrap as never, (n) => n.dataset.bi === "1")[0]!;
  const origLeft = (165.01 / 596) * 100;
  const origWidth = ((297.49 - 165.01) / 596) * 100;
  assert.ok(Math.abs(parseFloat(img.style.left ?? "0") - origLeft) < 0.01, `校准图不得被挪动：${img.style.left}`);
  assert.ok(Math.abs(parseFloat(img.style.width ?? "0") - origWidth) < 0.01, `校准图不得被缩图：${img.style.width}`);
  const a = findBlk(wrap as never, (n) => n.dataset.bi === "0")[0]!;
  assert.equal(a.style.whiteSpace, "normal", "压图文字应换行绕排（收窄 + 撑高）");
  assert.ok(parseFloat(a.style.width ?? "0") < (300.6 - 61.4) / 5.96, `文字应被收窄到图左缘：${a.style.width}`);
  assert.equal(a.style.height, "auto", "绕排行高度让内容撑开，由顺延处理后续块");
});
