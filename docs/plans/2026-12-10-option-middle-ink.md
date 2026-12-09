# 选项组列布局还原（像素中线判据）实施计划

- 文档 ID：PLAN-20261210-OPTION-MIDDLE-INK
- 对应规格：`docs/specs/2026-12-10-option-middle-ink-design.md`
- 反馈：`fb-20261125T134859-uf4y`
- 创建时间：2026-12-10T07:45:00+08:00

## 执行顺序

```
T01 → T02 → T03 → T04 → T05 → T06
```

T01–T03 为判据正确性与安全性（纯逻辑 + 产物），T04 为展示层接入，
T05 为真实样本审板（闸门），T06 为收尾。任一实测样本误判先修当前 Task。

---

## Task 01：像素中线判据纯函数 + 单元测试

**Files:**
- Create: `scripts/option-middle.ts`（纯函数：`inkRateAtMidline`、`classifyOptionColumns`）
- Create: `tests/option-middle.test.ts`

**Interfaces:**
- Consumes: `scripts/export-stages.ts` 的 `GrayImage` / `INK_THRESHOLD`
- Produces: 可独立测试的判据函数，`data/` 不依赖

- [ ] Step 1：`inkRateAtMidline(image, groupBBox, bandPt, pageW, pageH)` —— 按 pt→px 换算，返回 `{ rate, dark, total }`
- [ ] Step 2：`classifyOptionColumns(rate)` —— `rate < INK_EMPTY` → `split`（2列/空），否则 `keep`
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
- [ ] Step 2：成品页不启用（等 T05 审板 + 用户确认）
- [ ] Step 3：DOM 实测：21页题1 A/B 同行、C/D 同行；9页题7 一行四个；19页题2 不动

**完成定义**：对比页重排生效，成品页零影响。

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

**完成定义**：文档、台账、提交三齐。

---

## 暂停条件

- T05 任一指定样本误判 ⇒ 不得进 T06；
- 成品页启用需用户单独授权（本计划不含）；
- 原卷 PDF 缺失时不得静默跳过判定。
