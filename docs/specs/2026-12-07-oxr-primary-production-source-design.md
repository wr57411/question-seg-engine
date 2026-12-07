# OXR 主力生产源迁移设计

- 文档 ID：SPEC-20261207-OXR-PRIMARY
- 创建时间：2026-12-07T15:22:02+08:00
- 更新时间：2026-12-07T15:22:02+08:00
- 状态：已确认并授权实施（2026-12-07 提前授权范围见 §10）
- 项目：question-seg-engine
- 目标基线：`main@1e15057`（WIP 恢复点；实施基线为规划文档提交后的 main HEAD）
- 迁移来源：`feature/tool-no-mineru@36d8c33`（本地分支；远端 `origin/feature/tool-no-mineru@72e696d`，本地领先 25 个提交）
- 方案选择：用户已确认「按依赖选择性迁移」，不整分支合并

## 1. 意图与背景

把 `feature/tool-no-mineru` 中已经生产化的 OXR 解析链迁移到 main，使 **OXR 成为新 PDF 的默认生产源**；main 现有 MinerU 链完整保留，通过显式参数作为替换源使用。

当前 main 已有 OXR 客户端、转换器和 `--parser oxr` 可选路径，但默认仍是 MinerU。NoMinerU 分支在此基础上补了生产化所需的表格、巨带裁图、标题守卫、血缘字段、块索引重建、渲染消费等能力；同时夹带了反馈系统、6 维解析册、图谱产物等无关功能。

本次只迁移 OXR 生产链，不合并无关功能，不重写引擎，不迁移或重刷现有 `data/out` 产物。

## 2. 目标与非目标

### 2.1 目标

1. 新 PDF 不传 `--parser` 时走 OXR。
2. `--parser mineru` 能完整走 main 现有 MinerU 生产链。
3. OXR 生产化所需的下游能力在 main 可用，且保持现有展示层/快照合同向后兼容。
4. 迁移过程可分段验证、可回滚；任一步失败都不破坏 MinerU 替换源。
5. 用最小真 PDF 探针证明「OXR 默认」和「MinerU 显式替换」两条路径都可用，再进入全量验收。

### 2.2 非目标

- 不整分支合并 `feature/tool-no-mineru`。
- 不迁移分支里的反馈系统、6 维解析册、图谱产物、图压字审计等无关功能。
- 不删除 MinerU 客户端、`real-pipeline.ts`、现有 `--parser mineru` 或历史 MinerU 产物。
- 不自动把 OXR 失败静默切换成 MinerU；替换源由用户显式选择。
- 不批量重解析现有书籍，不迁移运行时数据，不改数据库。
- 不在本设计阶段提交、推送、部署或调用真实解析 API。

### 2.3 反目标

- 不得为了「默认 OXR」把 `export-stages` 的旧调用合同一并删掉，导致 MinerU 路径不可用。
- 不得把分支文档的 §111 等撞号内容直接覆盖 main 的决策记录。
- 不得把分支自报的 920 tests / 15 卷验收当作当前 main 的复测结果。
- 不得用改基线、放宽判据或静默跳过的方式让迁移验收通过。

## 3. 现状与证据

### 3.1 main 当前生产链

- `scripts/daily.ts` 支持 `--parser mineru|oxr`，但未传时走 MinerU（`scripts/daily.ts:384–437`）。
- OXR 路径：`parsePdfWithOxr` → `convertOxrResponse` → 写 `layout.json` → 复用 `export-stages` / OCR / 体检。
- MinerU 路径：`real-pipeline.ts` → `layout.json` / `content_list.json` → 同一下游。
- `scripts/batch.ts` 已支持把 `--parser` 透传给 daily，并保留双源自动选源。

### 3.2 NoMinerU 分支生产链

真实链路：

`daily --parser oxr` → `oxr-client.ts` → `oxr-convert.ts` → `export-stages.ts` → `normalizeLayout` / `ruleStrategy` → `questions.json` / `stages.json`。

分支新增的生产能力主要包括：

- 表格/巨带/标题守卫：`table-v3-full.ts`、`band-mask.ts`、`oxr-title-guard.ts`、`r5-align.ts`、`table-guard.ts`。
- 导出与血缘：`export-stages.ts` 的 `layoutInput`、巨带裁图、markdown 漏泄裁图、V3 表插入、块索引重建。
- 引擎适配：`src/normalize.ts`、`patterns.ts`、`rule-engine.ts`、`types.ts` 中 OXR 生产化所需修正。
- 渲染消费：`stages/reconstruct.js`、`stages/stages.js`。
- 对应测试：`oxr-input`、`oxr-text-cleanup`、`oxr-title-guard`、`table-v3-export`、`band-mask`、`export-layout-required`、`no-mineru-copy` 等。

### 3.3 关键约束

- 分支相对 merge-base `00118d7` 有 168 个提交，不能按提交整体搬。
- 分支的 `5918238` 删除了 `export-stages` 两参缺省和 OCR smoke 回退；迁移时必须保留 main 的兼容调用合同。
- 分支文档与 main 存在节号/台账冲突，不能直接覆盖。
- main 当前有未提交 WIP（含反馈功能、展示层绕排、B-39 基线等），实施前必须隔离或明确保留。
- main 当前质量门仍有 B-88 两处既存红；迁移验收必须区分既存失败与本次新增失败。

## 4. 方案选择

| 方案 | 优点 | 代价/风险 | 结论 |
|---|---|---|---|
| 整分支合并 | 最快拿到全部修复 | 导入 168 个提交、无关功能、文档撞号和合同破坏 | 不采用 |
| 按依赖选择性迁移 | 范围干净、保留 MinerU、可逐段验收 | 需手工适配冲突与提交边界 | **采用** |
| main 内重写并行 OXR 链 | 不带历史提交 | 复制实现、长期漂移、测试资产重复 | 不采用 |

## 5. 目标设计

### 5.1 解析源选择合同

拟议 CLI 合同：

- `npm run daily -- <pdf>`：默认 OXR。
- `npm run daily -- <pdf> --parser oxr`：显式 OXR，行为与默认一致。
- `npm run daily -- <pdf> --parser mineru`：显式 MinerU 替换源。
- `npm run daily -- <pdf> --reuse-oxr`：复用本地 OXR 响应，不调用 API。
- `--force-parse` 只决定是否重解析，不改变所选源。
- 已有 `layout.json` 且未 `--force-parse` 时仍跳过解析，避免因默认源变化而重刷旧产物。
- OXR 失败时返回明确错误和 `--parser mineru` 提示，**不自动静默切换**。

`batch` 继承同一合同；未传 `--parser` 时默认 OXR，显式 `--parser mineru` 可批量替换。

### 5.2 选择性迁移边界

只迁移以下提交族/能力：

1. OXR 转换与清洗：`oxr-convert` / `oxr-client` 的后续生产化修正。
2. 导出能力：巨带裁图、markdown 漏泄裁图、V3 表插入、遮罩/裁判、血缘字段、块索引重建。
3. 标题与答案册守卫：`5ec1f59` / `7ffa8ad` 及所需测试。
4. OXR 所需的引擎/渲染适配与回归测试。
5. 必要的参数合同调整，但必须保留 MinerU 调用路径。

明确排除：

- `9adfa0a` 反馈窗口、`2da02c0` 6 维解析册、`1a0a5e7` 图谱产物、`d507e70` 图压字审计。
- `58c30f9 → 765b0df` 的 V3 真实行框替换（分支已明确不上生产）。
- 分支文档整文件覆盖与台账编号重编。

### 5.3 数据与快照合同

- `questions.json` / `stages.json` 现有字段保持兼容；新能力只增加字段或可选块类型。
- `stages.json` 增加/保留来源血缘（如 `layoutInput`），前端必须能区分 OXR、MinerU、fuse/prebuilt。
- 不允许改变 `blockIndexes` 的全局序号语义；迁移时必须运行现有契约测试。
- 现有 `data/out` 不迁移、不覆盖；新探针产物写独立目录并标记来源。

### 5.4 MinerU 替换源保护

- 保留 `real-pipeline.ts`、`src/mineru/*`、MinerU 代理逻辑和现有测试。
- `export-stages` 的新参数合同必须同时接受显式 MinerU layout 与 OXR layout。
- 为两条源建立同一组下游验收：题数、题号序列、选项完整性、页图/墨迹、成品页渲染。
- 替换源不要求与 OXR 输出逐字节相同，但必须通过同一质量门与页面验收标准。

### 5.5 失败与回滚

- OXR API/转换失败：daily 非 0 退出，说明失败阶段；提示可改用 `--parser mineru`。
- 迁移批次失败：只回滚该批次提交，不触碰已验收批次。
- 默认源切换失败：把默认值恢复为 MinerU 或通过显式参数继续生产；数据不受影响。
- 不提供自动双写或静默 fallback，避免掩盖 OXR 真实缺陷。

## 6. 验证与验收

### 6.1 最小探针（切默认前）

选一本题册、一册答案，分别跑 OXR 与 MinerU，比较：

- 退出码与错误可观测性；
- 题数、题号序列、选项键完整性；
- `questions.json` / `stages.json` 合同测试；
- 原卷页图对照、成品页默认视图与审计视图；
- 来源血缘是否正确。

探针不得批量烧额度；真实 API 调用需单独授权。

### 6.2 自动化门禁

- 现有 `npm run typecheck`、`typecheck:viewer`、`npm test`。
- 渲染/题号/锚点/可疑题号/配对门禁逐项记录，区分 B-88 既存红。
- 新增测试覆盖默认源选择、显式 MinerU、OXR 失败不静默 fallback、batch 透传、快照血缘。

### 6.3 页面验收

- OXR 与 MinerU 各选代表页，对照原卷检查内容齐全、选项、公式、图片、表格、标题/答案区边界。
- 切换源不改变查看器使用方式；`/api/docs` 与 meta 显示正确来源。
- 不以 DOM 存在或测试全绿替代页面视觉验收。

## 7. 实施与交付边界

- 实施应在独立任务分支/工作树进行，基线为清理后的 main 提交；当前 WIP 不得被无意打包。
- 本设计不授权 commit、push、合并回 main、部署或真实 API 批量调用。
- 原子任务将在本设计确认后单独生成，按依赖顺序执行。
- 合回 main 前需再次确认目标工作区、未提交改动和用户授权。

**实施计划**：[OXR 主力生产源迁移 Implementation Plan](../plans/2026-12-07-oxr-primary-production-source.md)（16 个原子 Task，待实施授权）。

## 8. Builder check 决议

| ID | 问题 | 决议 |
|---|---|---|
| D01 | 迁移源以哪个 revision 为准 | 以本地 `feature/tool-no-mineru@36d8c33` 为准；远端 `72e696d` 落后 25 个提交，不作为迁移源。实施前只读核对 tip 未变化，不先合并/重建分支。 |
| D02 | 真实 PDF 探针是否授权调用 API | 本设计不授权。实施先用缓存 OXR 响应与离线夹具完成合同验证；真实 API 探针单独取得授权后再跑，并明确文档与额度上限。 |
| D03 | `--reuse-oxr` 的缓存语义 | 只复用 `data/out/<docId>/oxr-response.json`；缓存缺失时显式报错并建议改用 `--parser oxr`，绝不因 reuse 失败而静默调用 API。缓存不推断新鲜度；换 PDF 必须使用新 docId 或先清理旧缓存。 |
| D04 | 旧 layout 没有来源记录时如何显示 | 保留既有 `meta.source`；缺失时标为 `prebuilt` / 来源未记录，不根据文件形状猜测 OXR 或 MinerU。 |

## 9. 用户确认记录

用户于 2026-12-07 确认：

1. **失败策略**：OXR 失败不自动 fallback，显式提示 `--parser mineru`，batch 同样处理。
2. **默认切换时机**：最小探针通过后，在一个独立提交中把默认源改为 OXR。
3. **WIP 处置**：先提交当前工作区作为本地恢复点，再开始 OXR 迁移；现有改动不得混进迁移提交。

本次「先提交」只授权本地 commit，不授权 push、合并、部署或真实 API 批量调用。

## 10. 提前授权记录（2026-12-07）

用户一次性提前授权以下范围，实施中不再逐项打断：

1. **本地开发**：允许从 main 创建任务分支/独立工作树，完成 T01–T16 的本地开发、测试与原子 Task 提交；必要时运行 `npm install`。
2. **真实 API 探针**：允许《23必刷题 2相互作用》和《第二章相互作用-答案与解析》各跑一次 OXR、一次 MinerU；OXR 自动分片，总计最多 6 次上游请求；只写隔离探针目录，不覆盖现有产物。
3. **既存红门禁**：允许在 B-88 两处既存红未变坏的前提下继续迁移、验收与合回；报告必须保留红项，不得宣称全绿。
4. **最终合回**：验收通过后允许本地合并任务分支到 main，并推送到 `origin/main`。
5. **不授权**：部署、生产环境发布、超出两本书/6 次上游请求的批量解析、删除或覆盖用户运行时数据。

授权覆盖本计划 T01–T16；若出现超出上述范围的新风险，仍需停下确认。
