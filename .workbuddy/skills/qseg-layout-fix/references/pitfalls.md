# 版式修复避坑与模块血缘

## 1. 坐标与数据口径

- OXR `page_size` 多为 `1160×1734`，快照/展示层统一用 **596pt 页宽**，换算 `k = 596 / page_size.w`；原卷页图 `data/out/<doc>/pages/page-NNN.png` 为 1-based，`stages.json` 的 `p.index` 为 0-based。
- 页图（1000×1496）与 OXR 归一化页宽比相同，但不要混用像素数；pt 值永远按纸宽换算。
- 原卷 PDF 有 `data/out/<doc>/origin.pdf` 或 `<doc>_origin.pdf`；没有原卷 PDF 时像素真值行整段 fallback，`pixelLines.fallback` 会升高。
- `data/out/**` 是 D 级快照，不入 git；改完导出逻辑必须重导对应册，否则 `preflight` 会报 stale，审计看的仍是旧结果。

## 2. 像素真值行（A）

- 唯一渲染入口：`scripts/lib/page-pixels.ts#renderPageGray`（PPM 颜色按 RGB 到白欧氏距离 `/√3` 折灰度，彩色重点字不会漏；禁止再在别处复制 `pdftoppm` 调用）。
- 算法：`scripts/lib/pixel-lines.ts`：水平投影切行带 → 排除图片框/删大图形线 → 列投影字块 → `estimateFontPt` → `tokenizeAlign/alignLinesToText`（DP 对齐）→ `pruneNonTextLines`。
- 主链接入：`scripts/oxr-convert.ts` 正文类块（`text|choice|title`，非单行选项）且 `text.trim().length >= 2`：
  - 对齐失败/行数不等/`$` 不成对/拼回文本不一致 → fallback `wrapByWidth` 并累加 `pixelLines.fallback`；
  - **宽度 sanity**：`emOf(text)*fs <= inkWidth*1.8 + 15`，否则拒收——防流程图/多行图注被粘成一条高带（6维解析册 p140 实测 5×）；
  - **显式换行数**：`text.split(/\n+/).filter(nonempty).length` 不能多于 `aligned.lines.length`（两行贴太近被并成 1 带时 DP 会吞掉换行，6维解析册 p17 实测）；
  - **显式换行一一对应**：`text` 显式换行后的非空行数 == 像素行数时，`alignLinesToText` 直接一行对一行，不让 DP 把 `A...\nB...` 并成一行（教材基础练 p35 选项块实测）；
  - **行平衡（`lineWidthsBalanced`）**：① 多行块里若某行「估算墨宽 < 像素墨宽 16% 且墨宽 ≥60pt」⇒ 拒收（答案册 p74 i25：DP 把相邻两行并进上一行、下一行只剩 `=H，解`）；② 任意行「估算墨宽 > 像素墨宽 2.5×+24pt」也拒收（2023 p149/p231、高考基础练 p36 实测：选项折行/分式尾被拆成 20–50pt 窄带，DP 仍顺序把整行 200pt 文本配上去，总宽检查通过但渲染公式压穿右栏）。OCR 把整条长公式放单个 `$...$` 时 tokenize 视为原子，无法内断，只能靠这两种拒收兜底。
- **右安全边**：输出行 `x1` 加 `max(1.5pt, 2% 行宽)` 并夹到页宽−0.5pt——浏览器内联公式实测比静态 em 模型宽 3%–15%，不留边会在展示层折成 2 行；
  - 输出每行独立 block：`bbox=[x0, y0, x1, max(ink.y1, y0+fs)]`，`font_size` 夹 4–36pt。
- 两个易复发 bug：`splitLinearTex` 不能丢掉 TeX 源码空格（否则 `\mu F_N` 变 `\muF`）；`alignLinesToText` 拼已带 `$...$` 的数学 token 时不要重复加 `$`。
- 已知 fallback 类别（不要粗暴放宽接受条件）：公式/图注多行带粘连、白字徽章（`pruneNonTextLines` 细带）、二维码/装饰框、纯符号/单字、跨栏错框、答案册三栏。

## 3. 展示层版式红线

- **`column-gutter`**（`scripts/lib/geometry-invariants.ts` I9）：双栏页左栏文字 **Range 真实墨迹** 右缘不得越过右栏左缘 +2pt；原卷栏沟 <4pt 不判；通栏/跨栏块排除。展示层修复在 `stages/reconstruct.js#fitTextToBox`：只缩不放、不改高度、不折行、不后移；收缩比 <0.45 视为文本/bbox 错配的重复块，跳过并登记 `needs_review`。
- **`fitTextToBox` 依赖字体就绪**：在 `document.fonts.status === "loaded"` 后执行（`fonts.ready` 重入），且幂等；否则第一遍量到的宽度不准。
- **`clampByWidth`**：含 `\frac/\sqrt` 的二维公式被豁免；长句不放大（≥14 全角字且 >1.3×基准非标题退回基准）；短标题下限 1.3×baseFont（`HEADING_LIKE` 且 ≤24 全角字）。
- **同步冻结 profile**：`profiles/oxr-nomineru-v1/render/font-metrics.js` 必须与 `stages/font-metrics.js` 逐字节同源；改了主文件要更新 `tests/profiles/oxr-nomineru-v1/fidelity.json` 的 sha256，否则 `render-dispatch.test.ts` 红。`profiles/.../scripts/export-stages.ts` 与主导出器存在受控差异，改主导出器前读 `docs/HANDOFF.md`。
- **几何审计只看 DOM 不够**：`audit:geometry` 用无头 Chrome 实测显示结果；`wrap-growth` = 单行显示高度较原框 >1.35×（现在多为真超宽换行）；`page-overflow` = 显示底 > 页高；`new-overlap` = 新增重叠；`order-monotonic` = 同栏 i 顺序回退。
- **基线键**：`rule|pNN|iN|jN`。重导会因块增删造成索引平移，旧违规换号会显示“新增”；先按页+规则+数量判断是否真回归，再决定修代码或写 DECISIONS 后收紧基线。禁止直接 `--update-baseline` 压掉。

## 4. 保真像素尺子

- `scripts/audit-fidelity.ts`：无头 Chrome 截 `final` 页画布，与原卷页图比较 `scripts/lib/fidelity_metrics.py` 的 `gutterInk / inkRatio / rowCoverage / bottomInk / colorRatio`，规则在 `scripts/lib/fidelity-rules.ts`，基线 `scripts/fidelity-baseline.json`。
- 变坏才红；无基线新页按绝对底线。`colorRatio` 目前只记录（几乎全 0），B-129 彩色还原做完后才会体现收益。
- Chrome 路径 `CHROME_PATH`（默认 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`）；Python `/opt/homebrew/bin/python3` 需要 Pillow + numpy。

## 5. 其他已机械化修复（B 组，改前先读对应测试）

| 修复 | 代码 | 测试/锁 |
|---|---|---|
| 填空横线 `\_` 连续块 | `stages/latex-display.js#hasInlineBlank/isBlankOnlyText` | `tests/latex-display.test.ts`、`tests/katex-display.test.ts` |
| 页顶提示条当 chrome 跳过 | `stages/page-fixes.js#isChromeBanner` | `tests/page-fixes.test.ts` |
| 行首标点悬挂到上一行行尾 | `stages/page-fixes.js#lineStartPunctFix` + `.blk-hang-punct` | 同上 |
| 空白块去重/叠块合并 | `stages/page-fixes.js#planBlankFixes`、`.blk-blank-rule` | 同上 |
| 长句不放大 / 标题下限 | `stages/font-metrics.js` | `tests/font-metrics.test.ts`、profile sha 锁 |
| 表格保底原图 / pipe 表格还原 | `stages/reconstruct.js#tablePageCropNode/planPipeTables` | `tests/table-render.test.ts` |
| 重复块/括号双画/图内文字 | `stages/block-dedup.js` | `tests/block-dedup.test.ts` |
| 精确漏图三分类（配图/公式/装饰） | `scripts/lib/missing-figures.ts` | `tests/missing-figures.test.ts` |
| `\smiles{}` 剥离 | `stages/latex-display.js#stripSmilesWrapper` | `tests/katex-display.test.ts` |
| 数字编号/题号审计 | `scripts/audit-numbering*.ts` 等 | `npm run check` 内各门 |

## 6. 彩色徽章 / 底色（B-129，已做块级近似还原）

- 管线：`scripts/export-colors.ts <docId>[,...]` 调 `scripts/lib/page_colors.py` 读原卷页图，按 `stages.json` 块 bbox 推 `color`：`bg`（淡/满底）、`fg`（整块彩色文字）、`lead:{frac,bg?,fg?}`（块首前缀 → 色底白字标签/彩色题号）。`key-books-update` 在导出后自动调用；失败只出声不阻断导出。
- 展示层：`stages/reconstruct.js` 的 `BlockColor`/`splitLeadText`/`blockNode` 把上述字段渲染为节点背景、文字色、前缀 span（`color`/`background`/`border-radius:2px`）；不改几何与文本，也不碰冻结的 `export-stages.ts` / `font-metrics.js`。
- **淡底判据坑**：只用 `(sat>12)&(mx>=180)` 会把白底红字的抗锯齿粉边当成淡粉底（6维 p46 曾整行出现粉底）。必须同时要求 `neutral_frac (sat<=10 & mx>=230) <= 0.12`；真淡蓝底 neutral≈0.02–0.03，红字白底 neutral≈0.4–0.5。`tests/render-feedback-fixes.test.ts` 有样式回归锁。
- 已知边界：白字徽章字母缺失属上游 OCR 漏字（27版 p134 等），颜色后处理不补字；图标标签/装饰碎纹/圆角外框仅做近似；`colorRatio` 仍只记录不拦。

## 7. 截图与汇报

- 截成品页：`npm run view:server` 后可用无头 Chrome 或项目已有 `tmp/shot-one.mjs` 类脚本（环境变量 `DOC`/`PG`/`OUT`）；两边改前/改后必须同窗口尺寸、同滚动位置、不 `scrollIntoView`。
- 同坐标裁图/QA：`.workbuddy/skills/plain-visual-report/scripts/crop_pairs.py`；每张 QA 必须 Read 确认画面拍到了问题。
- 汇报模板与结构：`.workbuddy/skills/plain-visual-report/SKILL.md` + `assets/report-template.html`；发布走全局 `html` 技能（`lark-cli apps +deploy`），最终用 `present_files` 交在线链接。
- 给用户报问题第一行固定格式：`册名 · 页码 · 题号/块 i`，再讲抽象分类；不堆术语。