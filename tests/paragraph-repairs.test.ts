import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blockText,
  mergeMathTail,
  repairMissingQuestionNumbers,
  repairOptionMarkers,
  setBlockText,
  type RepairPage,
} from "../scripts/lib/paragraph-repairs.js";

function blk(text: string, bbox: [number, number, number, number], fs = 11) {
  return {
    type: "text",
    bbox,
    lines: [{ bbox, font_size: fs, spans: [{ content: text, font_size: fs }] }],
  };
}

test("mergeMathTail：相邻数学段合并，不产生 $$ 和丢字", () => {
  assert.equal(mergeMathTail("为 $2$", "$v$"), "为 $2v$");
  assert.equal(mergeMathTail("增加了 $3.$", "$5v$"), "增加了 $3.5v$");
  assert.equal(mergeMathTail("$F _ A$", "$ _ 1$"), "$F _ A _ 1$");
  assert.equal(mergeMathTail("，周期为", "$\\frac{a}{b}$"), "，周期为$\\frac{a}{b}$");
});

test("repairOptionMarkers：$v$D. 把 v 还给上一块，D. 留在当前块", () => {
  const pages: RepairPage[] = [
    {
      page_size: [596, 900],
      para_blocks: [
        blk("C. 速度变化量的大小", [27, 624, 282, 637]),
        blk("为 $2$", [43, 645, 68, 657]),
        blk("$v$D. 平均加速度的大小", [27, 664, 282, 677]),
        blk("为 $\\frac{2v^2}{\\pi R}$", [43, 685, 71, 712]),
      ],
    },
  ];
  const r = repairOptionMarkers(pages);
  assert.deepEqual(r, { movedTail: 1, loneMerged: 0 });
  assert.equal(blockText(pages[0]!.para_blocks![1]!), "为 $2v$");
  assert.equal(blockText(pages[0]!.para_blocks![2]!), "D. 平均加速度的大小");
});

test("repairOptionMarkers：孤立的 C. 并回下一行正文", () => {
  const pages: RepairPage[] = [
    {
      page_size: [596, 900],
      para_blocks: [
        blk("B. 速度大小之比", [333, 252, 583, 264]),
        blk("C.", [351, 273, 396, 285]),
        blk("冰壶从 A 运动到 D", [333, 294, 560, 320]),
      ],
    },
  ];
  const r = repairOptionMarkers(pages);
  assert.equal(r.loneMerged, 1);
  assert.equal(pages[0]!.para_blocks!.length, 2);
  assert.equal(blockText(pages[0]!.para_blocks![1]!), "C. 冰壶从 A 运动到 D");
});

test("repairMissingQuestionNumbers：按同页强题号回推缺失题号，且不误补变式标签", () => {
  const page: RepairPage = {
    page_size: [596, 900],
    para_blocks: [
      blk("考点 1 运动的描述", [200, 50, 400, 65]),
      blk("[2025 浙江十校联考]某题", [7.8, 152, 173, 164]),
      blk("2 [多选][2025 湖北考试]第二题", [7.8, 438, 281, 451]),
      blk("条件变式", [32.4, 470, 80, 482]),
      blk("3[多选][2023 湖北卷]第三题", [294.7, 330, 569, 343]),
    ],
  };
  const r = repairMissingQuestionNumbers([page]);
  assert.equal(r.fixed.length, 1);
  assert.equal(r.fixed[0]!.number, 1);
  assert.equal(blockText(page.para_blocks![1]!), "1 [2025 浙江十校联考]某题");
  assert.equal(blockText(page.para_blocks![2]!), "2 [多选][2025 湖北考试]第二题");
  assert.equal(blockText(page.para_blocks![3]!), "条件变式");
});

test("repairMissingQuestionNumbers：新情境题首也能识别并回推", () => {
  const page: RepairPage = {
    page_size: [596, 900],
    para_blocks: [
      blk("1 新考法·图表题", [12, 100, 260, 113]),
      blk("新情境·中老铁路 [多选]", [14.1, 140, 180, 153]),
      blk("题干续行", [12, 160, 260, 173]),
      blk("3 新设问·照片顺序", [300, 200, 550, 213]),
    ],
  };
  const r = repairMissingQuestionNumbers([page]);
  assert.equal(r.fixed.length, 1);
  assert.equal(r.fixed[0]!.number, 2);
  assert.equal(blockText(page.para_blocks![1]!), "2 新情境·中老铁路 [多选]");
});

test("setBlockText：清掉旧多 span/多行，避免改文字后残留重复", () => {
  const b = {
    type: "text",
    bbox: [0, 0, 100, 20] as [number, number, number, number],
    lines: [
      { bbox: [0, 0, 100, 10] as [number, number, number, number], font_size: 11, spans: [{ content: "a" }, { content: "b" }] },
      { bbox: [0, 10, 100, 20] as [number, number, number, number], font_size: 11, spans: [{ content: "c" }] },
    ],
  };
  setBlockText(b, "新文本");
  assert.equal(blockText(b), "新文本");
});


test("repairMissingQuestionNumbers：已编号题干的紧邻续行不重复补号（p120 电子碰撞）", () => {
  const page: RepairPage = {
    page_size: [596, 900],
    para_blocks: [
      blk("2 新角度·电子与氢原子碰撞 $\\frac{n}{\\infty} = \\frac{E/eV}{0}$", [30.4, 395.1, 305.0, 408.2]),
      blk("[2025 江西南昌测试] 如果电子具有足够的能量", [30.4, 422.3, 305.0, 435.5]),
      blk("3 新情境·原子钟 [2025 内蒙古呼和浩特模拟]", [30.4, 620, 305, 633]),
    ],
  };
  const r = repairMissingQuestionNumbers([page]);
  assert.equal(r.fixed.length, 0);
  assert.equal(blockText(page.para_blocks![1]!), "[2025 江西南昌测试] 如果电子具有足够的能量");
});

test("repairMissingQuestionNumbers：选项后的新题首允许左边界偏差（p30 冰巨星 #2）", () => {
  const page: RepairPage = {
    page_size: [596, 900],
    para_blocks: [
      blk("1 [2025 江西南昌测试]嫦娥六号题", [36.1, 154, 205.1, 165.5]),
      blk("D. ad 之间", [47.1, 365.6, 233.2, 372.5]),
      blk("[2025广西质检]冰巨星是一种主要", [60.5, 380.3, 304.2, 392.3]),
      blk("3 [多选][2025福建厦门考试]双星系统", [40.5, 686, 304.3, 697.8]),
    ],
  };
  const r = repairMissingQuestionNumbers([page]);
  assert.equal(r.fixed.length, 1);
  assert.equal(r.fixed[0]!.number, 2);
  assert.equal(blockText(page.para_blocks![2]!), "2 [2025广西质检]冰巨星是一种主要");
});

test("repairMissingQuestionNumbers：条件变式/模型变式框内题干不补号（原卷本来不编号）", () => {
  const page: RepairPage = {
    page_size: [596, 900],
    para_blocks: [
      blk("1 [2025 山东烟台考试]校车题", [40.5, 150, 290, 162]),
      blk("2 [2025 北京顺义区考试]水滴题", [40.5, 400, 290, 412]),
      blk("模型变式", [16.2, 722.3, 68, 735]),
      blk("[2025 山东临沂河东区检测]一质点沿一边长", [24.2, 743.9, 275.7, 755.9]),
      blk("3 [2025 湖北武汉考试]冰壶题", [40.5, 800, 290, 812]),
    ],
  };
  const r = repairMissingQuestionNumbers([page]);
  assert.equal(r.fixed.length, 0);
  assert.equal(blockText(page.para_blocks![3]!), "[2025 山东临沂河东区检测]一质点沿一边长");
});
