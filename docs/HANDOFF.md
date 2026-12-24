# HANDOFF — 跨 Agent 交接入口

> **本文件是任何 Agent（不论平台/产品）接手本项目的唯一必读入口。**
> 目标：新接手者只读本文件 + README 即可安全上手；细节按「文档地图」按需取。
> 📌 **待办台账在 [`docs/BACKLOG.md`](BACKLOG.md)** —— 什么没做、什么不做（含原因）只在那里维护；
> 本文件管「当前状态与风险」，两者分工，勿抄两遍。
> 维护规则：每轮有实质进展后更新「当前状态」与「未闭合风险」两节；事实必须可复现
> （有命令、有页图、有提交号三者之一佐证），推测必须显式标注。

> ⚠️ **工作线已收敛（2026-11-02 合并）** —— `feature/oxr` 已并入本线，`main` 随后 fast-forward。
> 下表保留分叉时的状态，是为了读懂旧提交与旧文档；**别再照它切分支**。
>
> | 线 | 位置 | 合并时状态 |
> |---|---|---|
> | `main` | 本仓库目录 | 快进前 `68d805c`；本线是它的直系后代 ⇒ `--ff-only` 合入，零冲突 |
> | `feature/oxr` | worktree `…/Worktrees/question-seg-engine/feature-oxr-6b3489a1` | 2026-11-02 已并入本线（10 个冲突，逐文件处置见合并提交说明） |
> | `feat/pick-classify` | 本仓库目录 | iPad 挑题归类 v2（Step 1–12 完成） |
>
> **合并后当前值以 `npm run check` 输出为准**，本文不写死数字（写死的已过期两次）。
> 多会话并行注意 `tasks/lessons.md` **L4**（产物目录/测试副本）与 **L5**（测试只许跑副本）。

- **合并前各线快照（历史，勿当现状）**：`feature/oxr` @ `e19e9fb`（2026-10-30 22:04 会话交接：
  测试 357 例 / 配对 420 条 / 渲染基线 7 卷）；`feat/pick-classify` @ `6cc6185`（测试 355 例）。
  oxr 线交接包：[`docs/dev/bgx/reports/2026-10-30-2204-REPORT-会话交接给下一位Agent.md`](dev/bgx/reports/2026-10-30-2204-REPORT-会话交接给下一位Agent.md)

## 0. 当前交接（2026-12-14 · B-103 组卷页排版与成品页对齐已完成）
**2026-12-23 物理_高考基础练成稿修复第一批（`DECISIONS §157`）**：
- 新增 `scripts/lib/paragraph-repairs.ts` + `tests/paragraph-repairs.test.ts`：补回 OXR 漏掉的题首题号、把粘到下一选项字母前的 `$公式$` 归还原选项、合并孤立选项字母；`scripts/oxr-convert.ts` 接入，10 册快照已用当前代码重导刷新（网络不可用时用 `--no-convert` 重导 `layout.json` 已修复的册，仅 `物理_高考基础练` 本轮完成 layout 重转）。
- `stages/reconstruct.js` 右栏选项允许含 `\sqrt` 二维公式自适应换行，修 p6 第1题 B 选项被右缘截断。
- 截图复核 p5/p6/p24：题号恢复、选项不再串行、p6 B 选项两行完整；`unpaired` 基线按恢复出 8 道缺答案题登记 48→56（matched 367 未变，总题数 367→375）；`stale-snapshot` 0；`npm run check` 以本轮为准。
- 矢量图：p5 圆周轨迹图（第2题）与 a-t 正弦曲线图（第3题）经原卷页图裁图 + corrections `insert+imgPlaced` 补回，已重导截图确认；专题横幅/虚线框等装饰样式仍待后续。


**2026-12-22 A 像素真值行接入主链 + 10 册重导 + B-129 彩色还原收口（`DECISIONS §156`、`B-128/B-129 DONE`）**：
- **A 接入**：`scripts/oxr-convert.ts` 用 `page-pixels.ts#renderPageGray` 按页懒渲染 300dpi 原卷灰度 → `pixel-lines` 取真值行；仅当对齐消费全段文本且宽度/换行/行平衡全过时替换 `wrapByWidth`，否则退回旧折行（`pixelLines.fallback` 计数）。
- **新守卫**：`pixel-lines.ts#lineWidthsBalanced`（任意行估算宽 > 墨宽×2.5+24pt 即拒收；保留墨宽 16% 下限；单行直通），修 2023 p149/p231、高考基础练 p36、27主书 p120 四类「长文本配窄带压穿右栏」；`tests/pixel-lines.test.ts` 17/17。
- **10 册重转/重导完成**：9 册重转（高考基础练答案册仅重导刷新）；颜色后处理 10 册完成。
- **B-129 彩色**：`scripts/lib/page_colors.py` + `scripts/export-colors.ts` + `stages/reconstruct.js`；本轮修 `mx<250` 漏纯青徽章（27ans p82/p246）、题号徽章只染前缀、无徽章时不满行染浅蓝。27ans 着色块 541→3590。
- **审计基线**：`audit:geometry` 379→**166**（wrap 111 / page-overflow 41 / order 5 / overlap 3 / col-gutter 5 / x-shift 1 / no-upward-shift 0），29 页换页新增逐页核对为旧账重排/字号收敛；`audit:fidelity` 20 页基线更新（墨量比回到 ~1.0；p141 栏沟 5.76、教材 p154 行位 71.43 已截图复核）。基线已 `--update-baseline` 收紧；`npm run check` 全绿后提交。
- **项目 skill**：`.workbuddy/skills/qseg-layout-fix/`（SKILL.md + pitfalls + diagnose-page.ts + verify-book.sh），`AGENTS.md` 已登记；`.workbuddy` 提交需 `git add -f`。
- **遗留**：`B-130` 5 条 column-gutter 残差（数据修复）；`B-131` 答案字母缺失（OXR 上游漏字）。


**2026-12-22 column-gutter 1042 条旧压栏收敛（第二顺位完成，`DECISIONS §155`、`B-128`、`B-130`）**：
- **问题**：1042 条既有 `column-gutter` 的原始 bbox 全都没有越过右栏左缘，是渲染后真实墨迹越过自身 bbox（中位 9.5pt、p90 33.4pt、最大 766pt）；根因是选项统一字号绕过 `clampByWidth`、二维公式豁免夹子、静态 em 宽度模型比浏览器实测窄 3%～15%。
- **修法（`stages/reconstruct.js`）**：新增内部 `fitTextToBox(root, p)`，在 `applyOverflowShifts` 字体就绪后按与审计 I9 完全同源的判据，用 `.txt` Range 实测墨迹把左栏越沟文字按比例缩进自身显示框（只缩不放、不改高度不顺延）；收缩比 <0.45 的 OCR 错配块跳过登记 `needs_review`。
- **实测（2106 页）**：`audit:geometry` 的 `column-gutter` **1042→5**，总违规 **1416→379**（其余规则不变），**0 新增**，基线已收紧到 379；分册：2026 新高考版 93→0、深度解析 285→0、2023 合订本 91→0、答案册 257→0、教材基础练 35→0、6维解析册 84→3、高考基础练 73→0、高考基础练-答案解析 56→2、27版主书 68→0、27版答案解析 0。
- **仍遗留**：5 条残差为 OCR 跨栏整段重复块（6维解析册 p69 i16 / p99 i42 / p119 i13；高考基础练-答案解析 p17 i42 / p37 i13），登记 `B-130` 待数据修复；A 仍未接入 `oxr-convert.ts`；`B-129` 彩色徽章按第三顺位未动。截图对比 `tmp/gutter-shots/pair-*.jpg`（before/after）。

**2026-12-22 用户批注定优先级 + A 像素真值行算法稳定化（`DECISIONS §154`）**：
- **用户批注顺序**：① A 像素真值行算法先稳定（原话「不稳定的东西接入还会有别的麻烦」）⇒ 暂不接入 `oxr-convert.ts`、不替换 `wrapByWidth`；② `column-gutter` 1042 条旧压栏第二顺位；③ `B-129` 彩色徽章/底色还原第三顺位、有时间再做。
- **A 稳定化已做**（`scripts/lib/pixel-lines.ts` + CLI `scripts/pixel-lines.ts` + `tests/pixel-lines.test.ts` 15 例，未接入导出主链）：① 图像排除框合并 OXR 图片块 + stages `image` 块；② 有效墨迹改按 RGB 到白距离折算（青色重点字能抓到、浅蓝装饰丝带不误抓）；③ 连通域大跨度图形/波浪线清理；④ 行带碎片合并（含分式内缩窄矮片）；⑤ 新增 `pruneNonTextLines` 剔装饰细带/白字徽章碎点；⑥ 对齐 DP 容错：单行直通、字号兜底、长二维公式放宽 `maxM=14`、2–6 单元并一块、孤立字块跳过、`hardBreak` 软化、窄单元吸收、内容先剥离 Markdown 图片描述。
- **实测（35 页 / 6 本 / 596 段 / 1943 行）**：`failedAlign=0`、空文本行 `0`；此前 11 页基线 192 段与扩展 24 页 404 段均清零。单测 `tests/pixel-lines.test.ts` 15/15。
- **仍待用户拍板的下一步**：A 是否/何时接入 `oxr-convert.ts` 替换 `wrapByWidth`（需读 `origin.pdf` 重导 10 册并先解决答案册三栏/公式密兜底）；`1042` 条压栏按哪册先修；彩色徽章需导出期补颜色字段。

**2026-12-22 成品页保真 A+B 落地（`DECISIONS §153`，报告 `docs/dev/bgx/reports/20261222-REPORT-成品页保真A+B实施与B②⑤⑥体检.md`）**：
- **A 像素真值行底座（只读原型，暂未替换 `wrapByWidth`）**：`scripts/lib/pixel-lines.ts` + CLI `scripts/pixel-lines.ts` + `tests/pixel-lines.test.ts` 8 例；p20 一致 6/9、对齐 11/15；答案册 p50 一致 13/20、对齐 6/13（4 段 cost=null）⇒ 待用户拍板是否接入 `oxr-convert.ts`（需读 origin.pdf 重导 10 册）。
- **B④ 四小修**：填空横线 inline-block 下划线（`stages/latex-display.js`）；`stages/page-fixes.js`（空白块去重合并 / `isChromeBanner` / `lineStartPunctFix` 行首标点悬挂）；长句不放大守卫（`stages/font-metrics.js`，全库 494 块）；`stages/reconstruct.js` 集成；截图复核 p269/p211/2026 p58（`tmp/dbg/b4/`）。
- **B⑦ 表格保底**：`tablePageCropNode` 原卷页图按 bbox 裁切（`b.html` 含 `<img` 或解析不出行）+ `planPipeTables` 拉平竖线表还原网格；教材 p134 / p38 对照原卷一致；`tests/table-render.test.ts` 两例改保底口径；`stages/reconstruct.d.ts` 补声明。
- **B③ 栏边界红线**：`geometry-invariants` 新增 `column-gutter`（双栏页左栏 Range 墨迹越过右栏左缘 +2pt 即红；排除通栏/跨栏块）；`audit-geometry` 采集 `.txt` 墨迹并注入自检变异；全量 2106 页登记既有 1042 条（`geometry-baseline.json` 共 1416 条）。
- **B① 像素尺子**：`scripts/audit-fidelity.ts` + `scripts/lib/fidelity_metrics.py` + `scripts/lib/fidelity-rules.ts` + `scripts/fidelity-baseline.json`（重点 10 册 20 页），已接入 `npm run check` 与 `gates.json`（`pixel-fidelity` T3）；实测墨量比 0.82–1.61、栏沟进墨最高 3.82%、行位覆盖 62.5–100%、彩色比 0–0.089。
- **B②⑤⑥**：`scripts/audit-typography.ts` 300dpi 聚档（正文档 8/8.5/10/10.5/11pt，标题比 1.25–1.55）；标题下限 1.3×基准（`font-metrics.js`，含 profile 同源副本同步）；`scripts/lib/color_regions.py` 原型证据（27版答案解析 p134 q4 蓝徽章 6 区；渲染还原待 B-129）。
- **未闭合（BACKLOG B-128/B-129）**：A 未替换 `wrapByWidth`；column-gutter 1042 条与 fidelity 既有水平待按册收敛；B⑤ 彩色字段需导出期补采并重导；答案字母缺失属上游 OCR 漏字。
- **验证**：`npm run check` 全绿（`tmp/.check-stamp`）。

**2026-12-21 保真体检 +「OXR 无行级坐标」解法验证（只读分析，未改代码；待用户选择方案）**：
- **成品页保真体检（60 页抽样/35 页人眼/12 张取样放大图，报告已发布 `http://127.0.0.1:3425/a/ifhsjho6ltl5oafdadqkext23a/`）**：内容大体齐全、行位准；但 10 类问题：答案字母丢失（27版答案解析 p134 q4，全册 976 题号块 184 无字母，`oxr-response.json` 即无）、填空横线锯齿（`\_` 1,979 块）、正文变大字（2026 深度解析 p58）、表格挤坏/拉平（教材 p134/p38）、页顶提示条成正文（2023 p211）、行首标点（2023 p211）、字偏大 21% 致左右栏相贴（2023 p20；成品 12.73pt vs 原卷 10.5pt；字块宽 10.1–10.8pt 实测）、同页字号忽大忽小（27版主书 p41）、标题不放大、颜色/标签/页眉页脚全丢。主因：OXR 只给文字+**段落级**框、字号按框高/填满框宽反推；补丁链（`wrapByWidth` 拆行→绕排/统一字号/顺延）互相绕过；质量门全是数据/DOM 级无像素对照；PDF 内嵌 255–300dpi 原图未用（页图 121dpi）。
- **行级坐标验证（用户焦点）**：OXR 段落 `content` 无换行；快照每行是 `scripts/oxr-convert.ts#wrapByWidth` 按估算字宽贪心模拟折行。p20 题 7 题干 5 行**断点 5 行全错**；原卷题号悬挂（首行 x0=55.1、续行 67.3pt），现状 5 行全取 53.2pt。**新路**：300dpi 原卷页在段落框内做水平投影切行带 + 列投影切字块（`scripts/ink-lines.ts#splitInkLines` 已有同类能力）——p20 题 7 第 1 行切出 22 个字块 = OXR 22 个单元一一对应，汉字块宽 10.1–10.8pt 直接得原卷五号 10.5pt。DOM 就地注入「像素真值行」（行 x0/x1/y0 + 10.5pt + 真实断行 + `justify`/`textAlignLast:start` + 末行 letter-spacing）：第 1–4 行文字右缘 294.1/293.2/294.4/292.2pt 与原卷墨迹右缘**完全一致**，行内对齐偏差 8.6%→5.7%（`spike/out/cmp-justify2.jpg` 三方对比）。整页：p20 9 段行数一致 6、行左缘一致 1/21、字块吻合 4/21；**答案册 p50（三栏）失败**（行数一致 4/20、左缘 0/14）⇒ 三栏/小字/公式密需整页按栏行带 + 公式规则，暂不可推广。
- **不触已否决**：`N-11` 否的是「换 PP-StructureV3 模型行框混入补行」；像素墨迹行带是原图像素真值非另一模型框。V3 行框不可校准（§110）亦不回头。
- **证据附录**：[`docs/dev/bgx/reports/20261221T221120+0800-REPORT-成品页保真体检与行级坐标方案验证.md`](dev/bgx/reports/20261221T221120+0800-REPORT-成品页保真体检与行级坐标方案验证.md)；原始数据/脚本 `tmp/review-fidelity-20261221/`（`pairs/`、`crops/`、`spike/`，git 忽略）。
- **未闭合/待用户选**：A=像素真值行做行级坐标主方案（先 p20 + 答案册整页按栏切带原型→再定是否替换 `wrapByWidth`）；B=体检建议七项（`audit:fidelity` 像素尺子 / 字号实测聚档 / 栏边界红线 / 四个小修 / 彩色徽章识别 / 标题层级 / 表格保底用原图）。未写 DECISIONS/BACKLOG 编号（待拍板按跨分支编号现算）。报告页「+13~21%」以 **+21%** 为准（报告页未重发）。

**2026-12-21 反馈 #33/#34 三轮：剩余 B-120/B-124/B-127 收口（`DECISIONS §152`）**：
- **p59 q9 叠印（`ghostDuplicateDrops`）**：`stages/block-dedup.js#mergePlan` 新增窄规则——单行短块（≤16pt、归一化≥6字）只与上一行底部轻微相交（overlap ≤0.5×块高）且文本等于上方连续两行拼接子串（且两行总长≥2×候选）→ 视为跨两行错位重复块跳过渲染；全库命中 16 处（均为重复块），p59 q9 block58 消失，原文 56/57 保留。
- **B-120 行尾空括号双画（`redundantBracketDrops`）**：纯括号短块与同行文本尾（以 `（）/()` 结尾）重叠时跳过纯括号块；全库 2735 处双画消除（p85 等页面只剩行尾单对括号）。
- **图内文字叠画 / `\smiles{}` 残留（`imageCoveredTextDrops` + `stripSmilesWrapper`）**：文本块 ≥80% 落在非内嵌图片块内则跳过渲染（全库 249 块，图本身已含文字；2026 深度解析 p34 题4 解析图 blocks 3–11 的 `\smiles{}`/公式碎片清掉，`final5-depth-p34.png` 审板只剩原图）；`stages/latex-display.js` 展示前剥离 `\smiles{...}` 包装（花括号不配对时仅剥命令名不吞内容），答案册/23曲线完整 formula 可正常 KaTeX 渲染。
- **B-124 漏图三分类**：`scripts/lib/missing-figures.ts#classifyMissingFigure` 输出 `figure / formula / decoration`（页眉页脚带或小方块高密度=装饰、压公式文本行≥20% 或小簇紧邻公式=公式、其余=更像配图）；`audit:missing-figures` 文本/JSON 均带分类；5 册 1066 条分类：配图 307 / 公式 229 / 装饰 530（基线键不变，0 新增）。
- **preflight 新鲜度绑定**：`scripts/regression-checks.ts#pipelineSourceMtimes` 导出；`scripts/preflight.ts` 对每册有 `stages.json+meta.json` 的目录追加判定「stages 快照早于任一数据管线源文件 → ⚠ 过期」，与 `regression:check` 的 `stale-snapshot` 同源（避免 questions 新鲜、stages 过期漏判）。
- **验证**：`stages/reconstruct.js` 本轮未改；全量几何审计仍 **wrap-growth 235**、0 `page-overflow`；`npm run check` EXIT 0（939 tests / 939 pass，`tmp/review-20261221/check8.log`）；审板 `final5-depth-p34.png`、`final5-p59.png`、`final5-p85.png` 已核。

**2026-12-21 反馈 #33/#34 二轮收尾：P1 渲染层基线收敛 + q6/p68 实样式达标（`DECISIONS §151`、`B-127`）**：
- P1 `wrap-growth`：`stages/reconstruct.js` 左栏选项由「一律换行」改为允许 ≤7% 宽度误差轻微缩字（`canShrinkToFit=true, shrinkFloor=0.93`，仅真正 >7% 超宽才换行，fb #15/#27 锁定测试不变）→ 全量 `audit-geometry` 违规 332→**235**（全为 `wrap-growth`，其中 234 选项 + 1 p182 i39），无 `page-overflow`/`image-aspect`/`order-monotonic`；`scripts/geometry-baseline.json` 已收紧到 235。
- #34 p68 q4：`reflowAroundImages` 增加「保原图绕排」预扫（单行块、非擦边、按图分组且同栏、按栏底 slack 门控），放不下才退回等比缩图。p68 q4 图片保持原生约 **100×78pt**（DOM 120×93px），选项同字号折行绕排；`applyOverflowShifts`/`renderInto` 增加 `allowWrap` 安全阀（越页底或裁切即回退 `renderInto(false,false)`），全量无溢出（p67/p82 等自动回退旧布局）。
- #33 p59 q6：同上保原图绕排让前 4 行按原图宽度 `whiteSpace:normal` 折行（字号 15.09px 与后文 15.3px 基本一致，不再 9pt）；q7 下移后仍在画布内（余量约 9px，无 page-overflow）。p59 q9 上游重叠文本块叠印仍遗留。
- 新增 `tests/render-feedback-fixes.test.ts` 末 2 例（密集文本绕图保原图同字号；栏底无余量退等比缩图）；`node --test` 24/24 过；`npm run check` EXIT 0（`tmp/review-20261221/check6.log`）。

**2026-12-21 反馈 #33/#34 修复（`DECISIONS §150`、`B-126`）**：
- #33 双绘重影：新增 `scripts/lib/formula-image-dup.ts`（判据：非 `imgPlaced`/非 `inline` image 块，框 26–130×24–40pt，与严格公式文本行重叠 ≥35%）→ 导出主链+profile 在 `guardNonQuestionContent` 前过滤 + `oxr-convert.ts` 上游删块；`StageSnapshot` 增 `formulaImageDups`；`regression-checks.ts` 新增 `formula-image-duplicate` 必为 0 门（`gates.json` T2）。10 册扫描仅 2026 新高考版命中 12 张全删，其余 0。p59 q6 前 4 行当时仍 9pt（题内字号不一致），已在二轮解决（见上）。
- #34 图片留白：新增 `scripts/lib/trim-image-margins.ts`（纯 JS PNG 解码/编码 + CRC32，墨迹阈值 40/边距 1px/最小裁 3px，裁白边写 `<名>-t.png` 幂等保留原图；裁后 bbox 可按 k 等比收紧，框比===图比）；10 册重导统计 trimmed=**7241** / aspectFixed=12 / failed=0（savedPx 累计约 2.5 亿像素）。`stages/reconstruct.js#reflowAroundImages` 非 `imgPlaced` 分支：① 单行块零增长缩字（≥9pt 且 ≥0.5×fs，不折行不撑高）；② 兜底改为等比缩图并修复旧 `Math.max(4,…)` 导致的 4×4pt 框比失真；③ `planOverflowShifts` 修复 `origH+grown` 重复计量（`need = origTopPx + Math.max(origH,h) - nextTopPx`）与 1.5px 假撑高阈值（2026 单册 page-overflow 16→0）。换行方案因全量 page-overflow 162→307 被否决（注释留证）。
- `scripts/lib/geometry-invariants.ts` 新增 `image-aspect`（框比 vs naturalWidth/Height 容差 2%）；`audit-geometry.ts` DOM 采集第 6 列 + 变异自检；`tests/geometry-invariants.test.ts` 加例。全量重导后 `audit:geometry`：**page-overflow 0 / image-aspect 0**，仅余 `wrap-growth` 332 与基线一致（`geo-reone.json`）。`scripts/lib/inline-image-place.ts` 增粗到细模板搜索（`depth` 参数，>4e7 次采样先 1/4 栅格再 ±邻域精搜），教材册导出 30min+→~3min，单测 4 过。
- 基线演练：`regression-baseline.json` 刷新（`option-image-overlap` 138、`inline-image-at-origin` 12 等，均为裁边后 bbox 收紧引起的既有估算命中位移，教材 p19 截图复核显示文字实际绕排无压图；`stale-snapshot` 归零需重导全部 10 册，已 4 并发完成）；`missing-figure-baseline.json` 1040→1066（裁边后 bbox 收紧露出既有图边缘墨迹簇，非新漏图）。`npm run check` 结果见本轮最终 check 日志（`tmp/review-20261221/check4.log`）。
- 遗留见 `docs/BACKLOG.md` `B-127`（p59 q9 上游重叠块、q6 绕排后页底余量偏小、剩余 P1/P2 清单、`\smiles{}` 残留 2026 深度解析 p34）；q6 字号与 p68 图偏小已于二轮解决（见上）。

**2026-12-18 反馈 #29/#30 修复 + 系统性回归红线扩围（`DECISIONS §145`）**：
- #29 p26 q7：`scripts/lib/inline-image-place.ts` 零依赖 PNG 解码 + 原卷页图模板匹配校准内嵌图（px×72/150=真实 pt；p26 图 132.5×66.2pt 原位置）。`inline`/`inlineHost`/`imgPlaced` 贯穿 oxr-convert→normalize→export-stages（profile 同步）；10 本共 569 张命中、6 张未匹配（保留旧估算，记 `stages.json.inlineImages.details`；`daily --meta-only` 体检计入 `inlineImageMissed`）。
- `stages/reconstruct.js`：`imgPlaced` 图不缩图，文字收窄 autoHeight 换行 + 顺延；排除 ≤30×22pt 小图标与 em<4 短标签块（27版 p91/p191、2023 p283 误绕排修复）；自适应换行轻微超出（≤15%）改缩字装行不折行（p16 q6 不再被裁），左栏跨中线长选项保留换行。
- 红线扩围：`geometry-invariants.ts` 新增 `wrap-growth`/`page-overflow`；`audit-geometry.ts` 等 fonts.ready + 两帧 rAF、CDP 120s 超时、每册独立 Chrome；自检变异 5→7 类。基线 `scripts/geometry-baseline.json` 0→666 条既有遗留（B-123；旧 6 规则仍 0）；`regression-baseline.json` 收紧（`inline-image-at-origin` 261→64、`option-image-overlap` 151→146）。
- 验证：`npm run check` EXIT 0（904 测试；audit:geometry 2106 页 0 新增；凭证 `c0952270edd19d08`）；10/10 重点书已重导；独立 Agent 对抗评审已处理必须修项（剩余建议登记 B-123）。反馈 #29/#30 已 fixed。

**2026-12-18 反馈 #31（`fb-20261218T023939-rx70`，2023 合订本 p31 第4/5题配图缺失）—— 非代码回归 + 漏图独立审计**：
- 根因：`oxr-response.json page_num=30` 仅 3 个图 URL（Q1/Q2 figure、Q3 choice 内嵌图），Q4/Q5 图无 figure 块也无 markdown 图 URL；12-16 备份快照也只有这 3 图；全量对比 9 册备份/当前图片块数无减少 ⇒ 不是今早 42cf558/#29-#30 或 KaTeX 回归，是 OXR 上游漏图。旧门禁盲区：`missing-image` 只查已引用文件、`audit:geometry` 只看已渲染 DOM、`inkCoverage` 的遮挡掩码含 raw choice 大 bbox 把图区算已覆盖。
- 修：`corrections/【4】…-OXR.json` 两条 `insert img`（`p031-q4-fig.png` / `p031-q5-fig.png`，origin.pdf 150dpi 页图按墨迹边界裁出；bbox pt [468.6,236.7,537.5,290.9] / [441.7,634.5,538.5,690.1]）；corrections insert img 新增可选 `imgPlaced` 透传（src/profile 两份 corrections/types/export-stages），p31 两图标 true（不缩图、文字 autoHeight 绕排；不标则 Q5 图被旧让位规则压扁到 49.7×55.5pt）。p31 截图复核 + `audit:geometry --doc=2023` 0 新增。
- 系统性发现（用户要求）：新增 `scripts/lib/missing-figures.ts` + `scripts/audit-missing-figures.ts`（原卷页图墨迹簇 vs image 块认领，题册 5 册，子进程并行 ~20s）+ `scripts/missing-figure-baseline.json`（首轮 1016 条既有候选：新高考版 223 / 2023合订本 102 / 教材 244 / 高考 52 / 27版主书 395；B-124 治理）+ `tests/missing-figures.test.ts`；接入 `npm run check` 与 gates `missing-figures` T3。决策 `DECISIONS §146`。

**2026-12-18 反馈 #32（`fb-20261218T054739-3laz`，2023 合订本 p35/p36 漏图）+ 免费 OXR vs 付费 SoMark 对比实验**：
- 根因同 #31：p35 第9题（河南开封 m/M+滑轮+竖杆图）、p36 第5题（四圆柱夹板图）在 `oxr-response.json` 无 figure 块/URL。`corrections` 再增两条 `insert img`（`p035-q9-fig.png` / `p036-q5-fig.png`，imgPlaced）。
- 检测器修假阴性：`scripts/lib/missing-figures.ts` 二维公式宿主排除阈值 15%→60%（p36 Q5 图被含 `\sqrt{3}` 的选项行各覆盖 21% 被误杀）；单测补例；基线重登记。
- **免费 vs 付费 OXR 配图召回实验**（`docs/evidence/2026-12-18-oxr-free-vs-paid-figure-recall.md`）：2023 与 27版主书同用付费 SoMark 正式版（21 类 schema）；2026 新高考版是早期免费 OXR（13 类 schema），其 223 条候选多为二维码/装饰/公式。9 页样本（6 漏图页+3 对照页）同页图对比：对照页图片数完全相同（6/6、10/10、5/5）；漏图页免费 OXR 检出 7/7、付费 SoMark 0/7 ⇒ **免费 OXR 配图召回明显优于付费 SoMark**。不能直接换源（schema 无 choice/blank/header；免费档 10MB/20 页排队）。方向待用户定：混合补图 / 整册换源重做适配 / 维持 corrections+审计。决策 `DECISIONS §147`。

**2026-12-18 混合补图落地（用户拍板，`DECISIONS §148`）**：新增 `scripts/lib/hybrid-figures.ts` + `scripts/hybrid-figures.ts`（`npm run hybrid:figures -- --doc=<id> [--apply]`）：`findMissingFigures` 候选页 → `qpdf` 拼批（10 页/请求）调免费 OXR → 匹配 `Picture` 块（重叠≥25%、过滤已覆盖/qrcode/尺寸）→ `sips` 从页图裁图 → `corrections` `insert img`（`auto:"free-oxr"`、`imgPlaced:true`、幂等且保留 disabled）。2023 首轮：91 页/148 簇 → 71 张匹配（60 页）→ 候选 148→77、0 fresh；3 页（p62/p159/p190）因绕排增长新增 page-overflow，5 条 auto 条目已禁用（B-125），其余逐页/规则几何净新增 0。其余 4 册题册未跑（B-125 跟踪 rollout）。


**2026-12-17 系统性回归预防落地（用户要求：现有回归测试只覆盖细节，需防未知回归）**：
- 三层防护：`scripts/lib/geometry-invariants.ts`（6 条显示几何不变量，独立 oracle：原 bbox 期望 + 性质，不复算布局公式）+ `scripts/audit-geometry.ts`（无头 Chrome CDP 打开 key-books 10 本全部 2106 页 final 成品页，采所有 `.blk` 真实显示 rect → 判违规 → 对比 `scripts/geometry-baseline.json` 新增=红；内置 5 类注入变异自检防死门）+ `tests/geometry-invariants.test.ts`（检查器自检 + layoutOptionGroup/planOverflowShifts 随机属性测试，含恒等律 60 组）。
- 已接入 `npm run check`（`&& npm run audit:geometry`，~48s）与 `scripts/gates.json`（`geometry-invariants` T3）。基线当前 0 违规（`docs:{}`）。
- 端到端验证：临时把 `applyOverflowShifts` 改回旧调用（3e7465d 形态）→ 审计红多页 `option-rows`（含 p16）；恢复即绿。首轮审计还揪出 KaTeX 字体异步导致 auto-height 折行变高、顺延算早了的 2 处重叠（p38/p177），已修：`applyOverflowShifts` 以 `dataset.baseTop` 复位实现幂等 + `document.fonts.ready/loadingdone` 重算。决策 `DECISIONS §144`，`BACKLOG B-122`。

**2026-12-17 反馈 #27 二轮（`fb-20261217T051638-6kcr`：公式改用 KaTeX）**：
- 用户反馈 D 选项大根号仍不像原书，要求用成熟 LaTeX 渲染方案。落地：`stages/vendor/katex/`（KaTeX 0.19.1 MIT，`katex.js`+`katex.min.css`+20 woff2+LICENSE，920KB，离线无 CDN）；`stages/latex-display.js` 新增 `prettifyLatexForDisplay`（`$...$`→`katex.renderToString`，失败回退旧 desugar；旧 `prettifyLatex` 保持为宽度/审计模型口径不动）；展示 4 处调用点（reconstruct/stages/final/picked）切换 + 4 页 CSS 链接；`.blk .katex{font-size:1em}` 压回原卷字号（越界块 133→138，对比 1.21em 的 169）。锁：`tests/katex-display.test.ts` 7 例。`npm run check` EXIT 0。
- 详见 `DECISIONS §143`。

**2026-12-17 反馈 #28 修复（`fb-20261217T052418-y0da`：p22 第5题 A/B 比 C/D 字小 + 反馈截图悬浮预览）**：
- 字号非「没重导」（展示层运行时算）：p22 q5 A/B 与图 overlap → `reflowAroundImages` 压到 9pt（10.81px），C/D 走选项基准 15.06px；D-140 题内字号统一目标只看原 bbox 宽/中位数且下夹 mn 顶回，非绕排行没纳入。
- 修：`stages/reconstruct.js#unifiedBodyFonts` 接 `reflow`，目标受绕排块可容纳字号上限（仅 em≥6 实质行）约束、下夹取 min(mn, 绕排净字号) ⇒ 目标≤cap 不新增折行（growth=0）。全册模拟仅 5 题受影响（p22q5/p35q6/p59q7/p111q1/p185q4）全部减小；浏览器复核 p22q5 全题 10.8121px、p59/p111/p185 统一 10.81px；p35 因页内既有块 80/81 超底触发整页回退未带入（既有问题）。
- 反馈截图悬浮预览：`final/feedback.js` `#fbk-shot-pop`（悬停/点按放大、点外/滚动/Esc 收起），待提交缩略图 + 我的反馈截图均生效。
- 回归锁：`tests/render-feedback-fixes.test.ts` +1（p22 q5 真实块夹具）；`DECISIONS §143`。

**2026-12-17 反馈 #27 修复（`fb-20261217T051638-6kcr`：p16 题1 选项不在一行【回归】+ 题2 根号套分式渲染错乱）**：
- 题1 回归根因：3e7465d 新增的 `planOverflowShifts` 按 `p.blocks` 原 bbox 判顺延，而选项列还原已把 4 选项从竖排搬到同行（行高 5→8.63pt）⇒ 同行 B/C/D 被当「下方块」逐级推下，D 压住题2。修：`planOverflowShifts` 增 `rectOf/boxHeightOf`；`applyOverflowShifts` 用 DOM `getBoundingClientRect`（含全部重排结果）+ `optionDisplayBboxes` 的 rowH。
- 题2 非 OCR：数据与原书一致；`\sqrt` 的 `.rad` 是行内盒、border-top 画在单行顶部，`\sqrt{rac{..}{..}}` 时横线穿分子。修：`.blk .sqrt` → inline-flex，`.rad` → inline-block。
- 回归锁：`tests/render-feedback-fixes.test.ts` +2 例（cols4 顺延零位移 + 不传参数仍复现阶梯；CSS 断言）；预防口径见 `DECISIONS §142 D-142-4`（下游几何消费者一律用显示几何）。`npm run check` EXIT 0（`30cc8b7992bcd4c7`）。反馈 #27 回写 fixed+reply；既有「重复括号」登记 B-120。

**2026-12-17 二次增补（2023 合订本反馈 #24/#25：字号统一 + 整页顺延）**：
- #24（p17 q5 行字号不一致）：`stages/reconstruct.js#unifiedBodyFonts` —— 题内字号极差 >1.22× 时统一到
  `min(baseFont, 各行宽度拟合中位数)`（排除图注/标签/单字；原本一致的题零变化），放不下的行自适应换行 +
  页底裁切安全阀（预测/实测超页高即回退原字号重画）。**按卷规则 `body-font-unify` 先仅 2023 合订本启用**
  （全量模拟其他书每本 200~490 题会触发，未逐本审板前不全局开）；284 页自动审计裁切块不增（122→122）、重叠 1468→1464。
- #25（p20 q7 题干压上一题末选项）：`planOverflowShifts` 纯函数 + `applyOverflowShifts` 改为整页分栏扫描
  （撑高块增量跨题顺延同栏后续块）；`corrections/【4】…-OXR.json` 追加 p20 D 选项两块文本合并（回页图核对）。
- 单测 `tests/render-feedback-fixes.test.ts` +2；截图复核 p17 q5 全行 14px、p20 无重合；反馈 #24/#25 回写 fixed+reply。
- 用户优先级规则已记入用户级 `MEMORY.md`（可代码泛化=高优；单页排版修补=低优/可容忍）；既有遗留（行内 `\frac` 超框、
  OCR 候选碎片叠字）登记 `B-118`。决策 `DECISIONS §140`、`BACKLOG B-117/B-118`。

**2026-12-17 反馈 #26 修复（`fb-20261217T041926-o6hu`：OCR 假阳性 + 缺失选项 + 反馈多截图）**：
- OCR 候选守卫 `scripts/lib/ocr-fill-guard.ts`（主链/profile 共用，合并后与落盘前各跑一次）：几何覆盖 >50% / 文本已在页面块中（含仅标点全半角差异）/ <3 字碎片 → `accepted:false`；2023 合订本 accepted 1661→43。
- 缺失选项自动补回 `scripts/lib/ocr-option-repair.ts`：choice 题缺 A–D 键时按 OCR 候选同 raw 并集几何或 fullText 唯一未覆盖行（并守行序归属）注入块（`fromOcr+ocrRepair`，重跑切题）；2023 合订本 p16 q5 补回 A 后质检原因清空；2026 新高考版 p150 q3 兜底补回 A（回页图核对正确）。p89 q5 原书只有 A/B/C，已被行序守门拒绝（防误配）。
- 反馈多截图：`shots[]`（最多 6 张，`FEEDBACK_MAX_BODY=36MB`）、逐张清除按钮与追加不覆盖；旧 `shot` / 单张请求兼容。
- 回归基线：`stale-ocr-fill` 258→0（收尾守卫覆盖 table-v3 后插块），新增 `ocr-fill-false-positive`=0；`npm run key-books:update -- --no-convert` 重导 + meta-only + bank:all 4481 条通过。

**2026-12-17 增补（反馈三项增强 + 重点书自动更新/清单/回归检查 + 2023 合订本反馈修复）**：
- **重点维护书籍清单**：仓库根 `key-books.json`（10 本 = 5 套题册/答案册）唯一真相；`scripts/key-books.ts` 读取；
  `/api/docs` 增 `keyBooks` 与每册 `keyBook/keySeries/keyTitle/keyRole` 并置顶；final 页书籍切换改为自定义菜单
  `#doc-pick-btn/#doc-pick-menu`（重点书按系列分组置顶=跳转清单；「其他（历史/实验，43 本）」折叠子目录默认收起），
  `#doc-pick` 保留为隐藏状态源；反馈面板卷下拉同步分组。
- **自动更新**：`npm run key-books:update`（`scripts/key-books-update.ts`）：逐册复用 `oxr-response.json` 重转 layout
  （零 OXR 费用；图片失败整册放弃）+ 当前导出器重导 + `daily --meta-only` + 全部完成后 `bank:all`；报告
  `data/key-books/report.md`。2026-12-17 实测 10/10 成功，配对无回归（2026 1042/1042、2023 1152/1152、高考 310/310、
  27版 945/967、教材 597/623）。
- **回归问题检查清单**：`docs/REGRESSION-CHECKLIST.md` + `npm run regression:check`（`scripts/regression-checks.ts`
  + `scripts/regression-baseline.json`，9 项数据级检查按册对比基线，已接入 `npm run check` 与 `gates.json`）。
  既有同类问题（其他书 choice 内嵌图等）如实登记基线，不假装已修；新增修复须收紧基线，禁止 `--update-baseline` 洗白回归。
- **2023 合订本反馈 #20-#23**：`corrections` 新增 `replace_region`（`src/corrections.ts`+profile），
  `corrections/【4】…-OXR.json` 三条区域重排（p16 q2/p16 q5/p18 q11，回页图核对）；导出器过滤被原生块覆盖 >50% 的
  过时 OCR 候选；`reconstruct.js` 增 `correctionStyle`（成品页默认不画琥珀修正框，勾审计标记才显示）；反馈库回写 fixed+reply。
- **反馈功能**：点击反馈条目自动跳页（成品页滚 `#pg-N` / 对比页触发 `#page-jump` / 跨卷先切卷）；展开体复选框手工
  标记已修复（新动作 `set-status`，fixed/open 往返）；新建反馈默认当前查看页码（`currentViewPage` + MutationObserver 跟随滚动/翻页）。
- **未闭合**：`oxr-convert` choice 块内嵌图通用估算未重写（B-116，其余书同类页登记在回归基线）；
  B-112 未配对 48 条（27版 22、教材 26）仍待逐页治理。依据 `docs/DECISIONS.md §139`、`docs/BACKLOG.md B-113..B-116`。

**2026-12-16 12:11 交班给下一位 Agent（bgx 复查）**：
- **已落盘/已推送**：`main` HEAD = `77f3e4a`；`npm run check` 退出 0，凭证 `91a5f6193d373982`，
  `bank:all` 合计 4110 条（唯一键 0 重复、内容尺子全达标）。`docs/DECISIONS.md §133/§134`、
  `docs/BACKLOG.md B-106..B-112`、`.workbuddy/memory/2026-12-16.md` 是权威记录。
- **工作区保护**：`git status` 仍有上一会话遗留的展示层未提交文件
  （`final/*`、`stages/index.html`、`stages/reconstruct.*`、`stages/stages.js`、3 个 `tests/*`、
  `.agent/specs/unpaired-review.md`），本轮未触碰；下一位也不要顺手提交/清理。
- **第一优先（P1，B-112）**：27版剩余 83 条未配里约 60 条源自答案册题号徽章漏识别——
  `layout` 块首丢「题号+答案字母」（如 p11 专题1 `1. B 突破点…` 只剩 `突破点x-t…`，章1 组缺 #1/#5），
  整页 OCR 全文有原行但 `injectOcrFullTextLines` 按「下一行锚点」找不到落点被跳过（该轮 194 处 skip）。
  建议：无题号答案块用 OCR 行与块文本尾部归一化对齐做块首补回（可走 `corrections` `replace_text`
  前缀恢复，避免扩 `matchGluedQuestionNumber` 牵动全库 golden），每次改动后重跑 `bank:all` 看 884→?。
- **第二优先（用户新提供，未完成）**：用户已开启笔记本并允许局域网使用**本地 PP-StructureV3**，
  「线上延迟严重时改用本地」。当前状态只到**连通性与环境摸底**：`~/.ssh/config` 有 `Host laptop`
  → `192.168.2.35`（Windows 主机 `john57411`，用户 `wangw`）；本机 Bash 沙箱直连局域网会被
  “No route to host”，需用 `dangerouslyDisableSandbox` 或等效非沙箱网络环境；SSH 已验证可登录。
  笔记本 `Get-NetTCPConnection -State Listen` **没有** OCR/PaddleX 服务在监听（只有 22/SSH、
  打印/系统服务）；存在 `C:\Users\wangw\{.paddlex,ppenv,ppenv-vl,ppseg,py312}`；无 WSL，docker 无输出。
  下一步：在笔记本上找到/启动本地 PaddleX `PP-StructureV3` 服务（端口/路径未知），确认 API 契约后再
  与 `scripts/paddle-client.ts`、`scripts/paddle-structure-audit.ts` 对齐；**不要直接替换**主流 OCR：
  `BACKLOG N-11` 已定案不同模型行框互不一致、不混用补行链路。可用助手（在 gitignore 的 tmp 下，
  可能已失效）：`tmp/produce-check/ps-run.mjs` 将 PowerShell 脚本 UTF-16LE base64 经
  `ssh laptop powershell -NoProfile -EncodedCommand …` 执行，避开 cmd 引号问题。
- **其它未闭合**：`B-107` 高考基础练缺对应答案册（6维解析册属教材基础练，需用户提供）；
  `B-109` 大扫描件 OCR 超时（`PADDLE_JOB_TIMEOUT_MS`/`--no-ocr`）；`B-111` produce 跨文件内容去重/
  引擎新鲜度。`B-110` 面板判定键已修（截图与判定 POST body 已验）；旧无 qid 判定键不兼容留档。
- **接手动作**：先读本 §0 → `docs/DECISIONS.md §133/§134` → `docs/BACKLOG.md B-107..B-112`，
  再 `git status`/`npm run check` 确认基线；单步实施、每步证据落盘，勿以聊天作唯一台账。

**2026-12-16 增补（B-107/108/110 配对率修复）**：① **章标题装饰横幅漏识**：答案册章标题被
OXR 返回成 image 块（无文字）⇒ 后续题沿用上一章、配对按章门控全灭。新增主链/profile 共用
`scripts/lib/ocr-headings.ts`：从 `ocr-page-fill.json` 页首 1–2 行补章标题（章号去重、
几何沿用同文档已有章标题中位数、`fromOcr` 候选）；3 个连 OCR 也读不出的章标题走
`corrections/物理-高考必刷题合订本27版-答案解析.json`（p42/p304/p316 已回页图核对）。
实测：`27版主书×答案解析` 186→**884/967（91.4%）**（OCR 补行后答案册 906 题/16 章），
`教材基础练×6维解析册` 544→**598/633（94.5%）**（补第8章标题）。② 人工核查面板判定键
`pageKey` 带 qid（B-110），每条显示「问题（未配对 / 质检待复核）」。③ 剩余 27版 83 条未配
主因是答案册题号徽章漏识别（B-112，layout 块首丢题号+字母、OCR 有但补行锚点找不到），
待做块首补回。④ `高考基础练` 配对 0 复查为**缺对应答案册**（B-107，6维解析册属教材基础练）。
⑤ `npm run produce` 帮助已注明 `PADDLE_JOB_TIMEOUT_MS`（大扫描件 OCR 轮询上限）。
门禁 `npm run check` 全绿（提交号见 git log 当日）；依据 `DECISIONS §134`。

**2026-12-16 增补（B-112 自动化补回 + `repair:pair`）**：新增共用 `scripts/lib/ocr-answer-repair.ts`
（OCR 前缀补回 / 幽灵块删除 / 页尾标题规范化注入 / 结构兜底，报告写 `stages.json.ocrAnswerRepairs`），
主链与 profile 导出器都调用；新增 `scripts/lib/pair-repair.ts` + `scripts/repair-pairing.ts`
（`npm run repair:pair`：重导缓存 layout → 可选 `--ocr-missing` → 重跑 bank-all → 报告），并接入
`produce.ts`（配对 <100% 时自动修一次）。实测：`23必刷题 3` 62/63→**62/62（100%）**（旧快照重导消掉
`1 所示` 假题）；`27版主书×答案解析` 884→**944/967（97.6%）**（答案册 906→977 题；OCR 前缀 221 /
幽灵 23 / 页尾 8 / 结构 26）；教材基础练仍 598/633（6维解析册框内编号假题）、合订本-OXR **1152/1152（100%）**（p172 第2题标题 corrections 补入）。剩 24 未配见 B-112；依据 `DECISIONS §135`。

**2026-12-16 增补（B-106 一键数字化生产 `npm run produce`）**：新增
`npm run produce -- <题册.pdf> <答案.pdf>`（或 `--manifest pairs.json`）：文件校验 → 逐册
`daily --parser oxr`（已有完整 OXR 产物自动跳过）→ 显式绑定登记（冲突不覆盖、失败回滚）→
`bank:all` 配对 → `.unpaired.json` 人工核查清单（并入 `needs_review`，`kind` 区分）。报告落
`data/produce/report.md` / `last-run.json` / `ledger.jsonl`。同时修正 `oxr-client` 正式版页数上限
2000→**300**（实测服务端 `code=1132 文件最大支持 200M/300 页`）。清单内未生产实测：
`物理_教材基础练` 544/633（待核查 103，绑定已登记）；`27版合订本主书×答案解析` 186/967
（待核查 784，覆盖率 19.2% 告警）；`物理_高考基础练` 生产成功 156页/313题但配对 0（专题体例
chapter 空，绑定已回滚）；待办 `B-107/B-108/B-109`。证据 `DECISIONS §133`、`tmp/produce-check/`。
注意：工作区仍有上一会话未提交的展示层改动（`final/` `stages/` `tests/` 10 文件 +
`.agent/specs/unpaired-review.md`），本次未碰、未提交。

**一句话**：组卷页 `/picked/` 已重写为「成品页整页母版裁窗 + 整体等比缩放」：题目排版
与成品页逐块一致（验收探针 `scripts/picked-verify.mjs` 双题池四视口全绿），不再对单题
子集页重渲染；续排题拆两段、宽块题跨栏整行不缩放、缩到 90% 以下卷面标「缩 NN%」。
`npm run check` 十项全绿（逐脚本单跑记录，798 测试）。

**关键口径**（`DECISIONS §129`，用户定案 2026-12-14）：排版 = 成品页；放不下才等比缩小、
只缩一次；宽块题（原书无真跨栏题，是成品页块越线假象）跨栏整行不缩，成品页排版问题另立
`B-104`。出处清单对借入/孤儿块标 `needs_review`，卷面缩到 90% 以下标「缩 NN%」。

**验收证据**：`docs/issues/B-103-picked-layout-parity-2026-12-14.md`（根因 + 三视角对抗性
审查处置）；`node scripts/picked-verify.mjs --port 4180 --vw 1280,1000,820,768`（副本题池，
含续排/宽块/超高/异常）；真实题池 4173 四视口全绿（inherited 8 块 = 成品页本就溢出、
borrowed 3 块 = 借入豁免，均不计违规）。
机械门 `picked-layout-parity`（T2）锁「不得回退改数补丁」。

**B-105 增补（2026-12-15）**：成品页导出题池先弹框问是否连答案（默认勾选）；无答案题在
组卷页禁止加入（池行禁用 + `⚠无答案` + render 排除出卷面）；挑题模式显性提示本册答案
匹配（三态横幅 `#pick-answer-status`）。规格 `docs/issues/B-105-...md`，决策 `DECISIONS §130`。

**未闭合**：① `B-104` 成品页块越线（根在 `stages/reconstruct.js` 选项统一字号绕过
`clampByWidth`，不在 B-103 范围）；② p102 噪声表与真图重叠（上游 MinerU 误识别，已标
`needs_review`）；③ 云端偏好 `data/out/teach/preferences.json` 为 槽 275/上26/下20/左53/右35
（前个 Agent 调试值，用户可用工具条 ± 调回）；④ iPad Safari 真机抽查 transform 清晰度未做。

**副本验证环境**：`tmp/test-app-b103/`（独立 `data/` 克隆 + `scripts/` 独立克隆 +
`PORT=4180 TAGS_WRITE=0 FEEDBACK_WRITE=0` 只写隔离；真实题池未受影响）。

**一句话**：组卷页 `/picked/` 已是 A4 双栏纸面、题内 renderPaper 保真、槽宽默认
275pt（实测约 78% 栏 scale=1 免缩放）、四向边距独立调节并云端同步、打印前命名、
页脚贴底、片段分页、工具栏吸顶（均已推送 main）。**当前工作区有未提交改动
（4 文件，+315 行）**：子代理正在修最后两个残余缺陷——行末裁字与续段图片重叠，
改动在 `picked/picked.js`（paperForSegment 的 calc 折叠 + reflowSegmentAfterMount）、
`picked/picked-store.js`（新增 imageDisplayHeightPt/needsWrapOf/reflowShiftsOf 纯
函数）、`picked/picked.css`、`tests/picked-store.test.ts`。接手第一件事：
`git diff` 核对这批改动（勿直接丢弃、勿直接提交），跑 `npm run check` 与浏览器
探针验证（`.txt` 溢出 maxOver、续段图底 ≤ 下一行顶、字号与成品页同倍 ~14.6px），
通过后提交并推送；不通过按 diff 内容回退对应文件。

**已推送基线**：`204e1df`（单倍数只缩一次+默认槽 275）。更早：`99e1b09`（四项修
复）、`be6a46b`（四向边距+命名+打印净化）、`ca35f73`（图片压扁修复）、`642d245`
（A4 保真拼版首版）。全量门以 `npm run check` 为准（HEAD 时 775 测试绿）。

**待办（按序）**：
1. 收口上述未提交改动（验证后提交）；
2. 答案页图片消失：`第二章相互作用-答案与解析` 一册 54 个 image 块引用全为
   `missing.png` 占位符（42 条配对受影响），物理图片 123 张都在；需重生成该册
   快照（走正常下载管线，对照同名 `-OXR` 版）后重跑配对——等用户确认再动数据；
3. 同册题干侧无此问题（题册图引用正常）。

**关键参数（勿改口径）**：槽宽默认 275pt、范围 180–320、步长 5；边距四向默认
左右 45/上下 42、范围 20–80、步长 2；缩放 `scale=min(1,槽/原栏)` 只缩不放，
`<0.9` 显式标明；字号==画布倍数==effective 单倍数（曾双重缩放压到四成，已修）。

## 0.0 历史交接（2026-12-10 · 块边框总开关 fb-20261126T022118-4c03 已闭环）

**一句话**：#12 已关闭——全部 stages 视图与 final 纸面模式的文本长条框/图片虚线框默认关，
一个总开关（工具栏「块边框」、`?frames=1/0`、localStorage `stages.frames`，优先级 URL > 记忆 > 默认关）。
final 纸面模式同键同参生效（默认关，`?frames=1` 可恢复）；手机文本流不画框。

**本轮提交**：`767158d`（开关接线）、`b09e23e`（修 final.css 压制规则，改 `:not(.frames-on)` 门控）、
`16ea725`（契约测试）、`3743886`（契约锚点同步）、`f0de2e3`（底座 rules 入库）。
完整门禁 `npm run check` 全绿_EXIT=0（双 typecheck + 全量 test + 渲染/配对审计 + 凭证）。
反馈库 #12 已回写 `fixed`（备份 `feedbacks.json.bak-*`）。

**实现要点**：共享纯模块 `stages/frames-toggle.js`（`resolveFrames`/`applyFramesToCanvases`），
stages 与 final 共用同一解析与记忆键；CSS 两类边框规则收进 `.canvas.frames-on` 作用域；
原料视图标题/公式着色、阅读顺序徽标、分栏虚线、遗漏标记不在开关范围。

**已知限制（登记在案）**：
- 阶段 4（质检列表）整工具栏隐藏，该阶段无画布无框，开关不可见——接受；
- `hgap` 下侧余量窄（p205g39=0.007628）属选项列判据 B-100 监测项，与本开关无关，改 DPI/窗高前须复测；
- 工具生成代码地图（`.qoder/repowiki`、`graphify-out`）保留并定期更新，不删。

**历史交接段（0.0–0.14，2026-10-30 ~ 2026-12-07）已归档**：`docs/archive/handoff-rounds.md`（逐字保留，不作现状引用）。

## 1. 项目是什么（30 秒版）

MinerU 解析结果（`layout.json` 优先，`content_list.json` 退化路径）的**后处理层**：
把一份试卷 PDF 的结构化解析输出，切成「题干 / 选项 / 答案」齐全的题目 JSON。

```
layout.json / content_list.json
   │ normalize.ts    与上游唯一耦合点（换解析供应商只改这里）
   ▼ ParsedDocument
   │ layout.ts       版面层：分栏检测 + 阅读顺序恢复（只认坐标，不认语义）
   ▼ 阅读顺序块序列
   │ patterns.ts     语言层：题号/选项/大题/答案区模式（只认文本形状）
   │ rule-engine.ts  有限状态机切题 + 置信度 + ReviewNote
   ▼ validation.ts   回拼校验（所有策略强制出口）
   SegmentationResult { questions, reviews, stats }
```

- 技术栈：TypeScript ESM、`node:test`、tsx；**零运行时依赖**（devDeps：adm-zip、tsx、typescript、undici）。
- 定位：垂直演进模型起点，代码是生产级姿态。

## 2. 当前状态（事实，非计划）

### 已跑通的两份真实文档（均双栏）

| 文档 | 规模 | 切题结果 | 位置 |
|---|---|---|---|
| 题册 `23必刷题 2相互作用` | 15 页 | **83 题 / 10 组 / 0 缺号 0 重号**，题号覆盖 100% | `data/out/23必刷题 2相互作用/` |
| 答案册 `第二章相互作用-答案与解析` | 23 页 | **167 题 / 25 组**（5 条基线：4 条章标题缺失 + 1 条片段开头缺章） | `data/out/第二章相互作用-答案与解析/` |

- 两份的 `questions.json` / `stages.json` / 原卷页图均在上述目录；`data/` 为运行时产物，git 忽略。
- **日常可用闭环**（2026-10-27，DECISIONS §40）：`npm run daily -- <pdf>` 一条命令完成
  「MinerU 解析 → 导出快照（页图 + 墨迹覆盖率）→ 整页 OCR 补行 → 再导出 → 写 meta.json 体检」。
  成品页的文档清单改为服务端 `/api/docs` **自动发现**（不再硬编码 `DOCS`），顶部显示体检摘要；
  阅读体验三件：**进度记忆**（每册独立，重开回到上次页）、**跳转**（`12` 题号 / `p7` 页码）、
  **全册搜索**（结果带页码与片段，点一条跳过去）。实测：真 PDF 端到端 30 秒出 83 题，
  墨迹覆盖率 3.84%、页图 15 张，与既有产物逐项一致。
- **泛化验证第一轮**（2026-10-27，DECISIONS §41）：`books/` 里的**光学卷**（8 页，手机截图拼接版）
  跑通 `npm run daily`。修好两个通用缺陷（题号墨迹被误判家具级 / 补行不认「题号独占一行」）
  ⇒ 题数 15 → **17**、组 `?|0` 题号 `1,2,3` → `1,2,3,4,5`。**既有两册零变化**
  （83/166 题、墨迹 3.84%/1.52%、内容级 32/44 全不变）。同时暴露 3 个版式缺口（见 §6 第 10 条）。
- **泛化矩阵**（2026-10-27，`npm run report:generalization`）：4 份**原书扫描**卷（直线运动 84 题 /
  2 相互作用 83 题 / 运动和力 62 题 / 曲线运动 67 题）**全部零回退**、题/页 4.1–5.5、墨迹 2.85–4.5%；
  唯一异类是光学卷（手机截图，题/页 2.1、回退 2、墨迹 12.59%）。⇒ §41.3 的三项缺口**优先级下调**：
  只在「截图拼接 + 题号印在栏底」这类输入上触发。
- **多册配对**（2026-10-27，DECISIONS §42）：`npm run bank:all` —— 每本题册按**真章号**配到答案池里
  最合适的册，**144 条**（2 相互作用 83 + 运动和力的关系 61；后者因答案册**含第 3 章**而成立）。
  语义抽查 3 条全对；唯一键 + 归属自检（`quizId` 必须能在该册 `questions.json` 找到）进退出码。
  `check` 已切到 `bank:all`；单册 `npm run bank` 保留为调试（参数化后输出与基线**逐字节相同**）。
- **章标题提升**（2026-10-28，DECISIONS §43）：MinerU 会把**页顶居中的章标题**判成 `header`
  丢进 `discarded_blocks`（同版式的另一本却标成 `title`）⇒ `chapter` 为空 ⇒ 无法按章配对。
  现按「只认 header + 章号后必须有标题文本 + 换行压平」提升回正文：曲线运动 `4|曲线运动`、
  机械能 `6|机械能守恒定律` 全部归位，题册**零变化**。配对 144 → **160 条**。
  顺带修：`alignChapter` 的 DP 跳过答案块时**静默丢题**（守恒校验抓到，已记入未配对）。
- **合订本下载失败 = 网络侧时段性阻断，不是 MinerU 限流**（2026-10-28，DECISIONS §44）：
  分层证据 —— API（上传 59MB + 轮询）全通、根路径曾 20/20 HTTP 403、12 个边缘 IP 全握手成功、
  8 页 zip 同刻能下、失败在 **TLS 握手**（4–31ms RST，限流会给 429/code）、
  直连/代理/禁沙箱三种路径都失败。⇒ 不用去控制台查额度。
  **改进**：`downloadZip` 加连接级重试（5 次指数退避，HTTP 4xx/5xx 不重试）+ zip 地址落盘可续。
- **MinerU 出网 = 必须走代理**（2026-10-28，DECISIONS §45，**更正 §44 的"网络阻断"结论**）：
  根因是 Clash 的 `GEOIP,CN,DIRECT` 把 CDN 的 CN 段 IP 送去直连，而直连被 TLS 重置。
  实测同一 URL：走 Clash `7897` → **57MB / 5.7 秒**；直连 → 4–31ms RST。
  `npm run daily` 现会**自动探测 7897/7890/1087 并设 `MINERU_PROXY`**（`--no-proxy` 可强制直连）。
  ⚠️ **不要把 openxlab/mineru 设成 DIRECT** —— 那是这个坑的原始形态（用户另一份订阅 10-10 已修过）。
  规则落地机制（DECISIONS §46）：**Merge 的 `prepend-rules` 在 Verge 2.5.x 不生效**（实测），
  已写进当前 profile 的 `rules:` 段开头（`蓝莓桥`），**需在 Verge 里重载一次才生效**；
  订阅更新会覆盖 ⇒ 想持久要用 `type: rules` 覆写的 `prepend:`。
- **合订本已导入**（187 页 / 503 题 / 71 组），配对 **420 条**（6 本题册全部配上，光学因章标题缺失除外）。
- **产物目录纪律**（2026-10-27）：`data/out/` 只留「文档目录 + bank + tags」；
  325 项历史调试产物移入 `data/archive/2026-10-27/`（移动不删除）；
  7 份测量证据文档从 `data/out/`（git 忽略）迁到 **`docs/evidence/`**（换机器不丢），引用已同步。
- **方框守卫**（2026-10-14）：`方法技巧 / 易错警示` 这类**方框**内的编号列表（锚点 `▶N.`）不是题目
  —— 否则方框里的 `2.` `3.` 会被切成假题，插在真题号之间造成「组内题号回退」的假象。
  抑制必留 `ReviewNote`（不静默）；`audit-numbering` 的 N4 要求**每个没变成题目的题号标记都有记录**。
  实测：答案册 167→**165 题**（消掉 2 道假题），全卷组内回退 **0 处**；题册无此类方框，零影响。
- **跨栏横幅阅读顺序**（2026-10-14）：居中卷头/居中节标题横跨栏间，旧的「按 x0 归最近簇」会把它判给
  右栏 ⇒ 排到左栏之后 ⇒ **节标签滞后一整节**。现按「块的 x 区间盖住整条栏间」识别横幅，按水平带插入。
  实测 1916 块里只有 10 块被判为横幅（题册 7 + 答案册 3），零误判；答案册的栏内节标题完全不受影响。
- **题目—答案匹配**（2026-10-14，`npm run bank`）：**83/83 全配对，题册侧 0 未配对**。
  键是 `(chapter, blockIndex, number)`，`blockIndex` 由**块级对齐**（同章内单调 DP，最大化
  `min(题数)−|题数差|`）算出 —— 旧的 `(chapter, sectionSeq, number)` 不可用：`sectionSeq` 是各册
  内部计数器，两册分组数不同，同一个 `sectionSeq` 在两册里指向**不同的节**。
  脚本自带**保序 + 守恒 + 唯一键**三项校验并计入退出码（已并入 `npm run check`）。
  **配对正确性的独立证据**：题册块头 T 行（印在题册）与答案册答案标签（印在答案册）互不相关 ——
  一致 **55/55（100%）**，对照组（同块内错位一位）29/55（52.7%）⇒ 指标有判别力。
  覆盖缺口：10 块里只有 6 块的 T 行被上游读到，故 28 条只有结构证据、无语义证据。
- **专题知识库 MVP（2026-10-30，SPEC S01，main）→ 已被 v2 取代，标签通道 2026-10-31 退役**：
  当年是给成品页题目打 `专题名#基础/#培优` 标签（借业务标签库）→ `npm run topic:export` → `/topic/`。
  **这条通道已停用**：`专题名#层级` 不再是合法输入，`npm run cleanup:topic-tags` 已把演示种子
  从 `data/out/tags` 摘掉（业务标签 好题/待改/已校对/留着组卷/偏题难题 **一字未动**）。
  现在归类只走 `data/out/teach/`（见下一条）。`topic:export` 仍保留旧标签通道的**读取**能力，
  只为兼容可能存在的历史数据；**新数据不要再造 `#` 形状的标签**（ADR-0001：业务标签不承载专题）。
  导出侧的门槛不变：缺题/缺题干/缺答案/缺图/归属漂移/归属失效/整个专题消失 ⇒ 退出码 1；
  anchor 首行为空或有效字符 <6（题号独占一行、图题等）⇒ **告警**（只能核对页码+题号，
  页面上可见，不阻断整本书）。
- **挑题与归类 v2（2026-10-30 起，**已合回 `main`**：合并提交 `123622b`，2026-11-02）**：iPad 成品页「挑题」模式
  → 点整道题 → 底部托盘点专题/类别 chip 立即写入（第二条写路径 `POST /api/teach`）→ 纸面号牌上 `N·M` 角标。
  已做（Step 1–12、14、15；**仅 Step 13 真机 iPad 验收待做**）：内联新建、同上题、撤销、写失败回滚、常用组合（常驻 3 槽/横滑/长按拖动/改名）、
  托盘搜索（与组合条共用一行，搜不到可直接新建并打上）、管理面板（改名/下架/恢复，跨所有卷）、
  **软删除**（下架只改清单一个文件，题上归属与组合一字不动）、
  **导出 v2**（条目带 `categories`、删掉 `level`，**下架项不导出/不计数/不进条目**）、
  **阅读模式只读「教学归类」区 + 去挑题修改**（U09）。
  进度与下一步见 `docs/plans/2026-10-30-pick-classify-workflow.md`「交接 3」及其补记。
  数据现状（2026-10-31 清理后）：`data/out/teach/` 保留 4 专题 / 2 类别 / 1 组合的**词表**，
  **题上归属已清空**（演示种子全部摘除，从一张白纸开始自己标）；此时专题页是 0 专题，如实显示空态。
  **测试只能用 `tmp/pick-test-app` 副本 + 端口 4175**（教训见 `tasks/lessons.md` L5）。
- 展示层**四套**（都只消费快照，不 import 引擎）：
  - **专题页 `/topic/`**：iPad 优先的专题/类别浏览（只读 `topics/index.json`，不重建纸面）；
    数据提示条会明说「上次导出失败 / 旧数据 / 单条坏数据」，不拿旧 index 冒充新结果；
  - **成品页 `/final/`**：按原坐标重建的纸面，整册滚动翻 —— 用户 2026-10-14 定的「成品 = 对比右侧那个」，
    为的是"用起来像原版书"；两个开关（审计标记默认关 / OCR 候选样式默认开，均可 URL 参数）；
  - `stages/`：阶段样品 + 对比模式（主验收/审计入口，审计标记全开）；
  - `viewer/`：阅读版（目录/答案开关/筛选/质检队列，供检索与答题）。
  - ⚠️ **纸面重建只此一处实现**：`stages/reconstruct.js` 的 `renderPaper`，成品页与 stages 的
    「成品/对比」共用它 ——「一样」是结构保证，不是两处各写一遍碰巧长得像。
- **题目标签（2026-10-15，成品页）**：每道题可挂人工标签，纸面上**只读显示**（号牌下方 22px 留白里的
  短码列，≤3 个 + `+N` 折叠），**增删一律点题号牌 → 下半屏面板**（触屏主设备，留白里的 12px 目标点不准）。
  数据独立落 `data/out/tags/`（**不写快照**——快照每次导出都被冲掉），写通道 `POST /api/tags`
  是本项目**第一条写路径**（doc 白名单 + 原子写 + 形状校验，守卫拆在 `scripts/tag-write-guards.ts` 可单测）。
  不变量有门：`tests/layout-invariant.test.ts` 锁「标签层开/关纸面几何逐字节相同 + 留白宽度钉死」，
  并已反向验证（GUTTER 22→40 必红）。取舍全在 `DECISIONS.md` §30，需求细化稿在
  `docs/specs/2026-10-15-paper-question-tags.md`。⚠️ **手机视口下正文仅 5.67px**（见 §6-9）。
- **成品页面板（点题号牌）= 按原卷坐标把这一条裁出来**（2026-10-15，DECISIONS §32→§33）：
  题面与答案各一面，由 `final/entry-paper.js` 的 `entryCrop()` 从整页快照上照 `bbox` 裁切，
  **图文相对位置与纸面同源**（块渲染仍只 `reconstruct.js` 一处实现，逐块传整页，理由见 §33）。
  字号封顶 19px（条目只占一栏，铺满面板宽会放大成海报）；另一册快照按需拉取并缓存，
  拉不到/没有可渲染块才退回文本 + 图片条，且**在面板里明说是降级**。
  历史：先因「面板读了 `stages.json` 里没有的 `stem/options/images`」导致题干渲染成 `undefined`、
  选项恒 0、图片全丢（§32）；`bank.json` 因此补了 `answerImages` 并由 `npm run bank` 的
  **图片守恒**校验逐条锁数量（注入丢失实测退出码 1）。
  一条目**按栏分组 + 组内按空洞断段**（最多左/右两组各若干段），并在挂载后按实测行盒补尺寸
  —— 只按 bbox 并集裁会把整页框进来（中间全是空白）且最后一行被切一半，两条都是实测踩出来的。
  **内容集合 = 本题块 + 区域内无主块 + 区域内 accepted 的 OCR 候选行**（`collectEntryItems`，
  候选渲染与纸面共用 `ocrFillNode`）：只画 `question.blocks` 会丢"上游漏识别、OCR 补回来的行"
  （实测热狗题 A/B 选项各缺一半）。区域内属于**别题**的块不抢，但计数并在面板上说明为何留白。
  全卷 35 条候选行现已 100% 落在某个题目区域内。
  **条目区域按栏分开 + 一行内容全局唯一胜出**（2026-10-15 修，见 `DECISIONS.md` §35）：
  区域曾是 `unionBbox(own)` 一个轴对齐矩形，跨栏续排的条目（题干在左栏底、选项在右栏顶）会把矩形
  撑成近整页 ⇒ 吸走别题的 OCR 候选行（实测点开第3题，第一段整段是第1题热狗题的选项）。
  现在每栏各一个矩形，且一行候选**只允许一个主人**（同栏重叠最多者胜 → 否则最近上方且洞 ≤60pt → 再远不猜）。
  归属审计 `npm run audit:attribution`：A 重复认领 **26 → 0** · B 无主 0 · C 张冠李戴 0；
  「另有 N 个块归给了别题」提示 1865 → 30；两册 249 条目全量走查破图/裁切越界/空裁切均 0。
  **跨页条目逐页续裁**（2026-10-15 修，见 `DECISIONS.md` §34）：一条目在快照里是**同一个 id
  在它涉及的每一页各出一条**，`entrySegments()` 找齐全部页段、`entryCrop()` 按页序逐段裁。
  （此前只裁起始页那段，两册 21 条跨页条目全部显示不全；§33 里「续段是另一个 id」的说法是错的，已更正。）
- OCR 补全链路（两条来源，互补）：
  `npm run stages:ocr-fill`（区域裁图）+ `npm run stages:ocr-page`（整页 OCR）→ 候选进快照、界面可见（候选样式）；
  补题号行有两条路径：`injectOcrQuestionLines`（挖 **items**，来自未覆盖墨迹，位置可靠）+
  `injectOcrFullTextLines`（挖**整页全文**，补「墨迹被吞进更宽 bbox、items 看不见」的整行漏识别，
  判据更严：必须像答案条目）。
- **OXR 第二解析源评估完成**（2026-10-27，`docs/oxr-evaluation.md`，分支 `feature/oxr`）：
  SoMark 开源 1.3B 文档解析模型，免费 API（`free-oxr.somark.cn`，免注册）实测题册 15 页。
  三个既有痛点上的实测：题号形态 83 个一次读全零缺号（MinerU 需 OCR 补第 1 题）、
  「O点」16/16 全对零错（MinerU 错读 8 行，§6-13）、图注 Caption 直接读出（§6-14 双漏）。
  适配实验：OXR JSON → layout 同构 5 条规则 + **引擎 0 改动** = 83/83 切题（ok 82+1，
  高于 MinerU 的 80+3），review 全是块粒度问题非内容缺失。
  产物 `data/oxr/`（含可视化审板 `report.html`）；实验脚本 `scripts/oxr-eval.ts`（评估用，不入 check）。
  ⚠️ 正式版（`somark.cn`，用户 key，日 500 页）与免费版 **schema 不同**（小写类型+更细粒度），
  适配须分支。**下一步（normalize 加 OXR 分支 / 两源交叉核对修 O→0 与图注）未拍板未实施。**
- **OXR 适配 v3：成品页全量 15 页审板通过（可用），但排版精度不及 MinerU**
  （2026-10-28，`oxr-evaluation.md` §4）：
  新增 `scripts/oxr-adapter.ts`（可复现适配器）+ `scripts/oxr-shots.mjs`（CDP 逐页截图）。
  修了 **5 层**适配缺陷，且**每层都是上一层修好后才显形**的 ——
  这正是「切题 83/83」一个数字掩盖五层问题的实例：
  A 图片全 404（`images[].path` 契约裸文件名 vs OXR 绝对 URL）⇒ 下载落盘 **90/90**；
  B 正文坍缩 3px（无 `line.font_size`）⇒ 联立解字号；
  C bbox 口径错（给了行距，展示层拿它当字号）⇒ 改墨迹口径；
  D **块粒度错**（展示层字号是块级模型 `h×1.03`，OXR 整段一块 ⇒ 块高当字高）
  ⇒ 多行块拆成**行级块**（308 → 1115）；
  E 折行劈开 `$...$` ⇒ 公式失去配对、`\theta` 源码直出 ⇒ 公式段按**原子**折行；
  F 折行宽度自估 ≠ 展示层 `emWidthOf` ⇒ 直接 import 展示层度量，**折行与夹子同源**。
  实测：15 页 · 图片 **90/90** 正常 · **公式零源码残留** · 无空白页 · 83 题可读 ·
  需校对 **1** 题（一度退化到 7，同源度量后恢复）· `$` 配对 **371 行 0 例外**。
  ⚠️ 遗留 5 类**版式精度**问题（压图 7 页 / 右栏溢出 3 页 / 元素叠团 / 字号突变 / 分式错位），
  根因统一为 **OXR 只有块级 bbox、无行级几何**（§2.5 已预告）。
  ⇒ 结论：OXR 内容识别更强，但**排版精度不及 MinerU**，当前定位仍是**第二解析源/交叉核对**。
  ⚠️ `audit:render` 按 docId 单卷审计、**默认不审 OXR** ⇒ 它的"判定项归零"不能当 OXR 证据。
- **`feature/oxr` 分支本轮修复（2026-10-28 下午，`ca488d2`/`ddb848c`/`841536b` + 本轮 reconstruct 提交，领先 `origin/main` 以 `git rev-list --count origin/main..HEAD` 为准；`feature/oxr` 已推送 `origin/feature/oxr`（`a7787c8`））**：
  ① **推翻"OXR 整页失效"误判**：实测 OXR 光学 p2 10 块/1025 字、p3 8 块/1011 字（选项齐全）⇒ 非没读出；
     题号印在页边，MinerU/OXR 双路都没读到；MinerU 靠 OCR 补行切题，而 OXR 卷当时跑 `--no-ocr` 缺
     `ocr-page-fill.json` ⇒ **输入不对等，非 OXR 能力缺陷**（上一轮 `d6419e7` 的结论已推翻）。
  ② **修复主线共有 bug `injectOcrFullTextLines` 落点错栏**：纯题号行无下一行可锚时旧逻辑取"y 最大的块"
     下方插入；但阅读顺序是栏主序（先左栏后右栏），左栏更长时落点错栏 ⇒ 题号插到右栏内容之前。
     改取**最右栏** y 最大块。实跑：光学 p2 未归属块 **17 → 0**，题号序列与 MinerU 一致（`[3|4|5]`）。
  ③ **`oxr-crosscheck.ts` 加可信度守卫**（只告警、不产候选、不进 `corrections/`）：`OCR 补行不对称`
     + `OXR 该页 0 题 / MinerU 有题` 禁止读成"MinerU 多切"。守卫一跑即抓到 2 处真不对称。
  ④ **补齐两卷 OXR 的 OCR 补行**（`ddb848c`）：实测两卷题号行内化，有/无 OCR 产物逐页 0 差异
     （2相互作用 83/83、答案与解析 167/166），守卫转静默；差异反向指向 MinerU（p18 漏切 #3、p13 重复题）。
  ⑤ **删除答案册 p13 三条填错文本的 insert**（`841536b`）：那三条是照抄 OXR 行块（两套 y 坐标差 ~40pt）
     落在 MinerU 对应 q1 解析的重复文本 ⇒ 多一道同号题。删除后 p13 **10 题 → 9 题**，与 OXR 一致
     （实跑 `["4","5","1","2","3","4","5","1","2"]`）；corrections 条目 24 → 21。
  ⑥ **本轮已提交改动** `stages/reconstruct.js`：OCR 候选字号改按自身框宽 `clampByWidth`（旧硬编码整页
     基准字号 ⇒ 候选文字超宽溢出行、压到公式）。展示层微调，已实跑质量门 259/259 全绿，**已提交（见 `git log -1`）**。
  ⚠️ 详细实验记录在 `docs/oxr-evaluation.md` §4.12；`feature/oxr` 已推送 `origin/feature/oxr`（`a7787c8`）；`main` 仍未 push。

- **修正层可信度显式化（2026-10-28，`DECISIONS §48`，提交 `20fc07c`）**：`corrections/` 185 条中 **6 条 `disabled`**、**57 条应用且 `verified:false`**
  （body-hole 正文补行）**仍应用**，但导出日志、`stages.json.corrections.unverified` 与
  `meta.stats.correctionsUnverified` 都会显示；OCR 输入文件“存在但读不动”写 `ocrInputErrors` 与体检告警，
  不再静默跳过（文件缺失仍是合法状态）。质量门 **278/278**；实跑 2相互作用：14 条未核对、0 条 OCR 输入错误。

- **依赖补齐（2026-10-28，`undici@8.12.3`）**：`scripts/real-pipeline.ts` 的 MinerU 代理 transport
  依赖 `undici`；此前靠用户级 `/Users/john/node_modules/undici` 解析，换机/干净安装会在加载时报
  `ERR_MODULE_NOT_FOUND`。现进 `devDependencies`，`import.meta.resolve("undici")` 指向项目内；
  `npm run check` 278/278。日常 `npm run daily` 不再依赖全局包。

- **渲染审计缺数据不再假绿（2026-10-28，`DECISIONS §52`）**：`audit:render` 缺快照默认 `exit 2`；
  `--allow-missing` 才显式跳过并打印“未审计”。新 worktree/无 data 时 check 会红（不再假绿），
  先接 `data/` 或 `npm run daily` 生成。

- **全卷渲染审计（2026-10-28，`DECISIONS §56`）**：`audit:render:all` 默认审
  **8 个 MinerU 基线卷**（跳过 `-OXR` 与合订本；`--include-combined` 可选），**8/8 通过**。
  **§60 已把 check 改回基线门**（`audit:render:baseline`）：全卷审计保留为批量验收诊断；
  残留反斜杠/花括号只对 blocks（最终页）判红，raw/discarded 降为提示；合订本（187 页）默认排除。

- **OCR 环境可配置（2026-10-28，`DECISIONS §55`）**：`scripts/ocr-lib.ts` 的 uvx 路径支持
  `UVX_BIN` 覆盖；`daily` OCR 失败写 `meta.ocrError` + `source.ocr:"failed"` + `health.issues`，
  不再只留 skipped。测试 `tests/ocr-env.test.ts`；check 281/281。

- **批量导入 MVP（2026-10-28，`DECISIONS §58`）**：`npm run batch -- --inbox inbox` 逐本 daily；
  哈希去重/断点/失败隔离/台账 `data/batch/ledger.jsonl`/日报 `data/batch/report.md`；`npm run batch:report`。
  夹具测试：2 成功 + 1 坏 layout 失败隔离 + 重跑不重复；**真实 PDF 的 MinerU/OCR 吞吐/成本未测**（B05）；
  serial MVP，并发/100 本/日 Phase 2。
- **两源融合 F1（2026-10-28，`DECISIONS §59`）**：`npm run fuse:eval -- --all` —— MinerU 行几何 +
  OXR 文本，整页字符级对齐（不再按换行点配对），OXR 独有文字落独立块，MinerU 独有行保留。
  8 对卷题数：1直线 84/84/84、2相互作用 83/83/83、3卷 62/62/62、4曲线 67/67/67、光学 15/17/18、
  动量 66/65/66、机械能 74/74/74、答案 159/167/167（M/O/F）。2相互作用 pilot 融合 **R100/S50/O100**
  （p4 重复行归零；p6#5 0.9375 是 LaTeX/空格与纯文本金标准的格式差）。**未接 daily/batch**（F2）。
- **渲染门回到 8 卷基线（2026-10-28，`DECISIONS §60`）**：`check` 用 `audit:render:baseline`；
  `audit:render:all` 只做批量验收诊断。新书 `教材基础练 磁场`、`物理_教材基础练 电路` 全卷审计当前失败
  （9 条提示），按书修复后再显式加入 `BASELINE_DOCS`。`npm run check` **290/290**。
- **徽标题号 + OXR 重复块合并（2026-10-28，`DECISIONS §61`）**：新书《教材基础练 磁场》题号是红色
  方形徽标，OCR 得到 `1 2024年…` / `2[鲁科版…` 无标点形态；旧判据只认 `1.`，10 页只切 2 题。
  新增 `BARE_BADGE_QUESTION`（数字后接 `[`/`【`/四位年份；8 卷基线 0 命中）+ OXR 同页重叠重复段合并
  （bbox 重叠 + 前缀相似，明细 `oxr-dedupe.json`）。该书 OXR 题数 **2 → 33**，融合原型 **35 题**；
  `npm run check` **292/292**，8 卷基线/题库 420 条零变化。残留：p2/p9 仍有重复题号与页眉「答案 P052」
  混入题干，待逐页核对。
- **批量韧性（2026-10-28，`DECISIONS §62`）**：6 本批量在第 4 本遇到 OXR **HTTP 429**，
  原实现逐本重试把后 4 本全撞成 failed。现加 `batch --delay` 本间等待、429 **立即停批**、
  `daily --reuse-oxr` 用缓存响应重生成（不重调 API）。已重生成两本完成书：
  《教材基础练 磁场》**2→34 题**、《物理_教材基础练 电路》**13→38 题**；
  剩余 4 本待配额恢复后用 `--retry 2 --delay 3000` 补跑。全卷渲染审计两本仍分别 4/9 条
  判定项（OXR 行级 bbox 的墨迹覆盖口径与 MinerU 基线不同，需按 OXR 单独标定）。
- **严格文本归一化（2026-10-28，`DECISIONS §63`）**：`normForScore` 先把 LaTeX 分数/根号/希腊字母
  转成人工写法，再删空白/上下标/标点；2相互作用 pilot **S50→100**，新书小金标 **S100**。
- **F2 融合落盘（2026-10-28，`DECISIONS §64`）**：`npm run fuse:doc -- <docId>` 把 MinerU 几何 +
  OXR 文本写回正式 `layout.json`（备份 `layout.oxr.json`、写 `fuse.json`、meta parser=fuse），
  并在融合页出口合并同 bbox 重复块；融合作品跳过 OCR 题号注入（坐标系不同会造重复）。
  新书小金标：磁场 3/3、电路 4/4，均 **R100/S100/O100**；残留：待复核率 5.7%/36.4%，
  第 4/6 页同号重复待逐页核对，批量自动双源未接线。
- **表格 HTML 扁平化（2026-10-28，`DECISIONS §65`）**：成品页不再原样显示 `<table>` 标签；
  重生成后磁场 35 题/电路 33 题，小金标仍 S100；表格被压成文本行（不是网格），
  页顶 OCR 候选可用 `?ocr=0` 隐藏。
- **「教材知识 NN …」栏目标题（2026-10-29，`DECISIONS §66`）**：电路 q6 的 D 选项曾粘上
  「教材知识 55 电路中的能量转化」；补进 `BAND_HEAD` 后，新书小金标扩到磁场 4/4、电路 6/6，
  均 **R100/S100/O100**。
- **按书选源（2026-10-29，`DECISIONS §67`）**：6 本新书金标各 3–6 题全部 **R100/S100/O100**；
  但来源不同：磁场/电路=融合，曲线=OXR，万有引力=OXR+补选项，运动/机械能=MinerU。
  融合不是每本都更好；已加 `select-hybrid`、教材知识萃取区守卫、答案标记/孤立括号过滤、
  评分 `~`/上标归一化。`npm run check` **297/297**，题库配对 475。
- **扩样修形态（2026-10-29，`DECISIONS §68`）**：金标扩到 电路 11、曲线 8、运动和力 7 题，
  6 本仍全 **R100/S100/O100**；补了 `1 火灾…`、`2「粤教版…`、`教材模型N`/`☑ 变式N`
  四类题号/栏目标题形态；曲线 63→56（去萃取区假题），运动和力 21→24（找回被吞题）。
- **语义融合原型 no-go（2026-10-29，`DECISIONS §69`）**：按页+题号对齐的字段级原型 3 本打平、
  3 本更差，无一本超过最佳单源/旧融合；根因是节内重号/重复题对齐错，不是字段选择。按书选源保留；
  脚本 `scripts/semantic-fuse-eval.ts` 可复现，未接生产。
- **两源检测器验证（2026-10-29，`DECISIONS §70`）**：36 题金标——双源都对 11（31%）、
  单源错 22（61%）、双源都错 3（8%）。结构规则在单源错中选对 21（95.5%）；夸克 Word 覆盖 6 本，
  3 道双源错全命中，但公式选项丢（Word 里是图片）。架构：两源必跑 + 结构规则自动选源（61%）+
  Word 仲裁身份（8% 需页图），替代按书抽样选源。脚本 `detector-resolve/eval/cats.ts` 已入库。
- **答案区守卫修复：答案册 503 → 1108 题，17 章全出（2026-10-29，`DECISIONS §71`）**：
  根因是**静默失败**——p77 有一个上游拆出的 21×11px 碎片块，文本恰好是裸 `解析`
  （本应是 `【解析】` 的一部分），`isAnswerZone` 接受裸 `解析` ⇒ 引擎在 #5893 块切进
  answers 模式且**不可逆**，之后 108 页 / 7,800 块 / 605 道真题全被当成「答案续行」，
  且**零条 ReviewNote**。修法两条：① 只接受带答案语义的完整词形（`参考答案`/`答案及解析`/
  `答案解析`…，去掉裸 `解析`，同时补上原本也漏认的 `答案及解析`）；② **位置守卫**——没有已收题目
  （或进行中题目）就不许切换，否则封面/扉页的「答案及解析」标题会把整册判成答案区（实测 503→0）。
  **A/B 实测（29 册全量）**：仅 `答案册-合订本` 一册变化（+605），其余 28 册 **0 变化**；
  新产物 1108 题 / 213 待校（ok 895，80.8%），抽样光学 p1–3、静电场 p1–2 题干正确。
  测试 `tests/answer-zone-guard.test.ts`（5 例）；`check` **302/302**、渲染审计 8/8、题号审计新增 0 条。
  ⚠️ 收益**未传导到配对**：题册侧 5 本仍无章号，见 §6-23 / §6-24。
- **两源选源：修掉一条会「掷硬币」的分支（2026-10-29，`DECISIONS §73`）**：
  §70 记的「选错 1/22」实际是 **`运动和力` p3#1**（不是曲线——旧日志用 `doc.slice(0,6)`，
  两本册截断后同名「物理_教材基」，记混了）。根因不是 4.5% 失误率，而是规则最后一条
  「两源都过结构校验 ⇒ 选 OXR」在**两源对「这一题号是哪道题」有分歧时等于掷硬币**：
  实测 MinerU 0.976 对 / OXR 0.095 错，两源互相似度只有 **0.081**。
  修法：两源都在、都干净、但互相似度 < 0.5 ⇒ **升级仲裁，不选**。
  结果：自动裁决 22→20，**选错 1→0**，升级仲裁 0→2（多付 5.6% 仲裁换零隐性错选）。
- **仲裁率改为全量可测口径（2026-10-29，`DECISIONS §74`）**：`npm run audit:arbitration`。
  14 册 / **826 个对齐键**：两源一致 **90.0%**、身份分歧 2.8%、单源缺失 7.3%
  ⇒ **需介入 10.0%**。按册差异极大：23必刷题 系列多 0%，运动和力 50.0%。
  ⚠️ 与 §70 的「8% 双源都错」**口径不同，不可互相替代**（后者需金标、衡量上游质量）。
- **题号黏正文（2026-10-29，`DECISIONS §77`）**：实验题的题号常直接黏在正文前
  （`2为了减少阻力…`），旧判据认不出 ⇒ 整道实验题**并进上一题的题干**（不是内容丢失）。
  新增 `matchGluedQuestionNumber`，判据 AND 五条（数字紧跟汉字 + 序号接上一题 + 行长 ≥12 +
  紧跟字非量词/标签字 + 不在方框/答案区/萃取区）。全量 A/B：**+8 题**（含 `机械能守恒` p13/p14
  两道实验题），其余 12 册**逐字节不变**；题号审计新增 0 条。
  ⚠️ 同时更正 §6-26 的口径：原「62% 页 0 题」数的是「题目**起始**」，跨页续页本来就没有起始；
  按**块归属率**看改前改后都是 2 页（曲线运动 p14/p15 仍 0%，属另一类上游缺失）。
- **逐题自动选源 + 接进 batch（2026-10-29，`DECISIONS §75`）**：`§67` 的「按书选源」是人肉结论，
  所以自动选源一直没进批处理。现改为**逐题按同一套判据选**（沿用 §70 结构优先 + §73 互不相似即升级）：
  金标 36 题上 **32 对（88.9%）vs 按书 29 对（80.6%）**，且**选源错 0**（4 个未命中全是
  单源错/两源都没切/已显式标仲裁）。`batch` 里 daily 成功后自动跑，缺一源则跳过并说明，
  失败只记 `selectError` 不判整本失败；关掉用 `--no-select`。

### 质量门（`npm run check` = typecheck && test && audit:render:baseline && audit:numbering && bank）

- **判定项 vs 提示项分离**：机器能确定的对错才计入退出码（G8）；被构造保证的不变量不判（死门防范）。
- 现有判定项：字号保真度（可判块中位 ratio ∈ [0.93,1.07]）、即时重复折叠数、题号审计
  （N1 形态 / N6 域[1,99] / N8 自检**不可豁免**；N7 单调需 evidence 豁免；N2–N5 可登记基线，
  基线在 `scripts/numbering-baseline.json`，现 **5 条**）、题库审计（保序/守恒/唯一键）。
- **N4 的判据形式（不静默失败的形式化）**：审计**独立**数「题号形态标记数」与「切题数」，
  差额**必须被引擎的记录解释**（`未作为题目` 的 ReviewNote，如方框守卫抑制）——无记录的差额即红。
  这样审计不必再实现一遍方框判据（不堆砌重复实现），又不会放过静默丢题。
- **门的反向验证纪律**：基线可增删会退化成死门 ⇒ 每次改门必须实测「删一条基线 → 变红」。
- **配对的第二把尺子（2026-10-29，`DECISIONS §72`）**：`bank:all` 的结构校验（保序/守恒/唯一键/图片守恒）
  与配对实现同源，抓不到「跨书错配」。现叠加**内容尺子**（题干与解析的文本重合中位数 ≥ 0.12，
  与配对键零耦合），低于阈值即红。单独复核：`npm run audit:pair`。

## 3. 命令速查

| 目的 | 命令 |
|---|---|
| **开工第一条命令：看产物新不新** | `npm run preflight`（逐册比对 `src/` 指纹；`--strict` 时过期即 exit 1） |
| **每天的第一条命令：导入新卷** | `npm run daily -- <pdf>`（解析→导出→OCR→体检一条龙） |
| **换 OXR 解析引擎（本分支专用）** | `npm run daily -- <pdf> --parser oxr`（免费档，超 20 页/10MB **自动分片**；`src/` 零改动） |
| 已有解析结果、只重导 | `npm run daily -- <layout.json> --id <docId> --no-ocr` |
| 只刷新体检摘要（不动产物） | `npm run daily -- <layout.json> --id <docId> --meta-only` |
| 质量门（改任何代码后必跑） | `npm run check`（含 `audit:numbering` + `audit:suspicious`） |
| **可疑题号行审计（只报警）** | `npm run audit:suspicious` —— S1 行首 `N.$数字` / S2 题干以 `$数字` 开头；命中 exit 1，不改数据 |
| 批量导入（MVP） | `npm run batch -- --inbox inbox`（`--no-ocr`/`--limit`/`--retry`/`--parser`；同哈希跳过，失败隔离） |
| 批量日报 | `npm run batch:report` |
| 题目/选项/答案准确率（金标准） | `npm run score -- --all`；`npm run check:accuracy`（无完整金标准时 exit 2） |
| **全卷渲染审计（已入 check）** | `npm run audit:render:all`（默认 **7 个** MinerU 卷——光学已删书，`DECISIONS §83`；`--include-combined`/`--include-oxr` 可选） |
| 演示（夹具全流程） | `npm run demo` |
| **成品页（像原版书的那一份）** | `npm run view`（本机）→ http://localhost:4173/final/?doc=<docId> |
| **手机/平板（同一 WiFi）** | `npm run view:lan`（`HOST=0.0.0.0`；共享网络加 `TAGS_WRITE=0` 只读） |
| 阶段样品 + 对比模式（主验收） | `npm run stages` → http://localhost:4173/stages/?doc=<docId> |
| 仅重导快照 | `npm run stages:export` |
| 阅读版 viewer（检索/答案开关） | http://localhost:4173/viewer/?doc=<docId> |
| 截图审板 | `npm run view:cap`；DOM 存在性 Gate：`npm run view:test` |
| **题库配对（多册，正式）** | `npm run bank:all` —— 每本题册配到答案池里最合适的册，输出 `data/out/bank/` |
| 单册配对（调试/局部复算） | `npm run bank`（默认那对，或 `--quiz/--answer/--out`） |
| 泛化矩阵（各卷切题质量） | `npm run report:generalization` → `data/out/generalization.md` |
| OCR 补全 | `npm run stages:ocr-fill` / `npm run stages:ocr-page`；后者加 `--all-pages` 时**无洞的页也跑**（题号被漏识别的页只有这条路） |
| OCR 局部重跑 | ⚠️ `--pages N` 经 `npm run` **传不进去**（实测跑成全卷）⇒ 直接 `node --import tsx scripts/ocr-page-fill.ts "<docId>" --pages N` |
| **导出专题（标签/题单 → index.json）** | `npm run topic:export` —— 缺题/缺答案/缺图 ⇒ 退出码 1 并逐条列出 |
| **专题量化门（独立复核）** | `npm run audit:topic` —— 重读源与文件系统，不信 index 自带 stats；暂未接入 `check` |
| **专题页（iPad 优先）** | `npm run view` → http://localhost:4173/topic/ （专题选择 + 基础/培优筛选 + 答案开关） |
| 底层：MinerU 解析（`npm run daily` 内部调用） | `node --import tsx scripts/real-pipeline.ts <文件或目录> [outRoot]` |

## 4. 文档地图（按需取，不必全读）

| 文件 | 回答什么问题 | 备注 |
|---|---|---|
| `README.md` | 架构总览、核心机制、快速开始 | 主干有效；个别统计数字是历史时点值，以本文件为准 |
| **`docs/HANDOFF.md`（本文件）** | 当前状态、风险、红线、交接动作 | 唯一的跨 Agent 入口 |
| `docs/DECISIONS.md` | **决策全记录**（main 上 §1–§99；`feature/oxr` 支线另有 §100–§103） | 改任何口径/阈值前先查这里找定案依据；顶部有索引。⚠️ 支线决策未并入前，`main` 上查不到 |
| **`docs/DATA-MAP.md`** | **哪些数据能信、哪些只是快照**（权威五级 + `data/` 逐目录血缘） | 2026-11-02 新增；配合 `npm run preflight` 用 |
| **`docs/ROADMAP.md`** | **主线 / 支线 / 将来的方向**（含"明确不做什么"及原因） | 2026-11-02 新增；文本框图版，先看它就知道项目走到哪 |
| **`docs/evidence/2026-11-04-识别链路与OCR工具盘点.md`** | **识别业务全链路 + 工具能力地图（已用/未消费）+ 改进候选与禁区** | 2026-11-04 新增；四路调研综合（代码/决策史/MinerU 官方/PaddleOCR 官方）；只列事实，候选未拍板 |
| `docs/evidence/2026-12-10-table-source-chain.md` | **表格来源判定链**（原生 HTML / §90 合成 / V3 三分流 / 整表裁图） | 优化表格前必读；代码锚点与两实证样本（估位-磁场 p4、新高考版 p50） |
| `tasks/lessons.md` | 工程纪律 L1–L7（验收 / 启发式判据 / 逐块匹配 / 归因先验 / **产物新鲜度**） | 每条都有真实事故佐证，短小必读 |
| `tasks/todo.md` | 2026-10-08~10-10「重建字号保真」专项账本 | 历史专项记录；其未闭合项已并入本文件 §6 |
| `docs/specs/2026-10-15-paper-question-tags.md` | 题目标签的需求细化稿（触屏优先、约束与验收口径） | 实施已完成一期，§8 拍板项均已采纳推荐 |
| `docs/specs/2026-10-30-topic-knowledge-base-spec.md` | 专题知识库需求 / 数据合同 / 阶段规划（S01 MVP） | 2026-10-30 实施完成；种子与答案池风险见 §2 / §6-17 |
| `docs/specs/2026-10-30-pick-and-classify.md` | **iPad 挑题与归类 v2**：专题/类别/业务标签三套清单、挑题模式、托盘、迁移与验收 | **已实施并合回 main**（2026-11-02，`123622b`）；U01–U38 中 U19/U27 有落地修订（见该文件条内注记）；**仅 Step 13 真机 iPad 验收待做**，进度见 `docs/plans/2026-10-30-pick-classify-workflow.md`「交接 3」 |
| `docs/specs/2026-10-28-batch-book-ingestion-spec.md` | 批量扫书目标、可量化指标、待办清单（B01–B14） | 草案；待拍板 Q1–Q5 |
| `docs/PRD-viewer.md` | viewer 的产品需求（设计输入稿） | 状态为「待设计验证」，实现以 viewer/ 实际为准 |
| `docs/real-api-notes.md` | MinerU API 字段事实 | 字段争议以它为准 |
| `docs/第二章答案-结构化提取.md` | 答案册首跑报告 | 含首尾边界与 46 处待校对的如实说明 |
| `docs/design/stages-review.md` | stages 审板全记录（11+ 轮，按轮组织） | 找「某处显示问题何时修、怎么修的」看这里 |
| `docs/design/viewer-review.md` | viewer 早期审板记录 | 历史 |
| `viewer/docs/CONTRACT.md` | 展示层数据契约（questions.json 结构） | 换/改展示层前必读 |
| `.workbuddy/memory/` | 逐日工作日志 + `MEMORY.md`（长期项目笔记） | **WorkBuddy Agent 专属记忆**。跨 Agent 交接用本文件；MEMORY.md 内容更细但格式是 agent 私有的 |
| `docs/archive/superpowers-plans/` | **8 份历史实施计划**（2026-08-18 ~ 10-08，每份已加归档状态头注） | 历史；「当时打算怎么做」看这里，当前状态一律以本文件为准 |
| `docs/archive/handoff-rounds.md` | 历史交接轮次归档（0.0–0.14，2026-10-30 ~ 2026-12-07） | 历史；逐字保留，不作现状引用（2026-12-10 瘦身归档） |
| `.superpowers/sdd/2026-10-08-reconstruction-font-fidelity/` | 字号保真专项的 task brief/report + 评审 diff | 历史专项，Git 有全量 |

## 5. 红线（违反任意一条 = 破坏项目根基，勿以「优化」之名绕过）

1. **不静默失败 / 不丢内容**：低置信度必须 `needs_review` + `ReviewNote`。任何「丢弃/搬迁/改写」
   之前先问：**这是噪声，还是我没认出来？** 后者要还原或保留可见，不能删。
   历史翻车：把 MinerU 认错的上标 2 当噪声丢弃 → 平方消失；臆想原卷连写而收紧数学空格 → 回原卷发现原卷本身有空格。
2. **展示层任何美化必须先回原卷页图核对**（`data/out/<docId>/pages/`），不能凭推断。
   判据宽度比是相对量，对「同宽的错文本」不敏感（4 次串位每次都「合格」）—— 必须交叉核对 + 形状前置条件 + 逐条回原卷。
3. **检测不改写**：`src/formula.ts` 只统计不改数据；数据清洗必须是显式独立决策。
4. **解耦**：`viewer/`、`stages/`、`final/` 只消费快照（questions.json / stages.json），不 import 引擎 `src/`；
   唯一可 import 引擎代码处是构建期脚本 `scripts/export-stages.ts`。
   **自动门**：`tests/decoupling.test.ts` 扫描三个展示层的 `.js/.mjs/.d.ts`，禁止 `../src/` import
   （含 `import()`/`require()`）；反向验证锁扫描器本身。`npm run check` 自动包含。
   **纸面重建只此一处实现**（`stages/reconstruct.js` 的 `renderPaper`）—— 成品页与 stages 的
   「成品/对比」共用它；再写第二套 = 必然漂移（字号口径/留白/号牌落位任一处改了另一处不知道）。
5. **验收方法**：显示层/算法修复的验收 = **文本全量清点**（逐块独立匹配，不拼接）+
   **逐页截图视觉审板**，两条全量跑；审板清单第一项永远是「**内容齐全性**」，
   清单来源是红线而非本轮改动；覆盖面的漏检与粒度的漏检同样致命。
6. **启发式形状判据取最严**：「搬迁/丢弃」类规则判据用 AND，必须同页守卫 + 产出可核对记录；
   回归验收必须包含「它当初要修的那个案例仍成立」。
7. **审计判据与实现不同源**；判据的分母必须来自被检验对象之外的独立来源（原卷页图/OCR）——
   否则「覆盖率 100%」是循环论证（被漏项既不在分子也不在分母）。
8. **`0` 永远不是题号**（题号域首位 `[1-9]`，`src/patterns.ts` 三处同步）；残留缺口：`1.$5` 仍会被判成题号 1。
9. **判遮挡一律用墨迹口径**（蒸馏自 `.workbuddy-ai/memory/`，2026-10-10 两次踩坑）：
   `Range.getBoundingClientRect()` 的**高是字体 ascent/descent（≈1.4em），不是墨迹** ——
   拿它判「文字是否压到别人」会把正常行距（1.2em）误判成叠字（Task 3/6 与 10-10 各踩一次）。
   正确做法：CJK 墨迹高 ≈ 1em，判之前先把 Range 矩形**垂直收到 `font-size`** 再判。
10. **「用户看得见」按他打开那一屏判，不按 DOM 判**（2026-10-15 同一件事返工两次）：
    面板 `.fb-detail` 是**定高滚动容器**（视口 850px、内容动辄 1486px、打开时 `scrollTop=0`）——
    东西挂在裁切图下方 = 挂在折叠线以下，量得到、DOM 里有、**屏幕上没有**。
    三条硬规矩：① 提示类文字放在它要解释的图**之前**，不放之后；
    ② 验收必须**在默认滚动位置截图**，不许先 `scrollIntoView` 再截图；
    ③ dpr=2 的截图回传时被降到 50% 显示 ⇒ 10px 级的小标记"看着像有"是假象，
    要么量数（尺寸/余量），要么放大倍数看，别信缩略图。

## 6. 未闭合风险（均已登记，勿当已解决）

> **编号规则（2026-10-29 补注）**：本节条目编号是**追加式历史编号**，**不按位置顺序排列**，
> 也**不要**为了「整齐」重排 —— 别的文档按 `§6-N` 引用（如 `§6-18`），重排会让所有引用指错。
> 查条目请用下表，不要按行数猜。

| 编号 | 主题 | 状态 |
|---|---|---|
| 6-1 | 画布边界裁切（公式块溢出被 `overflow:hidden` 裁掉） | **已收口（`§86`）** |
| 6-2 | `sectionSeq` 开组规则失真（结论已撤销，残余未验证） | 部分撤销 |
| 6-3 | 答案册 5 条基线（源文档限制） | 未修 |
| 6-4 | bank 配对 68/83 | 已解决（83/83） |
| 6-5 | 上游漏识别（补行链路覆盖不全） | 部分 |
| 6-6 | 细节残留（`1.$5`、逗号宽度等） | 未修（**检测已加**：`audit:suspicious`，只报警；自动修仍未做） |
| 6-7 | 成品页自动化覆盖薄 + 大卷性能未验证 | 未修 |
| 6-8 | 单卷过拟合（光学卷暴露 3 个版式缺口） | 部分 |
| 6-9 | 手机视口正文 5.67px | **已修（`§88` 手机端文本流）** |
| 6-10 | 标签写通道（默认已收窄到 127.0.0.1） | 已收窄 |
| 6-11 | 展示层类型覆盖不完整（`checkJs` 存量） | 分批（4/11 已纳管，`§87`） |
| 6-12 | 块归属错挂（图片归栏） | 已闭合 |
| 6-13 | 字母 `O` 被读成 `0` | 已修，残留 2 处 |
| 6-14 | OCR 候选界面不可见 | 已修 |
| 6-15 | 面板裁切切掉行尾字 | 已修 |
| 6-16 | 图注漏读 ⇒ 两题粘连少切一题 | 已落地修正层 |
| 6-17 | 光学 p4/p5 整页无归属 | **已废**（光学册已删，`DECISIONS §83`；重拍后再立） |
| 6-18 | 答案册 p13 绿框压公式 | 已修 |
| 6-19 | `corrections/` insert 填错（6 条已 disabled） | 已处置 |
| 6-20 | 答案册 p18 漏切 #3 | 已修 |
| 6-21 | 非基线卷渲染审计未过 | 已修（8/8） |
| 6-22 | OCR 环境硬编码 / 失败不可见 | 已修 |
| **6-23** | **跨书误配：`教材基础练` 两册 × 合订本，56 条答案对错题** | **已修（显式绑定 + 内容尺子，`DECISIONS §72`）** |
| **6-24** | **题册侧 5 本 `chapter` 为空 ⇒ 无法按章配对（2026-10-29 定位根因）** | **部分关闭**（光学随删书；4 本教材基础练在答案池**没有同书答案册**=数据缺失，不是待修项） |
| **6-25** | **表格块被 `normalize` 整块丢弃；成品页的「表格」只是 OXR 压平文字** | **已修（`DECISIONS §76`），视觉审板待人工** |
| **6-26** | **实验题：黏连题号已被并进上一题（非内容丢失）；曲线 p14/p15 仍 0% 归属** | **主体已修（`§77`，+8 题）；剩 2 页未闭合** |
| **6-27** | **上游把知识清单表格压平成 N 行纯文本（`|` 分隔）⇒ 成品页字号参差、碎字一团** | **已修（`§90`）**：归一化层按几何合并回 `kind:"table"`；电路 p1 42→33 块、曲线 58→56 |
| **6-28** | **整页 OCR 补行没有位置信息，硬配回洞会错位（表格文字画到页眉）** | **已收敛（`§91`）**：默认不画 + `?fill=1`/工具栏开关；根治需动 `classifyUncovered` 家具体级判据 |
| **6-30** | **分支分叉未收口：main 侧 5 个独有提交（专题知识库 ≈4.0k 行）不在本分支；`main` 另有 34 个提交未 push** | **未处理（P1，交付基线 + 覆盖丢失风险）** |
| **6-29** | **展示层 `.d.ts` 遮蔽实现：`dts-drift` 只锁名字、不锁形状** | **未做（试删已回退）。删除有两个阻塞：① `noUncheckedIndexedAccess` 下 113 处数组读取；② 主程序无 DOM lib（`§94` + `§95`）** |

13. **字母 `O` 被 MinerU 读成数字 `0`（2026-10-15 用第二套 OCR 交叉核对发现，未修）**：
    物理题里的**点标号 O**（"悬挂于O点""对O点受力分析""将结点拉至O点"）被系统性读成数字 0。
    实测 **题册 8 行 + 答案册 7 行 = 15 行**；作为对照，夸克扫描王的 Word 版里同样模式出现 **0 次**
    （它每处都是字母 O）⇒ 差值即错读量级，且**不是我们的解析问题，是上游识别错**。
    该错会一路带进成品数据与面板文本。修法属于**改写数据**（红线 G3：须显式独立决策），
    判据候选：`/[0０][点角]/` 这类中文上下文。**未拍板、未立任务。**
    → **2026-10-28 已修（`feature/oxr`）**：以 OXR 为第二解析源交叉核对，13 处高置信候选
    **逐条回原卷核对为真**（原卷该字符是**斜体拉丁字母 O**，与同句变量 A/F 同字体），
    已进 `corrections/` 并应用；复验 8 卷 O→0 候选**全部归零**。机制见 `DECISIONS.md` §47。
    残留：题册另有 2 处未与 OXR 匹配上（8−6=2），未修、已登记。
16. **图注漏读会让相邻两题「粘」成一块 ⇒ 少切一题**（2026-10-28 实测，`DECISIONS.md` §47）：
    同一份 `动量守恒定律`，MinerU **66 题** / OXR 未修正 **65 题** / 补回 7 处图注后 **66 题**（对齐）。
    ⇒ 「图注缺失」此前按显示缺陷记（§6-14），实测证明它同时是**结构缺陷**：
    只检查"页面上有没有图注"发现不了少题，**必须同时看题数**。
    对策已落地：`corrections/` 修正层（切题前应用、清单进仓库、删文件即回滚），
    8 卷 106 条全部逐条回原卷核对。**未闭**：这套修正要进主线需主线也有第二解析源，
    主线是否采纳 `--parser oxr` 尚未决策。
14. ~~**未采纳的 OCR 候选在界面上完全不可见**~~ —— **2026-10-15 修了两轮才真修好（`DECISIONS.md` §38 + §39）**：
    面板现在画洋红标记 + 一句「原卷上这里有 N 处墨迹，MinerU 和 OCR 都没读出来 ——
    是内容缺失，不是留白」。判据与纸面共用 `unfilledContentHoles()`，归属复用 `claimable()`
    （⚠️ 图注天然在图**下方** 2pt，用"与区域相交"判会一个都收不到）。
    **§38 那一轮用户仍然看不见**（「我并没有看到你说的那个」）⇒ 根因不是渲染，是**折叠线**：
    面板是定高滚动容器（视口 850 / 内容 1486），说明句当时挂在裁切图**下方**，
    与标记一起落在折叠线下 651px；标记本身只有 10–13px、1.5px 虚线 + 14% 斜纹。
    现在：说明句移到裁切图**上方**并做成告示块，标记改 2px 实线 + 45% 斜纹。
    **全量口径（用真函数在浏览器里跑）**：洞 **题册 12 / 答案册 33 = 45**，
    归属 **44 有主人 / 1 没有** —— 题册 p1 那 1077px 是「刷」栏目标徽标（家具误分成 content，不是丢内容）。
    答案册面板实测 **19 条带标记 / 41 个标记 / 说明句 1:1**；标记底边离框最小余量 0.56px（**0 个越界**，
    §38 记的"0.9–1.44px 越界"随本次修复自然关闭）。
    ⚠️ 跨页认领会**换页**：答案册 p16 的 3 处由第 15 页起始的跨页条目认领 ⇒ 在第 16 页点号牌看不到，设计使然。
    **下面是发现过程，保留**：
    `accepted:false` 的候选既不画也没有任何标记。实测题册 p4 第2题与答案册 p4 第3题的
    图注「甲/乙/丙」：整页无文本块，且候选位置上有 `accepted:false` **空文本**的洞
    （答案册 p4 有 5 处，正落在三张图下方）。
    ⚠️ **夸克扫描王的 Word 版同样没认出这些图注** ⇒ 这不是 MinerU 独有的漏，
    是"又小又孤立的单字"两套 OCR 都读不出。⇒ 正确的修法不是想办法读出来，
    而是**让"读不出来的洞"在页面上看得见**（红线 G1：丢失必须可见）。**未立任务。**
15. ~~**面板裁切把行尾字切掉**~~ —— **2026-10-15 当日已修（`DECISIONS.md` §37）**：
    `fitEntryCrops` 改按 **Range 量墨迹**（图片仍量元素盒），并把放宽量夹在画布可见范围内。
    两册 249 个号牌全量复验：右切 **0** · 下切 **0** · 空裁切 **0**（修前基线 44 道：题册 15 + 答案册 29）。
    标本 题册 p2 第11题裁切框 373 → 392px，C/D 两行末字回到框内。
    **发现过程保留**：块是 `white-space:nowrap` 排的，字号按 bbox 定但**墨迹会冲出 `.txt` 元素盒**
    （实测渲染宽 / bbox 宽 最高 1.06）⇒ 量元素盒的 `fitEntryCrops` 与量外层 `.blk` 盒的走查**都看不见它**，
    所以 §36 之前那句"被裁掉 0"是**误报为合格**。
    ⇒ **方法教训（写进红线级）**：显示层的越界/遮挡类判据**一律用墨迹口径**（G9 的水平方向补全）；
    元素盒口径只能用于布局，**不能用于验收**。同一个问题换对尺子，答案能从 0 变 44。

1. ~~**画布边界裁切**（`DECISIONS.md` §20.3）：公式块豁免宽度夹子 → DOM 溢出 4.24%，
   超出部分被 `.canvas{overflow:hidden}` 裁掉。要给可见标记或重设计公式块字号。**未立任务**。~~
   **2026-10-30 已收口（`DECISIONS.md §86`）**：先核实——`§20.3` 原文是「DOM 实测 **0 块**
   溢出到画布边缘」，`§6-1` 的摘要「被裁掉」写重了。审计估算本轮亦为 0。
   处置不是改字号，而是①判定项按可信度分档（非二维块设门、二维块只提示），
   ②`clampByWidth` 补**画布夹**（原来只夹「文字≤块宽」，管不到「块贴画布右缘」）。
   上线即抓到答案册 p17 溢出 0.6px，修复后 7 卷全通过；反向验证（注入夹子失效）确认门是活的。
2. ~~**`sectionSeq` 开组规则失真**：规则是「题号回到 1 才开新组」，但教辅按「必刷知识/必刷方法/
   必刷考点」分段、**有些段起点就是 2**（原卷印刷如此，已核对 p16）→ 组键失真。~~
   **2026-10-14 更正：该结论错误，已撤销。** 复查原卷发现那条 `1.` 一直在（答案册 p15 的
   `方法技巧·等时圆模型` 方框内，`▶1.` 起的三条图示说明），真相是**引擎把方框内的 `2.` `3.`
   切成了假题**，真题号 1..9 本来连续 ⇒ 已按「方框守卫」修复，3|16 组现为 `1..9`，
   该组在基线上的 3 条豁免（N2/N7）随之**消失**。教训见 `DECISIONS.md` §27。
   ⚠️ 仍未验证的残余：**「题号回到 1 才开新组」这条规则在「某段真的从 2 开始」时是否失真**，
   本卷没有反例可证伪，也没有正例可证实 —— 保持「未验证」状态。
3. **答案册 5 条基线**（源文档限制）：4 条 N5（片段开头 4 题的章标题不在文档内）+ 1 条 N3
   （`|0` 是上一章残留：`2,3,4,5`）；**组边界分叉**（答案册缺「真题自测」标题块）；
   **被丢弃块里的节标题未提升回正文流**（边界靠题号重启兜住，标题文本丢失）。
   2026-10-14：跨栏横幅修复后，原先两组 N3 违规（`3|21`/`4|21`）与 `2|9` 缺号已消失（基线 9→5）。
4. ~~**bank 配对 68/83**~~ —— **2026-10-14 已解决：83/83**（块级对齐 + 块内配对，见 §28.3）。
   残留的 83 条未配对**全在答案册侧且全是章节原因**（题册片段只覆盖第二章），报告逐条给出原因。
5. **上游漏识别**：两条补行链路（items 挖未覆盖墨迹 / fullText 挖整页全文）已能补一部分；
   **仍有未被补回的情况** —— 判据故意取严（fullText 路径只补「像答案条目」的行，
   避免把方框说明条目补成假题），故「不像答案条目」的整行漏识别不会被补，只标不补。
   p16 整页 OCR 两轮超时（300s）→ 该页无候选。
6. **细节残留**：`1.$5` 误判题号 1（→ 2026-10-30 已加**只报警**审计 `audit:suspicious`，
   切题判据未改，`DECISIONS §93`）；180 块 `rh∈[1.05,1.4)` 按裁定不压（宁可漏判不误判）；
   T15 并集文本逗号半/全角宽度差异（`DECISIONS.md` §21.3，全卷性改写，交回裁定）。
7. **成品页自动化覆盖仍很薄 + 大卷性能未验证**（2026-10-14 立，2026-10-15 部分收敛）：
   项目无 DOM 测试设施（零运行时依赖）。2026-10-15 起 `tests/layout-invariant.test.ts` 用
   **最小 DOM 桩**跑真 `renderPaper`，锁住「标签层不改版式 + 留白宽度钉死」——
   但这**只覆盖 DOM 结构层**：CSS 层面的回归（字号、裁切、遮挡、面板形态）仍然**只能靠
   浏览器截图/DOM 转储人工核**。且成品页**一次渲染整册**（本卷 15/23 页 ≈2000+ 节点，
   全量打标再 +830 节点），换到几百页的卷会不会卡**没测过**。要真上大卷需先量。
12. ~~**块归属错挂：一条目里混进别题的块（2026-10-15 裁切暴露，1.9%）**~~
    **2026-10-15 已闭合（`DECISIONS.md` §34）**：根因不在切题，在**版面层的图片归栏** ——
    归栏按「x0 距最近簇中心」，而簇中心是**栏起始 x**，图是栏内居中的窄块，x0 被缩进推到栏间附近
    ⇒ 判给隔壁栏；再叠加「栏内按顶边排序」⇒ 图抢在它所属题号行之前 ⇒ 挂给上一题。
    实测 **41 张左栏图挂到右栏题上**（题册 27/124、答案册 14/78，方向完全一致）。
    改为「图片按与栏内容带的重叠归栏 + 按垂直中心参与排序」后，按独立真值
    （图压着的那几行属于哪一题，逐张回原卷页图核对）**161/161 挂对**（旧口径 139/161）。
    附带：答案侧带图的 bank 条目 32 → 40；「另有 N 个块归给了别题」提示 题册人均 11.25 → 6.79。
    ⚠️ 本条当初那句「270 条里 **5 条**同栏 >300pt 空洞」**测法有误**：没按栏分组就把
    「左栏底 → 右栏顶」的正常跨栏续排也算成空洞（答案册 p4 第 4 题的 579pt 就是这么来的）。
    按面板实际口径重测两册：**>300pt 同栏空洞 0 处**。
    2026-10-15 续：**区域口径**也闭合了（`DECISIONS.md` §35）—— 单矩形改按栏分开 + 一行内容全局唯一胜出，
    A 型重复认领 26 → 0、"另有 N 个块归给了别题"提示 1865 → 30。
    ⚠️ 本条**只剩**「OCR 读出空文本 ⇒ 图注（甲/乙/丙）丢失且零提示」这一项未闭合，另案。
8. **单卷过拟合 → 已跑第一轮（2026-10-27，光学卷），暴露 3 个版式缺口**：
   ① 题号印在**栏底**时 MinerU 与整页 OCR **双路都漏读**（p3 的 `6.` 已回原卷核对确实存在）
   ⇒ 3 道题被合并进一道（8 页只切 17 题，应约 22）；
   ② 答案区标题是**图片**（`(答案&解析)` 是 image 块）⇒ 不进 answers 模式，p6–p8 答案被当题切；
   ③ 答案页**左右栏交错**（题号在左栏、答案在右栏）⇒ 阅读顺序需按栏归并。
   已立任务 **#125–#127**。这份卷是手机截图拼接（页眉「夸克学习」），输入质量低于原书扫描
   —— 三项都是版式适配工程，未在本轮硬塞。
   **仍待做**：`books/` 里还有 5 份题册 + 1 份 187 页答案册没跑；单栏路径与独立公式块仍无真实数据。
9. **手机视口下成品页正文 5.67px（2026-10-15 实测，标签一期因此只覆盖平板）**：
   `final/final.js` 的 `paperWidth()` 有 `Math.max(320, …)` 下限，390pt 视口正好撞上 ⇒
   `innerW=298` ⇒ `baseFontOfPage` 5.67px（桌面 760px 时同页 14.03px；iPad 竖屏 820pt 约 13px 可用）。
   用户读不清题干时打标价值很低。**要修得动 `paperWidth()`/栏宽口径 = 版式门会拦的改动**，
   必须单独立项（含「是否允许成品页在手机上重排」的产品决策，与 §29「不重排」相冲）。**未立任务**。
11. **展示层类型覆盖仍不完整（2026-10-15 量过，决定分批收口）**：整层 `checkJs` 存量 **462 条**
    （245 条隐式 any 可机械补、163 条 possibly-null 需判断），集中在 `stages.js`/`final.js`/
    `reconstruct.js` 这些带 DOM 的 UI 文件。已收口的部分：`stages/tag-layout.js`、`final/tag-store.js`
    改为 `// @ts-check` + JSDoc（**实现自带类型，删掉手写 d.ts**），其余 6 个手写 `.d.ts` 配对
    由 `tests/dts-drift.test.ts` 双向锁名字集合。**约定：新增纯逻辑模块一律 `@ts-check`，不再新写 `.d.ts`。**
    见 `DECISIONS.md` §31。逐文件清理时把它加进 `tsconfig.json` 的 `include` 即可，无其它前置。
10. ~~**标签写通道 = 局域网可写**~~ **已收窄（2026-10-28，`DECISIONS §57`）**：默认只监听
    `127.0.0.1`；手机/平板用 `npm run view:lan`（`HOST=0.0.0.0`）显式开 LAN；
    `TAGS_WRITE=0` 关闭写路径（`POST /api/tags` 403）；启动日志在本机默认提示 `view:lan`，
    LAN 且可写时提示「同网段可写」。可写面仍在 `data/out/tags/`；仍无鉴权，
    公网/共享网络必须 `TAGS_WRITE=0` 或加鉴权。
17. **光学 p4/p5 两道题整页无归属（主线既有缺口，`feature/oxr` 未引入，2026-10-28 复核）**：
    光学卷 p4、p5 是完整题面页，但 MinerU 与 OXR **两版都切出 0 题**（实跑 `Q=0`），
    整页块全部"无主"。根因：那两道题的题号在解析器与 OCR 整页全文里都不存在
    （p3/p4/p5 的纯题号行在 OCR 全文里都没有）⇒ 现有 OCR 补行"题号独占一行"分支也够不着。
    属主线上游解析质量问题，**非本分支引入**；修复需回原卷确认题号印在哪，单独立项。
18. **答案册 p13 OCR 候选与公式块同 y 带轻微叠压（已修，2026-10-28）**：
    p13 的 `【解析】…牛顿第二定律有` 等正文行由 OCR 补行以**绿虚线候选**读出（`ocrFill` 4 条 accepted），
    候选 `win` 与同带 MinerU 公式块（y671/686/688）在 x 上重叠 **5.2–5.7pt**；绿框此前画在 `win` 上 ⇒ 压公式。
    修法：绿框改画在候选**证据 `bbox`**（洞）上，文字仍按 `win` 排版（`DECISIONS §50`）。
    验证：`tmp/verify/after-p13-13.png` 绿框不再压公式；`tests/layout-invariant.test.ts` 新增
    `ocr-evidence` 几何断言；`npm run check` **275/275**。**候选文本仍完整可见，未改 OCR 数据。**
    ⚠️ `5c2770c` 当初那三条 `insert` 是**重复补已有内容**（OCR 已读出），且因坐标未换算落入 q1 重复文本，
    已在 `841536b` 删除；**禁止再往 p13 加 insert 补这行**（试过按原卷重插 4 条会叠字，已回退）。
19. **`corrections/` 其余 insert 是否同类填错（2026-10-28 机械审计 + 逐页核对，下界 6 条）**：
    全 163 条 insert 取"≥12 字实质段落"（22 条），按"同页原生文本连续覆盖 ≥70%"命中 **6 条**
    （2相互作用 p5×2/p7、3 运动和力的关系 p2、答案与解析 p6×2）。答案册 p13 那三条因公式写法差异
    （`mg-F=ma` vs `$m g - F = m a$`）曾被漏判 ⇒ **机械指标只作下界**。
    **逐页回原卷 + 当前 questions.json 核对结果（2026-10-28）**：
      - 6 条**全部是重复**（原文已在原生块/题目 stem 或 options 中）：p5 的 D 行、p7 的 C 行
        还只是让 stem/options 重复，并未补上缺失的 D 选项；p6 两条已在 q42 stem 中。
      - 邻近条目：3卷 p2 的 A 选项两条（`A. 静止时...` + `与 B 对 C...`）在当前 q7 options 中缺失，
        **疑似真缺口，保留**；p5/p7 的 D 选项缺失但 insert 未补，属另一类问题。
      - **已处理（2026-10-28）**：6 条重复加 `disabled:true` + 原因，**停用未删**（`DECISIONS §51`）；
        应用且未核对降至 **57 条**；3卷 p2 A 选项两条保留启用。
    ⚠️ 禁止机械自动删条目；删/禁用须逐条批准。
    现已在导出/体检中显式计数（`DECISIONS §48`）；但这 63 条中 6 条 disabled、57 条应用且未核对，抽查前不得当成已核对。
20. **答案册 p18 MinerU 漏切 #3（已修，2026-10-28；上游解析质量问题，`feature/oxr` 暴露）**：
    原实跑 MinerU p18 题号 `["6","7","1","2"]`（缺 #3），OXR `["6","7","1","2","3"]`（切对）。
    复核发现**不是整行缺失**：MinerU 已有半行 `1 m/s² (2) 5 m (3)`（block i=45），只缺
    `3. (1)` 前缀与 `不能相撞 2.4 m` 后缀；OCR 只读出后缀。⇒ 新增 `replace_text` 修正
    （精确整块替换，不新增重复行，`DECISIONS §49`），p18 题号变为 **`["6","7","1","2","3"]`**；
    #2 41→10 块、#3 31 块；答案册 166→**167 题**。修正条目进 `corrections/`，可审计、删文件即回滚。
    ⚠️ 这例说明：在答案册上 OXR 的题号切分并非处处弱于 MinerU，§2「排版精度不及」须理解为
    整体观感/公式精度，不涵盖题号切分；交叉核对时**两源互有胜负**，勿预设某源必胜。
21. **非基线卷渲染审计未过（已修，2026-10-28；`audit:render:all` 已入 check）**：
    首跑 9 卷仅默认卷通过；失败为 ~20 个未覆盖命令（`\mathbb`/`\begin`/`\tilde`/`\sharp`/…）+
    raw/discarded 残留花括号/反斜杠。修法：渲染器补命令（环境/字体/重音/符号）；审计只对 blocks 判残留，
    raw/discarded 降提示；合订本默认排除（187 页，基线不同）。现 **8/8 通过**；
    `npm run check` 调用 `audit:render:all`。见 `DECISIONS §56`。
22. **OCR 运行环境硬编码 / 失败不可见（已修，2026-10-28）**：`scripts/ocr-lib.ts` 的 uvx 路径
    改由 `UVX_BIN` 覆盖（默认保留本机路径）；`daily` OCR 失败写 `meta.ocrError`、
    `source.ocr:"failed"` 与 `health.issues`，`short` 显示「OCR 失败」；不再只剩 skipped。
    测试 `tests/ocr-env.test.ts`；check 281/281。⚠️ 端到端失败注入未跑（180s 超时成本）。
23. **跨书误配：`教材基础练` 两册 × `合订本`，56 条答案对错了题（2026-10-29 发现，P1，未修）**：
    `bank:all` 按「章交集非空」自动选答案册，但 `物理_教材基础练 曲线运动`、`物理_教材基础练万有引力`
    与 `高考必刷题合订本` **不是同一套书**，只是都有第四章/第五章 ⇒ 键 `(章, 块号, 题号)` 撞上，
    结构校验（保序 + 守恒 + 唯一键 + 图片守恒）**全通过**，内容却是别的题。
    **实证**（`data/out/bank/bank.json` 抽样）：
      - `教材基础练 曲线运动` p1 q4：题干问「xOy 平面合运动 + 速度-时间图像」，配到的解析是
        「做曲线运动的物体速度方向不断改变…」—— 概念题解析，与合运动无关。
      - `教材基础练万有引力`：题干问「嫦娥六号绕月周期」，配到的解析是「物理学史（牛顿/哥白尼/卡文迪什）」
        —— 完全不同的题。
    另抽样 `23必刷题 1 直线运动`、`23必刷题 3 运动和力的关系` 两组**内容对得上**（同系列书，配对正确）。
    ⇒ 结构校验**不能证明配对正确**，这正是红线「判据与实现不同源」的缺口：校验与配对同源。
    **修法方向（未拍板）**：配对前先验「同一本书」——显式绑定表（题册 docId → 答案册 docId）替代
    按章交集自动猜；或加内容级抽样判据（题干关键词须出现在答案解析里）。**删/禁用这 56 条须逐条批准。**
    → **2026-10-29 已修（`DECISIONS §72`）**：① `bank:all` 只配 `bank-bindings.json` 里登记的题册，
    未登记一律不配（不猜）；② 新增独立内容尺子 `scripts/pair-quality.ts`（题干与解析的文本重合中位数，
    与配对键零耦合，阈值 0.12），低于阈值即退出码 1。配对 **476 → 420**（移除这 56 条），
    6 册全部达标（0.179~0.211）。**这 56 条未删除任何数据**：只从 `bank.json` 的配对结果里退出，
    原 `questions.json` 完好，`bank-bindings.json` 的 `excluded` 保留了理由与实证。
25. **表格块被 `normalize` 整块丢弃；成品页上的「表格」只是 OXR 压平后的文字（2026-10-29 定位，P1）**：
    用户指出「成品页表格是文本行不是网格」。逐层查到**根因不在渲染层**：
      - MinerU 源里表格是**独立块**：`type:"table"`、`lines: []`、网格在
        `blocks[0].lines[0].spans[0].html`（带 `rowspan`/`colspan`，实测 `电路-MinerU` 有 **18 个**）；
      - `src/normalize.ts` 的 layout 路径按 `pb.lines` 展开行级块，遇到 `lines.length === 0` 就
        `continue` ⇒ **这些表格块被整块丢掉**（不是压平，是消失）；
      - 产品里能看到的表格文字全部来自 **OXR 侧**（OXR 把表格压成文本行）——
        所以「表格是文本行」是**表源不同**的结果，不是渲染选择。
    ⇒ 这同时踩红线 1（不丢内容）：MinerU 读出来的表格内容在归一化就没了，且**无 review、无提示**。
    **为什么不能只改渲染层**：显示层拿不到 html（数据里没有），也拿不到表格整块框。
    正确修法必须动引擎输入（新增 `type:"table"` 分支产出带 `html`+`htmlBBox` 的块），
    而这会**改变切题输入**（表格文字从「无」变「有」）⇒ 必须走完整回归：全卷题数 A/B、
    题号审计、渲染审计 8 卷、以及**逐页截图审板**（显示层红线）。
    **本轮已回滚**：曾按「显示层 + 融合回填」实现一版（`stages/table-html.js` 解析器 + 渲染网格 +
    `fuse-doc` 回填 html），实测**数据链路走不通**（融合产物里没有 table 块），且重跑 `电路` 融合
    使题数 33→31 ⇒ 判定为**必须单独立项**，代码与产物均已回滚，未留在工作区。
    **待做**：① `normalize` 新增 table 分支（`lines` 为空且 `blocks[].lines[].spans[].html` 有值 ⇒
    产出 kind=table 块，text 取单元格拼接）；② `fuse-doc` 写回保留 `html`/`htmlBBox`；
    ③ `stages/reconstruct.js` 按 html 画网格并用 `htmlBBox` 隐藏被覆盖的行块；
    ④ 全量 A/B + 8 卷渲染审计 + 电路/磁场逐页截图审板。
    → **2026-10-29 代码已修（`DECISIONS §76`）**：四步全部落地，形态与上表略有调整
    （不引入 `htmlBBox`，`kind:"table"` 时 `bbox` 即表格框；表格归属改为
    `Question.tables[]`，`stem` 一个字不改）。**硬约束已验**：15 册全量 A/B 题数与题号序列
    **逐字节一致**；`check` 327/327（**当时**；现为 336，见 §77）、渲染审计 8/8、配对 420 不变。
    **视觉审板已完成（Playwright，四轮，见 §76 表格）**——前三轮修完页面上仍是错的
    （字只有正文 0.45 倍、单元格曲线图丢失），全靠「截图 + 回原卷对照」才看出来。
    最终：表格字号/正文 = **0.82~1.02**、溢出 0、与行块重叠 0、曲线图正常。
    **只剩一件**：**存量产物未重生成**（见 §76「已知边界」：单跑 `daily --no-ocr`
    会因缺少融合/OCR/选源步骤而改变题数，与本特性无关，故不动基线）。
    验证用临时册 `data/out/_tablecheck`（含 images，可 `rm -rf` 删）。
26. **实验题黏连题号 ⇒ 含实验标记的页 62% 切不出题（2026-10-29 量化，P1，未修）**：
    实测全项目主产物 390 页里，含「【实验原理】/【实验步骤】/【实验器材】/【数据处理】/【实验结论】」
    标记的有 **8 页**，其中 **5 页一题都没切出来（62%）**：
    `曲线运动` 2/2、`运动和力` 1/1、`机械能守恒` 2/2 全 0 题；`电路` 3 页正常。
    **根因**：实验题的题号常与正文**黏连**——`机械能守恒` p13 的行是
    `2为了减少阻力对实验结果的影响…`，「2」后面既无点也无空格，`ARABIC_QUESTION` 认不出
    ⇒ 整道实验题不存在。§68 已修过 `1 火灾…`/`2「粤教版…`/`教材模型N` 三类形态，**这一类还没覆盖**。
    **为什么是 P1**：它是「表格有块无主」的根因（表格归属不到题，只能记 ReviewNote）；
    也是实验题（含表格数据、判分价值最高的一类题）整类缺失的原因。
    **为什么本轮不做**：修它必须动切题判据（项目最敏感处，`tasks/lessons.md` 两条事故都是这类），
    需先出「题号+中文正文黏连」的最严判据（AND + 同页守卫 + 反向验证），
    再走全量 A/B + 题号审计 + 逐页审板。**单独立项。**
    → **2026-10-29 主体已修（`DECISIONS §77`）**，并**更正了本条的口径错误**：
    原先「62% 页 0 题」数的是「该页有没有题目**起始**」，而跨页题的续页本来就没有起始。
    换成**块归属覆盖率**后，真相是：实验内容**没丢**，而是被**并进上一题的题干**（不是独立题）。
      - 该页 0 题起始：7/8 页（88%）→ **5/8 页（63%）**
      - 块归属率 <50%：**2 页**（曲线运动 p14/p15）→ **仍是 2 页（不变）**
    修法：新增 `matchGluedQuestionNumber`（AND 五条：数字紧跟汉字 + 序号接上一题
    （无当前题时只认 1）+ 行长 ≥12 + 紧跟字非量词/标签字 + 不在方框/答案区/萃取区）。
    全量 A/B：**+8 题**（万有引力 +2、机械能守恒 +6，含 p13/p14 两道实验题），其余 12 册逐字节不变；
    逐条人工核对全为真题；题号审计**新增 0 条**。
    **未闭合**：`曲线运动 p14/p15` 仍 **0% 归属**（176 块无人认领）——这两页不是黏连题号问题，
    而是**整页没有可识别题号**（首页是「教材实验 6 探究向心力…」栏目标题），属另一类上游缺失。
24. **题册侧 5 本 `chapter` 为空 ⇒ 无法按章配对（2026-10-29 定位根因，未修）**：
    光学、教材基础练 磁场 / 电路 / 运动和力 / 机械能守恒（含 `-OXR`/`-MinerU` 副本）全部
    `chapter=""`，`bank:all` 整册跳过。**根因不是识别失败，是这些 PDF 本身没有章标题**：
      - `23必刷题 光学`：页眉是「夸克学习 / 夸克 APP 极速拍题对答案」、页脚「第 N 页 / 共 8 页」
        ⇒ 是手机拍的 **8 页手工节选**，首页第一块直接是「解答题」，卷内无「第X章」字样。
      - `物理_教材基础练 *`：是**另一套书**（节标题形如「教材素材变式」「变式3 电路的串、并联」），
        章号只能靠显式绑定，不能推断（红线：不猜）。
    ⇒ 想让这 5 本进配对，必须先解决 §6-23 的「同一本书」身份问题，再谈补章号；
    **顺序反了会把更多错配灌进 bank**。
    → **前置已就绪（2026-10-29，`DECISIONS §72`）**：绑定表与内容尺子已落地，
    现在补章号只需在 `bank-bindings.json` 登记 `quiz → answer` 并跑 `npm run audit:pair` 复核，
    不会再自动配错。**光学是最接近可绑的一本**（答案池里已有「第十五章 光学」34 题）。

29. **展示层 `.d.ts` 遮蔽实现（2026-10-30 实测，未做）**：把 `reconstruct.js` / `uncovered-layout.js`
    纳入 `tsconfig.viewer.json` 后试删它们旁边的手写 `.d.ts`，主 `tsc --noEmit` 立刻多
    **113 处**错误（`reconstruct.js` 72 / `uncovered-layout.js` 41 + 1 处测试夹具）——主 tsconfig 带
    `noUncheckedIndexedAccess: true`，展示层满页的 `bbox[0]` / `blocks[i]` 在它眼里都"可能 undefined"；
    `tsconfig.viewer.json` 刻意关了这条，两份口径不同。**已回退删除**。
    后果（现在仍在）：`final/`、`stages/` 拿到的签名来自 `.d.ts`（多为 `any`），实现自带的 JSDoc 类型
    **不跨文件生效**；`dts-drift` 门只锁"名字集合"，**形状说谎它不报**（正是 §31 警告过的洞）。
    删除前置与做法见 `DECISIONS §94`（先加唯一的 bbox 读取口收口，再删 + 从 PAIRS 移除）。
    过渡期规矩：调用处**显式收窄**（如 `final/tag-panel.js` 的 `/** @type {HTMLElement} */ (el(...))`），
    不许靠 `any` 蒙过检查。
> **合并备注（2026-11-02）**：原 `feat/pick-classify` 线在 §6-17 记过「答案池把不同系列的书配到一起」
> （`教材基础练 曲线运动` × `答案册-合订本`，37 条结构齐全但内容对不上）。本线 §6-23 的显式绑定修复
> 覆盖同一根因（提交 `64af281`）；是否还有残留以 `npm run audit:pair` 的实跑结果为准。


## 7. 新接手者的前 30 分钟

1. 读根目录 `AGENTS.md` → 本文件 → `README.md` → **`docs/DATA-MAP.md`**（哪些数据能信、哪些只是快照）。
   需要设计/口径依据时再按 §4 取 `DECISIONS.md` 对应章节。
2. **`npm run preflight`** —— 看 `data/out/` 里哪些产物是旧快照（2026-11-02 新增；`src/` 指纹比对）。
   ⚠️ 看到 `⚠ 过期` 的册，**它的 `questions.json` 不能代表当前代码行为**（`tasks/lessons.md` L7）。
   要谈「哪几页切错」，先 `npm run daily -- "data/out/<册>/layout.json" --id "<册>"` 重跑（不烧解析额度）。
3. `npm install && npm run check` —— **必须全绿才能动手**；不绿先修门，勿带病开发。
   ⚠️ **新建/换 worktree 时门会红 3 类**（`tests/contract*.test.ts` 读
   `data/out/23必刷题 2相互作用/questions.json`；`audit:render` 缺快照现在默认 `exit 2`，见 §52）：
   `data/` 是 git 忽略的运行时产物，新 worktree 里没有。不是代码缺陷 —— 在 worktree 根目录
   **`cp -Rc <主仓库>/data data` 做 APFS 克隆**（秒级、写时复制不占双倍空间；**不要用软链**：
   两个 worktree 会共用同一个产物目录，并行会话互相覆盖，见 `tasks/lessons.md` L4），
   或用 `npm run daily` 重新生成。`books/` 是只读源 PDF，保持软链共享即可。
   判据：这 3 类之外的任何红都是真红。
4. 先看**成品页**（`npm run view` → `/final/?doc=<docId>`）：这就是交付物的样子，
   逐页按原坐标重建、像翻原版书。再看 `npm run stages` 的**对比模式**
   （`?doc=第二章相互作用-答案与解析`）对照原卷页图看 5 分钟——建立「这套系统现在长什么样」的直觉。
5. 认领任务前：先查 §6 是否已有登记，避免重复立任务；改动遵循 §5 红线。
6. 声称「完成」的条件：质量门全绿 +（显示层改动）全量截图审板过 + 文档按 §4 归属更新。
   **「后台数字达标」≠「页面上看得见」≠「看得见就一定没被裁切」—— 截图必须覆盖目标区域。**

**§6-35（新增 2026-11-02）：实验区口径定案 —— 整块一道题，不切小问（`§103`）**

- 用户定案：「任何一道大题都会有小问，不需要切开；同样背景的都算一道题里面的」⇒ 实验区整块 = 1 道题。
- 曾实现「按小问切题」（7 块 → 63 题）并**被否决、已全部回退**（全库 A/B 与切分前 0 差异）；弯路记在 `DECISIONS §103`。
- 留下的改动：**`§102` 锚点对账排除实验区**（Word 侧无题号行，两侧口径天然不同）⇒ 异常 **6 → 4 段**，登记表 6 → 4 条。
- 待办 `B-20`：实验区题号形态（`#10` vs `实验10`），**未擅自改**。
- 现行题数：电路 31 / 曲线运动 58 / 运动和力 28（与切分前一致）。

**§6-34（新增 2026-11-02）：锚点对账也入闸了（`§102`），两把尺子同时在线**

- `npm run audit:anchor`：Word（夸克真文字）段落区间 ↔ PDF 页区间逐段比题数，`|差| ≥ 2` 报异常。登记表 `scripts/anchor-reconcile-baseline.json`（当前 6 条），已登记不红、**未登记的新异常 exit 1**。
- 覆盖 `§99` 看不到的两类：题号被整段认丢、题号在但题被并进相邻题。
- ⚠️ 坑：末段边界必须取「全局下一个锚点」，落到全书末尾会把别的册算进来（曾报 +469）。
- 待办：6 段已登记异常仍需逐段回原卷判（`BACKLOG B-18`）。

**§6-33（新增 2026-11-02，当日更新两次）：题号行交叉审计已入闸，漏题清单 17 → 0**

- 四条修复路径：`§100.1` 带圈题号 5 道 / `§100.2` 符号噪声致磁场 p2 单栏 / `corrections` 补题号 6 处 + 插入 2 处 / `§101.1` 拆块 1 处（电路红线题）+ `§101.2` 萃取区放行 1 处。
- 登记表 `scripts/numbering-cross-baseline.json` 已清空为 `[]` ⇒ **新命中直接让 `check` 变红**。
- ⚠️ 9 条 `corrections` 仍是 `verified:false`，须回原卷页图抽查（`BACKLOG B-17`）。

**§6-33-中期（2026-11-02）：题号行交叉审计已入闸，漏题清单 17 → 4 处**

- 已修 13 处：`§100.1` 带圈题号 5 道、`§100.2` 符号噪声致磁场 p2 单栏、`corrections` 清单补题号 6 处。**剩 4 处**见 `BACKLOG B-01`。
- 新增命令：`npm run audit:numbering:cross`（闸门）/ `--report` / `--update-baseline`。
- 登记表 `scripts/numbering-cross-baseline.json` 当前 **4 条**，`check` 392/392 绿。

**§6-33-原始（2026-11-02）：题号行交叉审计已入闸（`§99` v2），漏题清单 17 处**

- 命令：`npm run audit:numbering:cross`（清单）/ `--report`（只报告不判失败）/ `--update-baseline`（重写登记表）。
- 判据：`X1 上游丢字`（正文在 layout 里就没有）+ `X2 切分丢题`（正文在输入里却没成题）。
  比对用**汉字 4 字窗覆盖率**（不用精确子串 —— 公式/字母写法必然不同，v1 因此 4/10 假阳）。
- 实测 15 册 **17 处，逐条核完 17 真 0 假**，清单与根因见 `BACKLOG B-01`。
- **已接入 `npm run check`**：登记表 `scripts/numbering-cross-baseline.json`（当前 17 条），
  已登记不红、**未登记的新命中才 exit 1**。⚠️ 登记表不豁免缺陷；修完一处须重写，**条目数只减不增**。

**§6-36（新增 2026-11-02）：`main` 已并入本分支（合并完成，冲突 4 处按「两边都要」解决）**

- `main` 侧 6 个提交（`a79771d`…`af0e296`：产物新鲜度预检、数据血缘地图、`qseg-context` 技能、
  挑题归类 v2 收口、路由台账）已并入 `feature/oxr`。**回滚点**：`backup/pre-merge-main-20261102`。
- 冲突 4 处：`tasks/lessons.md`（我的 L4 归因先验 → 并入 main 的 **L6**，我的 L5 粒度口径 → **L8**，
  结果 **L1–L8**）、`AGENTS.md`（纪律编号现算、指向唯一注册表）、`docs/BACKLOG.md`（更新时间）、
  `.route-eval/ledger.jsonl`（两边 13 条记录按类型合并去重，保留 12 条）。
- **注册表合并为唯一一份** `.route-eval/registry-qseg.json`（12 条路线 × 7 个场景，`id=question-seg-engine`）；
  原两份（`registry.json` / `registry-qseg.json`）**合一**，台账的 `registry` 字段统一。
- `check` 取**超集**：`typecheck + typecheck:viewer + test + audit:render:baseline + audit:numbering
  + audit:numbering:cross + audit:anchor + audit:suspicious + bank:all`（main 侧原有的全在其中）。
- 合并后 **`check` 497/497 绿**（合并前本分支 401、main 侧 361），两份登记表「新增 0」，配对 420 不漂移。
- ⚠️ `main` 本身仍领先 `origin/main` 6 个提交；本次只推 `feature/oxr`（main 的提交随之进入远端分支历史）。

**§6-32（新增 2026-10-31）：全量对账已跑通，确认 4 道真漏题**

- 方法：`DECISIONS §98` 教材知识锚点法（Word 段落区间 ↔ PDF 页区间逐段比题数），
  6 本合计 **Word 219 / 引擎 222**。
- 对 |差| ≥ 2 的 7 段逐条核（`tmp/docx-probe/逐段核对.md`）：8 条嫌疑 → 4 条假阳
  （en-dash/hyphen 差异、题干开头不同）→ **4 道确认全库不存在**：

| 册 | Word 位置 | 题干开头 |
|---|---|---|
| 物理_教材基础练 曲线运动 | 段 2013 | `2 2024 江西卷 [多选][人教版必修二 P21 第6题情境变式]一条河流某处…` |
| 物理_教材基础练机械能守恒定律 | 段 2539 | `1[人教版必修二 P100第4题设问变式]如图所示，在水平的 PQ面上有一小物块…` |
| 物理_教材基础练机械能守恒定律 | 段 2561 | `2[人教版必修二 P94 第5题模型变式]易错 轻弹簧一端连接小球…` |
| 物理_教材基础练机械能守恒定律 | 段 2566 | `3[人教版必修二 P82 图8.2–6拓展变式]撑杆跳高…` |

- 判据：用**去数字去标签的中文子串**（`河流` / `小物块` / `轻弹簧一端连接小球` / `撑杆`）
  在这些册的**全题池**里检索，全部 0 命中 ⇒ 不是"换编号"，是真不存在。
- **待办**：这 4 道要补回来（属切分层，须按 L2 走 AND 判据 + 同页守卫 + 回归）。

### 0.11.4 V3 的边界（2026-12-07 17:40，用户判断已核）

用户判断「V3 行框不如原始方案，原始方案没有用 V3 渲染」——**成立，且比预期更彻底**：

- **main 全仓零 V3**：`grep -rn "lineBoxes|table-v3|tableV3|insertTableV3|geom=v3"` 在 `stages/ final/ scripts/ viewer/ src/ profiles/` **0 处命中**。
- V3 只存在于 `feature/tool-no-mineru` 分支（`scripts/table-v3-*.ts`、`oxr-convert.ts` 的 `lineBoxes`、`daily.ts`、`export-stages.ts`、`r5-align.ts`、`table-guard.ts`），
  该分支的提交（`901945b`/`58c30f9`/`27b567f`/`72e696d` 等）**均不是 main 的祖先**（`git merge-base --is-ancestor` 逐条验证）。
- 原始那套渲染已经原样冻结在 `profiles/oxr-early-v1/render/`，与 `cfbce09` **逐字节相同**，零 V3。

**⇒ 「原始方案不用 V3 渲染」这件事 main 天生满足，不需要为它做任何取舍。**

但另一件事必须分开看：**万有引力少的那 2 道真题与 V3 无关，是引擎能力缺口**。
我把分支上动过 `src/` 的 5 个提交逐条 `git apply` 到 main 的 `src/`（全部干净应用），万有引力仍是 **28** ⇒
恢复能力依赖分支引擎的整块状态，**摘不出来**。已登记 **B-93**，需要一次完整的引擎对比，不能顺手做。

### 0.11.5 更正：用户所指的「原始方案」是 NoMinerU 分支，不是 main（2026-12-07 17:45）

我在 §0.11.1–§0.11.4 把「原始方案」错锚到了 main 的 `cfbce09`，用户当场更正。重新定位如下。

**分支 `feature/tool-no-mineru` 的 V3 能力时间线（`git grep -l "lineBoxes" <commit> -- scripts stages src` 实测）：**

| 时间 | 提交 | 事件 | 该提交上 `lineBoxes` 文件数 |
|---|---|---|---:|
| 11-19 23:21 | `0ba4e2d` | 表格三分流进 `renderPaper`（首个 V3 触点） | 0 |
| 11-20 11:59 | `901945b` | M3 `table-v3-full` | 0 |
| 11-20 19:06 | `fbefe8d` | **B-56 无题号真题恢复**（万有引力 28→30） | 0 |
| 11-22 23:50 | **`c4ea984`** | **行框接入前最后一个提交** | **0** |
| 11-24 13:07 | `2f18337` | `oxr-convert` 接入外部真实行框 | **1** |
| 11-25 08:45 | `27b567f` | `?geom=v3` 灰度 | **2** |

**以 `c4ea984`（11-22 23:50，无行框）的引擎实测，五本书：**

| 书 | `c4ea984` | main | 差 |
|---|---:|---:|---|
| 教材基础练 万有引力 | **30** | 28 | **+2（已核真题）** |
| 教材基础练 磁场 | 34 | 34 | 持平 |
| 23必刷题 3 运动和力的关系 | 63 | 63 | 持平 |
| 动量守恒定律23必刷题 | 65 | 65 | 持平 |
| 答案册-合订本 | 1158 | 1162 | −4（未核） |

⇒ **用户所指的那套「原始方案」（分支上、行框之前）本身就切得全，不需要退回 10-28。**
`cfbce09` 那条线（§0.11.1–§0.11.3 的 0/24 题）属于更早的一代，不是用户要的东西。
**基准候选改为 `c4ea984`（或其附近的无行框状态）**；待办：① 用它出一本书的成品页给用户看；② 核答案册那 4 题（`B-92`/`B-93`）。

**原始方案预览已产出（2026-12-07 17:52）**：工作树 `.worktrees/prev3-c4ea984`（`c4ea984`，无行框），
用它的 `export-stages` 在《教材基础练 万有引力》上导出 9 页 / 576 行级块 / **30 题** / 需校 0，
产物目录 `data/out/物理_教材基础练万有引力-原始方案预览/`（独立 docId，未覆盖任何现有产物；`images/` 软链到 `-OXR` 同名目录）。
**展示层用 main 的网页**（用户指定）：`PORT=4186 npx tsx scripts/view-server.ts` → `http://localhost:4186/final/?doc=物理_教材基础练万有引力-原始方案预览`；
逐页截图 `tmp/bgx-takeover-20261207/shots-prev3/p01..p09.png`（`node scripts/oxr-shots.mjs`）。
两道先前被 main 丢掉的题（p3#1 牛顿、p7#1 嫦娥六号）在成品页上**完整显示题干与 ABCD**。

---

**2026-12-19 B-125 全部闭合（`DECISIONS §149`）**：
- 渲染：`stages/reconstruct.js` ① `reflowAroundImages` imgPlaced 单行块（bbox 高≤18pt）放不下先缩字装一行（`avail/ems`，下限 0.72× 且≥7pt）→ 2023 p62/p159/p190 的 5 条禁用补图解禁重导、无页底溢出；② `unifiedNoWrapLimitPt`（导出纯函数）+ `unifiedBodyFonts` 目标超「不折行上限」时 ≥80% 压到上限（p55 Q1 12.6→11.55pt），<80% 放弃本题统一（下划线空行）→ p55 wrap-growth 消除；2023 几何违规 281→152。
- 混合补图：`scripts/lib/hybrid-figures.ts` 支持超大合并 Picture（≤320×220pt）按候选簇扩边拆图（左右 2/上 2/下 22pt、避让既有图、戳到下一图顶边收缩）；`scripts/hybrid-figures.ts` 候选/既有图忽略 `hybrid-*` 保证 --apply 幂等、自动创建缺失 corrections。2023 77 张（p24/p66/p223 各拆 2）；其余 4 册：2026 新高考版 3 / 教材基础练 51 / 高考基础练 25 / 27版主书 99（101 剔除 2 张公式碎片）。全部重导后逐册 `audit:geometry` 逐页/规则 0 新增。
- 漏图检测：`scripts/lib/missing-figures.ts` 增加行内二维公式碎片过滤（小簇 ≤80×40pt、横向含于含 `\frac/\sqrt` 行、中心在行 ±12pt、重叠 ≥40%）；27版 p76 根式/ p64 分式误检的 2 张假图已从 corrections 移除（27版 corrections 99 条，无 disabled）；p76 不再溢出。漏图基线重登记 **1040**（2026 310 / 2023 61 / 教材 214 / 高考 57 / 27版 398）。
- 几何基线收紧 666→**505**（2026 128 / 深度解析 32 / 2023 152 / 教材 64 / 6维 38 / 高考 35 / 27版 56）；对比 8bd6e1c 全部册 0 页新增（2023 −76 页、27版 −3 页）。
- 单测：`tests/hybrid-figures.test.ts` 6 例、`tests/missing-figures.test.ts` 7 例、`tests/render-feedback-fixes.test.ts` 11 例；截图复核 p24/p55/p62/p159/p190/p76 与 4 册抽查页；`npm run check` 见当次提交凭证。
- 遗留：仍存在 p62/p159/p190 等既有 wrap-growth/page-overflow（旧基线内、非本轮新增，B-123 跟踪）；B-124 余量候选待逐页核对。


**2026-12-23 物理_高考基础练题号匹配收口（`DECISIONS §158`）**：题册 390 题 / 0 空号 / 0 页内重复；答案配对 388/390（结构残余兜底 + 答案同页按块号排序）；余 2 题未配（p8 #6、p9 #1，答案册块被合并/漏识别）。p24 装饰样式仍待做（`B-132`）。


**2026-12-24 反馈 #38–#41 系统性收口（`DECISIONS §159`）**：堆叠微字垃圾过滤（5 页）、内嵌小图小模板粗搜修复（物理 p11 题号小图归位）、同行四选项 flex 均匀展开（#41）、宽框单字母选项漏图自动裁图（物理 p14 / 2023 p145 / 教材 p41 / 2026 p19）；答案册补回 p5 缺失题号 `6.`/`1.` → 物理_高考基础练 390/390 全配对。全量重导 + check 后回填。
