# T01r 报告（再校准判据实施，Spec v2 §9）

- 父提交：09497f5（开工时 HEAD 核实一致，未推送）
- 实施规则（Spec §9，docs/specs/2026-12-10-option-middle-ink-design.md:166-175）：
  G=hgap≤0.01（有水平空带）、E=rate<0.005；G∧(E∨ratio≥5)⇒cols2；¬G∧ratio≥5⇒cols4；其余 keep（含风险格 ¬G∧ratio<5∧E⇒keep）。风险格判 keep，未采用校准报告 §5 草案的 cols2（Spec §9 已定案保守）。

## 变更文件（3 个，commit 内）

1. `scripts/option-middle.ts`
   - `MIDLINE_INK_EMPTY` 0.02→0.005（:49 起）；新增 `MIDLINE_HGAP_EMPTY=0.01`；`MIDLINE_BAND_PT=6`、`COLS4_RATIO=5.0` 不变。
   - 新增纯函数 `hgapFrac(image, groupBBox, pageWidth, pageHeight, threshold=MIDLINE_INK_THRESHOLD)`：pt→px 与 inkRateAtMidline 同法；水平投影后滑窗高=max(1,round(组像素高×0.125))、窗中心∈[30%,70%]，取 窗内暗/组内总暗 最小值。退化几何（组高<2px 或 bbox 非法）返回 1（无间隙证据，不强制 cols2，文档已注明）；组内零墨迹返回 0。
   - `classifyOptionColumns(ratio, rate, hgap, emptyThreshold, cols4Ratio)` 改三段式（旧两段签名废弃）。
   - `OptionMiddleGroup` 新增 `hgap` 字段；`collectOptionMiddleGroups(page, signalsAt)` 回调改为返回 `{rate,hgap}`（新增 `OptionMiddleSignals` 接口）；`computeOptionMiddleSummary` 内部用真实 `inkRateAtMidline`+`hgapFrac` 计算。汇总对象新增字段经 inkEmpty 常量透传（值已变 0.005）。
2. `tests/option-middle.test.ts`：重写夹具（级联 hgap 参数）；新增 hgapFrac 两行(0)/单行(>0.02)/退化(1)/零墨迹(0) 测试、Spec §9 六格决策表、p8/p121 低 rate 竖排修复（rate=0.0109+有空带⇒keep）、四常量断言。
3. `tests/option-middle-export.test.ts`：注入回调改为 `{rate,hgap}` 队列/Map；断言每组带 hgap 字段、hgap 值透传、汇总 inkEmpty 与真实计算路径。

未改动：`scripts/export-stages.ts` 与 `profiles/oxr-nomineru-v1/scripts/export-stages.ts`（仅经常量与 re-export 自动获得新阈值/新字段，签名未变，无需改文件），故 profile `fidelity.json` 无需重算，未触碰。展示层 `stages/option-columns.js` 只读 decision，旧快照无 hgap 字段亦兼容（未改）。

## API 决策（亮点）

- collect 回调由「返回 rate 数」改为「返回 `{rate,hgap}` 对象」：一次回调用一个信号对象，避免两次回调坐标不一致；测试注入与生产计算共用同一形状。破坏性变更仅限本重构内部 API（两导出器无直接调用方改动）。
- 退化几何 hgap 返回 1 而非 0：无证据时保守 keep/cols4 分支，绝不凭空造空带。

## 验证命令与结果

- `node --import tsx --test tests/option-middle.test.ts tests/option-middle-export.test.ts tests/option-columns.test.ts tests/option-regression.test.ts` → 41/41 pass。
- `npx tsc --noEmit` → 无输出（通过）。`npx tsc -p tsconfig.viewer.json` → 无输出（通过）。
- `npm test` → 703 tests，702 pass，1 fail：`tests/feedback-api.test.ts:174` 一例，错误为 sandbox safe-delete 拒绝删除 tmp/feedback-api-*/...json.tmp（已知沙箱环境失败，与本改动无关，非本任务引入）。
- 真实数据复算（tmp/ 临时脚本，已删，不入库）：用 Python PIL 对校准集 `tmp/recal/features_hgap.json` 的 34 组逐图真值（cols2 21 + cols4 7 + keep 6；口径为 1000px 页图而非 150dpi 灰度）套用新规则：34/34 全对，0 误判。校准报告所称 39 组含另外 5 组未落进该真值文件（8 已知样本中的部分与低 rate 2 组以独立口径计入），本次可复现集为 34 组，故只报告 34/34，不声称 39/39；150dpi 口径下分布仍须 T02 重导出复核（Spec §9 验证要求）。

## 遗留 / 关注

- 旧快照（stages.json / option-middle.json）仍是旧判据产物，须 T02 重导出才有 hgap 字段与新 decision；本次未重导出（不在 T01r 范围）。
- hgap 下限组（真 cols4 最低 0.0231，p241 g22）在 150dpi 口径的空带仍在与否，等 T02 复测确认，本次仅以页图口径复算。
- `classifyOptionColumns` 签名变更为破坏性：仓库内全部调用方已更新（tsc 全绿为证），外部若有脚本 import 需注意参数顺序（hgap 为第 3 参）。

## Commit

- Hash：4f175bd（本地 commit，未 push；本行补记后 amend，hash 以 git log 为准）。
