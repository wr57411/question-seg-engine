import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  judgeRenderInk,
  missingRenderInkBaselineDocs,
  resolveRenderInkBaseline,
  validateRenderInkBaseline,
} from "../scripts/render-ink-baseline.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const baseline = {
  version: 1,
  tolerance: 5,
  docs: {
    "卷甲": { contentCount: 100, note: "行级框回归锚点" },
    "卷乙": { contentCount: 30, tolerance: 2 },
  },
};

test("逐卷基线：按 docId 取该卷数量与容忍量，不再共用一套 31", () => {
  assert.deepEqual(resolveRenderInkBaseline(baseline, "卷甲"), {
    configured: true,
    contentCount: 100,
    tolerance: 5,
    note: "行级框回归锚点",
  });
  assert.deepEqual(resolveRenderInkBaseline(baseline, "卷乙"), {
    configured: true,
    contentCount: 30,
    tolerance: 2,
    note: "",
  });
});

test("未建档的卷只提示、不套用别卷基线", () => {
  assert.deepEqual(resolveRenderInkBaseline(baseline, "新书"), {
    configured: false,
    contentCount: 0,
    tolerance: 0,
    note: "",
  });
  assert.deepEqual(missingRenderInkBaselineDocs(baseline, ["卷甲", "新书"]), ["新书"]);
});

test("判定只看向量级回归：内容级条数 > 该卷基线 + 容忍；百分比不参与", () => {
  assert.equal(judgeRenderInk({ contentCount: 105, ratio: 0.99 }, resolveRenderInkBaseline(baseline, "卷甲")).over, false);
  assert.equal(judgeRenderInk({ contentCount: 106, ratio: 0.01 }, resolveRenderInkBaseline(baseline, "卷甲")).over, true);
  assert.equal(judgeRenderInk({ contentCount: 32, ratio: 0.99 }, resolveRenderInkBaseline(baseline, "卷乙")).over, false);
  assert.equal(judgeRenderInk({ contentCount: 33, ratio: 0.01 }, resolveRenderInkBaseline(baseline, "卷乙")).over, true);
});

test("未建档的卷不判数量回归，避免一套基线误伤新书", () => {
  const r = resolveRenderInkBaseline(baseline, "新书");
  assert.equal(judgeRenderInk({ contentCount: 999, ratio: 1 }, r).over, false);
  assert.equal(judgeRenderInk({ contentCount: 999, ratio: 1 }, r).configured, false);
});

test("基线文件结构校验：拒绝错误版本、负数量、非法容忍与错误 docs 形状", () => {
  assert.equal(validateRenderInkBaseline(baseline), null);
  assert.match(validateRenderInkBaseline({ ...baseline, version: 2 }) ?? "", /version/);
  assert.match(validateRenderInkBaseline({ ...baseline, tolerance: -1 }) ?? "", /tolerance/);
  assert.match(validateRenderInkBaseline({ ...baseline, tolerance: 1e100 }) ?? "", /tolerance/);
  assert.match(
    validateRenderInkBaseline({ ...baseline, docs: { 卷甲: { contentCount: -1 } } }) ?? "",
    /contentCount/,
  );
  assert.match(
    validateRenderInkBaseline({ ...baseline, docs: { 卷甲: { contentCount: 1e100 } } }) ?? "",
    /contentCount/,
  );
  assert.match(
    validateRenderInkBaseline({ ...baseline, docs: { 卷甲: { contentCount: 1.5 } } }) ?? "",
    /contentCount/,
  );
  assert.match(validateRenderInkBaseline({ version: 1, tolerance: 5, docs: [] }) ?? "", /docs/);
});

test("--baseline 缺任一逐卷条目时 exit 2，不静默跳过完整性校验", () => {
  const tmp = mkdtempSync(join(ROOT, "tmp", "render-ink-baseline-"));
  try {
    mkdirSync(join(tmp, "scripts"), { recursive: true });
    cpSync(join(ROOT, "scripts", "audit-render-all.mjs"), join(tmp, "scripts", "audit-render-all.mjs"));
    cpSync(join(ROOT, "scripts", "render-ink-baseline.js"), join(tmp, "scripts", "render-ink-baseline.js"));
    const docs = [
      "23必刷题 1 直线运动",
      "23必刷题 2相互作用",
      "23必刷题 3 运动和力的关系",
      "23必刷题 4 曲线运动",
      "动量守恒定律23必刷题",
      "机械能23必刷题",
      "第二章相互作用-答案与解析",
    ];
    for (const doc of docs) {
      const dir = join(tmp, "data", "out", doc);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "stages.json"), "{}\n");
    }
    const incomplete = {
      version: 1,
      tolerance: 5,
      docs: Object.fromEntries(docs.slice(1).map((doc) => [doc, { contentCount: 0 }])),
    };
    writeFileSync(join(tmp, "scripts", "render-ink-baseline.json"), `${JSON.stringify(incomplete)}\n`);
    const r = spawnSync(process.execPath, [join(tmp, "scripts", "audit-render-all.mjs"), "--baseline"], {
      cwd: tmp,
      encoding: "utf8",
    });
    assert.equal(r.status, 2, `${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /缺逐卷墨迹基线/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
