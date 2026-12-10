# AGENTS.md — question-seg-engine（agent 入口，只放自动检查抓不到的判断）

MinerU/OXR 解析后处理层：试卷 → 结构化题目 JSON。TypeScript ESM + node:test，零运行时依赖。
展示层（viewer/stages/final）是浏览器直接加载的 .js，无构建步骤，只消费快照 JSON。

## 开工与交付（机器强制，散文不重复）

```bash
npm run preflight   # data/ 快照新鲜度（过期不是事实，重跑或现场算，见 tasks/lessons.md L7）
npm run check       # 全部门: typecheck x2 + test + audits + check-stamp；不绿不交付
```

改了 `src/`、`scripts/` 没跑全绿 `check`，Stop hook 以 `exit 2` 拦收尾（凭证 `tmp/.check-stamp`，勿手改）。
显示层改动另需全量逐页截图审板——「后台数字达标」≠「页面看得见」≠「没被 overflow:hidden 裁」。

## 已机械化的红线（违反即测试红，不靠自觉）

| 规则 | 强制点 |
|---|---|
| 展示层不得 import 引擎 `src/` | `tests/decoupling.test.ts` |
| 纸面重建 `renderPaper` 全仓仅一处定义（`stages/reconstruct.js`） | `tests/paper-render-single-source.test.ts` |
| `0` 永远不是题号（值域首位 `[1-9]`，`src/patterns.ts`） | `tests/zero-not-question-number.test.ts` + patterns 既有用例 |
| OXR 只许 SoMark 正式版，禁免费档静默降级 | `tests/oxr-paid-only.test.ts`（`assertPaidChannel`） |
| 手写 `.d.ts` 不得与实现漂移 | `tests/dts-drift.test.ts` |
| 展示层类型纪律（纯逻辑纳管、DOM 不进主 tsconfig、假 `@ts-check`） | `tests/display-tscheck-coverage.test.ts` |
| 题数/配对报表不漂移 | `check` 内 `audit:*` / `bank:all` 登记表模式（未登记必红） |

## 仍靠判断（没有测试能替你做决定）

1. **不静默失败、不丢内容**：丢弃/搬迁/改写前回原卷页图核对（`data/out/<doc>/pages/`）；拿不准标 `needs_review`。先问「这是噪声还是没认出来」。
2. **归因先验**：题号跳号/缺项/串行等结构性异常先怀疑流水线，不先归因原书（`docs/ATTRIBUTION.md`、`tasks/lessons.md` L6）。
3. **粒度由用户定**：什么算一道题（小问不单切）以用户口径为准，不自作主张（L8）。
4. **验收看屏幕不看 DOM**：在默认滚动位置截图，不 `scrollIntoView` 后再截；提示放图之前（HANDOFF 红线 10）。
5. **判遮挡用墨迹口径**：DOM 矩形高 ≈1.4em 是字体盒，先收到 `font-size` 再判（不可单测，只能靠审板）。
6. **接口口径查存档不凭记忆**：OXR/SoMark 参数与响应以 `docs/refs/somark/` 为准。
7. **历史决策只增不改**：口径/阈值依据查 `docs/DECISIONS.md`（编号现算）；当前状态与风险在 `docs/HANDOFF.md`，待办只在 `docs/BACKLOG.md`（每批结束回填）。

## 按任务查表（不要全量预读）

| 任务 | 先看 |
|---|---|
| 接手/当前风险 | `docs/HANDOFF.md` §0 最新节 + §5 红线 |
| 数据能不能信 | `docs/DATA-MAP.md`、`npm run preflight`；结论须现场重跑 |
| 待办/决定不做 | `docs/BACKLOG.md` |
| 为什么这么定口径 | `docs/DECISIONS.md` 对应 §（顶部索引） |
| 漏题/假题/归因争议 | `.route-eval/registry-qseg.json` 选路线；结构异常先查流水线 |
| 工程纪律教训 | `tasks/lessons.md` L1–L9 |

> 2026-12-10 消融实测（9 次重复，A 全量/B 红线子集/C 极简同分）后根指令已按此表修剪：
> 能进测试的规则已进测试（见上表），本文件只保留判断类条目。证据 `tmp/ablation/`（预注册协议+探针结果）。
