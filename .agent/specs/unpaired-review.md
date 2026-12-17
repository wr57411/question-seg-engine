# spec：人工核查面板接入「无答案」清单（2026-12-15）

## 定档
中等档：跨展示层 + 数据产物 + server API 三处，但无新子系统；按用户要求先出 UI 方案并确认。

## 用户确认的方案
- 位置：`/stages/` 对比页右下角**现有**「人工核查」浮层（`stages/ratio-review.js`），不新建入口、不动 viewer。
- 下拉增加第三项 `无答案 (19)`；逐题切换（上一处/下一处），自动跳到该题所在对比页。
- 每条显示：页码·题号、配对原因、题干摘录。
- **跨书籍**：一键跳到另一本书对应页（新标签打开 `/stages/?doc=<answerDoc>&page=<N>`）；无候选时明确写"答案册无对应条目"，不猜。
- **评论**：每条可写评论，存本地 feedback 文件，刷新后仍在；不改题目/判据数据。

## 变更清单
| 文件 | 改动 |
|---|---|
| `scripts/build-bank.ts` | `UnmatchedQuiz` 增加 `stem`/`answerDoc`/`answerPage`/`answerId`；写入 `.unpaired.json` |
| `scripts/bank-all.ts` | 无改动（已复制 `.unpaired.json` 到 `data/out/bank/`） |
| `scripts/view-server.ts` | 新增 `/api/unpaired-comments` GET/POST，存 `data/out/feedback/unpaired-comments.json` |
| `stages/ratio-review.js` | `kind` 扩为 `ratio\|table\|unpaired`；`loadList` 转换清单；专用渲染（原因/题干/跨书跳转/评论） |

## 数据契约
`.unpaired.json.unmatched[]`：`{ quizId, number, page(pageIndex,0-based), sectionSeq, reason, stem, answerDoc, answerPage(1-based|null), answerId }`
评论库：`{ version:1, comments: { "<docId>|<quizId>": { comment, at } } }`

## 验收
1. `npm run check` 全绿（凭证写入 `tmp/.check-stamp`）。
2. CDP 实测：打开 `/stages/?doc=<题册>` → 点「人工核查」→ 下拉选「无答案」→ 进度 `1/19`、
   首条原因与题干可见、跨书按钮指向答案册页；写评论并重载后仍在。
3. 截图审板：无裁切/重叠。
4. viewer 侧此前误加的按钮已撤销（`git status` 不含 viewer 三文件）。

## 回退条件
若用户看到实现后仍说"不是我要的样子"⇒ 撤销 `stages/ratio-review.js` 与 `view-server.ts` 改动，
保留 `.unpaired.json`（数据无害），重新出方案。
