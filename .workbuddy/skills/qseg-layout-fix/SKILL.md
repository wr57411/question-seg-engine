---
name: qseg-layout-fix
description: question-seg-engine 版式修复与验收工作流：遇到成品页压栏、折行不对、左右栏重叠、页底裁切、重复表格、字号偏大/偏小、彩色缺失等问题时使用。提供原卷像素真值行诊断脚本、按册几何/保真审计脚本、重导与基线红线，以及改前改后图文汇报入口；改 oxr-convert.ts / stages 展示层 / 审计基线或重导重点书前先读本技能。
metadata:
  version: "1.0.0"
---

# qseg-layout-fix —— 版式问题定位、修复与验收

**一句话**：先看原卷页图和成品截图，再改代码；DOM 框全绿不等于页面看得见，`data/` 快照也不等于当前代码。

## 一、开工与交付（硬门槛）

```bash
npm run preflight    # 快照是否过期；⚠ 过期先重导或现场算，别拿旧快照下结论
npm run check        # 改 scripts/ 或展示层后必须全绿才交付（凭证 tmp/.check-stamp）
```

- 改 `scripts/oxr-convert.ts`、`scripts/lib/*`、`stages/*`、审计脚本 = 改流水线，Stop hook 会拦未全绿的收尾。
- 决策写 `docs/DECISIONS.md`（只增不改，先读顶部编号现算）；风险/现状回填 `docs/HANDOFF.md`；待办进 `docs/BACKLOG.md`。
- `.workbuddy/` 被 `.git/info/exclude` 忽略，提交技能/报告要 `git add -f <path>`。
- 未人工核对页面并写 DECISIONS 前，禁止 `--update-baseline` 洗白新增违规。

## 二、快速定位某一页（第一条命令）

```bash
npx tsx .workbuddy/skills/qseg-layout-fix/scripts/diagnose-page.ts "<docId>" 140 "关键词"
```

输出：原卷 PDF 实际像素 → OXR 原始块（换算到 596pt 坐标）→ 像素真值行尝试（墨迹行数、字号、对齐 cost、宽度合理性、换行数）→ stages 快照块（i/bbox/text）→ `tmp/geometry-audit/report.json` 里该页违规。
`关键词` 可省略（默认列该页前 30 个 text 块）；报问题时第一行永远写「册名 · 页码 · 题号/块 i」。

**判断口径**：
- OXR 坐标是 1160×1734 归一化页，统一换算 `k = 596 / page_size.w` 再比较；原卷页图 `data/out/<doc>/pages/page-NNN.png`（1-based）只作标准答案，不能冒充改前成品。
- 像素行带把整张流程图/多行图注粘成 1 条（高带、字宽远超墨迹宽）⇒ 必须拒收退回旧折行；
- 原文显式换行数多于像素行带数（两行贴太近被并成 1 带）⇒ 拒收退回旧折行（DP 会把换行软化吞掉，6维解析册 p17）；
- 公式/选项单行/短块/白字徽章等 fallback 属于预期，不是静默：`pixelLines.fallback` 必须真实计数。

## 三、按册验收（改后必跑）

```bash
# 只审计已有快照（先不重导，约 1–2 分钟）
.workbuddy/skills/qseg-layout-fix/scripts/verify-book.sh "<docId>"

# 重新转换 + 导出快照 + 审计（单册 173 页约 8–9 分钟；先在后台跑）
.workbuddy/skills/qseg-layout-fix/scripts/verify-book.sh --reconvert "<docId>"
```

脚本依次跑：`preflight` →（可选）`key-books:update --only <doc> --no-bank --jobs 1` → `audit:geometry --doc=<doc>` → `audit:fidelity --doc=<doc>`，最后打印两份报告路径与退出码。

- 全量 10 册：`npm run key-books:update -- --jobs 4`（先单册验证，再全量；约 2106 页）。
- `audit:geometry` 基线按 `规则|页|块i` 比较：**重导导致块索引平移会被报成“新增”**。先按同页同规则看数量是否变多，再逐条判断是真回归还是旧账换号；真回归修代码，旧账换号在 DECISIONS 说明后再收紧基线。
- `audit:fidelity` 是原卷页图 vs 无头 Chrome 截图的像素尺子（栏沟进墨 / 墨量比 / 行位覆盖 / 页底溢出 / 彩色比）；变坏才红，彩色目前只记录不拦。

## 四、常用命令与对应脚本

| 目的 | 命令 / 文件 |
|---|---|
| 单页诊断（OXR vs 像素行 vs 成品） | 本技能 `scripts/diagnose-page.ts` |
| 单册验收 | 本技能 `scripts/verify-book.sh` |
| 重导单册（含重转） | `npx tsx scripts/key-books-update.ts --only "<docId>" --no-bank --jobs 1` |
| 重转不写盘、只看统计 | `npx tsx scripts/key-books-update.ts --help` 或读 `scripts/key-books-update.ts` 顶部注释；临时测算可调用 `scripts/oxr-convert.ts` 的 `convertOxrResponse` |
| 像素真值行独立 CLI | `npx tsx scripts/pixel-lines.ts <pdf> <page1> [x0 y0 x1 y1]`（见文件头用法） |
| 几何审计报告 | `tmp/geometry-audit/report.json`（`npm run audit:geometry -- --doc=<id>`） |
| 保真像素尺子 | `npm run audit:fidelity -- --doc=<id>`，报告 `tmp/fidelity-audit/` |
| 字号实测档位（只读） | `npm run audit:typography` |
| 缺图三分类 | `npm run audit:missing-figures` |
| 彩色还原后处理 | `npx tsx scripts/export-colors.ts "<docId>"`（可逗号多册；写 stages.json 的 `blocks[].color` 并清旧字段） |
| 彩色区域原型扫描 | `/opt/homebrew/bin/python3 scripts/lib/color_regions.py <page.png>`（调研用） |
| 大白话图文汇报 | 读 `.workbuddy/skills/plain-visual-report/SKILL.md`，用它裁同坐标改前/改后图并发布网页 |

## 五、改动落点（先看这张表，不要全量翻仓库）

| 问题 | 文件 | 要点 |
|---|---|---|
| 按原卷像素定每行 | `scripts/lib/page-pixels.ts`、`scripts/lib/pixel-lines.ts`、`scripts/oxr-convert.ts` | PDF 页 → 灰度只走 `renderPageGray`；接入分支必须保留 `widthOk`、`newlineOk`、`lineBalanceOk`（`lineWidthsBalanced`：像素宽 ≥60pt 时估算宽不得 < 墨宽 16%；任意行估算宽 > 墨宽 2.5×+24pt 一律拒收，防长文本错配到续行/公式窄带）、跨栏拒绝、对齐失败 fallback 计数；行 bbox 用 `[x0,y0,x1,max(ink.y1,y0+fs)]`，字号夹 4–36pt |
| 左栏文字压右栏 | `stages/reconstruct.js#fitTextToBox` + `scripts/lib/geometry-invariants.ts` | 只缩不放、不改高度、不折行；`column-gutter` 是全量基线红线，按 Range 真实墨迹判 |
| 折行/首行标点/填空横线/提示条 | `stages/page-fixes.js`、`stages/latex-display.js` | 行首标点悬挂到上一行行尾；填空 `\_` 走 inline-block；页顶提示条当 chrome 跳过 |
| 字号/标题 | `stages/font-metrics.js` | 长句不放大；短标题下限 1.3×baseFont；`clampByWidth` 兜底；改这里要同步 `profiles/oxr-nomineru-v1/render/font-metrics.js`（sha256 在 `tests/profiles/oxr-nomineru-v1/fidelity.json`） |
| 表格保底/拉平表格 | `stages/reconstruct.js#planPipeTables`、`tablePageCropNode` | 解析失败或含图 ⇒ 用原卷页图裁切；连续同栏同列数 pipe 行才还原表格 |
| 重复块/括号双画/图内文字 | `stages/block-dedup.js` | 错位重复块、纯括号块、图内文字各自跳过规则；改完跑对应 `tests/block-dedup.test.ts` |
| 几何审计/基线 | `scripts/audit-geometry.ts`、`scripts/lib/geometry-invariants.ts`、`scripts/geometry-baseline.json` | 新规则先在 `gates.json` 登记并给自检变异；基线只收紧不放松 |
| 保真像素审计 | `scripts/audit-fidelity.ts`、`scripts/lib/fidelity_metrics.py`、`scripts/lib/fidelity-rules.ts`、`scripts/fidelity-baseline.json` | 指标变坏=红；无基线新页按绝对底线；不要为了让告警消失换口径 |
| 彩色徽章/底色（B-129） | `scripts/lib/page_colors.py`（原卷页图→块级 `color:{bg,fg,lead}`）、`scripts/export-colors.ts`（后处理写入 stages.json）、`stages/reconstruct.js#blockNode` | 导出后跑 `npx tsx scripts/export-colors.ts "<docId>"`（`key-books-update` 已自动调用）；淡底必须同时满足 `neut_f<=0.12`，否则红字抗锯齿粉边会被误判成粉底 |

更细的血缘、已知坑和文件清单见 `references/pitfalls.md`。

## 六、改前改后给用户看

用户说“看不懂/要网页/看改前改后”时：不要堆术语解释，按 `plain-visual-report` 做单文件网页：
1. 每组问题一张同坐标「改前 | 改后」截图（原卷页图放第三张仅作标准答案）；
2. 每张图必须 Read QA 拼图确认拍到了要讲的毛病；
3. 示例定位写 `书名 · 第 N 页 · 第 X 题`；
4. 发布后通过 `present_files` 交在线链接，正文不写裸链接。

## 七、自检清单（交付前逐条打勾）

- [ ] `npm run check` 全绿（不是只跑了 `typecheck`）
- [ ] 改过的册已重导并跑完 `verify-book.sh`；新增几何违规逐条归因（修复 / 旧账换号 / 数据修复登记 BACKLOG）
- [ ] 至少抽查 1–2 张改后整页截图，不用 DOM 数字代替肉眼
- [ ] 快照/基线变化写进 `docs/DECISIONS.md`（只增），遗留写进 `docs/BACKLOG.md` / `docs/HANDOFF.md`
- [ ] 新加脚本/技能 `git add -f`；报告资产未被引用的删除