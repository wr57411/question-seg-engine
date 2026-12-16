# spec：一键数字化生产命令 `npm run produce`（2026-12-16）

## 目标与边界

输入：题册 PDF 路径 + 对应答案册 PDF 路径（可单对，也可 manifest 批量）。
输出：两册 OXR 生产源产物（`data/out/<docId>/`）、显式绑定、配对产物与人工核查清单
（`data/out/bank/<quizDoc>.unpaired.json`），再给出汇总报告与可打开对比页的入口。

**编排不重写引擎**：生产仍走 `scripts/daily.ts --parser oxr`，配对仍走 `scripts/bank-all.ts`
（配对逻辑唯一实现 `scripts/build-bank.ts`）。本命令只负责输入校验、依赖检查、绑定登记、
台账/续跑、失败隔离、回滚、问题收集与结果导出。

## 学生端/用户端入口

```bash
npm run produce -- <题册.pdf> <答案.pdf> [选项]
npm run produce -- --quiz <题册.pdf> --answer <答案.pdf> [选项]
npm run produce -- --manifest <pairs.json> [选项]
```

选项：`--no-ocr`、`--force`（重跑已完成的册/对，不重新调 OXR）、`--force-parse`（强制重新
调 OXR 解析，计费）、`--reuse-oxr`（只用缓存响应重转，不调 API）、`--dry-run`（校验+计划，
不写文件）、`--state <dir>`（默认 `data/produce`）、`--limit <n>`、`--retry <n>`、
`--delay <ms>`、`--quiz-chapter <章号>`（单对）。

manifest 形状：`[{ "quiz": "书.pdf", "answer": "答案.pdf", "quizChapter": "..." }]` 或
`{ "pairs": [...] }`；相对路径按 manifest 所在目录解析。

## 环节 / 输入 / 输出 / 异常

| 环节 | 输入 | 输出 | 异常处理 |
|---|---|---|---|
| 0 参数与 manifest | argv / manifest JSON | `PairPlan[]` | 用法错→退出码 2；manifest 坏/重复 quiz→退出码 2，不开始 |
| 1 文件校验 | 两个路径 | 绝对路径、docId、sha256 | 不存在/非文件/非 PDF/空文件/同一文件/同 docId→该对 failed（隔离），退出码 1（CLI 参数错用退出码 2） |
| 2 环境预检 | env、PATH | 版本/凭据检查结果 | 缺 `OXR_BASE_URL` / `OXR_API_KEY`（或指向 free-oxr）或 `pdfinfo`/`pdftoppm` 不在→开跑前退出码 2，绝不静默降级 |
| 3 逐册 OXR 生产 | PDF×2、选项 | `data/out/<docId>/`（layout/pages/images/stages/questions/meta/ocr） | 子进程失败→该对 failed；产物缺失/0 题/parser≠oxr→failed；OCR 失败/需校/缺号→记录 warning 不阻断配对 |
| 4 绑定登记 | `bank-bindings.json` + pair | 追加 `{quiz, answer, verified:false}` 或复用已有 | 同 quiz 不同 answer / 在 excluded / 在 unbound→该对 failed（不静默改）；写前备份到 `state/backups/`；原子写 |
| 5 配对 | `bank-bindings.json` | `data/out/bank/<quiz>.unpaired.json`、report、bank.json | `bank-all` 非 0：按本对 report 的 `- ✗` + 内容尺子定位；其他旧绑定失败只记 warning；本对失败则回滚本次新增绑定并重跑 bank-all 清合并库 |
| 6 问题收集 | 题册 questions + stages reviews + 配对结果 | `.unpaired.json` 的 `unmatched[]`（含 `kind`）+ `counts` + `unmatchedAns[]` | 无未配/无质检项时数组为空；面板「无答案」页签自动消费；不改展示层 JS |
| 7 结果导出 | 各对结果 | `state/report.md`、`state/last-run.json`、`ledger.jsonl`、`logs/` | 任一失败→退出码 1；仍有报告与链接 |

### 重复运行 / 断点续跑

- 台账 `state/ledger.jsonl` 追加事件；每对按 `pairId = quizDoc → answerDoc` 关联，记录输入 hash。
- 已有完整 OXR 产物且原卷 `*_origin.pdf`/`origin.pdf` 与输入 sha256 相同 → 跳过该册生产
  （不再调 OXR、不再重导）；`--force` 强制重导。
- 输入文件与已有同名产物 hash 不同 / 无原卷副本可核对 → 判 collision，不覆盖。
- 同名已有产物但 parser 非 OXR → 拒绝，提示用 `--force-parse` 显式重建（会覆盖该册产物）。
- 本地已有 `oxr-response.json` 时自动带 `--reuse-oxr`（不重复计费；顺带修正 daily 重跑时
  把 OXR 册误记 `prebuilt` 并切回主链导出器的问题）。
- `HTTP 429`：记账为配额失败、停止本批剩余（与 `batch.ts` 同口径）；--retry 不计 429。

### 人工核查弹窗数据契约

`data/out/bank/<quiz>.unpaired.json`：
```jsonc
{
  "generatedAt": "...", "quiz": "...", "answer": "...",
  "total": 1042, "matched": 1042,
  "counts": { "unmatchedQuiz": 0, "needsReview": 3, "reviewItems": 3, "unmatchedAns": 0 },
  "unmatched": [
    { "quizId": "...", "number": "5", "page": 12, "sectionSeq": 1,
      "reason": "...", "stem": "...",
      "answerDoc": "...", "answerPage": 14, "answerId": "...", "answerNumber": "5",
      "kind": "unmatched | needs_review | unmatched+needs_review" }
  ],
  "unmatchedAns": [ { "at": "...", "reason": "..." } ]
}
```
- `unmatched` 保持既有字段（面板 `stages/ratio-review.js` 的「无答案」页签直接读），
  新增 `kind` 区分「匹配失败」「质检待复核」；两者都有时合并成一条并合并原因。
- 质检待复核（`questions.json` 的 `status=needs_review`）若已配对，答案位置取实际配对结果；
  未配对则复用同章/同节候选落点。原因来自 `stages.json.reviews[].reason`。

## 变更清单

| 文件 | 改动 |
|---|---|
| `scripts/lib/review-queue.ts`（新增） | 纯函数：合并 unmatched + needs_review 为面板条目与计数 |
| `scripts/build-bank.ts` | 输出 `.unpaired.json` 时调用 review-queue，增 `kind`/`counts`/`unmatchedAns`/`needsReview` 条目 |
| `scripts/produce.ts`（新增） | CLI 编排（见上表） |
| `package.json` | 新增 `produce` script |
| `tests/produce.test.ts`（新增） | 参数/manifest/文件校验/绑定计划/续跑判定纯逻辑 + CLI 错误路径 |
| `tests/review-queue.test.ts`（新增） | 合并规则：unmatched、needs_review、两者合并、计数、去重 |
| `.agent/decisions.md` / `.agent/log.md` | 自决与收尾记录 |
| `docs/HANDOFF.md` / `docs/BACKLOG.md` | 新命令说明与状态 |

## 验证

1. `npm run typecheck && npm run typecheck:viewer`、相关 `node --test` 测试绿；
2. `npm run produce -- --dry-run` 对清单里未生产 PDF 给出计划（不写产物）；
3. 真实生产：清单内未生产且可配对书籍跑通（见执行记录），核对 `meta.json`、
   `bank.json`、`.unpaired.json`、`report.md`；
4. `npm run check` 全绿（若时间不足至少单独跑新增测试 + 双 typecheck，并在交付说明未全跑原因）。

## 回退条件

- 若 `produce` 自动登记绑定导致既有 `bank-bindings.json` 或其它书籍配对结果发生变化 ⇒
  停止自动登记，改回仅提示人工登记。
- 若 `.unpaired.json` 合并 needs_review 后面板无法正确跳页/显示 ⇒ 回退 build-bank 输出，
  面板保持只读未配对清单。
