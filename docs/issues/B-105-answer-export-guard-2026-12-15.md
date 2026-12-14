# B-105 · 導出連答案彈框 + 無答案題禁止入組卷 + 挑題模式答案匹配顯性提示

- 類型：新功能（中等檔：跨成品頁 / 組卷頁 / 服務端三處）
- 日期：2026-12-15
- 状态：**已完成**（2026-12-15 收口：三处实现 + headless 验证 + 798 测试全绿；决策 `DECISIONS §130`）
- 用戶原述：「增加一個新功能：導出題目的時候需要彈框提示我是否要連答案一起導出。並且默認勾選答案也是導出的。對於沒有答案的題目，不能加入組卷。在每一個挑題頁面的挑題模式當中，要做顯性提示：告訴我這本書是否答案匹配了。」

## 1. 現狀取證

| 點 | 現狀 | 依據 |
|---|---|---|
| 導出入口 | 托盤「導出題池」直接 POST，無彈框、無參數 | `final/final.js:2602-2624`；`scripts/view-server.ts` `handleTopicExport` 未讀 body |
| 服務端 | `buildTopicIndex` 硬編碼：bank 缺失或答案三字段全空 → `缺答案` error → 整單拒絕 | `scripts/topic-export.ts:816-822` |
| 成品頁加題攔截 | 已完整：toggle/組合/同上題/新建四路徑，`hasAnswerFor`（bank 全冊答案池）+ `NO_ANSWER_MSG` | `final/final.js:564-575, 639-650, 977-982, 1457-1462` |
| 組卷頁加入 | 「加入組卷」按鈕無答案檢查；`PoolItem` 不帶 answer 字段 | `picked/picked.js:1179`；`picked/picked-store.js` `poolFromIndex` |
| 挑題模式提示 | 只有選中單題時的 `#pick-hint`「⚠ 這道題沒有答案」；無整冊級提示 | `final/final.js:639-650`；`final/index.html` pick-tray |

## 2. 口徑（統一）

**「有答案」= `answerKey || answerText || answerImages.length > 0`**（與 `final.hasAnswerFor`、
`topic-export` 缺答案判定同口徑，三處共用，不新造第四種定義）。

- 導出連答案（默認勾選）：現行行為——帶答案字段；任一題缺答案 → 整單拒絕並列明缺哪幾題。
- 導出不連答案：items 的 answer* 字段寫空（`answerKey:"" answerText:"" answerDoc:"" answerImages:[]`），
  不因缺答案拒絕（題干/題圖校驗保留）；`stats` 註明 `includeAnswers:false`。
- 組卷頁：`poolFromIndex` 帶入 answer 字段；無答案題**不能加入組卷**：
  池內行按鈕 disabled + 標 `⚠ 无答案`；render 階段無答案 member 不進卷面（視為池內，行上標記），
  保證舊 index（不連答案導出的存量）也攔得住。
- 挑題模式整冊橫幅（`#pick-answer-status`，三態）：
  - bank 未加載（`state.bank === null`）→「答案池未加載（bank.json 不存在），無法判斷本冊是否配答案」
  - 本冊 0 题命中答案池 →「✗ 本册未配对答案（答案池里没有本册的题）」
  - 部分命中 →「⚠ 本册答案不全：X/Y 题有答案，Z 题无答案（无答案题不能加入组卷）」
  - 全命中 →「✓ 本册答案齐全（Y/Y 题有答案）」
  數據：遍歷 `state.data.pages[].questions` 去重 qid，`hasAnswerFor` 計數。

## 3. 任務（文件級）

1. **服務端** `scripts/topic-export.ts`：`buildTopicIndex(root, opts?: { includeAnswers?: boolean })`、
   `runTopicExport(root, opts?: { includeAnswers?: boolean })`；false 時跳過兩處缺答案 error、
   items 答案字段寫空；CLI `main()` 默認 true。`TopicExportStatus` 加 `includeAnswers` 字段留痕。
   `scripts/view-server.ts`：`handleTopicExport(req, res)` 讀 body `{ includeAnswers }`
   （非 boolean → 默認 true，老客戶端無 body 兼容），傳給 `runTopicExport`。
2. **導出彈框** `final/index.html` + `final/final.js` + `final/final.css`：
   `<dialog id="export-dialog">`（仿組卷頁命名彈框），勾選項默認勾選「连同答案一起导出」+
   說明（不勾選時題池不含答案、組卷頁拒絕加入）；「导出」確認後 POST 帶 body。
   取消勾選導出成功後 flash 提示「本次未连答案导出，组卷页将拒绝加入（无答案题）」。
3. **組卷攔截** `picked/picked-store.js`：`poolFromIndex` 帶 answer 三字段進 PoolItem；
   純函數 `hasAnswerOfItem(item)`。`picked/picked.js`：池行按鈕 disabled + `⚠无答案` 標；
   render 時無答案 member 移入池（標記），不進卷面。
4. **挑題模式橫幅** `final/index.html`（`#pick-answer-status` 插在 pick-head 下）+
   `final/final.js`（`updateAnswerStatus()`，setPickMode/updatePickTray 時刷新）+ `final/final.css` 三態樣式。

## 4. 驗收

- 服務端單測：`buildTopicIndex` 兩種模式（fixture，缺答案題在 false 模式不報錯且字段為空、true 模式報錯）。
  先查 `tests/` 是否已有 topic-export 測試，照其夾具寫法。
- headless 實測（副本 4180，只讀以外驗證在允許寫的副本服務上）：
  ① 進 pick mode → 橫幅出現且文案與該冊配對狀態一致、截圖；
  ② 點導出 → 彈框出現、默認勾選；
  ③ 不連答案導出 → 副本 index.json items 答案字段全空；
  ④ 連答案導出（若副本題池含缺答案題）→ 整單拒絕文案列明；
  ⑤ 組卷頁打開不連答案的題池 → 無答案題按鈕 disabled、行標 ⚠、section 計數正確、截圖。
- `npm run test` 全綠、`tsc` 雙配置零錯誤、截圖審板（彈框/橫幅/組卷池三圖）。
- 歸檔：`DECISIONS §130`（口徑）、HANDOFF §0 增補、BACKLOG B-105 完成登記、提交。

## 5. 不在範圍

- 成品頁逐題加題攔截（已完整，不動）。
- 答案配對本身（bank 構建管線，不動）；成品頁塊越線 `B-104`（不動）。
