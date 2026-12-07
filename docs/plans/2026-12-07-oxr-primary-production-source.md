# OXR 早期生产源成套迁移 Implementation Plan（v2）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `c22559b + bf72177` 的早期 OXR 生产与排版闭包版本化打包进 main，使 OXR 成为默认主力源，同时保留 main 当前 MinerU 链路为显式替换源。

**Architecture:** 新增 `profiles/oxr-early-v1/` 冻结早期 OXR 转换、引擎、导出和渲染行为；main `daily` 只负责源路由，`stages/reconstruct.js` 的唯一公共入口 `renderPaper` 按 snapshot profile 分派。MinerU 当前代码路径不变。

**Tech Stack:** TypeScript ESM、Node 内置 API、tsx、node:test、现有 OXR/MinerU 客户端与 poppler；零新增运行时依赖。

**Spec:** [OXR 早期生产源成套迁移设计 v2](../specs/2026-12-07-oxr-primary-production-source-design.md)

## Global Constraints

- 行为基准固定为 `c22559b`；唯一叠加修复为 `bf72177`。
- 不迁移 NoMinerU 后期 M1–M7、V3 表格/行框、巨带裁图、标题守卫、块索引重建等能力。
- OXR profile 内不允许顺手重构或引入 main 后续规则。
- `renderPaper` 是唯一公共渲染入口；`final/` 与 `stages/` 不得各写一套。
- MinerU 当前 `real-pipeline.ts`、`src/mineru/*`、当前引擎和渲染路径保持可用。
- 新 PDF 最终默认 OXR；`--parser mineru` 显式替换；OXR 失败不自动 fallback。
- 旧快照无 profile 时按当前 MinerU 渲染，不猜测来源。
- 不批量重解析现有书籍；真实探针仅限两本书、最多 6 次上游请求、隔离目录。
- 不授权部署、删除或覆盖用户运行时数据。

## Review Focus

1. **早期 `()` 作答空位**：profile 必须保留 `c22559b` 的 10 处作答空位，不能被 main 噪声规则删除。由 T08 黄金对照锁定。
2. **非 596pt 纸宽**：只叠加 `bf72177`，默认 596 行为不变，指定纸宽时坐标按比例缩放。由 T03/T08 锁定。
3. **MinerU 回归**：路由与渲染分派不得改变 MinerU 当前题数、题号、快照和页面。由 T09 锁定。
4. **旧快照兼容**：无 `profile` 字段的旧产物必须走当前渲染，不报错、不误判。由 T06/T09 锁定。
5. **唯一渲染入口**：profile 渲染策略只能由 `renderPaper` 内部分派，`final/` 与 `stages/` 仍共用同一入口。由 T06/T10 锁定。

---

## 文件结构

| 路径 | 责任 | 任务 |
|---|---|---|
| `profiles/oxr-early-v1/src/` | 冻结早期引擎闭包 | T02/T04 |
| `profiles/oxr-early-v1/scripts/` | 冻结早期 OXR 转换、daily、export-stages | T02/T03/T05 |
| `profiles/oxr-early-v1/render/` | 冻结早期排版策略与依赖闭包 | T02/T06 |
| `scripts/daily.ts` | 唯一生产入口，按 parser 路由到 profile 或 MinerU | T07/T12 |
| `scripts/batch.ts` | 透传 parser/profile 选择 | T07/T12 |
| `stages/reconstruct.js` | 唯一 `renderPaper` 公共入口，按 profile 分派 | T06 |
| `scripts/export-stages.ts` / `src/types.ts` / meta | 增加 profile 元数据，旧产物兼容 | T05/T07 |
| `tests/profiles/oxr-early-v1/` | 黄金对照、坐标、渲染与兼容测试 | T03–T10 |
| `docs/DECISIONS.md` / `HANDOFF.md` / `BACKLOG.md` | 记录基准、验收与合回 | T13 |

## Task 01：建立 v2 干净基线与旧分支隔离

**Files:**
- Create: 新任务工作树（路径实施时确定）
- Modify: 无

**Interfaces:**
- Consumes: `main@9e55aa6` 或规划文档提交后的 main HEAD
- Produces: `feat/oxr-early-primary` 任务分支、干净基线、旧分支隔离记录

- [ ] **Step 1: 核对 main 与源基准**
  运行 `git rev-parse main c22559b bf72177 feature/tool-no-mineru`，记录提交。
- [ ] **Step 2: 标记旧任务分支不参与**
  旧 `feat/oxr-primary-production` 的 `f2c27ce`/`5fc31b9` 仅作调查记录，不合入 v2。
- [ ] **Step 3: 创建新工作树**
  从规划提交后的 main HEAD 创建 `feat/oxr-early-primary`，不切换主工作区。
- [ ] **Step 4: 克隆运行资产**
  `cp -Rc data`，`books/` 与 `node_modules` 只读共享；不得软链 data。
- [ ] **Step 5: 记录基线门禁**
  运行 `npm install`、`npm run preflight`、`npm run check`，记录 B-88 两处既存红。

**完成定义:** v2 在干净独立工作树开始，旧迁移分支不污染基线。

## Task 02：搭建版本化 profile 包骨架

**Files:**
- Create: `profiles/oxr-early-v1/src/`
- Create: `profiles/oxr-early-v1/scripts/`
- Create: `profiles/oxr-early-v1/render/`
- Create: `tests/profiles/oxr-early-v1/`
- Modify: `tsconfig.json`（如需要纳管 profile TS）

**Interfaces:**
- Produces: 包内模块边界与测试目录；不包含行为实现

- [ ] **Step 1: 写结构测试**
  断言 profile 目录、入口文件和禁止文件存在；例如不得含 `table-v3-full`、`v3-line-boxes`、`feedback`。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/package-boundary.test.ts`。
- [ ] **Step 3: 创建最小骨架**
  只建目录和入口占位，不复制行为代码。
- [ ] **Step 4: 运行测试确认 GREEN**
  同命令通过；`npm run typecheck` 通过。

**完成定义:** profile 包边界可验证，后续拷贝不会误带 NoMinerU 后期能力。

## Task 03：移植早期 OXR 转换与纸宽修复

**Files:**
- Create: `profiles/oxr-early-v1/scripts/oxr-adapter.ts`
- Create: `profiles/oxr-early-v1/scripts/oxr-client.ts`
- Create: `profiles/oxr-early-v1/scripts/oxr-convert.ts`
- Create: `tests/profiles/oxr-early-v1/oxr-convert.test.ts`
- Source: `git show c22559b:<file>`；叠加 `git show bf72177` 的 `pageWidthPt` hunk

**Interfaces:**
- Produces: 包内 `convertOxrResponse(raw, opts)`、`parsePdfWithOxr(pdf, opts)`，`ConvertOptions.pageWidthPt?: number`
- Consumes: 包内早期 `font-metrics.js`

- [ ] **Step 1: 写黄金测试**
  覆盖图片哈希落盘、字号联立解、公式原子折行、免费/正式 schema、默认 596、指定纸宽。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/oxr-convert.test.ts`。
- [ ] **Step 3: 复制早期三文件并调整 import**
  从 `c22559b` 原样复制，只改包内相对路径。
- [ ] **Step 4: 应用 bf72177**
  只加 `pageWidthPt` 参数与缩放，不引入 `17a1720` 等后续清洗。
- [ ] **Step 5: 运行测试确认 GREEN**
  同命令通过；`npm run typecheck` 通过。
- [ ] **Step 6: 本地提交**
  仅提交 profile 转换器与测试。

**完成定义:** 早期转换行为可复现，非 596 纸宽可用，后续清洗未混入。

## Task 04：移植早期引擎闭包

**Files:**
- Create: `profiles/oxr-early-v1/src/{index,normalize,layout,patterns,rule-engine,strategy,types,validation,corrections,formula}.ts`
- Create: `tests/profiles/oxr-early-v1/engine-golden.test.ts`
- Source: `git show c22559b:src/<file>`

**Interfaces:**
- Produces: 包内 `segmentFromLayout(layoutRaw, docId)` 与 `segmentFromContentList`
- Consumes: 包内 normalize/layout/patterns/rule-engine/validation

- [ ] **Step 1: 写黄金测试**
  用《2相互作用》早期 layout 断言 83 题、10 处 `()` 保留、题号/选项/blockIndexes 与 `c22559b` 一致。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/engine-golden.test.ts`。
- [ ] **Step 3: 复制早期 src 闭包**
  从 `c22559b` 原样复制，调整包内 import；不得复制 main 后续 `isPageNoiseLine` 等规则。
- [ ] **Step 4: 运行测试确认 GREEN**
  同命令通过；`npm run typecheck` 通过。
- [ ] **Step 5: 本地提交**
  仅提交早期引擎 profile 与黄金测试。

**完成定义:** 早期 OXR 切题行为冻结，作答空位不再丢失。

## Task 05：移植早期导出器并增加 profile 元数据

**Files:**
- Create: `profiles/oxr-early-v1/scripts/export-stages.ts`
- Create: `tests/profiles/oxr-early-v1/export-golden.test.ts`
- Modify: `profiles/oxr-early-v1/src/types.ts`（仅元数据）
- Source: `git show c22559b:scripts/export-stages.ts`

**Interfaces:**
- Consumes: 包内 `segmentFromLayout` / `normalizeLayout`
- Produces: `stages.json`、`questions.json`、`meta.json`，其中 `profile = "oxr-early-v1"`

- [ ] **Step 1: 写导出黄金测试**
  断言 15 页、1054 块、83 题、inkCoverage、图片名、`()` 与早期一致；只允许 docId/时间/profile 不同。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/export-golden.test.ts`。
- [ ] **Step 3: 复制早期 export-stages**
  调整 import 到 profile 包；保留早期 OCR 注入、墨迹、裁图逻辑。
- [ ] **Step 4: 增加 profile 元数据**
  写 `stages.json.profile` 与 `meta.profile`；旧产物读取兼容放在 T07。
- [ ] **Step 5: 运行测试确认 GREEN**
  同命令通过；`npm run typecheck` 通过。
- [ ] **Step 6: 本地提交**
  仅提交 profile 导出器与测试。

**完成定义:** profile 产物与早期黄金一致，并带明确 profile 标识。

## Task 06：早期排版策略与唯一 renderPaper 分派

**Files:**
- Create: `profiles/oxr-early-v1/render/{reconstruct,font-metrics,latex-display,uncovered-layout,block-dedup,tag-layout}.js`
- Create: `tests/profiles/oxr-early-v1/render-dispatch.test.ts`
- Modify: `stages/reconstruct.js`
- Source: `git show c22559b:stages/<file>`

**Interfaces:**
- Produces: 包内 `renderOxrEarlyPaper(page, opts)`
- Modifies: `stages/reconstruct.js` 的 `renderPaper(page, opts)` 按 `page.profile` 分派
- Invariant: `final/` 与 `stages/` 仍只调用 `renderPaper`

- [ ] **Step 1: 写分派测试**
  断言 `profile="oxr-early-v1"` 走早期策略；无 profile/`mineru-current` 走当前策略；`final/`/`stages/` 无第二入口。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/render-dispatch.test.ts`。
- [ ] **Step 3: 复制早期渲染闭包**
  从 `c22559b` 复制到 profile render，调整相对 import；不引入 main 后续绕排/四列/表格网格。
- [ ] **Step 4: 接入唯一公共入口**
  `renderPaper` 内按 profile 分派；当前 MinerU 分支保持原样。
- [ ] **Step 5: 运行测试确认 GREEN**
  同命令通过；`npm run typecheck:viewer` 通过。
- [ ] **Step 6: 本地提交**
  仅提交早期渲染策略、分派与测试。

**完成定义:** 早期排版可复现，公共渲染入口唯一，MinerU 渲染不变。

## Task 07：daily/batch 路由与旧产物兼容

**Files:**
- Create: `profiles/oxr-early-v1/scripts/daily.ts`
- Modify: `scripts/daily.ts`、`scripts/batch.ts`
- Modify: `scripts/view-server.ts`（meta/profile 展示，如需要）
- Create: `tests/profiles/oxr-early-v1/routing.test.ts`
- Source: `git show c22559b:scripts/daily.ts`

**Interfaces:**
- Produces: `resolveProductionProfile(parser)` → `"oxr-early-v1" | "mineru-current"`
- Consumes: T03/T05/T06 profile 入口
- Metadata: 旧快照无 profile → `mineru-current`

- [ ] **Step 1: 写路由测试**
  覆盖 `--parser oxr`、`--parser mineru`、非法值、batch 透传、旧快照默认当前渲染。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/routing.test.ts`。
- [ ] **Step 3: 复制早期 daily 到 profile**
  保留早期 OXR 行为，只增加 profile 元数据。
- [ ] **Step 4: 接入主 daily/batch**
  默认源此阶段仍 MinerU；显式 OXR 走 profile。
- [ ] **Step 5: 运行测试确认 GREEN**
  同命令 + `tests/batch.test.ts` + `npm run typecheck`。
- [ ] **Step 6: 本地提交**
  仅提交路由、兼容与测试。

**完成定义:** 两条源显式可选，旧产物不受影响，默认尚未切换。

## Task 08：早期黄金对照回归

**Files:**
- Create: `tests/profiles/oxr-early-v1/golden-equivalence.test.ts`
- Create: `tests/profiles/oxr-early-v1/fixtures/`（只放最小黄金摘要，不复制大产物）

**Interfaces:**
- Consumes: T03–T07 profile 全链
- Produces: 可重复的早期等价门禁

- [ ] **Step 1: 写等价测试**
  对《2相互作用》缓存响应/layout 跑 profile，与 `c22559b` 黄金摘要逐项比较。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/golden-equivalence.test.ts`。
- [ ] **Step 3: 修复 profile 缺口**
  只修与黄金不一致处，不新增功能。
- [ ] **Step 4: 运行测试确认 GREEN**
  同命令通过。
- [ ] **Step 5: 反向验证**
  临时改坏一处 `()` 过滤或 bbox，测试必须变红；恢复后再绿。
- [ ] **Step 6: 本地提交**
  提交黄金门禁与必要修正。

**完成定义:** 早期行为有可执行黄金尺子，后续改动不能悄悄漂移。

## Task 09：MinerU 当前链路回归

**Files:**
- Create: `tests/profiles/oxr-early-v1/mineru-regression.test.ts`
- Modify: 必要的兼容测试

**Interfaces:**
- Consumes: main 当前 MinerU 路径
- Produces: MinerU 不变的合同证据

- [ ] **Step 1: 写回归测试**
  用现有 MinerU baseline layout 跑当前路径，断言题数、题号、选项、profile=`mineru-current`、渲染分派。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/mineru-regression.test.ts`。
- [ ] **Step 3: 修复路由/元数据回归**
  不改 MinerU 生产逻辑。
- [ ] **Step 4: 运行测试确认 GREEN**
  同命令 + `npm test` + 渲染/题号/配对门禁。
- [ ] **Step 5: 本地提交**
  提交回归测试与必要修正。

**完成定义:** MinerU 当前生产与排版不受 profile 影响。

## Task 10：离线 A/B 与逐页视觉对照

**Files:**
- Create: `docs/evidence/<timestamp>-oxr-early-profile-ab.md`
- Create: `tmp/oxr-early-profile/shots-{early,profile,mineru}/`

**Interfaces:**
- Consumes: T08/T09 黄金与回归结果
- Produces: 早期、profile、MinerU 三组页面证据

- [ ] **Step 1: 生成三组快照**
  同一输入范围分别跑 `c22559b` 参考、OXR profile、MinerU 当前；不调用真实 API。
- [ ] **Step 2: 逐页截图**
  用 `scripts/oxr-shots.mjs` 或等价 CDP 脚本截全册。
- [ ] **Step 3: 页面审板**
  逐项核对内容齐全、`()`、公式、图片、双栏、字号、裁切、表格呈现。
- [ ] **Step 4: 记录差异**
  只允许 profile 元数据与文档 ID 差异；任何内容/排版差异回 Task 08 或 T06 修复。
- [ ] **Step 5: 本地提交**
  提交证据文档，不提交 tmp 截图。

**完成定义:** 离线证明 profile 复现早期，MinerU 无回归。

## Task 11：真实 PDF 最小探针（提前已授权）

**Files:**
- Create: `docs/evidence/<timestamp>-oxr-early-real-probe.md`
- Create: `data/out/<isolated-docId>-oxr-early-probe/`
- Create: `data/out/<isolated-docId>-mineru-probe/`

**Interfaces:**
- Consumes: T10 离线验收
- Produces: 两本书 × 两源的真实端到端证据

- [ ] **Step 1: 核对授权边界**
  仅《23必刷题 2相互作用》《第二章相互作用-答案与解析》；最多 6 次上游请求。
- [ ] **Step 2: 跑 OXR profile**
  显式 `--parser oxr`，独立 docId；记录 API 分片数、题数、题号、选项、血缘。
- [ ] **Step 3: 跑 MinerU 替换源**
  同范围显式 `--parser mineru`，独立 docId。
- [ ] **Step 4: 页面验收**
  对照原卷检查内容齐全、公式、图片、标题/答案区、排版。
- [ ] **Step 5: 记录结论**
  失败则暂停 T12，不发布默认源。

**完成定义:** 真实两条源均通过合同与页面验收。

## Task 12：独立提交切换默认源为 OXR

**Files:**
- Modify: `scripts/production-source.ts` 或等价路由常量
- Modify: `scripts/daily.ts`、`scripts/batch.ts`
- Modify: `tests/profiles/oxr-early-v1/routing.test.ts`
- Modify: `README.md`、`docs/HANDOFF.md`

**Interfaces:**
- Produces: 无 `--parser` 的新 PDF 走 `oxr-early-v1`；`--parser mineru` 仍走当前链

- [ ] **Step 1: 更新失败测试**
  断言默认 OXR、显式 MinerU、非法值、旧 layout 跳过解析。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/profiles/oxr-early-v1/routing.test.ts`。
- [ ] **Step 3: 只改默认源**
  不改 profile 实现，不引入自动 fallback。
- [ ] **Step 4: 运行测试确认 GREEN**
  路由、黄金、MinerU 回归、batch 全部通过。
- [ ] **Step 5: 本地提交**
  单独提交 `feat(production): 默认生产源切换为早期 OXR profile`。

**完成定义:** 默认源切换可独立回滚，MinerU 显式替换仍可用。

## Task 13：决策、台账、交接与合回推送

**Files:**
- Modify: `docs/DECISIONS.md`（追加新 §）
- Modify: `docs/BACKLOG.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/dev/bgx/INDEX.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: T01–T12 实际提交与证据
- Produces: 可接手记录、合回检查表、推送结果

- [ ] **Step 1: 汇总实际结果**
  列提交号、测试、黄金对照、真实探针、未完成项。
- [ ] **Step 2: 追加决策**
  记录早期基准、profile 版本化、唯一 renderPaper、MinerU 保留、失败策略。
- [ ] **Step 3: 更新台账与交接**
  B-89 状态改为实际进度；B-88 既存红如实保留。
- [ ] **Step 4: 链接与格式校验**
  检查相对链接、节号、命令与实现一致。
- [ ] **Step 5: 合回 main**
  按提前授权本地合并任务分支到 main；保护主工作区剩余本地目录。
- [ ] **Step 6: 推送远端**
  按提前授权 `git push origin main`；不部署。

**完成定义:** main 与远端包含早期 OXR 默认 profile，MinerU 替换源可用，交接完整。

## 执行顺序与暂停条件

```text
T01 → T02 → T03 → T04 → T05 → T06 → T07 → T08 → T09 → T10 → T11 → T12 → T13
```

- T03–T06 可在文件独占时并行，但 profile 包入口、`renderPaper` 与最终集成由单一负责人顺序收口。
- 任一黄金/回归测试失败先修当前 Task，不带病进入下一项。
- T11 失败或未覆盖时，T12 不得执行，不得宣称默认源生产可用。
- 本计划不授权部署、超量解析、删除或覆盖用户运行时数据。
