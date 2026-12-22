# 成品页保真 A + B 实施与 B②⑤⑥ 实测报告（2026-12-22）

> 入口状态见 [`docs/HANDOFF.md` §0](../../../HANDOFF.md)；决策 [`DECISIONS §153`](../../../DECISIONS.md)；待办 [`BACKLOG B-128/B-129`](../../../BACKLOG.md)。

## 0. 用户拍板与执行面

- 用户选择 **A + B 两套都做**，在当前目录 `main` 单线程执行（不建工作树；`data/out`、`node_modules` 在 `.gitignore`）。
- 计划：[`20261221T222500+0800-PLAN-成品页保真A+B实施.md`](../plans/20261221T222500+0800-PLAN-成品页保真A+B实施.md)。
- 工作区已有先前会话遗留改动（`docs/HANDOFF.md`、`docs/dev/bgx/INDEX.md`、体检 REPORT、`1218 2.miora`）全部保留未回退。

## 1. A 主线（像素真值行底座 + 原型，未替换 wrapByWidth）

- 新纯函数库 `scripts/lib/pixel-lines.ts`：水平投影切行带 → 列投影切字块 → 字号估计（`estimateFontPt`）→ `tokenizeAlign` / `alignLinesToText` / `clustersOfText`。规则：不做高带硬切；白缝 ≤0.7pt 合并行、≤0.45pt 合并列；碎片合并「白缝 ≤0.8pt 且合并宽 ≤1.15×本行中位块宽」。
- 只读 CLI `scripts/pixel-lines.ts --doc --page [--json --verbose]`；8 项单测 `tests/pixel-lines.test.ts` 全绿。
- 原型：2023 p20（9 段，行数一致 6/9，对齐成功 15 行中 11 行吻合，原卷五号 10.5pt）；答案册 p50（20 段，一致 13/20，对齐成功 6/13，cost=null 4 段）⇒ **暂不替换 `wrapByWidth`**（三栏/小字/公式密仍是试金石），集成需读 origin.pdf 并重导 10 书，待用户拍板。
- 结论与证据：`tmp/review-fidelity-20261221/pixel-lines/SUMMARY.md`。

## 2. B 体检七项落地

| 项 | 落地 | 证据 / 测试 |
|---|---|---|
| B④ 四个小修 | ① `stages/latex-display.js` 填空横线 inline-block span（`hasInlineBlank/isBlankOnlyText`，`\_` 连续 ≥2 单元渲染下划线；修 `collapseImmediateRepeat` 折叠纯横线）；② `stages/page-fixes.js#planBlankFixes` 空白块去重/合并；③ `isChromeBanner` 页顶提示条跳过；④ `lineStartPunctFix` 行首收尾标点串悬挂；⑤ `stages/font-metrics.js` 长句不放大守卫（≥14 全角字且 >1.3×基准非标题 ⇒ 退回基准，全库命中 494 块） | `tests/page-fixes.test.ts` 5、`tests/font-metrics.test.ts`、`tests/latex-display.test.ts`、`tests/dts-drift.test.ts`；截图 `tmp/dbg/b4/`（p269 填空、p211 提示条+行首标点、2026 p58 字号、教材 p38/p134 表格） |
| B⑦ 表格保底原图 | `stages/reconstruct.js#tablePageCropNode`：`b.crop` 优先；`b.html` 含 `<img` 或解析空行 ⇒ 用原卷页图 `/data/out/<doc>/pages/page-NNN.png` 按 bbox 裁切；`planPipeTables` 把连续同栏同列数 ` | ` 行还原为带框表格（≥2 行、≥3 格） | 教材 p134 7 列含 6 图改原图裁切一致；p38 (10) 拉平表还原带框网格（截图 `tmp/dbg/b4/`） |
| B③ 栏边界红线 | `scripts/lib/geometry-invariants.ts` 新增规则 `column-gutter`（双栏页左栏文字**墨迹**右缘不得越过右栏左缘 +2pt；只算完全落在本栏的块，通栏/跨栏块排除）；`scripts/audit-geometry.ts` 用 `Range.getBoundingClientRect()` 采集 `.txt` 墨迹 rect；自检注入变异防死门；基线登记既有 1042 条（10 册，中位压栏 9.5pt，含 nowrap 公式行溢出） | `tests/geometry-invariants.test.ts` 新增 1 例；`npm run audit:geometry` 全量 2106 页，基线 `scripts/geometry-baseline.json`（1416 条 = column-gutter 1042 / wrap-growth 316 / page-overflow 45 / order-monotonic 7 / new-overlap 6） |
| B① `audit:fidelity` 像素尺子 | 新 `scripts/audit-fidelity.ts` + `scripts/lib/fidelity-metrics.py` + `scripts/lib/fidelity-rules.ts`：无头 Chrome 截 `final` 页画布 → 与原卷页图按像素量 5 标量（gutter / inkRatio / rowCoverage / bottomInk / colorRatio），对 `scripts/fidelity-baseline.json` 变坏=红、无基线新页按绝对底线；内置判据自检；已接入 `npm run check` 与 `scripts/gates.json`（`pixel-fidelity` T3） | `tests/fidelity-rules.test.ts` 6 例；重点 10 册抽 20 页基线；`tmp/fidelity-audit/rendered/` |
| B② 字号实测聚档 | 新 `scripts/audit-typography.ts`（复用 pixel-lines，300dpi 原卷灰度页，只读，不接入 check）：每册 2 页，实测各块 `fontPt` 并聚档 | `tmp/typography-audit/report.json`；下表 |
| B⑥ 标题层级 | `stages/font-metrics.js` 新增标题下限：`HEADING_LIKE` 短块（≤24 全角字）字号 ≥ 1.3×页面基准（只放大不缩小，宽度仍由 `clampByWidth` 兜底）；依据像素实测 14.1/10.5=1.34×（2023 p175「专题 3 现代科学仪器」）、10.6/8.2=1.29×（2026 深度解析 p123） | `tests/font-metrics.test.ts` 新增 1 例 |
| B⑤ 彩色徽章/底色（原型证据） | 新 `scripts/lib/color_regions.py`（只读原型）扫原卷页图彩色连通区；fidelity 的 `colorRatio` 在 20 抽样页几乎全为 0（0–0.089），说明展示层整体丢色；27版答案解析 p134 扫到 6 个蓝色区（q4 题号徽章 y≈0.319、x≈0.084–0.152），而 OXR 文本无答案字母 | `tmp/color-regions-evidence.json`；渲染层集成需导出期给块补颜色字段（见 B-129） |

## 3. B① 20 页抽样基线（节选）

| 册 | 页 | inkRatio | rowCoverage | gutterInk | colorRatio |
|---|---|---|---|---|---|
| 2026 新高考版 | p66 / p198 | 1.03 / 1.06 | 91.3% / 94.7% | — | ≈0 / 0 |
| 2026 深度解析 | p43 / p128 | 1.13 / 1.27 | 95.5% / 97.0% | — / 0.71% | 0.06 / 0 |
| 2023 合订本 | p72 / p214 | 1.39 / 1.33 | 96.8% / 90.5% | — / 2.05% | 0 / — |
| 答案册 | p47 / p141 | 1.32 / 1.61 | 95.2% / 96.9% | 2.41% / **3.82%** | — / — |
| 教材基础练 | p52 / p154 | 1.09 / 1.28 | 75.0% / 85.7% | — | 0.01 / 0 |
| 教材6维解析 | p44 / p130 | 1.26 / 1.12 | 93.6% / 62.5% | — | 0 / 0.01 |
| 高考基础练 | p40 / p118 | 1.44 / 0.98 | 96.7% / 62.5% | — | ≈0 / ≈0 |
| 高考基础练解析 | p23 / p69 | 1.31 / 1.05 | 90.0% / 86.7% | — | 0 / 0.001 |
| 27版主书 | p63 / p187 | 0.87 / 0.83 | 94.7% / 94.7% | — | ≈0 / 0 |
| 27版答案解析 | p83 / p247 | 1.35 / 1.30 | 97.3% / 100% | — | 0.09 / 0 |

要点：**墨量比普遍 1.1–1.6（成品比原卷墨多 10–60%）**；**双栏页栏沟进墨最高 3.82%**；**行位覆盖率最低 62.5%**；**彩色几乎全部丢失**——与 60 页体检的人眼结论一致，现在有可回归的门。

## 4. B② 字号档位（300dpi 像素实测，每册 2 页）

| 册 | 抽样页 | 正文档（众数） | 标题档（≥1.2×正文，已过滤公式/选项） |
|---|---|---|---|
| 2026 新高考版 | p66/198 | 10pt ×40 | 0 |
| 2026 深度解析 | p43/128 | 8pt ×73 | 2（最大 11.4pt 第5章 万有引力与航天） |
| 2023 合订本 | p72/214 | 10.5pt ×52 | 2（12.9pt 第 2 节 宇宙速度与人造卫星） |
| 答案册 | p47/141 | 8.5pt ×75 | 0 |
| 教材基础练 | p52/154 | 10.5pt ×41 | 2（13.4pt 教材知识 72 变压器的动态分析） |
| 教材6维解析 | p44/130 | 8pt ×53 | 6（11.8pt 热考题型1 磁场中的“动态圆问题”） |
| 高考基础练 | p40/118 | 11pt ×37 | 2（17pt 原子物理） |
| 高考基础练解析 | p23/69 | 8pt ×48 | 6（14.8pt 专题十五 热学） |
| 27版主书 | p63/187 | 10pt ×35 | 4（15.1pt 专题 7 圆周运动的临界、极值问题） |
| 27版答案解析 | p83/247 | 16pt ×19 | 1（20.3pt 第 2 节 法拉第电磁感应定律） |

结论：正文档集中在 8 / 8.5 / 10 / 10.5 / 11pt（答案册 16pt 为双页缩印大框，需单独核）；标题/正文档实测比 1.25–1.55，B⑥ 下限取保守 1.3×。

## 5. 未闭合（已登记 BACKLOG）

- A 像素真值行未接入 `oxr-convert.ts`（替换 `wrapByWidth` 需重导 10 书 + 三栏/公式兜底）；答案册对齐 cost=null 段兜底策略待定。
- B⑤ 彩色徽章/底色只完成检测原型与像素门（`colorRatio`），渲染层还原需导出期给块补颜色字段并重导；答案字母缺失（27版 p134 q4）属上游 OCR 漏字，需单独补字流程。
- 新基线把既有问题登记为「已有水平」：column-gutter 1042 条、fidelity 20 页既有水平；后续应逐册收敛（禁止直接洗白）。