# 块边框默认关闭（总开关）— fb-20261126T022118-4c03

- 档位：中等（rules + 本 spec）。用户 2026-12-10 定案：全部 stages 视图默认关、一个总开关；final/ 纸面模式经同一 renderPaper 共享同一开关行为，手机文本流不动。
- 反馈原文（feedbacks.json #12，高优先级，open）：「像这种图片的蓝色虚线框和文本的长条框，都可以设置成默认关闭。除非我勾选了，否则不显示。」页码 p49，截图 `data/out/feedback/shots/fb-20261126T022118-4c03.png`。

## 1. 两类框的代码来源（实测定位）

| 框 | CSS | 渲染路径 |
|---|---|---|
| 文本长条框 | `stages.css:217 .blk-line .txt{border}`；原料视图 `:201 .blk-raw.type-text .txt{border-color}` | 阶段2/3/5/6 行级块走 `appendBlockNodes`（`reconstruct.js:352`，经 `renderPaper:816` 或 stages 直接调用）；阶段1 原料走 `renderRaw`（`stages.js:403`）自建节点 |
| 图片蓝色虚线框 | `stages.css:218 .blk-line.kind-image{border+background}`；原料视图 `:198 .blk-raw.type-image,.type-table,.type-chart{border+background}` | 同上两条路径 |

截图页为对比页（阶段6），对应行级块路径。阶段0 原卷无框；阶段4 质检列表无框，不受影响。

## 2. 方案（照现有 uncovered 开关范式）

现有「解析遗漏标记」开关（`stages.js:129-155`）：URL `?uncovered=1/0` > 工具栏复选框 > localStorage `stages.uncovered`，默认关。本次照抄一份，键名 `frames`：

- URL 参数：`?frames=1` 开、`?frames=0` 关（优先级最高，可分享链接固定行为）；
- 工具栏复选框「块边框」，**全部 stages 阶段可见**（不只对比阶段，与 uncovered 的仅阶段6不同）；
- localStorage 键 `stages.frames`，无参数时按上次选择；不可用时默认关；
- 默认关：无参数、无记忆 → 关。

**实现载体（最小改动）**：给画布容器加一个 class 开关，而不是改每个渲染函数：

- `stages/stages.css`：把两类框的 border/background 规则收进 `.frames-on` 前缀作用域（默认即无框）；原料视图的彩色底纹/边框同样收进该作用域（它的 type 底色是类型着色的一部分——见 §3 决策）。
- `stages/stages.js`：`resolveFrames()` + state.frames；`paperCanvas()`（及各视图自建 canvas 处）按 state 给容器加/去 `frames-on` class；工具栏复选框绑定（仿 initCompareToggle，但不整页 render，仅切换 class 即可——渲染成本低时可直接切 class，避免重渲染丢滚动位置）。
- `final/final.js`：纸面模式 `paper()` 的画布同样需要这个 class。final 与 stages 分属两页、各自有工具栏开关？——决策见 §3。

## 3. 待决细节 → 自决（写进 decisions.md）

1. **final/ 是否要有自己的开关**：final 页没有 stages 的工具栏；给它加一个复选框会改 final 的版面。保守做法：final 画布默认无框（CSS 默认已无框），加 `?frames=1` URL 参数支持（与 stages 同键名、同 localStorage 键，跨页一致）。这样成品页默认干净、需要时一键恢复，与对比页行为一致。final 工具栏加勾选框留作可选增强，本轮不做（避免动成品页已验证的版面）。
2. **原料视图（阶段1）的类型着色**：`.blk-raw.type-title` 等底色/边框既是“框”也是类型信号。反馈诉求是“图片虚线框和文本长条框”两类；原料视图的标题/公式着色不在诉求内。处理：文本框边框（`.type-text .txt`）与图片虚线框（`.type-image/table/chart`）收进开关；标题/公式的底色边框保持原样（它们是类型编码不是块框）。切题视图（阶段3）的孤儿块半透明、题组色带等不在本开关范围。
3. **阅读顺序徽标、分栏虚线、缺号牌等审计元素**：不在诉求内，不动（它们各有开关或属视图本意）。

## 4. 验证

- 单测/契约：新增开关状态解析测试（URL 优先于 localStorage、默认关、非法值默认关）；CSS 作用域契约（默认无 `.blk-line .txt` 边框规则裸露）。
- 真实页面：:4173 stages 各阶段（raw/order/seg/final/compare 至少各一页）截图对比开关开/关；final 页 `?frames=1` 与默认各一页。
- 门禁：双 tsc + npm test + 渲染审计（npm run check 全绿为交付条件；既存 feedback-api 沙箱失败如实登记）。

## 5. 完成定义

- 五个阶段视图默认无图片虚线框与文本长条框；勾选「块边框」后恢复显示；
- final 纸面页默认同样无框，`?frames=1` 可恢复；
- 反馈 #12 状态回写 fixed + reply（经 feedback API 或直接改 json，备份先行）。
