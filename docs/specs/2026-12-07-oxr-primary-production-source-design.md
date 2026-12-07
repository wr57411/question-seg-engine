# OXR 早期生产源成套迁移设计（v2）

- 文档 ID：SPEC-20261207-OXR-PRIMARY
- 创建时间：2026-12-07T15:22:02+08:00
- 更新时间：2026-12-07T15:47:00+08:00
- 版本：v3（以 `cfbce09` 为基准，取代 v1 NoMinerU 后期方案与 v2 `c22559b` 方案）
- 状态：已确认并授权实施（提前授权范围见 §10）
- 项目：question-seg-engine
- 目标基线：规划文档提交后的 `main` 当前 HEAD
- 行为基准：`cfbce09`（2026-10-28 12:46，10 月 28 日大批量 OXR 生成前夜）
- 叠加修复：无；严格复现 `cfbce09`，不引入 `bf72177` 或其它后续修复

## 1. 意图与背景

用户明确要求：把 **OXR 最早那套已验证的生产方案，以及生产完成后的排版方案，作为一整包搬进 main**；不是 NoMinerU 分支后期逐步累积的 V3 表格、巨带裁图、标题守卫、V3 行框等另一套生产范式。

因此本设计冻结早期 OXR 行为，防止 main 后续引擎规则和渲染改动继续污染 OXR 产物；同时保留 main 当前 MinerU 生产链作为显式替换源。

## 2. 关键证据

### 2.1 早期基准

`cfbce09` 具备完整 OXR 链路：

- `oxr-adapter/client/convert`：OXR 响应 → MinerU 同构 layout；
- 块级 bbox 联立解字号、按同源 `emWidthOf` 折行；
- `$...$` 公式原子不可分割；
- 图片下载落盘、内容哈希命名；
- 免费/正式 schema 归一、footer 保留；
- `daily --parser oxr` 与自动分片；
- 早期 `export-stages`、引擎规则和成品页排版。

该节点有 15 页全量审板通过记录：90/90 图片正常、公式零源码残留、83 题可读、需校对 7→1。

### 2.2 后期退化对照

同一份《23必刷题 2相互作用》OXR layout：

| 项 | `cfbce09` 早期代码 | 当前 main 下游 |
|---|---:|---:|
| 页数 | 15 | 15 |
| 行级块 | 1054 | 1054 |
| bbox / 文本 / 类型差异 | — | **0** |
| 题数 | 83 | 83 |
| 题目内容差异 | — | **10 题** |

10 题差异全部是题干末尾的独立 `()` 作答空位被删除，根因是后期 `77d7678` 加入的“孤立括号当噪声”规则。块几何完全相同，说明这不是 OXR 转换器退化，而是下游规则漂移。

### 2.3 NoMinerU 后期方案不属于本包

NoMinerU 分支后期新增的 V3 表格、巨带裁图、markdown 漏泄裁图、标题守卫、V3 真实行框、块索引重建等，均不在本迁移范围。它们可以作为未来独立项目评估，但不能混入早期 OXR 基准。

### 2.4 基准复现与预览

- 《运动和力》：`cfbce09` 重放 10 月 28 日缓存产物，62 题 / 907 块，题目、bbox、文本、类型、墨迹零差异。
- 《动量守恒》：同样 65 题，零差异。
- 正确预览文档 `23必刷题 3 运动和力的关系-cfbce09预览`：15 页 / 907 块 / 62 题 / 1 题需校，页面正常单栏，公式、图片、题目均可读。
- 负例《万有引力》：属于 10 月 29 日第二批，`cfbce09` 单独生成仅 2 题，不能作为本基准的预览书；该结果用于确认“版本必须与生成批次匹配”。

## 3. 目标与非目标

### 3.1 目标

1. 新 PDF 默认走早期 OXR 生产/排版 profile。
2. OXR profile 的行为与 `cfbce09` 可复现，后续 main 改动不得悄悄改变它。
3. `--parser mineru` 完整保留 main 当前 MinerU 生产链。
4. 成品页与 stages 仍共用同一个 `renderPaper` 公共入口。
5. 用黄金对照、离线 A/B、真实 PDF 探针和页面验收证明早期方案被完整打包。

### 3.2 非目标

- 不迁移 NoMinerU 后期 M1–M7/V3 能力。
- 不重写早期 OXR 算法，不做“现代化”重构。
- 不把 MinerU 当前链路替换成早期引擎。
- 不批量重解析现有书籍，不覆盖用户运行时产物。
- 不在本阶段部署生产环境。

### 3.3 反目标

- 不得只搬 `oxr-convert` 而继续套 main 当前引擎/渲染，导致再次丢掉 `()`。
- 不得把早期渲染器复制成第二套公共 `renderPaper`；公共入口必须唯一。
- 不得用当前 NoMinerU 产物作为“早期黄金”替代 `cfbce09` 实测输出。
- 不得把 `bf72177` 或其它后续修复偷偷带进 profile。

## 4. 方案选择

| 方案 | 优点 | 代价/风险 | 结论 |
|---|---|---|---|
| 继续迁移 NoMinerU tip | 功能多 | 不是用户要的早期方案，已证实会丢作答空位 | 否决 |
| 只修 main 当前规则 | 改动小 | 无法冻结完整早期排版，后续仍会漂移 | 否决 |
| 版本化打包早期闭包（推荐） | 行为可复现、OXR/MinerU 隔离、可回归 | 增加一个明确的 profile 包，需要维护黄金对照 | **采用** |

## 5. 目标架构

### 5.1 版本化 profile 包

新增 `profiles/oxr-early-v1/`，内容由 `cfbce09` 的早期闭包组成，不叠加后续修复：

- `src/`：早期 `index/normalize/layout/patterns/rule-engine/strategy/types/validation/corrections/formula`。
- `scripts/`：早期 `oxr-adapter/oxr-client/oxr-convert/daily/export-stages`。
- `render/`：早期成品页渲染闭包（`reconstruct/font-metrics/latex-display/uncovered-layout/block-dedup/tag-layout` 及必要样式契约）。
- `tests/` 不放包内；统一放 `tests/profiles/oxr-early-v1/`，由主测试命令执行。

包内代码保持早期实现，不做顺手重构；唯一允许的差异是：
1. import 路径改为包内相对路径；
2. 增加 profile/source 元数据；
3. 类型检查所需的非行为性注解。

### 5.2 主入口路由

- `scripts/daily.ts` 继续作为唯一用户入口。
- `--parser oxr` 路由到 `profiles/oxr-early-v1/scripts/daily.ts`。
- `--parser mineru` 路由到 main 当前 `real-pipeline.ts` 链路。
- 最终默认源在独立提交中改为 OXR；切换前默认仍 MinerU。
- OXR 失败不自动 fallback，只提示 `--parser mineru`。

### 5.3 快照与渲染合同

- OXR profile 产物的 `meta.source.parser = "oxr"`，并增加 `meta.profile = "oxr-early-v1"`。
- `stages.json` 增加 `profile` 字段；旧快照缺失时按 `mineru-current` 处理，不猜测。
- `stages/reconstruct.js` 的 `renderPaper` 仍是唯一公共入口：
  - `profile === "oxr-early-v1"` → 调用包内早期渲染策略；
  - 其它 → main 当前渲染策略。
- `final/` 与 `stages/` 都继续调用同一个 `renderPaper`，不各写一套。

### 5.4 MinerU 替换源保护

- main 当前 `real-pipeline.ts`、`src/mineru/*`、当前引擎与渲染逻辑全部保留。
- MinerU 产物默认 `profile = "mineru-current"`。
- 同一组合同测试和页面验收同时覆盖两条源。

### 5.5 失败与回滚

- profile 包缺失/非法：daily 非 0 退出，不静默回退。
- 默认源切换失败：独立提交可回滚，或显式 `--parser mineru` 继续生产。
- profile 内代码不得被 main 当前规则覆盖；升级 profile 必须新建版本目录并跑黄金对照。

## 6. 验证与验收

### 6.1 黄金对照

以 `cfbce09` 在隔离工作树生成的《2相互作用》输出为黄金：

- 15 页、1054 块、83 题；
- bbox/文本/类型逐项一致；
- 10 处 `()` 作答空位必须保留；
- 题号、选项、blockIndexes、图片名一致；
- 只允许 docId、生成时间、profile 元数据不同。

### 6.2 MinerU 回归

- 当前 MinerU 基线卷重新导出，题数/题号/快照合同不得变化。
- 现有 `npm test`、渲染/题号/锚点/可疑题号/配对门禁逐项记录，B-88 既存红单独保留。

### 6.3 页面验收

- 早期黄金截图与 profile 截图逐页对比；
- 检查内容齐全、作答空位、公式、图片、双栏、字号、裁切；
- 不以色差均值单独判合格，必须看原卷与关键页。

### 6.4 真实探针

按提前授权：两本书各跑一次 OXR、一次 MinerU，OXR 自动分片，总计最多 6 次上游请求；只写隔离目录。

## 7. 实施与交付边界

- 在独立任务工作树实施；当前 main WIP 已形成本地恢复点。
- 本设计授权本地开发、原子提交、真实探针、验收后合回 main 并推送 `origin/main`。
- 不授权部署、超量解析、删除或覆盖用户运行时数据。

## 8. Builder check 决议

- 迁移源：早期行为基准固定为 `cfbce09`，不是 NoMinerU tip。
- 坐标行为：严格保留 `cfbce09` 的 596pt 锚定；`bf72177` 的非 596 纸宽参数不属于本包，若日后需要须另立版本。
- 旧产物：无 profile 字段按当前 MinerU 渲染，不猜测。
- 渲染唯一入口：保留 `renderPaper` 公共入口，profile 策略是内部实现细节。
- 真实 API：两本书/最多 6 次上游请求，独立目录，不覆盖现有产物。

## 9. 用户确认记录

用户于 2026-12-07 确认：按 `cfbce09` 早期基准重写方案和原子 Task；OXR 作为默认主力源，MinerU 保留为显式替换源。`cfbce09` 已用《运动和力》《动量守恒》两本 10 月 28 日缓存产物逐字段复现，题目、块、墨迹均零差异。

## 10. 提前授权记录

1. 允许 T01–T13 在独立任务工作树内本地开发、测试、原子提交与必要 `npm install`。
2. 允许两本默认文档各跑一次 OXR、一次 MinerU；OXR 自动分片，总计最多 6 次上游请求；只写隔离探针目录。
3. 允许带 B-88 两处既存红继续，但不得新增失败或宣称全绿。
4. 验收通过后允许本地合回 main 并推送 `origin/main`。
5. 不授权部署、超量批量解析、删除或覆盖用户运行时数据。
