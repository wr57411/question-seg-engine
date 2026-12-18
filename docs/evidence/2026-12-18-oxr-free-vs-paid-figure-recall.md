# 免费 OXR vs 付费 SoMark 正式版：配图召回对比实验（2026-12-18）

**问题**（反馈 #32，用户提出）：2023 合订本 p35/p36 仍漏图；而 2026《高考必刷题》新高考版翻几页都没漏图。
用户怀疑「2026 版用的才是合适的 OXR」，要求做免费版 vs 付费版产物图片效果对比实验。

## 先核对生产源（事实）
| 册 | oxr-response 生成时间 | 响应 schema / 块类型 | 通道 |
|---|---|---|---|
| 2026《高考必刷题•》新高考版 | 2026-11-22 | `Picture/Text/Title/Caption/Formula/Table`（13 类免费 OXR schema） | **Free OXR API**（free-oxr.somark.cn，无 key） |
| 【4】2023版合订本-物理-OXR | 2026-12-14 | `figure/choice/blank/sider/figure_caption/header/qrcode…`（21 类 SoMark schema） | **SoMark 正式版（带 API key）** |
| 物理-高考必刷题合订本27版-主书 | 2026-12-16 | 同上（SoMark 21 类 schema） | **SoMark 正式版（带 API key）** |

⇒ 2023 与 27版主书用的是**同一个付费 SoMark 正式版通道**（不是免费版，也不是另一个 OXR 版本）。
2026 版反而是早期（12-07 禁免费档之前）用**免费 OXR API** 生成的。
另：用 `scripts/lib/missing-figures.ts` 抽样 2026 版 223 条「疑似漏图」候选，绝大多数是二维码（视频微课/错题本）、
装饰图标（刷基础/目）与跨行公式，**真缺题配图极少**——与用户肉眼观察一致。

## 实验：同一批 2023 页图分别送 免费 OXR API 与 付费 SoMark（存档响应）
- 样本：2023 合订本 9 页（stages index）：漏图页 14/17/23/33/34/35（即 p15/p18/p24/p34/p35/p36）+ 无漏图对照页 13/16/20。
- 付费侧：直接读生产存档 `data/out/<doc>/oxr-response.json`（12-14 生成的 SoMark 正式版响应，未重调 API）。
- 免费侧：2026-12-18 实时调用 `POST https://free-oxr.somark.cn/api/v1/parse/sync`（`file=pages/page-NNN.png`，`output_formats=json`，无鉴权，单页 4–20s）。
- 坐标统一换算到页面 pt（596×820.9）后比较：漏图候选（`tmp/fb31/cands` 线图簇 bbox）是否被 figure/Picture 块覆盖 ≥20%。
- 原始响应存 `tmp/fb32/free-idx*.json`（运行时产物，git 忽略）。

## 结果
| 页（index） | 付费 figure 块 | 免费 Picture 块 | 漏图候选（线图） | 付费已覆盖 | 免费已覆盖 |
|---|---:|---:|---:|---:|---:|
| 13（对照 p14） | 6 | 6 | 0 | — | — |
| 14（p15） | 1 | 2 | 1 | 0 | **1** |
| 16（对照 p17） | 10 | 10 | 0 | — | — |
| 17（p18） | 4 (+1 内嵌) | 6 | 1 | 0 | **1** |
| 20（对照 p21） | 5 | 5 | 0 | — | — |
| 23（p24） | 4 (+1 内嵌) | 5 | 2 | 0 | **2** |
| 33（p34） | 4 | 5 | 1 | 0 | **1** |
| 34（p35） | 4 | 5 | 1（第9题 m/M+滑轮+竖杆 B 图） | 0 | **1** |
| 35（p36） | 4 (+1 内嵌) | 6 | 1（第5题 四圆柱 A/B/C/D 夹板图） | 0 | **1** |
| **合计** | **42** | **50** | **7** | **0** | **7** |

结论：
1. 对照页（无漏图）免费与付费图片块数完全相同（6/6、10/10、5/5）——免费 OXR 不会乱拆图；
2. 漏图页上**免费 OXR 检出率 7/7，付费 SoMark 0/7**，每页多出的 Picture 块正好落在缺失配图上；
   免费 OXR 在物理线图（尤其小尺寸/无边框示意图）上的配图召回**明显优于**付费 SoMark 正式版。
3. 用户的观察成立：2026 版用的是免费 OXR，漏图少；2023/27版用付费 SoMark，反而漏图多。

## 取舍（为什么不能直接全量切免费 OXR）
- schema 不同：免费 OXR 只给 `Text/Picture/Title/Caption/Formula/Table`（13 类），**没有** `choice`/`blank`/`header`/`sider`/`figure_caption` 等 21 类块；当前 `oxr-convert.ts`/切题/选项中线/配对/审计基线全部按 SoMark schema 建立，直接换源等于重建归一化 + 全量重导 + 重新校准。
- 免费 API 限制：单次 ≤10MB/20 页、排队处理（本次单页 4–20s）；284 页需分片 ~15 次，配额/稳定性未评估。
- 可行方向（待用户定）：① 混合补图：主结构仍用付费 SoMark，另用免费 OXR 对每页跑一遍，只把付费漏掉的 Picture 按 bbox 补进快照（需处理坐标/切题归属/去重）；② 2023/27版 整册改用免费 OXR 重新生产 + 重做适配（成本高，需全量回归）；③ 维持现状：继续用 corrections 逐页回填 + `audit:missing-figures` 监控（本轮 #31/#32 已这样做）。

## 落地：混合补图（2026-12-18 用户批准，DECISIONS §148）
- 工具：`npm run hybrid:figures -- --doc=<id> [--apply]`（`scripts/hybrid-figures.ts` + `scripts/lib/hybrid-figures.ts`）。
- 2023 合订本实测：91 个候选页 → 免费 OXR 9 批（10 页/PDF，~3m36s）→ 匹配 **71 张**漏图（60 页，49–124×44–110pt，覆盖≥0.52，无重叠，抽样 12 张均为干净配图）→ `corrections` 71 条 `auto:"free-oxr"` insert img（imgPlaced）。
- 重导后：`audit:missing-figures` 2023 候选 **148→77**（0 fresh）；`audit:geometry` 逐页/规则净新增 0（p62/p159/p190 因绕排文本增长各 +1 page-overflow → 对应 5 条自动条目 `disabled:true`，B-125）。
- 其余 4 册题册（2026 新高考版 340 / 教材基础练 274 / 高考基础练 98 / 27版主书 527 候选）待按册 rollout（B-125）。
