import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const REFERENCE_DOC = "23必刷题 3 运动和力的关系-OXR";
const TEST_DOC = "__profile_export_test__";
const TEST_DIR = join(ROOT, "data", "out", TEST_DOC);

test("cfbce09 早期导出器：临时目录重放与原始批量产物一致", () => {
  mkdirSync(TEST_DIR, { recursive: true });
  try {
    copyFileSync(join(ROOT, "data", "out", REFERENCE_DOC, "layout.json"), join(TEST_DIR, "layout.json"));
    copyFileSync(join(ROOT, "data", "out", REFERENCE_DOC, "origin.pdf"), join(TEST_DIR, "origin.pdf"));
    const r = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(ROOT, "profiles", "oxr-early-v1", "scripts", "export-stages.ts"),
        TEST_DOC,
        join(TEST_DIR, "layout.json"),
      ],
      { cwd: ROOT, encoding: "utf8", timeout: 120_000 },
    );
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.ok(existsSync(join(TEST_DIR, "questions.json")));
    assert.ok(existsSync(join(TEST_DIR, "stages.json")));

    const refQ = JSON.parse(readFileSync(join(ROOT, "data", "out", REFERENCE_DOC, "questions.json"), "utf8")) as unknown[];
    const newQ = JSON.parse(readFileSync(join(TEST_DIR, "questions.json"), "utf8")) as unknown[];
    assert.equal(newQ.length, refQ.length);
    const normalize = (items: unknown[]) =>
      items.map((it) => {
        const q = structuredClone(it) as Record<string, unknown>;
        q["id"] = String(q["id"]).replace(/^[^:]+/, "DOC");
        if (q["source"] && typeof q["source"] === "object") {
          (q["source"] as Record<string, unknown>)["file"] = "DOC";
        }
        return q;
      });
    assert.deepEqual(normalize(newQ), normalize(refQ));

    const refS = JSON.parse(readFileSync(join(ROOT, "data", "out", REFERENCE_DOC, "stages.json"), "utf8")) as {
      pages: { blocks: { bbox: number[]; text: string; kind: string }[] }[];
      inkCoverage: { contentCount: number; furnitureCount: number; ratio: number };
    };
    const newS = JSON.parse(readFileSync(join(TEST_DIR, "stages.json"), "utf8")) as typeof refS;
    assert.equal(newS.pages.length, refS.pages.length);
    assert.equal(newS.inkCoverage.contentCount, refS.inkCoverage.contentCount);
    assert.equal(newS.inkCoverage.furnitureCount, refS.inkCoverage.furnitureCount);
    assert.equal(newS.inkCoverage.ratio, refS.inkCoverage.ratio);
    for (let i = 0; i < refS.pages.length; i++) {
      const a = refS.pages[i]!;
      const b = newS.pages[i]!;
      assert.equal(b.blocks.length, a.blocks.length, `page ${i} blocks`);
      for (let j = 0; j < a.blocks.length; j++) {
        assert.deepEqual(b.blocks[j]!.bbox, a.blocks[j]!.bbox, `page ${i} block ${j} bbox`);
        assert.equal(b.blocks[j]!.text, a.blocks[j]!.text, `page ${i} block ${j} text`);
        assert.equal(b.blocks[j]!.kind, a.blocks[j]!.kind, `page ${i} block ${j} kind`);
      }
    }
  } finally {
    rmSync(TEST_DIR, { recursive: true, force: true });
  }
});
