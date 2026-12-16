// tests/produce.test.ts —— `npm run produce` 的参数/文件校验/绑定决策与 dry-run 集成。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  ProduceArgError,
  decideBinding,
  docIdFromPdf,
  loadManifest,
  parseProduceArgs,
  validatePairFiles,
  type BindingsFile,
} from "../scripts/lib/produce-lib.js";

const ROOT = join(import.meta.dirname, "..");
const PDF = "%PDF-1.7\n%fake\n";

function withTmp(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "bgx-produce-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writePdf(path: string, content = PDF): void {
  writeFileSync(path, content);
}

test("参数：位置参数 / 命名参数 / manifest 三种入口", () => {
  const a = parseProduceArgs(["quiz.pdf", "ans.pdf"], "/w");
  assert.equal(a.mode, "single");
  assert.deepEqual(a.pair, { quiz: "quiz.pdf", answer: "ans.pdf" });
  assert.equal(a.opts.retry, 1);

  const b = parseProduceArgs(["--quiz", "q.pdf", "--answer", "a.pdf", "--no-ocr", "--limit", "3", "--delay", "500"], "/w");
  assert.equal(b.mode, "single");
  assert.equal(b.opts.noOcr, true);
  assert.equal(b.opts.limit, 3);
  assert.equal(b.opts.delay, 500);

  const c = parseProduceArgs(["--manifest", "pairs.json"], "/w");
  assert.equal(c.mode, "manifest");
  assert.equal(c.manifest, "pairs.json");
});

test("参数：互斥与非法值必须报错（不猜）", () => {
  const bad: string[][] = [
    [],
    ["only.pdf"],
    ["a.pdf", "b.pdf", "c.pdf"],
    ["--quiz", "a.pdf"],
    ["--quiz", "a.pdf", "--answer", "b.pdf", "c.pdf", "d.pdf"],
    ["--manifest", "m.json", "--quiz", "a.pdf", "--answer", "b.pdf"],
    ["--manifest", "m.json", "--quiz-chapter", "3"],
    ["a.pdf", "b.pdf", "--force-parse", "--reuse-oxr"],
    ["a.pdf", "b.pdf", "--limit", "0"],
    ["a.pdf", "b.pdf", "--retry", "-1"],
    ["a.pdf", "b.pdf", "--nope"],
  ];
  for (const argv of bad) {
    assert.throws(() => parseProduceArgs(argv, "/w"), ProduceArgError, JSON.stringify(argv));
  }
});

test("manifest：数组与 {pairs} 均可，相对路径按 manifest 所在目录解析", () => {
  withTmp((dir) => {
    const sub = join(dir, "specs");
    mkdirSync(sub, { recursive: true });
    const arrPath = join(sub, "pairs.json");
    writeFileSync(arrPath, JSON.stringify([{ quiz: "../q.pdf", answer: "../a.pdf", quizChapter: "3" }]));
    const got = loadManifest(arrPath);
    assert.equal(got.length, 1);
    assert.equal(got[0]!.quiz, join(dir, "q.pdf"));
    assert.equal(got[0]!.answer, join(dir, "a.pdf"));
    assert.equal(got[0]!.quizChapter, "3");

    const objPath = join(sub, "pairs2.json");
    writeFileSync(objPath, JSON.stringify({ pairs: [{ quiz: "/abs/q.pdf", answer: "/abs/a.pdf" }] }));
    assert.equal(loadManifest(objPath)[0]!.answer, "/abs/a.pdf");

    writeFileSync(join(sub, "bad.json"), JSON.stringify([{ quiz: "q.pdf" }]));
    assert.throws(() => loadManifest(join(sub, "bad.json")), /缺 quiz 或 answer/);
    writeFileSync(join(sub, "empty.json"), "[]");
    assert.throws(() => loadManifest(join(sub, "empty.json")), /为空/);
    writeFileSync(join(sub, "broken.json"), "{bad");
    assert.throws(() => loadManifest(join(sub, "broken.json")), /不是合法 JSON/);
  });
});

test("文件校验：PDF 魔数、扩展名、同一文件、docId 冲突", () => {
  withTmp((dir) => {
    const q = join(dir, "book.pdf");
    const a = join(dir, "answer.pdf");
    writePdf(q);
    writePdf(a);
    const ok = validatePairFiles({ quiz: q, answer: a, source: "t" });
    assert.equal(ok.quizDoc, "book");
    assert.equal(ok.answerDoc, "answer");

    assert.throws(
      () => validatePairFiles({ quiz: join(dir, "missing.pdf"), answer: a, source: "t" }),
      /题册文件不存在/,
    );
    const notPdf = join(dir, "x.pdf");
    writeFileSync(notPdf, "hello");
    assert.throws(() => validatePairFiles({ quiz: notPdf, answer: a, source: "t" }), /不是 %PDF-/);

    const docx = join(dir, "x.docx");
    writeFileSync(docx, PDF);
    assert.throws(() => validatePairFiles({ quiz: docx, answer: a, source: "t" }), /不是 \.pdf/);

    assert.throws(() => validatePairFiles({ quiz: q, answer: q, source: "t" }), /同一个文件/);

    const sub = join(dir, "sub");
    mkdirSync(sub);
    writePdf(join(sub, "book.pdf"));
    assert.throws(
      () => validatePairFiles({ quiz: q, answer: join(sub, "book.pdf"), source: "t" }),
      /docId 冲突/,
    );
  });
});

test("docId：取文件名去扩展名；非法名拒绝", () => {
  assert.equal(docIdFromPdf("/x/物理-高考必刷题合订本27版- 主书.pdf"), "物理-高考必刷题合订本27版- 主书");
  assert.throws(() => docIdFromPdf(`/x/${"a".repeat(181)}.pdf`), ProduceArgError);
});

test("绑定决策：新增 / 已存在 / 冲突（不同答案、excluded、unbound）/ quizChapter 更新", () => {
  const base: BindingsFile = {
    bindings: [{ quiz: "q1", answer: "a1", verified: true }],
    excluded: [{ quiz: "q2", reason: "跨书" }],
    unbound: [{ quiz: "q3", reason: "答案池无同书答案" }],
  };

  const add = decideBinding(base, { quiz: "q4", answer: "a4" });
  assert.equal(add.action, "add");
  assert.equal(add.next.bindings.length, 2);
  assert.equal(add.next.bindings[1]!.verified, false);
  assert.equal(base.bindings.length, 1, "纯函数不得改原对象");

  assert.equal(decideBinding(base, { quiz: "q1", answer: "a1" }).action, "exists");

  const diff = decideBinding(base, { quiz: "q1", answer: "a9" });
  assert.equal(diff.action, "conflict");
  assert.match(diff.reason ?? "", /已绑定「a1」/);

  const ex = decideBinding(base, { quiz: "q2", answer: "a2" });
  assert.equal(ex.action, "conflict");
  assert.match(ex.reason ?? "", /excluded/);

  const un = decideBinding(base, { quiz: "q3", answer: "a3" });
  assert.equal(un.action, "conflict");
  assert.match(un.reason ?? "", /unbound/);

  const upd = decideBinding(base, { quiz: "q1", answer: "a1", quizChapter: "7" });
  assert.equal(upd.action, "updated");
  assert.equal(upd.next.bindings[0]!.quizChapter, "7");

  const conflictChapter = decideBinding(
    { ...base, bindings: [{ quiz: "q1", answer: "a1", quizChapter: "7" }] },
    { quiz: "q1", answer: "a1", quizChapter: "8" },
  );
  assert.equal(conflictChapter.action, "conflict");
});

test("CLI：--help 退出 0；空参数退出 2；dry-run 校验失败退出 1", () => {
  const help = spawnSync(process.execPath, ["--import", "tsx", "scripts/produce.ts", "--help"], {
    cwd: ROOT, encoding: "utf8",
  });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /npm run produce/);

  const noArgs = spawnSync(process.execPath, ["--import", "tsx", "scripts/produce.ts"], {
    cwd: ROOT, encoding: "utf8",
  });
  assert.equal(noArgs.status, 2);

  const bad = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/produce.ts", "--dry-run", "/no/such/quiz.pdf", "/no/such/ans.pdf"],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(bad.status, 1);
});

test("CLI：dry-run 对合法 PDF 对给出计划并退出 0（不写产物、不调 OXR）", () => {
  withTmp((dir) => {
    const q = join(dir, `bgx-produce-test-${process.pid}-q.pdf`);
    const a = join(dir, `bgx-produce-test-${process.pid}-a.pdf`);
    writePdf(q);
    writePdf(a);
    const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/produce.ts", "--dry-run", q, a], {
      cwd: ROOT, encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /\[dry-run\] 1\/1 对通过/);
    assert.match(r.stdout, /绑定计划: add/);
  });
});
