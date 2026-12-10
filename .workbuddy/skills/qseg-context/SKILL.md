---
name: qseg-context
description: question-seg-engine 上下文入口：开工命令、data/ 权威性分级、页图裁切操作要点（权威分级与裁切细节的唯一真源，其余指针见 AGENTS.md 查表）。
metadata:
  version: "1.1.0"
---

# qseg-context —— 本仓库的上下文入口

**存在理由（真实事故）**：2026-11-02 读 `data/out/*/questions.json` 旧快照做根因推理，现场重跑根本不复现——`data/` 被 git 忽略、不跟代码版本走。**这条技能防的就是重犯同类错误。**

## 一、开工两步（不许跳）

```bash
npm run preflight   # 产物新不新？出现 ⚠ 过期 ⇒ 它不能代表当前代码
npm run check       # 门必须全绿，否则先修门，别带病开发
```

过期处置：要下行为结论先 `npm run daily -- <pdf>` 重跑；只做只读排查用 `segmentFromLayout(layout, docId)` 当场算，不要读 `questions.json`。

## 二、权威性分级（本技能唯一真源）

```
A 源头    books/*.pdf  sample/*.pdf  fixtures/  gold/         ← 不会说谎
B 代码    src/  scripts/  tests/                              ← 当前行为的唯一权威
C 契约    docs/DECISIONS.md  docs/ATTRIBUTION.md  tasks/lessons.md
D 快照    data/out/**  data/smoke/**  data/fuse/**  data/oxr/**  ← 会过期，不是事实
E 临时    tmp/**                                              ← 可随时删
```

- D 级一切不得直接当结论；引用必须写明哪次运行/哪个提交/哪条命令。
- `layout.json` 有 `_backend` 才是 MinerU 原样；没有它就是被 dedup/fuse 处理过，上游原样不可追。
- 同源数据不能互当裁判（`content_list.json` 与 `layout.json` 同一次解析）；页面事实的唯一独立来源是原卷页图。

## 三、页面事实的裁图操作（本技能唯一真源）

- 必须裁原卷页图核对，不许推演、不许让别的模型转述；走技能 `screenshot-evidence`。
- 裁图：`bash ~/.workbuddy/skills/screenshot-evidence/scripts/crop.sh in.png out.png WxH+X+Y`（内部 ffmpeg crop）。不要用 `sips -c --cropOffset`——实测忽略偏移按居中裁。
- 页图与 `page_idx` 差 1：`pages/page-011.png` = `page_idx 10`。

## 四、其余（指针，不在此复述）

必读顺序与任务查表见 `AGENTS.md`；归因先验/产物新鲜度见 `tasks/lessons.md` L6/L7；已机械化红线由对应测试拦截（清单见 AGENTS.md）；下结论前自检：现场重跑还是快照、度量口径是否换过第二种验证、看过原图没有、说"原书缺/错"前先怀疑链路、改判据前先跑 `npm test`。

## 五、维护

每踩一个新的上下文类坑，先往 `docs/DATA-MAP.md` 补血缘条目，再视情况升本技能 `metadata.version`。
