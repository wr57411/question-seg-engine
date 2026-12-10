# 表格来源判定链（HTML / V3 / 整表截图）

- 记录时间：2026-12-10
- 关联反馈：`fb-20261126T022222-cxkb`（#13，新高考版 p50 表格错位）
- 关联决策：DECISIONS §76（上游表格 HTML 网格）、§90（压平表格行本地合成）、§91（公式候选样式，与本链无关，仅相邻编号勿混）
- 用途：后续优化表格显示/来源判定时的唯一判定链记录；实现细节以代码为准，本文负责把“谁在何时补了什么”讲清，避免把来源混为一谈（例如把 MinerU 原生 HTML 误认成 OXR 产物）。

## 结论（一句话）

**不是“OXR 有 HTML 就用 HTML、没有就用 V3 图片”的二选一。** 正确链条是三级叠加：

1. 上游原生给出完整表格结构 → 用原生 HTML 网格；
2. 上游只给压平文本行 → 先由本地 §90 算法按几何拼回 HTML；
3. 本地拼不出 → 再叠加 PP-StructureV3 的三分流：纯文本表用 V3 HTML、含图/含公式表用整表截图、无边框表不补网格保留散文本。

## 判定链

```text
上游给出一张表格
├─ 已有 spans.html（上游结构化网格）
│    └─ HTML 网格（格内图片逐张嵌）        ← 估位-磁场 p4 走这条
├─ 否：压平文本行 → §90 能合成 HTML？
│    ├─ 是 → HTML 网格（本地合成结构）
│    └─ 否 → V3（PP-StructureV3）检出表格？
│         ├─ 纯文本表   → V3 pred_html 网格
│         ├─ 含图或公式 → 整表裁图（tableClass=image, crop）  ← 新高考版 p50 走这条
│         └─ 无边框/未检出 → 保留散文本（不画臆造格网）
```

附带口径（叠加覆盖，非互斥）：

- 已有 HTML 又被 V3 按 IoU≥0.5 匹配时，`text` 类把 HTML 换成 V3 `pred_html`；`image` 类保留既有 HTML 并挂 `crop`，渲染时 crop 优先。
- 判定发生在导出期（快照生产），不是展示期二选一；展示层只消费快照字段（`html` / `crop`）。

## 代码锚点（改判定前先读这些）

| 环节 | 位置 | 做什么 |
|---|---|---|
| 上游原生 HTML 提取 | `src/normalize.ts` 表格块分支（DECISIONS §76） | 从嵌套 `blocks[].lines[].spans[].html` 取完整网格，产出 `kind=table + html`；取不到才退回按 lines 展开 |
| 压平文本本地合成（§90） | `src/normalize.ts` `mergeFlatTableRows` / `buildFlatTable` | 连续 ≥3 行、首行含 `|`、同列宽（x0 与宽各 ±3pt）、行宽 > 页宽 60%、相邻行距 < 1.2 倍行高 → 合成 `<table>` HTML |
| V3 三分流生产 | `scripts/table-v3-full.ts`（历史构建器，见 git 历史；现产物为 `data/out/<doc>/table-v3.json` + `table-crops/*.png`） | 纯文本表取 V3 `pred_html`；含 `<img>` 或 `$` 判 `image` 类并从原卷页图裁整表；无边框经墨迹守卫跳过 |
| V3 条目透传/插入 | `profiles/oxr-nomineru-v1/scripts/export-stages.ts` `applyTableV3` / `insertTableV3Regions` | IoU≥0.5 匹配既有 table 块则覆盖挂接；无匹配的 text 条目插入 HTML 块、image 条目插入 crop 块；`borderless` 守卫跳过不插入 |
| 展示渲染 | `stages/reconstruct.js` `tableNode` / `appendBlockNodes` | 有 `crop` 优先画整表裁图；只有 `html` 画网格；被整表完整覆盖的**文本行**不再重复画（`coveredByTable` 只抑制 `kind=text`，独立插图/嵌套表不抑制） |
| 手机文本流 | `final/final.js` `flowPaper` | 仍只认 `html` 表（已知残留，BACKLOG B-102），图片型整表在文本流不显示 |

## 两个实证样本

### 估位-磁场 p4（URL `page=3`，0 基 index 3）→ 原生 HTML

- `stages.json` 页 index 3、块 i=4：`kind=table`、有完整 `html`（含 6 张单元格 `<img>`），无 `crop`/`tableClass`。
- `layout.json` 的 `pdf_info[3].para_blocks[4]`（`type=table`）嵌套 `spans[].html` 即完整网格。
- 该书目录下**没有** `table-v3.json` —— V3 未参与，HTML 来自 MinerU 原生结构经 §76 提取，**不是 OXR 产物**。

### 新高考版 p50（index 49）→ V3 图片整表

- OXR 只读出 10 行 `type=table` 压平文本（raw i=20–29，含 `|` 与续行拆断）；`mergeFlatTableRows` 因行宽约 39%（<60% 门槛）未合成。
- V3 条目（`data/out/2026《高考必刷题•》新高考版/table-v3.json`，page=49）：`class=image, source=v3, crop=table-crops/p050-t0.png, cropSize=[391,347]`。
- profile 导出插入块 i=60（`kind=table, tableClass=image, crop=...`，无 `html`）；裁图经核对完整（391×347，含全部两段数据）。
- 历史缺陷（fb-20261126T022222-cxkb）：展示层原先只认 `html` 整表，crop 从未渲染且行文本不抑制 → 错位叠画。已修（提交 `b38f2cb`/`8b330d7`）。

## 优化表格时的检查清单

1. 先查数据层标识：块上有 `html` 还是 `crop`、`tableClass/tableSource` 是什么、该书有没有 `table-v3.json`，再谈渲染，不要凭画面猜来源。
2. 显示异常先分层定位：源头无结构（压平文本）→ 拼表条件不满足 → V3 分类 → 展示渲染，四层逐个排除，禁止只改展示层掩盖上游问题。
3. 任何“以整表覆盖行文本”的抑制都必须只作用于文本行（独立插图与嵌套表不抑制），否则静默丢图（该教训已由契约测试锁定）。

## 相关文档

- DECISIONS §76 / §90；`docs/evidence/2026-12-10-option-middle-ink.md`（选项列判据，与表格链无关勿混）
- BACKLOG B-97（表格内嵌图）、B-102（flowPaper 图片整表残留）
- 反馈：`fb-20261126T022222-cxkb`（#13，p50 表格错位，已回写 fixed）
