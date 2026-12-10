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

| 规则 | 机械门（先看测试头注释再改门） |
|---|---|
| 展示层不得 import 引擎 `src/`，只消费快照 JSON | `decoupling` |
| 纸面重建 `renderPaper` 全仓仅 `stages/reconstruct.js` 一处定义 | `paper-render-single-source` |
| `0` 永远不是题号（`[1-9]` 开头） | `zero-not-question-number` |
| OXR 只许 SoMark 正式版，禁免费档静默降级 | `oxr-paid-only`（`assertPaidChannel`） |
| 手写 `.d.ts` 不得与实现导出集合漂移 | `dts-drift` |
| 展示层类型纪律（纯逻辑纳管；DOM 不进主 tsconfig、不得假 `@ts-check`） | `display-tscheck-coverage` |
| 题数/配对报表不漂移 | `check` 内 `audit:*` / `bank:all` 登记表（未登记必红） |

改任何机械门前，先读对应测试文件头与被测实现旁引用；测试名和失败断言就是当前门定义。完整历史背景查 `docs/HANDOFF.md` §5 与 `tasks/lessons.md`。

## 仍靠判断（没有测试能替你做决定）

1. **不静默失败、不丢内容**：丢弃/搬迁/改写前回原卷页图核对（`data/out/<doc>/pages/`）；拿不准标 `needs_review`。先问「这是噪声还是没认出来」。
2. **归因先验**：题号跳号/缺项/串行等结构性异常先怀疑流水线，不先归因原书（`docs/ATTRIBUTION.md`、`tasks/lessons.md` L6）。
3. **粒度由用户定**：什么算一道题（小问不单切）以用户口径为准，不自作主张（L8）。
4. **验收看屏幕不看 DOM**：在默认滚动位置截图，不 `scrollIntoView` 后再截；提示放图之前（HANDOFF 红线 10）。
5. **判遮挡用墨迹口径**：DOM 矩形高 ≈1.4em 是字体盒，先收到 `font-size` 再判（不可单测，只能靠审板）。
6. **接口口径查存档不凭记忆**：OXR/SoMark 参数与响应以 `docs/refs/somark/` 为准。
7. **历史决策只增不改**：口径/阈值依据查 `docs/DECISIONS.md`（编号现算）；当前状态与风险在 `docs/HANDOFF.md`，待办只在 `docs/BACKLOG.md`（每批结束回填）。

## 设计契约（用户定，违反即返工）

- **常用页只留「其他」收纳低频功能**（2026-12-10）：对比页（`stages/`）工具栏有「其他 ▾」按钮，展开审计选书等低频项；用户不记网址、不平铺主栏。将来自定义设置一律先挂「其他」菜单（`#other-menu`）。机械门：`tests/other-menu-entry.test.ts`。
- **报问题先给页码+题号清单**（2026-12-10）：第一行「册名 · 页码 · 题号」，再讲抽象分类（见当日记忆与 `docs/issues/B-88-audit-inventory-2026-12-10.md`）。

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
