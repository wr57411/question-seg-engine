import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PROFILE = join(ROOT, "profiles", "oxr-nomineru-v1");
const MANIFEST = JSON.parse(readFileSync(join(import.meta.dirname, "fidelity.json"), "utf8")) as {
  profile: string;
  files: Record<string, string>;
};

/**
 * 冻结闭包的保真门。
 *
 * 为什么不是「与 `c4ea984` 逐字节 diff」：那要 git 历史在场（新工作树/打包件里未必有）。
 * 改成 sha256 清单——判据**独立于实现**（清单是提交进仓库的固定值），
 * 任何对冻结代码的无意修改都会在这里变红，而修改者必须同时更新清单并说明原因。
 *
 * 注意：`scripts/export-stages.ts` 与 `scripts/oxr-convert.ts` 有两处**受控差异**
 * （内联标题守卫纯函数、import 指向包内 render），已在下方显式列出并解释；
 * 其余文件必须与基准逐字节一致。
 */
test("冻结闭包 sha256：除受控差异外不得漂移", () => {
  const drift: string[] = [];
  for (const [rel, want] of Object.entries(MANIFEST.files)) {
    const abs = join(PROFILE, rel);
    let body: string;
    try {
      body = readFileSync(abs, "utf8");
    } catch {
      drift.push(`${rel} 缺失`);
      continue;
    }
    const got = createHash("sha256").update(body).digest("hex");
    if (got !== want) drift.push(`${relative(PROFILE, abs)} 内容已变（${want.slice(0, 8)} → ${got.slice(0, 8)}）`);
  }
  assert.deepEqual(drift, [], `冻结闭包发生漂移：\n${drift.join("\n")}`);
});

test("受控差异清单：每一处偏离基准都要在文件头注明原因", () => {
  const controlled = ["scripts/export-stages.ts", "scripts/oxr-convert.ts", "scripts/oxr-client.ts"];
  for (const rel of controlled) {
    const body = readFileSync(join(PROFILE, rel), "utf8");
    assert.ok(
      /受控差异|内联|包内/.test(body),
      `${rel} 属受控差异，必须在文件里写清为什么与基准不同`,
    );
  }
});
