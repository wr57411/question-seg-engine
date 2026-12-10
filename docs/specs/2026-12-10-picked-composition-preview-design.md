# SPEC — 组卷预览（挑完的题 · 跨册组卷单题保真页）

- 日期：2026-12-10
- 状态：简化版已对齐，进入实施（用户拍板三项：名字「组卷预览」；入口只进「其他」；
  跨页题双栏衔接不画两页纸；需要拖排序 + 增删）
- 关系：在 `2026-10-30-pick-and-classify.md`（成品页挑题归类）与专题页之上，
  新增一个跨册组卷的观察/编排页。不改挑题、不改导出合同、不改引擎。

## 1. 问题陈述

挑题已在成品页落地（点题归专题/类别 → `teach/bindings` → `topic:export` → 专题页）。
但「挑完」之后无法核对两件事：

1. **选题范围对不对**：重新组合时拿到的题是不是点中的那道题、块归属对不对；
2. **排版保不保真**：专题页只消费 `topics/index.json` 的文本（stem/options/images），
   **块的 bbox 与归属在导出时已丢**，选项分列、图文相对位置不可见。

底层需求（用户 2026-12-10 补明）：**给学生出卷**——不同册、不同地方的题拼到一页/几页
构成题目清单。所以组卷预览必须：跨册可拼、组卷顺序可编排（拖排序、增删）、
每道题内部排版原样、「册名 · 页码 · 题号」来源可追。

## 2. 方案概述

新增只读骨架页 `/picked/`（组卷预览）：

- 数据：`topics/index.json`（teach 通道既有产物；专题/类别/doc/page 全在其中）
  + 按需按 doc 懒加载 `stages.json`，按 `questionId` join 页内 `questions[].blocks`。
- 渲染：每题一张卡，用唯一纸面实现 `renderPaper` 按原坐标画**本页本題的块子集**
  （构造页对象浅拷贝：`blocks` 换成命中块子集并重编号，`questions` 只留该题一条）。
  选项列还原、绕排、去重等既有逻辑随之生效，**不新写第二套纸面**。
- 跨页题：快照每页各有一条同 `id` 的 `StageQuestion`（`startsHere=false` 为续段，
  `export-stages.ts:66`）。卡内按页分栏：左栏画起始页片段、右栏画续页片段，
  栏界衔接线分隔；单页题只占一栏（另一栏留空不画第二页纸）。
- 分组双视图：**按专题**（专题优先、组内可再按书筛）与**按原册**（书优先、
  组内可再按专题筛）可切换；筛选器书 × 专题 × 类别三维叠加，任一为空 = 不限。
- 组卷编排：卡可拖动排序、卡上可移除（移出组卷但不影响 teach 归属）、
  池中可添加进当前组卷；组卷序与筛选/分组状态存 `localStorage`
  （纯前端状态，不落服务端——与快照解耦，刷新不丢、换设备不共享，
  本期接受；落盘通道另立项）。
- 入口：只进成品页 `final/index.html` 的「⋯」菜单（`#more-menu`）与对比页
  `stages/index.html` 的「其他」菜单（`#other-menu`），点击跳转 `/picked/`。
  顶栏不加常驻按钮（用户拍板：入口放其他按钮内）。

## 3. 用户故事（可独立验证）

- **V01** 成品页「⋯」菜单、对比页「其他」菜单各有「组卷预览 ↗」，点击进入 `/picked/`；
  主工具栏无新增常驻按钮。
- **V02** 页面按当前筛选（书 × 专题 × 类别）列出入选题目卡；卡头标组卷序号
  （随排序重编）+「册名 · 页码 · 题号」+ 类别 chips + 待复核标记（有则显）。
- **V03** 每张卡只画该题在原页的块，单题内部布局与成品页/`renderPaper` 一致：
  选项分列、图文相对位置、公式/表格形态不变；不画整页其他题的块。
- **V04** 跨页题卡内双栏：左 = 起始页片段（`startsHere` 页），右 = 续页片段，
  栏界有衔接标记；无续页时右栏空缺，不画空白第二页纸。
- **V05** 分组切换：专题优先 / 原册优先两键可切；组标题带计数；切换不改变组卷序与筛选。
- **V06** 三维筛选叠加生效（书、专题、类别任一或组合）；筛选只影响可见卡，
  不删组卷成员（移出视野的卡在计数中如实标注「N 道被筛选隐藏」）。
- **V07** 拖动卡片可改组卷序（长按拖动，松手落位）；卡号随序更新；刷新后顺序保持。
- **V08** 卡上「移出」把题移出当前组卷（不改 teach 归属）；左栏「题池」可点加回。
- **V09** 数据对不上不静默：`stages.json` 里找不到 `questionId`（快照过期/漂移）时，
  卡上明示「定位失败：快照里没有这道题」并给题干文本兜底，不画错题充数。
- **V10** 顶栏告示如实呈现：导出状态（复用 `export-status.json` 口径）、
  各册快照时间、筛选后张数与组卷总数。
- **V11** 触控目标 ≥44px（coarse pointer）；iPad 820 宽顶栏单行不折叠。

## 4. 数据合同（只读消费，零改动）

| 来源 | 用途 | 改动 |
|---|---|---|
| `data/out/topics/index.json` | 专题/类别/doc/page/questionId/文本兜底 | 不改（`topic:export` 既有产物） |
| `data/out/topics/export-status.json` | 数据新鲜度告示 | 不改 |
| `data/out/<doc>/stages.json` | 页内 blocks 归属（`pages[].questions[].blocks` 页内下标） | 不改 |
| `localStorage` `qseg.picked.v1` | 组卷序 + 筛选 + 分组键（本机状态） | 新增（纯前端） |

join 键：`TopicItem.questionId` = `<doc>:p<page0基>:q<序>`，与 `StageQuestion.id` 一致。
定位算法：在 doc 快照内全扫所有的页/题找 `id === questionId` 的**全部片段**
（单页一处、跨页多处），每片段的 `blocks`（页内下标）构成一个页片段。

## 5. 接缝与测试

接缝优先级：先纯逻辑后 DOM，与既有展示层纪律一致（`// @ts-check` 纯逻辑文件进主
`tsconfig.json`，DOM 文件进 `tsconfig.viewer.json`，由 `tests/display-tscheck-coverage.test.ts`
机械守）。

1. `picked/picked-store.js`（新，纯逻辑，`// @ts-check`，纳入主 tsconfig）
   - 签名：`poolFromIndex(index)`、`applyFilters(pool, {doc, topicId, categoryId})`、
     `groupPool(items, mode)`（mode=`topic|doc`）、`reorder(order, id, toIndex)`、
     `removeFromOrder/addToOrder`、`serializeOrder/parseOrder`。
   - 测试 `tests/picked-store.test.ts`：三维筛选叠加、双分组键、跨页片段识别、
     增删后序号重编、空筛选不丢成员（隐藏计数）、序列化往返。
2. `picked/picked.js`（新，DOM，不写 `@ts-check`，纳入 viewer tsconfig）
   - 拷贝 `templates/display-page.html` 骨架自带「其他」入口；`renderPaper` 单题子集渲染、
     跨页双栏拼接、拖排序（长按 380ms，与组合条同口径）、题池增删、localStorage 落盘。
   - 验收：真实起 `npm run view` 点一遍 + 全量逐页截图审板（默认滚动位置截图，
     含跨页题卡、定位失败卡）；`layout-invariant` 族测试保证渲染器逐字节不变。
3. `scripts/view-server.ts`：静态白名单加 `picked` 前缀（与 `/topic` 同级），
   `/picked` 无斜杠 302。**不加新写通道**（组卷状态本期只存 localStorage）。
4. 入口：`final/index.html` `#more-menu` 加链 + `final.js` 拼接 href
   （透传当前 doc 作默认书筛选）；`stages/index.html` `#other-menu` 加链。
   `tests/other-menu-entry.test.ts` 扩展锁「其他」菜单含 `/picked/`。

## 6. 明确不做（本期）

- 不做组卷的服务端落盘/多设备同步（localStorage 本期足够；多人协作另立项）。
- 不做打印导出 PDF（先把屏幕上的卷面看对；打印链另立项）。
- 不改挑题、不改 `topic:export` 合同、不改引擎切分。
- 不做题目文本编辑（纠错走既有 corrections 通道）。

## 7. 风险与对抗性检查

- **快照漂移**（现 33 册过期）：join 落空 ⇒ 卡面明示定位失败 + 文本兜底（V09），
  绝不拿邻页/邻题顶替。根治靠重跑 `daily`，不在本期。
- **单题上下文丢失**：绕排/去重在整页上下文才准；单题子集渲染结论可能与成品页
  略有出入 ⇒ 验收时逐题与原页对照截图，不能默认一致。
- **跨页片段顺序**：片段按页序拼左→右；若快照里同 id 片段跨 3+ 页，
  按「左起、逐栏递进、溢出滚动」处理并在卡上标片段总数（不静默合并）。
- **筛选隐藏成员**：V06 计数明示，避免以为题丢了（零静默丢失纪律）。
