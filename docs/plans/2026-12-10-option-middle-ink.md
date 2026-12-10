# 选项组列布局还原（像素中线判据）实施计划

- 文档 ID：PLAN-20261210-OPTION-MIDDLE-INK
- 对应规格：`docs/specs/2026-12-10-option-middle-ink-design.md`
- 反馈：`fb-20261125T134859-uf4y`
- 创建时间：2026-12-10T07:45:00+08:00

## 执行顺序

```
T01 → T02 → T03 → T04 → T05 → T06 → T07
```

T01–T03 为判据正确性与安全性（纯逻辑 + 产物），T04 为展示层接入，
T05 为真实样本审板（闸门），T06 为决策台账，T07 为**成品页启用**（用户 2026-12-10 定案：成品页是核心产物，不得只开对比页就收工）。任一实测样本误判先修当前 Task。

> **v2 修订回退（2026-12-10）**：T05 首轮闸门失败（抽样误判 3/20：p8 g50 竖排误判 cols2；
> p56 g14、p233 g22 真 2×2 被 ratio≥5 误判 cols4）。回退 T01 重校准后引入 `hgap_frac`
> （水平行间隙）信号：用户批准修订 Spec 至 v2。执行顺序变为
> **T01r（新判据+测试）→ T02r（重导出+150dpi hgap 分布报告）→ T03/T04 复核 → T05r（重跑闸门）→ T06 → T07**。

---

## Task 01：像素中线判据纯函数 + 单元测试

**Files:**
- Create: `scripts/option-middle.ts`（纯函数：`inkRateAtMidline`、`classifyOptionColumns`）
- Create: `tests/option-middle.test.ts`

**Interfaces:**
- Consumes: `scripts/export-stages.ts` 的 `GrayImage` / `INK_THRESHOLD`
- Produces: 可独立测试的判据函数，`data/` 不依赖

- [ ] Step 1：`inkRateAtMidline(image, groupBBox, bandPt, pageW, pageH)` —— 按 pt→px 换算，返回 `{ rate, dark, total }`
- [ ] Step 2：`classifyOptionColumns(ratio, rate)` —— **ratio≥5 先判 4 列**（用户 12-10 补充）；否则 `rate < INK_EMPTY` → `cols2`；否则 `keep`
- [ ] Step 3：单元测试：造灰度夹具（中点全白 / 中点有字），验 0% 与 >阈值；验 pt→px 换算
- [ ] Step 4：`npm test` 新增用例全过

**完成定义**：判据函数可脱离真实 PDF 测试，阈值常量集中可改。

---

## Task 02：导出期生成判定清单

**Files:**
- Modify: `scripts/export-stages.ts`
- Create（产物）: `data/out/<doc>/option-middle.json`（git 忽略）

**Interfaces:**
- Consumes: T01 判据函数 + `renderGrayPages(pdf, 150)`
- Produces: 逐页逐组的 `{ page, groupStart, midX, rate, decision }` 清单

- [ ] Step 1：在导出快照流程里读 `origin.pdf`，渲染灰度页（失败时写 `error` 字段并跳过，**不静默判空**）
- [ ] Step 2：复用 `detectOptionGroups` 的分组判据（A/B/C/D 连续、x 同、行距均匀），但不依赖 ratio
- [ ] Step 3：对每组算 `inkRateAtMidline`，写 `option-middle.json`
- [ ] Step 4：对《新高考版》实跑一次，核对第 19 页三组的 rate 与 Spec §6.2 一致

**完成定义**：判定清单可人工核查；缺失 PDF 时明确报错。

---

## Task 03：恢复 2 列布局分支（纯逻辑）

**Files:**
- Modify: `stages/option-columns.js`
- Modify: `tests/option-columns.test.ts`（新建或扩充）

**Interfaces:**
- Consumes: T02 的 `option-middle.json`
- Produces: `detectOptionGroups` 返回带 `cols: 2 | 4` 的组

- [ ] Step 1：删除 `COLS4_RATIO` 作为唯一判据，改读判定清单；清单缺失时回退旧行为（只做 4 列）
- [ ] Step 2：恢复 `COLS2_RATIO` 对应的 `cols:2` 分支（`layoutOptionGroup` 已有 2 列逻辑）
- [ ] Step 3：单测：2 列 = A/C 左、B/D 右；4 列 = 一行四个；无清单时不误判
- [ ] Step 4：`npx tsc -p tsconfig.viewer.json` 干净

**完成定义**：判据来源从 ratio 换为像素清单，2 列分支可用且默认不影响成品页。

---

## Task 04：展示层接入（仅对比页）

**Files:**
- Modify: `stages/reconstruct.js`、`stages/stages.js`

**Interfaces:**
- Consumes: T03 的组判定
- Produces: 对比页按 2 列 / 4 列重排

- [ ] Step 1：`optionLayout` 保持默认 false；对比页显式传 true（现状已如此）
- [ ] Step 2：成品页本 Task 不动；**启用是 T07，不是可选项**（用户 2026-12-10：成品页是核心产物）
- [ ] Step 3：DOM 实测：21页题1 A/B 同行、C/D 同行；9页题7 一行四个；19页题2 不动

**完成定义**：对比页重排生效，成品页零影响（临时状态，T07 会启用）。

---

## Task 05：真实样本审板（闸门）

**Files:**
- Create: `docs/evidence/2026-12-10-option-middle-ink.md`

- [ ] Step 1：逐页截图：19页题1/2/3、21页题1、22页真竖排组
- [ ] Step 2：与原卷页图并排核对（内容齐全、不压字、不裁切）
- [ ] Step 3：全库抽样 20 组（含 ratio 2.5~5 的边界样本），记录误判数
- [ ] Step 4：若误判 >0，回 T01 校准 `BAND_PT` / `INK_EMPTY`，重跑 T02–T05

**完成定义**：五个指定样本全部判定正确；抽样误判为 0；证据文档落盘。

---

## Task 06：决策、台账与提交

- [ ] Step 1：`DECISIONS.md` 追加新 §（像素中线判据取代 ratio，用户 12-10 定案）
- [ ] Step 2：`BACKLOG.md` 登记反馈 `fb-20261125T134859-uf4y` 的闭环状态
- [ ] Step 3：`npm run check` 全绿（B-37 既存红如实记录）
- [ ] Step 4：本地提交；push 等用户发话

**完成定义**：文档、台账、提交三齐（T07 完成后再统一提交亦可）。

---

## Task 07：成品页启用（核心产物，用户 2026-12-10 定案）

**Files:**
- Modify: `final/entry-paper.js`（或 `final/final.js` 中 `blockNode`/`renderPaper` 调用处）
- Modify: `tests/final-*.test.ts`（对应契约测试）

**Interfaces:**
- Consumes: T03 的 2列/4列判定 + T04 已验证的对比页重排
- Produces: **成品页**（`final/`）与对比页同口径的列布局

**为什么必须有这一 Task**：用户明确「成品页也是核心产物」。对比页只是调试视图，
只做对比页等于核心产物没修。

- [ ] Step 1：查清 `final/` 调用 `renderPaper` / `blockNode` 的路径与 `optionLayout` 传参现状
- [ ] Step 2：给成品页接上同一份判定清单（`option-middle.json`），启用 2列/4列重排
- [ ] Step 3：**逐页审板成品页**（不是对比页）：19页题1/2/3、21页题1、22页真竖排组
- [ ] Step 4：确认成品页与对比页同口径（同一 `optionLayout` 来源，不是两处各写一遍）
- [ ] Step 5：`npm run check` 全绿 + 全量逐页截图审板

**完成定义**：成品页与对比页在指定样本上表现一致；这是反馈闭环的必要条件。

---

## 暂停条件

- T05 任一指定样本误判 ⇒ 不得进 T06；
- **成品页启用是 T07，不得省略或推迟**（用户 2026-12-10 定案）；
- 原卷 PDF 缺失时不得静默跳过判定。


---

## v2 修订执行（回退重做，2026-12-10）

### T01r：`hgap_frac` 纯函数 + 新判据（rules 升级）

**Files:**
- Modify: `scripts/option-middle.ts`（新增 `hgapFrac` 纯函数；`classifyOptionColumns` 改为接收 `hgap` 的新三段式；`INK_EMPTY` 0.02→0.005）
- Modify: `tests/option-middle.test.ts`、`tests/option-middle-export.test.ts`

- [ ] Step 1：实现 `hgapFrac(image, groupBBox, pageW, pageH)`：水平投影滑窗（窗高=组高×12.5%），中心 ∈ [30%,70%]，返回最小暗像素占比；无暗像素时返回 0 并注明
- [ ] Step 2：`classifyOptionColumns(ratio, rate, hgap)` 按 Spec v2 §9：`G∧(E∨ratio≥5)→cols2`，`¬G∧ratio≥5→cols4`，其余→keep
- [ ] Step 3：单测：两行夹具 hgap=0、一行夹具 hgap>0.02；p206 型（跨中线）走 cols2；低 rate 竖排（rate 0.010）走 keep
- [ ] Step 4：全量 39 组调查集在单测/脚本中复算：现行规则错点须全转对（脚本断言或报告计数）

**完成定义**：判据纯函数可脱离 PDF 测试；参数与 Spec v2 一致。

### T02r：重导出判定（两份导出器）

**Files:**
- Modify: `scripts/export-stages.ts`、`profiles/oxr-nomineru-v1/scripts/export-stages.ts`
- Modify: `tests/profiles/oxr-nomineru-v1/fidelity.json`（重算）

- [ ] Step 1：清单新增 `hgap` 字段（逐组），决策改用新规则；主链/profile 共用同一实现（单一来源断言保留）
- [ ] Step 2：重跑《新高考版》两条路径导出，报告 150dpi 口径下全库 `hgap` 分布（真 2 列侧仍为 0、真 4 列侧最低值仍 >0.01）
- [ ] Step 3：报告风险格 `¬G∧ratio<5∧E` 全库命中数（应为 0 或逐组列明）

**完成定义**：429 组新判定落盘；原误判 3 例（p8 g50、p56 g14、p233 g22）在新清单中转对。

### T03r / T04r：展示层复核（原则上不改代码）

- [ ] Step 1：`detectOptionGroups` 仍只 honor `decision`（新增 `hgap` 字段不破坏契约）；若字段缺失按旧快照回退
- [ ] Step 2：复跑 T03 聚焦测试 + DOM 三样本核对（p21 题1、p9 题7、p19 题2 不变）

### T05r：闸门重跑（必查项不得抽样跳过）

- [ ] Step 1：必查：5–6 带全 16 组、≥6 带 `hgap=0` 的 5 组、≥6 带 `hgap` 最低 4 组、低 rate 2 组（p8 g50、p121 g63）、原误判 3 例
- [ ] Step 2：分层随机仍按原口径（种子 20261210）重跑 20 组
- [ ] Step 3：任一必查/抽样误判 >0 ⇒ 闸门仍失败，回 T01r

**完成定义**：必查全对、抽样误判为 0；证据文档更新（保留首轮失败记录，不覆盖历史）。
