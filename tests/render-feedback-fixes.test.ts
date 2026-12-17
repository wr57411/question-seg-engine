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
