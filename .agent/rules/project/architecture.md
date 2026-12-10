# 项目级规则（取证起草，待人工复核，2026-12-10）

依据：AGENTS.md、docs/HANDOFF.md、package.json、tasks/lessons.md。

- 展示层（viewer/stages/final）浏览器直载 .js、零构建、只消费快照 JSON；展示层不得 import 引擎 src/（tests/decoupling.test.ts 机械强制）。
- 纸面重建 renderPaper 全仓仅一处定义（stages/reconstruct.js）；成品与对比共用，不能两处各写一遍。
- 红线：不静默失败、不丢内容；丢弃/改写前回原卷页图核对（data/out/<doc>/pages/）。
- 判遮挡用墨迹口径（先收到 font-size 再判 DOM 矩形高，HANDOFF §5-9）；结构性异常先怀疑流水线（ATTRIBUTION.md）。
- OXR 只许 SoMark 正式版，缺凭据 assertPaidChannel 响亮失败，禁静默降级（DECISIONS §127）。
- 验证：npm run check（双 typecheck + 全量 test + 审计 + check-stamp）；改了 src/ 或 scripts/ 未全绿，Stop hook 以 exit 2 拦收尾。
- 显示层改动：全量逐页截图审板 + 默认滚动位置截图（禁 scrollIntoView 后截，提示放图之前）。
- 数据血缘：data/ 是快照不是事实（L7）；产物目录在 data/（git 忽略），证据文档在 docs/，历史决策只增不改写。
- 成品页（final/）是核心产物（用户 2026-12-10）：展示层改动不能只开对比页。
- 本仓库没有 APK（用户 2026-12-10 更正）：交付终点是代码+门禁绿+文档台账+推送。
- 历史反馈先查原文：当日 .workbuddy/memory/ + 代码注释里的反馈编号，再设计（fb-20261125T134859-uf4y 教训）。
