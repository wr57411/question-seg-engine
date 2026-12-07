# OXR 主力生产源迁移 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `feature/tool-no-mineru` 的 OXR 生产能力选择性地迁移到 main，使 OXR 成为新 PDF 默认生产源，同时保留 MinerU 为显式替换源。

**Architecture:** 以 main 当前 `daily → parser → layout → export-stages → 引擎 → 快照/展示` 为主干，按能力族移植 NoMinerU 分支的生产代码与测试；不整分支合并，不迁移无关功能。默认源切换独立成提交，放在离线 A/B 与最小探针通过之后。

**Tech Stack:** TypeScript ESM、Node 内置 API、tsx、node:test、现有 OXR/MinerU 客户端与 poppler 工具链；零新增运行时依赖。

**Spec:** [OXR 主力生产源迁移设计](../specs/2026-12-07-oxr-primary-production-source-design.md)

## Global Constraints

- 迁移源固定为本地 `feature/tool-no-mineru@36d8c33`；实施前只读核对 tip 未变化。
- 不整分支合并，不迁移反馈、6 维解析册、图谱、图压字审计、V3 真实行框替换等无关能力。
- 新 PDF 最终默认 OXR；`--parser mineru` 必须完整可用；OXR 失败不自动 fallback。
- 已有 `layout.json` 且未 `--force-parse` 时仍跳过解析；旧产物来源不明标 `prebuilt`，不得猜测。
- `questions.json` / `stages.json` 现有合同保持兼容；`blockIndexes` 全局序号语义不得改变。
- 不重刷现有 `data/out`，不批量调用真实解析 API；真实 PDF 探针需另行授权。
- 不提交、不推送、不合并回 main，除非用户另行明确授权；本计划执行默认在独立任务工作树进行。
- 任何显示层改动必须回原卷页图并做全量逐页截图审板；不得以测试全绿替代视觉验收。

## Review Focus

1. **旧 layout 无来源记录**：不得被默认 OXR 切换误标为 OXR，也不得触发重解析。由 T02/T04/T13 测试锁定。
2. **OXR 失败与 batch 部分成功**：不得静默切 MinerU 或假装成功；账本与退出码必须诚实。由 T02/T13/T15 测试锁定。
3. **MinerU 显式替换路径**：`export-stages` 合同变更后仍能产出同结构快照。由 T05/T13 测试锁定。
4. **main 已有展示层 WIP 与分支渲染改动重叠**：不得重复实现或覆盖用户已验收的绕排/选项列逻辑。由 T12 的 include/exclude 清单与回归测试锁定。
5. **血缘与 blockIndexes**：来源字段必须可追溯，题号/块索引不得因移植发生静默错位。由 T04/T10/T13 测试锁定。

---

## 文件结构

| 文件 | 责任 | 任务 |
|---|---|---|
| `scripts/production-source.ts`（新建） | 解析 `--parser` / `--reuse-oxr`，返回唯一生产源选择，不调用 API | T02 |
| `scripts/daily.ts` | 消费生产源选择；最终默认 OXR；保留 MinerU 分支 | T02/T14 |
| `scripts/batch.ts` | 透传生产源；失败隔离与账本语义 | T02/T14 |
| `scripts/oxr-convert.ts` | OXR 响应转换与清洗 | T03 |
| `scripts/doc-lineage.ts`（新建） | 从 layout/meta 判定 OXR/MinerU/mixed/prebuilt 血缘 | T04 |
| `scripts/lib/block-indexes-rebuild.ts`（新建） | 按文本反查重建题目块索引，输出可审计计划 | T04 |
| `scripts/export-stages.ts` | 显式 layout 输入、血缘、裁图、表格、标题守卫、块索引接线 | T05–T09 |
| `scripts/band-mask.ts`（新建） | 页缘竖条检测与遮罩 | T06 |
| `scripts/table-v3-full.ts`（新建） | 整册 V3 表格构建 | T08 |
| `scripts/table-guard.ts`（新建） | 表格残字/无框线判定 | T08 |
| `scripts/r5-align.ts`（新建） | 表格行对齐检查 | T08 |
| `scripts/oxr-title-guard.ts`（新建） | OXR 标题缺口检测与补识 | T09 |
| `src/normalize.ts` / `src/types.ts` | 跨页泄漏与块类型合同 | T10 |
| `src/patterns.ts` / `src/rule-engine.ts` | 无题号块、萃取区、公式/封面/目录守卫 | T11 |
| `stages/reconstruct.js` / `stages/stages.js` | 消费新增裁图/表格/血缘字段，保留 main 现有渲染能力 | T12 |
| `docs/DECISIONS.md` / `docs/HANDOFF.md` / `docs/BACKLOG.md` | 记录最终决策、验收与未完成项 | T16 |

## Task 01：建立隔离迁移基线与源核对

**Files:**
- Create: 独立任务工作树（路径实施时确定，不覆盖现有 worktree）
- Modify: 无

**Interfaces:**
- Consumes: 规划文档提交后的 `main` 当前 HEAD、`feature/tool-no-mineru@36d8c33`
- Produces: 干净任务分支、基线提交号、源 tip 核对记录

- [ ] **Step 1: 核对源与目标**
  运行 `git rev-parse main feature/tool-no-mineru`、`git status --short`、`git worktree list`，确认 main 无待提交源码改动，分支 tip 仍为 `36d8c33`。
- [ ] **Step 2: 创建任务工作树**
  从规划文档提交后的 `main` 当前 HEAD 创建任务分支与独立工作树；不要切换或改写当前主工作区。
- [ ] **Step 3: 准备运行资产**
  按项目 L4 规则用 `cp -Rc` 克隆 `data/`，`books/` 只读共享；不得软链 data。
- [ ] **Step 4: 记录基线门禁**
  运行 `npm install`、`npm run preflight`、`npm run check`，记录 B-88 两处既存红作为迁移对照。
- [ ] **Step 5: 本地恢复点**
  获用户授权后提交任务工作树的基线记录；不 push。

**完成定义:** 任务工作树可运行，源/目标提交明确，既有 WIP 未混入。

## Task 02：生产源选择合同（暂不切默认）

**Files:**
- Create: `scripts/production-source.ts`
- Create: `tests/production-source.test.ts`
- Modify: `scripts/daily.ts`、`scripts/batch.ts`（只接入显式源解析，默认值仍为 MinerU）

**Interfaces:**
- Produces:
  - `export type ProductionSource = "oxr" | "mineru"`
  - `export interface ProductionSourceOptions { parser?: string; reuseOxr?: boolean; defaultSource?: ProductionSource }`
  - `export type ProductionSourceResolution = { ok: true; source: ProductionSource; reuseOxr: boolean } | { ok: false; error: string }`
  - `export function resolveProductionSource(opts: ProductionSourceOptions): ProductionSourceResolution`
  - `export const DEFAULT_PRODUCTION_SOURCE: ProductionSource = "mineru"`（T14 改为 `"oxr"`）

- [ ] **Step 1: 写失败测试**
  覆盖：默认仍 MinerU；显式 oxr/mineru；非法 parser；`--reuse-oxr` 只适用于 OXR；reuse 缺缓存由 daily 层明确报错；解析函数不调用 API。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/production-source.test.ts`，预期模块/函数不存在。
- [ ] **Step 3: 实现最小解析器**
  只做参数归一化与错误返回，不改变 daily 默认行为。
- [ ] **Step 4: 接入 daily/batch 显式源**
  保留现有 MinerU 默认；batch 继续透传 `--parser`。
- [ ] **Step 5: 运行测试确认 GREEN**
  `node --import tsx --test tests/production-source.test.ts tests/batch.test.ts`。
- [ ] **Step 6: 本地提交**
  提交范围仅 T02 文件。

**完成定义:** 源选择合同可单测，生产行为仍与迁移前一致。

## Task 03：移植 OXR 转换清洗

**Files:**
- Modify: `scripts/oxr-convert.ts`
- Create: `tests/oxr-text-cleanup.test.ts`
- Reference commits: `17a1720`、`4c7535f`（只取 oxr-convert 清洗相关 hunk）

**Interfaces:**
- Consumes: `convertOxrResponse(resp, options)` 现有合同
- Produces: 清洗后的 OXR 文本/LaTeX，不改变 layout 同构合同

- [ ] **Step 1: 从分支提取测试到 main**
  只移植 `tests/oxr-text-cleanup.test.ts`，不移植 V3 行框用例。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/oxr-text-cleanup.test.ts`。
- [ ] **Step 3: 移植清洗 hunk**
  处理 `\smiles` 伪包装与 `\_` 空白噪声；排除 `2f18337`/`d80d7d2` 的 V3 lineBoxes 接线。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/oxr-text-cleanup.test.ts tests/oxr-dedupe.test.ts`。
- [ ] **Step 5: 本地提交**
  仅提交转换器与测试。

**完成定义:** OXR 清洗行为与分支一致，V3 行框能力未带入。

## Task 04：血缘与 blockIndexes 重建

**Files:**
- Create: `scripts/doc-lineage.ts`
- Create: `scripts/lib/block-indexes-rebuild.ts`
- Create: `tests/doc-lineage.test.ts`
- Create: `tests/block-indexes-rebuild.test.ts`
- Modify: `scripts/export-stages.ts`、`src/types.ts`、`scripts/view-server.ts`（只接血缘读取/展示）
- Reference commits: `588c54e`、`c4ea984`

**Interfaces:**
- Produces:
  - `classifyDoc(name: string, backend: string | undefined): DocLineage`
  - `planBlockIndexRebuilds(...)` 的分支现有签名与 `RebuildPlan` / `RebuildReport`
  - `stages.json` / `meta.json` 增加来源血缘字段，旧产物缺失时标 `prebuilt`

- [ ] **Step 1: 移植失败测试**
  `doc-lineage` 覆盖 OXR/MinerU/mixed/prebuilt；`block-indexes-rebuild` 覆盖 head miss、跨页、next-unknown。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/doc-lineage.test.ts tests/block-indexes-rebuild.test.ts`。
- [ ] **Step 3: 移植两个模块**
  按分支现有 API 移植，不引入分支的 UI 重构。
- [ ] **Step 4: 接入导出与元数据**
  只增加字段；旧 `meta.source` 优先，缺失时 `prebuilt`。
- [ ] **Step 5: 运行测试确认 GREEN**
  `node --import tsx --test tests/doc-lineage.test.ts tests/block-indexes-rebuild.test.ts tests/meta-consistency.test.ts`。
- [ ] **Step 6: 本地提交**
  提交血缘/块索引模块、测试与最小接线。

**完成定义:** 来源可追溯，块索引重建有报告且不改变全局序号语义。

## Task 05：显式 layout 输入合同与 MinerU 保护

**Files:**
- Modify: `scripts/export-stages.ts`
- Modify: `scripts/daily.ts`、`scripts/ocr-page-fill.ts`（调用方显式传 layout）
- Create: `tests/export-layout-required.test.ts`
- Create: `tests/no-mineru-copy.test.ts`
- Reference commit: `5918238`（适配，不照搬删除行为）

**Interfaces:**
- Consumes: `export-stages` 的显式 layout 路径参数
- Produces: OXR/MinerU 均走同一显式输入合同；旧两参缺省不再作为生产入口，但兼容包装由调用方保留

- [ ] **Step 1: 移植失败测试**
  缺 layout exit 2；MinerU 输入不被误复制/误标；OXR 输入保留原始响应血缘。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/export-layout-required.test.ts tests/no-mineru-copy.test.ts`。
- [ ] **Step 3: 适配 export-stages 参数**
  保留 main 现有 MinerU 调用路径，不采用分支的 smoke 回退。
- [ ] **Step 4: 更新调用方**
  daily/OCR 明确传 layout；错误信息指出缺失参数。
- [ ] **Step 5: 运行测试确认 GREEN**
  `node --import tsx --test tests/export-layout-required.test.ts tests/no-mineru-copy.test.ts tests/oxr-input.test.ts`。
- [ ] **Step 6: 本地提交**
  仅提交合同适配与测试。

**完成定义:** 两种源都能显式输入，缺输入不假绿，MinerU 路径未断。

## Task 06：巨带裁图与页缘竖条遮罩

**Files:**
- Create: `scripts/band-mask.ts`
- Create: `tests/band-mask.test.ts`
- Modify: `scripts/export-stages.ts`
- Reference commits: `89916fc`、`14a9678`、`dc01d6d`、`f619ac3`

**Interfaces:**
- Consumes: `detectEdgeFrameBars` / `maskFrameBars`
- Produces: `stages.json` 巨带裁图字段与页缘遮罩结果

- [ ] **Step 1: 移植失败测试**
  覆盖竖条检测、遮罩不吞正文、巨带裁图落盘与缺图降级。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/band-mask.test.ts tests/crop-placement.test.ts`。
- [ ] **Step 3: 移植 band-mask 与导出接线**
  默认启用分支已拍板的生产行为；保留 main 现有页图/墨迹参数。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/band-mask.test.ts tests/crop-placement.test.ts`。
- [ ] **Step 5: 本地提交**
  提交遮罩、裁图接线与测试。

**完成定义:** 页缘竖条不再误判为内容，巨带裁图可复现。

## Task 07：Markdown 漏泄行组裁图

**Files:**
- Modify: `scripts/export-stages.ts`
- Create: `tests/markdown-leak-crop.test.ts`
- Reference commit: `936cb1b`

**Interfaces:**
- Produces: `attachMarkdownLeakCrops` 对应快照字段与展示层尾块抑制标记

- [ ] **Step 1: 移植失败测试**
  覆盖漏泄行组定位、裁图命名、尾块抑制不影响正文。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/markdown-leak-crop.test.ts`。
- [ ] **Step 3: 移植导出逻辑**
  只接漏泄裁图，不带入分支其它渲染功能。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/markdown-leak-crop.test.ts`。
- [ ] **Step 5: 本地提交**
  提交漏泄裁图与测试。

**完成定义:** Markdown 漏泄内容可见、可核对，不静默丢弃。

## Task 08：V3 表格生产链

**Files:**
- Create: `scripts/table-v3-full.ts`
- Create: `scripts/table-guard.ts`
- Create: `scripts/r5-align.ts`
- Create: `tests/table-v3-export.test.ts`
- Create: `tests/table-guard.test.ts`
- Create: `tests/table-v3-r5.test.ts`
- Modify: `scripts/export-stages.ts`
- Reference commits: `0ba4e2d`、`901945b`、`24c3b68`

**Interfaces:**
- Consumes: `checkR5Alignment`、`isBorderlessByInk`、V3 表构建结果
- Produces: 表格三分流字段、残字抑制、缓存键与对齐报告

- [ ] **Step 1: 移植失败测试**
  覆盖表格插入、无框线判定、R5 对齐、缓存防撞名、残字抑制。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/table-v3-export.test.ts tests/table-guard.test.ts tests/table-v3-r5.test.ts`。
- [ ] **Step 3: 移植三个模块**
  按分支 API 移植，不引入 `table-v3-sample.ts` 等探针。
- [ ] **Step 4: 接入 export-stages**
  保持 OXR/MinerU 共用下游；表格字段为增量。
- [ ] **Step 5: 运行测试确认 GREEN**
  `node --import tsx --test tests/table-v3-export.test.ts tests/table-guard.test.ts tests/table-v3-r5.test.ts tests/crop-placement.test.ts`。
- [ ] **Step 6: 本地提交**
  提交表格生产链与测试。

**完成定义:** 表格内容不双像、不残字，缓存与对齐判据可复现。

## Task 09：OXR 标题守卫与答案册补识

**Files:**
- Create: `scripts/oxr-title-guard.ts`
- Create: `tests/oxr-title-guard.test.ts`
- Modify: `scripts/export-stages.ts`
- Reference commits: `5ec1f59`、`7ffa8ad`

**Interfaces:**
- Consumes: `detectTitleGaps(layoutRaw, v3Pages)`、`buildTitleGuard(...)`
- Produces: 标题补识条目与 `title-guard.json`

- [ ] **Step 1: 移植失败测试**
  覆盖标题缺口、补识分数门槛、答案册 oldMissing 裁定。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/oxr-title-guard.test.ts`。
- [ ] **Step 3: 移植标题守卫**
  只接生产补识，不带入分支其它答案册 UI。
- [ ] **Step 4: 接入导出**
  无 V3 输入时明确降级，不伪造补识。
- [ ] **Step 5: 运行测试确认 GREEN**
  `node --import tsx --test tests/oxr-title-guard.test.ts tests/oxr-input.test.ts`。
- [ ] **Step 6: 本地提交**
  提交标题守卫与测试。

**完成定义:** 标题缺口显式可查，补识有分数与原文依据。

## Task 10：跨页泄漏归一化与类型合同

**Files:**
- Modify: `src/normalize.ts`
- Modify: `src/types.ts`
- Create: `tests/normalize-cross-page-leak.test.ts`
- Reference commit: `642072e`

**Interfaces:**
- Consumes: `normalizeLayout(layoutRaw, docId)`
- Produces: 跨页泄漏行按文本判据迁回真页，类型增量兼容

- [ ] **Step 1: 移植失败测试**
  覆盖同页不搬迁、跨页文本续接、假泄漏不动。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/normalize-cross-page-leak.test.ts`。
- [ ] **Step 3: 移植归一化修正**
  判据取最严 AND，保留可核对记录。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/normalize-cross-page-leak.test.ts tests/normalize-layout.test.ts`。
- [ ] **Step 5: 本地提交**
  提交归一化与测试。

**完成定义:** 跨页续行不丢不重，类型合同向后兼容。

## Task 11：题块边界守卫

**Files:**
- Modify: `src/patterns.ts`
- Modify: `src/rule-engine.ts`
- Create: `tests/unnumbered-question.test.ts`
- Create: `tests/bare-paren-fragment.test.ts`
- Create: `tests/formula-line-guard.test.ts`
- Create: `tests/extract-band-region.test.ts`
- Reference commits: `fbefe8d`、`db4e0b9`、`ea027b2`

**Interfaces:**
- Consumes: 现有 `matchFirstLine` / `segmentWithRules`
- Produces: 无题号真题块恢复、萃取区 (页,y) 判定、公式/封面/目录/碎括号守卫

- [ ] **Step 1: 移植失败测试**
  只移植上述四个测试，不带 `knowledge-filter` 等 UI 测试。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/unnumbered-question.test.ts tests/bare-paren-fragment.test.ts tests/formula-line-guard.test.ts tests/extract-band-region.test.ts`。
- [ ] **Step 3: 移植规则 hunk**
  逐项移植，保持 main 现有题号域与实验区口径。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/unnumbered-question.test.ts tests/bare-paren-fragment.test.ts tests/formula-line-guard.test.ts tests/extract-band-region.test.ts tests/layout-invariant.test.ts`。
- [ ] **Step 5: 本地提交**
  提交规则与测试。

**完成定义:** 目标版式不再漏题/假题，既有口径无回归。

## Task 12：渲染消费适配（严格筛选 hunk）

**Files:**
- Modify: `stages/reconstruct.js`
- Modify: `stages/stages.js`
- Modify: `stages/reconstruct.d.ts`（仅在新增纯逻辑模块需要时）
- Create/Modify tests: `tests/crop-placement.test.ts`、`tests/markdown-leak-crop.test.ts`、`tests/formula-fragment-dedup.test.ts`、`tests/text-overlap-regression.test.ts`

**Interfaces:**
- Consumes: T06–T09 新增快照字段
- Produces: 表格/裁图/漏泄/公式碎片在成品页与 stages 正确显示

**Include hunk 族：**
- `0ba4e2d` 表格三分流与裁图例外放置。
- `936cb1b` 漏泄尾块抑制。
- `901945b` 表内残字/双像抑制。
- `5188a6e` 公式碎片与巨带图图注双像抑制。
- `17fb0c6` 收缘折行不压行、同页重复块不重复绘制。

**Exclude hunk 族：**
- `58c30f9` V3 真实行框替换。
- `a1e022f` 反馈/图形误读压制。
- `eefd587` / `b157ab3` 横排选项（main 已有 `option-columns.js`，不重复）。
- `026a770` 等与 main 现有绕排实现冲突且未证明必要的 hunk。

- [ ] **Step 1: 列出冲突 hunk**
  用 `git show <commit> -- stages/reconstruct.js stages/stages.js` 对照 main 当前实现，逐块标 include/exclude。
- [ ] **Step 2: 移植失败测试**
  以 main 现有渲染测试为基线，增加新字段消费断言。
- [ ] **Step 3: 运行测试确认 RED**
  `node --import tsx --test tests/crop-placement.test.ts tests/markdown-leak-crop.test.ts tests/formula-fragment-dedup.test.ts tests/text-overlap-regression.test.ts`。
- [ ] **Step 4: 最小移植 include hunk**
  不得覆盖 main 已提交的绕排、四列选项、重复块过滤。
- [ ] **Step 5: 运行测试确认 GREEN**
  `node --import tsx --test tests/crop-placement.test.ts tests/markdown-leak-crop.test.ts tests/formula-fragment-dedup.test.ts tests/text-overlap-regression.test.ts tests/layout-invariant.test.ts`。
- [ ] **Step 6: 页面审查**
  对 OXR/MinerU 代表页截图，逐项核对内容齐全、表格、公式、图片、尾块。
- [ ] **Step 7: 本地提交**
  提交渲染适配与测试。

**完成定义:** 新快照字段可见，main 现有显示能力无回归，无双实现。

## Task 13：缓存响应离线集成 A/B

**Files:**
- Create: `tests/oxr-production-integration.test.ts`（使用缓存响应/夹具，不调用网络）
- Modify: 必要的测试夹具路径

**Interfaces:**
- Consumes: T03–T12 全部能力
- Produces: OXR 与 MinerU 同输入范围的合同对照报告

- [ ] **Step 1: 写集成测试**
  分别用缓存 OXR 响应与 MinerU layout 跑 daily/export 下游；断言源血缘、题数/题号、选项键、blockIndexes、快照必需字段。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/oxr-production-integration.test.ts`。
- [ ] **Step 3: 修复集成缺口**
  只修合同不一致，不新增功能。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/oxr-production-integration.test.ts tests/no-mineru-copy.test.ts tests/meta-consistency.test.ts`。
- [ ] **Step 5: 全量门禁**
  运行 `npm run check`，逐项记录 B-88 既存红与本次新增失败。
- [ ] **Step 6: 本地提交**
  提交集成测试与必要修正。

**完成定义:** 不调用真实 API 也能证明两条源共享下游合同。

## Task 14：真实 PDF 最小探针与页面验收（需另行授权）

**Dependency:** T13 离线 A/B 通过；真实 API 调用已获授权。

**Files:**
- Create: `docs/evidence/<timestamp>-oxr-primary-probe.md`
- Modify: 无（除非探针暴露缺陷，则另开修复 Task）

**Interfaces:**
- Consumes: T13 离线 A/B 结果 + T02 显式 OXR 合同（此时默认仍为 MinerU）
- Produces: 一本题册 + 一册答案的 OXR/MinerU 对照证据

- [ ] **Step 1: 取得 API 授权**
  明确文档、额度/次数上限；未授权不得调用真实解析 API。
- [ ] **Step 2: 运行 OXR 探针**
  使用独立 docId/输出目录，显式 `--parser oxr`（此时默认仍为 MinerU），记录来源、题数、题号、选项、页图与快照合同。
- [ ] **Step 3: 运行 MinerU 替换探针**
  同范围显式 `--parser mineru`，比较同一组指标。
- [ ] **Step 4: 页面验收**
  对照原卷检查内容齐全、公式、图片、表格、标题/答案区边界；截图全量审板。
- [ ] **Step 5: 记录结论**
  写入证据文档；失败则暂停 T15 默认源切换，不发布为默认生产源。

**完成定义:** 真实两条源均通过合同与页面验收；未授权时本 Task 保持阻塞。

## Task 15：独立提交切换默认源为 OXR

**Dependency:** T14 真实最小探针通过。

**Files:**
- Modify: `scripts/production-source.ts`
- Modify: `tests/production-source.test.ts`
- Modify: `scripts/daily.ts`、`scripts/batch.ts`（如 T02 已接入，则只验证默认值传递）
- Modify: `README.md`、`docs/HANDOFF.md`（命令说明）

**Interfaces:**
- Produces: `DEFAULT_PRODUCTION_SOURCE = "oxr"`；无 `--parser` 的新 PDF 走 OXR

- [ ] **Step 1: 更新失败测试**
  断言默认 OXR、显式 MinerU、显式 OXR、非法值、reuse 语义。
- [ ] **Step 2: 运行测试确认 RED**
  `node --import tsx --test tests/production-source.test.ts`，预期默认仍 MinerU。
- [ ] **Step 3: 只改默认常量与必要接线**
  不改解析实现，不引入自动 fallback。
- [ ] **Step 4: 运行测试确认 GREEN**
  `node --import tsx --test tests/production-source.test.ts tests/batch.test.ts tests/oxr-production-integration.test.ts`。
- [ ] **Step 5: 本地提交**
  单独提交 `feat(production): 默认生产源切换为 OXR`，不混入其它能力。

**完成定义:** 默认源切换可独立回滚，MinerU 显式路径仍通过。

## Task 16：决策、台账、交接与合回准备

**Files:**
- Modify: `docs/DECISIONS.md`（追加新 §，不覆盖分支撞号内容）
- Modify: `docs/BACKLOG.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/dev/bgx/INDEX.md`
- Modify: `README.md`

**Interfaces:**
- Consumes: T01–T15 的实际证据
- Produces: 可接手的迁移记录、回滚点、未完成项与合回检查表

- [ ] **Step 1: 汇总实际提交与验证**
  列每个 Task 的提交号、测试结果、页面证据、未验证项。
- [ ] **Step 2: 追加决策**
  记录默认源、失败策略、缓存语义、旧产物血缘、MinerU 保留方式。
- [ ] **Step 3: 更新台账与交接**
  B-39/B-88 状态如实保留；新增迁移条目，不删除历史。
- [ ] **Step 4: 链接与格式校验**
  检查相对链接、文档节号、命令与实现一致。
- [ ] **Step 5: 合回准备**
  输出拟合回提交范围、目标 main 状态、冲突文件、回滚方式；等待用户合回授权。

**完成定义:** 下一位 Agent 只读 HANDOFF + 本计划即可接手；未获授权不 merge/push。

## 提前授权记录（2026-12-07）

- 允许 T01–T16 在独立任务工作树内本地开发、测试、原子提交与必要 `npm install`。
- 允许两本默认文档各跑一次 OXR、一次 MinerU；OXR 自动分片，总计最多 6 次上游请求；只写隔离探针目录。
- 允许带 B-88 两处既存红继续，但不得新增失败或宣称全绿。
- 验收通过后允许本地合回 main 并推送 `origin/main`。
- 不授权部署、超量批量解析、删除或覆盖用户运行时数据。

## 执行顺序与暂停条件

```text
T01 → T02 → T03 → T04 → T05 → T06 → T07 → T08 → T09 → T10 → T11 → T12 → T13 → T14 → T15 → T16
```

- T03–T12 可按文件独占并行，但 `export-stages.ts`、`reconstruct.js` 是共享热点，必须由单一负责人顺序集成。
- 任一 Task 的测试失败先修该 Task，不带病进入下一项。
- T14 未取得真实 API 授权时，T15 不得执行，只能标记为「离线验证完成、真实探针待授权」，不得宣称生产切换完成。
- 本计划不授权 push、合并回 main 或部署。
