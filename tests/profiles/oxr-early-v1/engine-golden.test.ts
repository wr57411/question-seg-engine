import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { segmentFromLayout } from "../../../profiles/oxr-early-v1/src/index.js";

const DOC_ID = "23必刷题 3 运动和力的关系-OXR";
const DIR = join(import.meta.dirname, "..", "..", "..", "data", "out", DOC_ID);

test("cfbce09 早期引擎：缓存 layout 重放整题 JSON 与原始批量产物一致", () => {
  const layout = JSON.parse(readFileSync(join(DIR, "layout.json"), "utf8")) as unknown;
  const reference = JSON.parse(readFileSync(join(DIR, "questions.json"), "utf8")) as unknown;
  const result = segmentFromLayout(layout, DOC_ID);
  assert.deepEqual(result.questions, reference);
});
