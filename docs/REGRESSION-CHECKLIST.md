# 回归问题检查清单（REGRESSION-CHECKLIST）

> **用途**：把「已有问题」与「已修问题」登记成可执行的检查项，在**全部重点维护书籍**（`key-books.json`，10 本）上每次跑一遍，
> 防止修好一本书的反馈时把别的书改回归，也防止旧问题悄悄复发。
>
> **用法**：
> ```bash
> npm run regression:check                    # 与基线对比；有回归退出码 1（已接入 npm run check）
> npm run regression:check -- --update-baseline   # 把当前命中数写成新基线（登记既有问题 / 收紧基线）
> npm run regression:check -- --json          # 机器可读
> npm run key-books:update                    # 算法/反馈修复后把重点书全部重转+重导+配对（见 §4）
> ```
> **纪律**：基线只允许「如实登记既有问题」或「修复后收紧」；**禁止用 `--update-baseline` 洗白新增回归**。
> 新增一条反馈修复时，先问：这条修复能否落成一项检查或单测？能就加进来再合。

---

## 1. 检查项（数据级，秒级，读快照不启浏览器）

实现：`scripts/regression-checks.ts`；基线：`scripts/regression-baseline.json`；对比：`scripts/regression-check.ts`。
判定规则：**按册对比命中数** —— 某册命中数比基线多 = 回归（红，列出新增册/页）；少 = 改善（提示收紧基线）；持平 = 通过。

| ID | 检查什么 | 判据 | 对应的已修反馈 / 防的是什么 |
|---|---|---|---|
| `missing-image` | 图片块引用的文件必须存在 | `image` 块 `img` 为空或 `images/<img>` 不存在 | fb #10（p36 q1 选项图缺失）；缺图/占位符 |
| `option-image-overlap` | 图片不得压住选项文字 | 图片块与选项文本块纵向重叠 >50% 行高、文字起点在图片左侧且横向压入 >10pt | fb #21/#22/#23（2023 合订本 p16 q5 / p18 q11）；图片落位压选项 |
| `inline-image-at-origin` | 内嵌图不得被估到选项块左上角 | 图片块与文本块 bbox 左上角重合（±3pt）且相交 | fb #20（2023 合订本 p16 q2 C 公式图叠到 A 行）；`oxr-convert` 内嵌图估算缺陷 |
| `marker-icon-overlap` | 题目标注小图标不得压题号行 | 小图（≤30×22pt）与题号开头文本块重叠 | fb #11（2026 新高考版 p40 q5）；`question-marker-icon` 规则（仅按卷启用） |
| `option-cross-midline` | 双栏页选项不得越过栏中线 | 双栏页选项块右缘越过栏中线 >1cm | fb #15（2026 新高考版 p12 q2）；渲染层自适应换行 |
| `stale-ocr-fill` | OCR 候选不得叠在已覆盖的原生块上 | accepted 的 `ocrFill` 证据框 >50% 被原生块覆盖 | 布局修正后过时的 OCR 候选（2023 合订本 p16 修正后 q6 碎片叠在选项上）；2026-12-17 收尾守卫覆盖 table-v3 后插块后为 0 |
| `ocr-fill-false-positive` | OCR 补行候选不得把已有内容当补行（假阳性） | accepted `ocrFill` 的 `raw`/`text` 归一化（去空白/LaTeX/全半角标点）后已在本页块文本中（3-gram 覆盖 ≥0.68 / 整串子串），或文本归一化 <3 字碎片 | fb #26（`fb-20261217T041926-o6hu` p16 q5 同页假阳性候选）；`scripts/lib/ocr-fill-guard.ts` |
| `unpaired` | 重点题册配对不得倒退 | `bank/<quiz>.unpaired.json` 的 `total - matched`；增加=回归 | 配对率回退（B-112 等）；当前既有未配：教材基础练 26、27版主书 22 |
| `stale-snapshot` | 重点书快照必须是当前数据管线版本 | `meta.build.builtAt` 早于最新数据管线源文件 mtime（`src/**`、`scripts/lib/**`、`oxr-convert.ts`、`export-stages.ts`、`ocr-page-fill.ts`、`profiles/oxr-nomineru-v1/**`、`corrections/<doc>.json`） | fb #19「算法更新了但旧渲染内容不更新」；修完数据管线没重导重点书 |

> 渲染层（`stages/*.js`）是浏览器运行时加载的静态文件，改了立刻对所有书生效，**不算**快照过期；
> 数据管线（`src/` / `scripts/oxr-convert.ts` / 导出器 / `corrections/`）改了才要求重导 → `npm run key-books:update`。

## 2. 既有问题基线（`scripts/regression-baseline.json`）

> 基线 = 「**已知但尚未/暂不处理**的既有命中」的如实登记（不是已修复）。
> 下面数字由 `npm run regression:check` 在 2026-12-17 重点书全量更新后生成；**以文件为准**，改代码/数据后看检查输出。

基线生成时间：2026-12-18T02:03:28Z（`npm run regression:check -- --update-baseline`，收紧 `stale-ocr-fill` 258→0；2026-12-18 收紧 `inline-image-at-origin` 261→64、`option-image-overlap` 151→146）。

| 检查项 | 当前命中 | 分册分布（既有问题登记） |
|---|---:|---|
| `missing-image`（图片文件必须存在） | 0 | 0（全部重点书通过） |
| `option-image-overlap`（图片不得压住选项文字） | 146 | 2026《高考必刷题•》新高考版 113；【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR 16；物理-高考必刷题合订本27版- 主书 9；物理_教材基础练 6；物理_高考基础练 2（`imgPlaced` 绕排图豁免后收紧） |
| `inline-image-at-origin`（内嵌图不得被估到选项块左上角） | 64 | 物理_教材基础练 23；物理-高考必刷题合订本27版- 主书 10；物理_高考基础练 10；【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR 9；2026《高考必刷题•》新高考版 5；物理_教材基础连答案6维解析册 4；物理_高考基础练-答案解析 2；答案册-合订本-OXR 1（原位校准后 261→64） |
| `marker-icon-overlap`（题目标注小图标不得压题号行） | 20 | 2026《高考必刷题•》新高考版 19；物理-高考必刷题合订本27版-答案解析 1 |
| `option-cross-midline`（双栏页选项不得越过栏中线） | 126 | 【4】2023版《高考必刷题合订本（新教材版）》-物理-OXR 65；物理-高考必刷题合订本27版- 主书 24；物理_教材基础练 16；物理_高考基础练 16；物理_教材基础连答案6维解析册 3；物理_高考基础练-答案解析 1；物理-高考必刷题合订本27版-答案解析 1 |
| `stale-ocr-fill`（OCR 候选不得叠在已覆盖原生块上） | 0 | 修复后收紧（原 258：6维解析册 191、深度解析 49、新高考版 18） |
| `ocr-fill-false-positive`（OCR 候选不得把已有内容当补行） | 0 | 新增守卫后为 0（假阳性候选在导出期 `accepted:false`；历史 1661 条 accepted 2023 合订本降至 43） |
| `unpaired`（重点题册配对不得倒退） | 48 | 物理_教材基础练 26；物理-高考必刷题合订本27版- 主书 22 |
| `stale-snapshot`（重点书快照必须是当前数据管线版本） | 0 | 0（全部重点书通过） |

### 既有问题说明（重点书里仍存在、已登记待治理）
- **`option-image-overlap` / `inline-image-at-origin`**：主要是 `oxr-convert.ts` 对「choice 块内嵌图」的估算落位（横向并排/块左上角）——
  2023 合订本 p16/p18 已用 `replace_region` 按原卷修正；其余书（2026 新高考版、27版主书、教材基础练、高考基础练）的同类页仍按旧估算，
  未逐页回原卷核对前**不自动改**（避免把图放到错题上，N-11）；增加即视为回归。
- **`marker-icon-overlap`**：`question-marker-icon` 规则目前只对 2026 新高考版启用；其它书的小徽标仍可能压题号行（既有）。
- **`option-cross-midline`**：数据侧只标出「选项块 bbox 越中线」，渲染层会在双栏页按渲染宽度自适应换行（fb #15）；
  数据侧计数用于发现**新增**越界块，既有数量登记在基线。
- **`stale-ocr-fill` / `ocr-fill-false-positive`**：导出器（主链/profile 共用 `scripts/lib/ocr-fill-guard.ts`）在候选合并与快照落盘前各跑一次守卫：几何覆盖 >50% / 文本已在页面块中 / <3 字碎片一律 `accepted:false`；2026-12-17 收紧基线为 0。
- **`unpaired`**：教材基础练 26 条（6维解析册框内编号假题/双漏标题）、27版主书 22 条（答案册 OCR+layout 双漏标题）——见 `docs/BACKLOG.md` B-112。

## 3. 已修问题记录（修复 → 回归锁）

| 日期 | 问题（反馈/来源） | 根因 | 修复位置 | 回归锁 |
|---|---|---|---|---|
| 2026-12-16 | fb #17 2026 新高考版 p50 q13 配图被压小 | 绕排判据漏「文字起点在图左缘左侧」 | `stages/reconstruct.js#reflowAroundImages` | `tests/render-feedback-fixes.test.ts` 图注用例 |
| 2026-12-16 | fb #15 p12 q2 选项跨中线 | 选项统一字号绕过宽度夹紧 | `stages/reconstruct.js#appendBlockNodes`（wrappedOptions） | `tests/render-feedback-fixes.test.ts` 跨中线用例 + `option-cross-midline` |
| 2026-12-16 | fb #11 p40 q5 题目标注小图标 | 小徽标与题号行重叠 | `stages/doc-layout-rules.js` + `stages/reconstruct.js#findMarkerIcons` | `tests/render-feedback-fixes.test.ts` 小图标用例 |
| 2026-12-16 | fb #9/#14 p31/p51 单行多选项块被图/分式撑大 | OXR 单行多选项 bbox 含图/二维分式 | `scripts/oxr-convert.ts` 单行选项分支 | `tests/oxr-dedupe.test.ts` + `npm run key-books:update` 重转 |
| 2026-12-16 | fb #10 p36 q1 选项图缺失 | OXR 整块漏识 | `corrections/2026《高考必刷题•》新高考版.json` insert img | `tests/corrections.test.ts` + `missing-image` |
| 2026-12-17 | fb #20 2023 合订本 p16 q2 选项排版乱 | OXR choice 内嵌图（C 公式图）被估到 A 行；B/D 标签与分式被均分拆行 | `corrections/【4】…-OXR.json` `replace_region`（回页图核对） | `inline-image-at-origin` 基线下降 + 单测 `replace_region` + 截图审板 |
| 2026-12-17 | fb #21/#22 2023 合订本 p18 q11 图太小/遮挡 A 选项 | v²-x 内嵌图被放到选项块左上角且缩到 70×54pt；B 选项丢「时」 | 同上 `replace_region`（图回到右侧 105×79pt，A/B 选项重排） | `option-image-overlap` + 截图审板 |
| 2026-12-17 | fb #23 2023 合订本 p16 q5 图遮挡选项 | 管示意图被放到右栏左缘；选项行均分错位 | 同上 `replace_region` + 导出器 OCR 过时候选过滤 | `option-image-overlap` + `stale-ocr-fill` + 截图审板 |
| 2026-12-17 | fb #19 重点书随算法自动更新 | 旧快照不随算法更新；清单平铺难找 | `key-books.json` + `scripts/key-books-update.ts` + `/api/docs` 分组 + final 页跳转清单 | `stale-snapshot` + `tests/key-books.test.ts` |
| 2026-12-17 | fb #26（`fb-20261217T041926-o6hu`）OCR 补行大量假阳性（已有内容也补上去） | `ocr-page-fill` 锚点对标点/全半角差异敏感 ⇒ 已覆盖整行被当漏读片段分配给洞；导出器旧守卫只看几何覆盖 | `scripts/lib/ocr-fill-guard.ts`（几何+内容+碎片三守卫，主链/profile 导出器合并与落盘前各跑一次） | `tests/ocr-fill-guard.test.ts` + `ocr-fill-false-positive` + `stale-ocr-fill` 基线 0 |
| 2026-12-17 | fb #26 同反馈：选择题缺选项（2023 合订本 p16 q5 缺 A）需脚本自动发现并补上 | 选项 A 上游 OXR 整行漏识；引擎只标 `选项缺键` 进人工复核；fullText 兜底若验行序会把别题选项贴过来（p89 q5 三选项反例） | `scripts/lib/ocr-option-repair.ts` + 导出器切题后调用重跑；注入块 `ocrRepair` 关闭 OCR 补行提示仍保留（4 处渲染层同步） | `tests/ocr-option-repair.test.ts`（含行序误配反例）+ `stages.json.ocrOptionRepairs` |
| 2026-12-17 | fb #26 同反馈：反馈截图只支持一张、添加第二张覆盖第一张、清除不能选张 | 前后端单值 `shot` / `shotDataUrl`；`takeFiles` 只取第一张 | `scripts/feedback-write-guards.ts`（`shots[]`、`SHOT_MAX_COUNT=6`、`parseShotDataUrls`、`shotFileName` 序号）+ `scripts/view-server.ts` 多张落盘/失败清理 + `final/feedback.js` 追加多张+逐张清除+列表多图展示 | `tests/feedback-write.test.ts` + `tests/feedback-api.test.ts` 多截图用例 |

| 2026-12-18 | fb #29（`fb-20261217T053153-8cju`）2023 合订本 p26 q7 内嵌图太小且压住 A 选项 | OXR 内嵌图无几何，旧 oxr-convert 按块左上角+30%块宽估算（72×36pt 叠 A 行） | `scripts/lib/inline-image-place.ts`（PNG 解码+NCC 模板匹配，px×72/150=pt）+ 导出器页图后校准 `imgPlaced`；`stages/reconstruct.js` 对 `imgPlaced` 不缩图、文字收窄 autoHeight 绕排（+排除小图标/em<4 短标签） | `tests/inline-image-place.test.ts`（PNG/定位/批量/页名兼容）+ `tests/render-feedback-fixes.test.ts`（imgPlaced 不缩图绕排）+ 截图/`audit:geometry` p26 零违规 |
| 2026-12-18 | fb #30（`fb-20261217T061655-zfzc`）p16 回归：D 选项折行→顺延把 q6 推出页底裁切 | KaTeX 公式宽 1~3% 触发 `availPt*1.02+1` 折行分支；旧几何红线无折行增长/页底裁切，审计字体未就绪采样假绿 | `reconstruct.js#appendBlockNodes` 轻微超出（≤15%，右栏选项/非统一字号）缩字装一行不折行；新增 `wrap-growth`/`page-overflow` 不变量 + 变异自检；`audit-geometry.ts` 等 fonts.ready+两帧 rAF、CDP 超时、每册独立 Chrome；`daily` 体检 `inlineImageMissed` | `tests/geometry-invariants.test.ts`（两规则注入+合法收窄豁免）+ `npm run check` EXIT 0（904 例，凭证 `c0952270edd19d08`，audit:geometry 2106 页 0 新增） |
| 2026-12-18 | fb #31（`fb-20261218T023939-rx70`）2023 合订本 p31 第4/5题配图缺失 | **非代码回归**：`oxr-response.json page_num=30` 仅 3 个图 URL（Q1/Q2 figure + Q3 choice 内嵌图），Q4/Q5 图无任何块/URL；12-16 备份同 3 图；旧门禁盲区（raw choice bbox 盖住图区） | `corrections/【4】…-OXR.json` 两条 `insert img`（150dpi 页图裁图）+ `imgPlaced` 透传（src/profile corrections/types/export-stages） | `audit:missing-figures`（`scripts/missing-figure-baseline.json`）+ `tests/missing-figures.test.ts` + 截图/`audit:geometry` 0 新增 |
| 2026-12-18 | fb #32（`fb-20261218T054739-3laz`）2023 合订本 p35 第9题 / p36 第5题配图缺失 | 同 #31：OXR 上游漏图（无 figure 块/URL）；且检测器二维公式宿主阈值 15% 把 Q5 图（选项含 `\sqrt{3}` 覆盖 21%）误杀 | `corrections/【4】…-OXR.json` 两条 `insert img` + `imgPlaced`；`scripts/lib/missing-figures.ts` 阈值 15%→60% | 单测补「浅重叠不得误杀」+ 基线重登记；截图/`audit:geometry` 0 新增 |
| 2026-12-19 | B-125 闭合：另一 4 册混合补图 rollout + p62/p159/p190 溢出 + p24 拆图 + p76 公式碎片假图 + p55 统一字号新折行 | 免费 OXR 把行内二维公式误检成 Picture（p76/p64）；p55 消除裁切回退后统一字号 12.6pt 使 D 选项超栏宽；绕排单行块折行挤页底 | `stages/reconstruct.js`（imgPlaced 单行缩字 + `unifiedNoWrapLimitPt` 上限）；`scripts/lib/hybrid-figures.ts`（超大拆图）；`scripts/lib/missing-figures.ts`（公式碎片过滤）；2026/教材/高考/27版 corrections 自动补图（3/51/25/99） | 逐册 `audit:geometry` 0 页新增（基线 666→505）；漏图基线 1040；截图复核；`tests/hybrid-figures` 6 / `missing-figures` 7 / `render-feedback-fixes` 11 |

## 4. 重点维护书籍自动更新（`npm run key-books:update`）

清单唯一真相：仓库根 `key-books.json`（5 套 × 题册/答案册 = 10 本）。
命令逐册执行（可并行 `--jobs N`，默认 3）：

1. **重转 layout**：复用 `data/out/<doc>/oxr-response.json`（不调 OXR API、不花额度）跑当前 `oxr-convert.ts`；
   先写临时目录，图片下载失败（`imageFail>0`）整册放弃、保留旧 `layout.json`/`images`（绝不拿 `missing.png` 覆盖好图）。
2. **重导快照**：OXR 册走 profile 导出器，其它走主链导出器（自动应用 `corrections` / `ocr-headings` / `ocr-answer-repair` / `box-note-guard` / OCR 过时候选过滤）。
3. **刷新 meta**：`daily.ts --meta-only`（重算体检摘要与 `build.builtAt`）。
4. **重跑配对**：全部册完成后跑一次 `bank-all.ts`。
5. **报告**：`data/key-books/report.md`、`data/key-books/last-run.json`。

选项：`--only <docId>[,<docId>]`（只更新指定册）、`--no-convert`（只重导快照）、`--no-bank`（不重跑配对）、`--list`（列清单与新鲜度）。

## 5. 相关单测与门禁
- `tests/key-books.test.ts`：清单结构、9 项检查防死门（合成数据种问题必命中，含 `ocr-fill-false-positive`）、基线对比（增加=回归/减少=改善/持平=通过）。
- `tests/corrections.test.ts`：`replace_region` 结构与命中、全部 corrections 干跑 0 未命中。
- `tests/feedback-write.test.ts` / `tests/feedback-api.test.ts`：`set-status` 载荷、服务端往返（fixed/open/非法 400/不存在 404）；多截图 `parseShotDataUrls` / `shots[]` 落盘 / 旧单张兼容。
- `tests/ocr-fill-guard.test.ts` / `tests/ocr-option-repair.test.ts`：OCR 候选三类假阳性守卫；缺选项候选/fullText 补回与反例。
- `tests/render-feedback-fixes.test.ts`：图注绕排 / 选项跨中线换行 / 题目标注小图标（渲染层）。
- `npm run check`：T3 末段包含 `npm run regression:check`。


## 6. 显示几何不变量（真实浏览器，防未知回归，2026-12-17）

数据级检查看不到「DOM 真实布局」——2026-12-17 回归（整页顺延按原 bbox 判，选项列已把 4 选项搬同行）在数据层/单测全绿的情况下让成品页 D 选项掉行压题。补上几何层：
- **命令**：`npm run audit:geometry`（已并入 `npm run check` 末段；全重点书全页，~48s）。
- **规则**（`scripts/lib/geometry-invariants.ts`，独立性质 oracle，不复算布局公式）：
  `option-rows` / `option-missing`（选项组按 cols4/cols2 成行成列）、
  `no-upward-shift`（非选项块不得整体上移；按卷 marker 小图标例外）、
  `x-shift-without-resize`（text 块未改宽不得横移；图片绕排让位豁免）、
  `order-monotonic`（不同原始行之间显示 top 不得回退）、
  `new-overlap`（原 bbox 不重叠而显示框大面积重叠）、
  `wrap-growth`（原单行块 bbox 高 ≤22pt，显示高 >1.55× 原高且显示宽未收窄 ⇒ 折行增长；合法绕排收窄豁免；2026-12-18 反馈 #30 扩围）、
  `page-overflow`（任何显示块越出页底/页右 >1.5pt；内容被 `.canvas{overflow:hidden}` 裁切；2026-12-18 扩围）。
- **基线**：`scripts/geometry-baseline.json`（2026-12-19 收紧后登记既有遗留 **505** 条（原 666；2023 合订本 307→152、27版主书 62→56，其余不变：2026新高考版 128 / 深度解析 32 / 2023 合订本 152 / 教材基础练 64 / 6维解析册 38 / 高考基础练 35 / 27版主书 56）；逐册与原基线对比 0 页新增；治理跟踪 B-123）。新增违规 = exit 1（列出前 40 条 + `tmp/geometry-audit/report.json`）；违规减少 = 提示用 `--update-baseline` 收紧；**不得**未查明原因直接洗白。
- **自检防死门**：每次审计先跑内置变异自检（合成页注入 7 类违规，逐一必须被抓；否则 exit 3）。采样前等 `document.fonts.ready` + 两帧 rAF（防 KaTeX 字体异步折行假绿）；每册独立起停 Chrome + CDP 120s 超时（防第 6 册起浏览器膨胀挂死）；缺 Chrome/服务 exit 2。
- **属性测试**：`tests/geometry-invariants.test.ts`（`layoutOptionGroup` 40 随机组同行/不重叠；`planOverflowShifts` 恒等律 60 随机组零位移、撑高只等量下推同栏后续块；检查器 5 类注入必抓/容差边界/cols2 对齐/marker 豁免）。
- **环境**：需要本机 Chrome（`CHROME_PATH` 可指定）；无 Chrome 或服务起不来 exit 2（显式红，不静默绿）。
- **边界**：管块级显示框几何，不管字形观感（公式外观等仍靠 `tests/katex-display.test.ts` 与截图审板）；只覆盖 `key-books.json` 内的书（新重点书自动纳入）。
