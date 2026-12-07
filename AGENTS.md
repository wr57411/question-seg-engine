# AGENTS.md — 给所有编程 Agent 的入口

本仓库是 **question-seg-engine**：MinerU 解析结果的后处理层（试卷 → 结构化题目 JSON），
TypeScript ESM + node:test，零运行时依赖。

## 必读顺序（按序读，不要跳）

1. `docs/HANDOFF.md` —— 当前状态、未闭合风险、红线、前 30 分钟指引。**这是主入口。**
2. `README.md` —— 架构总览与核心机制。
3. `tasks/lessons.md` —— 工程纪律 **L1–L9**（各有真实事故佐证）。**L4** 是「产物目录/测试副本」
   红线的依据，**L6** 是归因先验（结构性异常先怀疑流水线），**L7** 是「产物不是事实」，
   **L8** 是粒度口径（什么算一道题由用户定，别自作主张切开大题），
   **L9** 是交接正文必须落在本文件第 1 条的 HANDOFF，而非技能产物目录。
   - `docs/ATTRIBUTION.md` —— **错误归因基线**：出版物会犯/不会犯什么错、排查顺序。
     记住一条：**结构性异常（题号跳号/缺项/串行）一律先怀疑流水线，不先归因给原书。**
4. `docs/BACKLOG.md` —— **待办台账**：什么没做、什么完成了、什么决定不做（含原因）。
   **每次开工前读、每批工作结束时更新**，否则时间久了会把"决定不做"误当成"还没做"。
5. `docs/ROADMAP.md` —— **主线 / 支线 / 将来的方向**（含"明确不做什么"及原因）。
   想快速知道"这个项目走到哪、还有哪些支线、下一步往哪走"就只看它。
6. 需要口径/阈值依据时再查 `docs/DECISIONS.md` 对应章节（顶部有索引，**编号现算，不写死**）。
   - **上游 OXR / SoMark 的接口口径**（参数语义、响应字段、图片坐标粒度、额度与图片有效期）
     查 `docs/refs/somark/`（官方文档存档 + OpenAPI 规范 + 已踩过的坑速查）。
     **接口行为不凭记忆或搜索结果推断，以存档为准。**
7. `.route-eval/registry-qseg.json` —— **决策路线表**：遇到「漏题 / 假题 / 补丁落地 / 归因争议 /
   口径未定 / 换解析源 / 排查切错」这几类任务时，先看这里「上次走哪条、代价多少、需人工几次」，
   再决定路线。台账 `.route-eval/ledger.jsonl` 记录每次路由的预测与实际（含人类出手次数），
   **只追加不修改**。

## 不可违反的红线（完整版见 HANDOFF.md §5）

- **不静默失败、不丢内容**：丢弃/搬迁/改写任何内容前，先回原卷页图核对；拿不准就标 `needs_review`。
- **检测不改写**：统计工具不改数据；数据清洗须显式独立决策。
- **解耦**：`viewer/`、`stages/`、`final/` 只消费快照 JSON，不 import 引擎 `src/`。
- **纸面重建只此一处实现**：`stages/reconstruct.js` 的 `renderPaper` —— 成品页（`final/`）
  与 stages 的「成品/对比」共用它。「成品跟对比那个一样」是**结构保证**，不是两处各写一遍。
- **判据与实现不同源**；覆盖率的分母必须来自被检验对象之外的独立来源（原卷/OCR）。
- **`0` 永远不是题号**；启发式「搬迁/丢弃」规则判据取最严（AND）+ 同页守卫 + 可核对记录。
- **展示层是浏览器直接加载的 `.js`（无构建步骤）**：新增**纯逻辑**模块一律文件头 `// @ts-check`
  + JSDoc 自带类型，**不要再手写 `.d.ts`**（`.d.ts` 会遮蔽实现、tsc 从不校验一致性，已实测说谎过）。
  仍以手写 `.d.ts` 存在的模块由 `tests/dts-drift.test.ts` 锁名字集合（见 DECISIONS §31）。
- **DOM 类展示层文件反过来不要写 `// @ts-check`**：主 tsconfig 的 lib 没有 DOM，被 TS 测试 import 就假红；
  它们的类型由 `tsconfig.viewer.json`（`checkJs` + DOM lib）校验（见 DECISIONS §95）。
- **OXR 解析一律走 SoMark 正式版**：禁止免费档（`free-oxr.somark.cn`）。缺 `OXR_BASE_URL`/`OXR_API_KEY`
  时 `assertPaidChannel()` 必须响亮失败，**不许静默降级**（`DECISIONS §127`，2026-12-07 用户定案）。
- **判遮挡用墨迹口径**：DOM 矩形高 ≈1.4em 是字体盒不是墨迹，先收到 `font-size` 再判（见 HANDOFF §5-9）。

## 动手前的硬性条件

```bash
npm install && npm run check   # 必须全绿；不绿先修门，勿带病开发
npm run preflight              # 产物新鲜度自检：data/out 里哪些快照已过期
```

> **2026-11-06 起这条由 Hook 强制**：改了 `scripts/` 或 `src/` 之后若没跑过全绿 `check`，
> 收尾会被 Stop hook 拦住（`exit 2`）。凭证是 `tmp/.check-stamp`，由 `check` 末尾的
> `scripts/check-stamp.mjs` 在全绿时写入 —— 所以**不要手改或删除这个文件**来绕过，
> 那只是把「有没有验证」这个问题藏起来。查配对为什么失败请用 `npm run diag:match`，
> 不要自己写临时脚本重算几何判据（见 `docs/BACKLOG.md` B-35）。

> **`data/` 下的一切都是快照，不是事实**（`tasks/lessons.md` **L7**）。
> 要说「代码现在的行为」必须用 `src/` 重跑；引用产物数字必须写明来源。
> 数据血缘见 **[docs/DATA-MAP.md](docs/DATA-MAP.md)**，开工套路见技能 `qseg-context`。

- 声称「完成」的条件：`npm run check` 全绿 +（显示层改动）全量逐页截图审板过。
  「后台数字达标」≠「页面上看得见」≠「没被 overflow:hidden 裁掉」。
- 产物目录：`data/` 为运行时产物、git 忽略；`docs/` 是文档家；历史决策只增不改写
  （新决策追加新 §，不删旧记录）。
