import assert from "node:assert/strict";
import { test } from "node:test";
import { guardNonQuestionContent, type GuardDoc } from "../scripts/lib/box-note-guard.js";

test("方框注释编号列表：非答案条目改 · 前缀，遇真答案条目退出方框", () => {
  const doc: GuardDoc = {
    pages: [
      {
        index: 0,
        blocks: [
          { kind: "text", text: "关键点拨 求机械能变化量的方法" },
          { kind: "text", text: "1. 条件法：其他力做的总功" },
          { kind: "text", text: "2. 定义法：动能和势能变化量之和" },
          { kind: "text", text: "7. D 突破点 倾斜板块模型" },
          { kind: "text", text: "【解析】对 A 分析" },
        ],
      },
    ],
  };
  const r = guardNonQuestionContent(doc);
  assert.equal(r.boxItemsNeutralized, 2);
  assert.equal(doc.pages[0]!.blocks[1]!.text, "· 条件法：其他力做的总功");
  assert.equal(doc.pages[0]!.blocks[2]!.text, "· 定义法：动能和势能变化量之和");
  assert.equal(doc.pages[0]!.blocks[3]!.text, "7. D 突破点 倾斜板块模型");
});

test("封面/目录/宣传页整页守卫：加【非题目】前缀，内容保留", () => {
  const doc: GuardDoc = {
    pages: [
      {
        index: 1,
        blocks: [
          { kind: "text", text: "本书亮点展示" },
          { kind: "text", text: "1. 注重考教衔接，深挖高考与教材的关联" },
          { kind: "text", text: "2024 湖北卷 [鲁科版必修一 P100 例题拓展变式]" },
        ],
      },
    ],
  };
  const r = guardNonQuestionContent(doc);
  assert.equal(r.pagesGuarded, 1);
  assert.equal(r.blocksNeutralized, 3);
  assert.ok(doc.pages[0]!.blocks[1]!.text!.startsWith("【非题目】"));
  assert.ok(doc.pages[0]!.blocks[1]!.text!.includes("注重考教衔接"));
});
