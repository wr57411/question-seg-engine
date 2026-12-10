// tests/zero-not-question-number.test.ts
// 红线：`0` 永远不是题号（实测坑：`0.5` 被 MinerU 数学化成 `0.$5…` 后凭空切出「第 0 题」）。
// 只经 src/patterns 的正式 API 判定，不复制其正则。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  matchAnswerEntry,
  matchFirstLine,
  startsWithQuestionNumber,
  stripQuestionPrefix,
} from "../src/patterns.js";

test("0./0、 永远不是题号：matchFirstLine 判 other", () => {
  for (const line of [
    "0. 下列说法正确的是",
    "0、下列说法正确的是",
    "0．下列说法正确的是",
    "0)下列说法正确的是",
    "0.$5 \\sim 1.5 s内物体的运动情况如图",
    "0.5s内 mg sinθ−μmg cosθ=ma₂",
  ]) {
    const m = matchFirstLine(line);
    assert.equal(m.ok, false, `${line} 不应被判为题号，实际 kind=${m.kind}`);
    assert.equal(startsWithQuestionNumber(line), false, `${line} 不应以题号开头`);
  }
});

test("1./12.（含顿号/全角点形态）被接受为题号且 captured 正确", () => {
  const cases: Array<[string, string]> = [
    ["1. 下列说法正确的是", "1"],
    ["12. 下列说法正确的是", "12"],
    ["1、下列说法正确的是", "1"],
    ["12、下列说法正确的是", "12"],
    ["12．下列说法正确的是", "12"],
  ];
  for (const [line, num] of cases) {
    const m = matchFirstLine(line);
    assert.equal(m.ok, true, `${line} 应被判为题号`);
    if (m.ok) {
      assert.equal(m.kind, "question_no", `${line} 应为 question_no`);
      assert.equal(m.captured, num, `${line} 题号应为 ${num}`);
    }
    assert.equal(startsWithQuestionNumber(line), true, `${line} 应以题号开头`);
  }
});

test("答案区条目同样 0 出域：0. 不解析、1./12. 解析", () => {
  assert.equal(matchAnswerEntry("0. B"), null);
  assert.equal(matchAnswerEntry("0、B"), null);
  assert.deepEqual(matchAnswerEntry("1. B"), { number: "1", text: "B" });
  assert.deepEqual(matchAnswerEntry("12. B"), { number: "12", text: "B" });
});

test("剥题号前缀与判定同口径：0. 原样保留、1./12. 剥掉", () => {
  assert.equal(stripQuestionPrefix("0. 下列说法正确的是"), "0. 下列说法正确的是");
  assert.equal(stripQuestionPrefix("1. 下列说法正确的是"), "下列说法正确的是");
  assert.equal(stripQuestionPrefix("12. 下列说法正确的是"), "下列说法正确的是");
});
