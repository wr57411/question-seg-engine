# SoMark / OXR 官方文档存档

> **来源**：`https://docs.somark.cn`（Mintlify 站点，`<path>.md` 直出原文）
> **抓取时间**：2026-12-07T20:25+08:00
> **抓取方式**：`curl https://docs.somark.cn/<path>.md`，以及 `/api-reference/openapi.json`、`/open-source-tools/oxr/openapi.json`
> **用途**：本项目 OXR 解析链路的参数依据与行为口径。**官方文档会变，判断以本地存档为准，重新抓取见文末。**

---

## 一、目录

```
docs/refs/somark/
├── openapi/
│   ├── api.json          SoMark 正式版 OpenAPI 3.0.3（7 个接口，含响应 schema）
│   └── oxr.json          OXR 免费版 OpenAPI 3.0.3（3 个接口）
├── api/
│   ├── index.md          API 概览：Base URL、鉴权、限制（200MB / 300 页 / QPS 4）
│   ├── sync.md           ★ 同步解析：全部请求参数（element_formats / feature_config）
│   ├── async-submit.md   异步提交
│   ├── async-check.md    异步查询
│   ├── usage-query.md    用量查询
│   └── errors.md         错误码
├── product/
│   ├── index.md          21 种可识别文档元素
│   ├── somark-vs-oxr.md  ★ SoMark 与 OXR 的能力/定位对比
│   ├── free-tier-rules.md 计费与免费额度
│   ├── image-persistence.md ★ 图片 URL 有效期与本地化（zip 方案）
│   ├── catalog-tree.md   目录树提取
│   ├── mcp.md            MCP Server 配置
│   ├── qa.md             常见问题
│   └── changelog.md      更新日志（行为变更追踪）
└── oxr/
    ├── index.md          OXR 开源模型总览
    └── sync.md           OXR Free API 同步解析
```

---

## 二、关键结论（本项目直接相关）

### 2.1 `element_formats` / `feature_config` 必须作为 **JSON 字符串** 传

```python
# ✅ 文档写法
data = {
  "element_formats": json.dumps({"image": "url", "formula": "latex", "table": "html", "cs": "image"}),
  "feature_config":  json.dumps({"enable_inline_image": False, ...}),
}
```

```
# ❌ 错误写法（本项目曾误用，服务端静默忽略、按默认值跑）
feature_config[enable_inline_image]=false
```

`multipart/form-data` 下是两个**扁平字段**，值是 JSON 序列化后的字符串，不是嵌套键。

### 2.2 `enable_inline_image` 的真实语义：**保留 or 丢弃**，不是「独立成块 or 内联」

实测（《教材基础练 磁场》，同一 PDF 连跑两次）：

| 配置 | 正文内嵌图 | 表格内嵌图 | `figure` 独立块 |
|---|---:|---:|---:|
| `enable_inline_image: true` | **20** | 15（`enable_table_image` 默认 true） | 33（全带 bbox） |
| `enable_inline_image: false` | **15** | 15 | 33（**数量不变**） |

⇒ 关掉开关后减少的 5 张是**直接消失**，`figure` 块一个没多。**把 `enable_inline_image` 关掉不能把内联图变成带坐标的独立块**；它只是「要不要把这些图还给你」。

因此本项目**必须保持 `enable_inline_image: true`**（关掉＝丢内容，违反「不丢内容」红线）。

### 2.3 响应里图片只有「所属块的 bbox」，没有「块内图片坐标」

官方 OpenAPI（`openapi/api.json` → `ExtractSyncResponse`）里，block 的字段只有：

```
idx / type / bbox / content / format / captions / img_url
```

`bbox` 描述的是**这个块**的坐标范围；不存在「块内某张图的坐标」这种字段。所以：

- 图片若被切成独立的 `figure` 块 ⇒ 有属于自己的 bbox；
- 图片若内联在 `text` / `table` / `choice` 的 `content` 里 ⇒ **只有宿主块的 bbox**，在块内定位等同无信息。

这条是「20 张内嵌图位置无法获取」的**规范级依据**，不是我们解析漏了。

### 2.4 免费档（OXR）与正式版（SoMark）是**两个产品**，不是同一模型的开关

`product/somark-vs-oxr.md` 原文口径：

| | **SoMark**（正式版） | **OXR**（免费档） |
|---|---|---|
| 识别元素 | **21 类**（title/text/figure/choice/blank/equation/cs/stamp…） | **13 类**（标题/正文/图片/表格/公式/化学式/代码块/印章…） |
| 结构处理 | 跨页表格与正文拼接、标题层级识别 | **保留版面坐标和阅读顺序** |
| 图片处理 | **还原正文和表格中的图片**、识别图内文字、生成图片描述 | 识别图片区域并输出图片 |

⇒ OXR 的设计目标就是**版面坐标还原**（所以它 38 个图片块全是带精确 bbox 的 `Picture`，坐标是 10 位小数）；
SoMark 的设计目标是**语义结构**（所以它把图按元素语义处理，可以内联进段落，坐标是整数、粒度到块）。

**这解释了两版图片行为的全部差异，不需要再找「哪个开关能补齐」。**

### 2.5 图片 URL 有效期 **30 天**，过期即 404

`product/image-persistence.md`：「平台会在 **30 天后**自动删除图片资源，因此解析结果中的图片 URL 有效期为 30 天。」

⇒ 解析后必须立刻把图下载到本地（本项目 `oxr-convert.ts` 的 `fetchImage` 已这样做）。若需长期保存且要一次拿全：

```
output_formats: ["zip", "json"]
element_formats: {"image": "file"}     # zip 模式下 image 只能是 file
# 下载地址在 data.result.outputs.zip
```

### 2.6 接口与限制（`api/index.md`）

- Base URL `https://somark.cn/api/v1`（旧地址 `https://somark.tech/api/v1` 仍有效）
- 鉴权：请求体里的 `api_key`，格式 `sk-***`
- 单文件 ≤ **200MB**，单次 ≤ **300 页**，QPS **4**（每账号）
- 旧路径 `/extract/*` 将于 **2026-12-31** 停用，须迁移到 `/parse/*`

### 2.7 OXR Free API 的限制（`oxr/index.md`）

- Base URL `https://free-oxr.somark.cn/api/v1`，`api_key` 可省略
- 单次上限 **10MB / 20 页**
- 请求排队处理，遇 HTTP 429 等当前任务完成后重试

> 本项目按 `DECISIONS §127` **禁止使用免费档**（缺正式版配置即 `assertPaidChannel()` 抛错，不静默降级）。

---

## 三、本项目的使用位置

| 文档结论 | 落地代码 |
|---|---|
| 禁免费档、缺配置即失败 | `scripts/oxr-client.ts` `assertPaidChannel()` |
| `element_formats`/`feature_config` JSON 字符串传参 | `scripts/oxr-client.ts` `parseOne()` 的表单构造 |
| 图片 30 天过期 ⇒ 解析后立刻下载 | `scripts/oxr-convert.ts` `fetchImage()` |
| 块级 bbox 语义 | `scripts/oxr-convert.ts` 的 `bbox` 换算与内嵌图估算落位 |
| 期望坐标化版面（而非语义块） | `profiles/oxr-nomineru-v1/`（早期 OXR 路线） |

---

## 四、重新抓取

```bash
B=https://docs.somark.cn
D=docs/refs/somark
mkdir -p $D/{api,product,oxr,openapi}

curl -s "$B/api-reference/index.md"                 -o $D/api/index.md
curl -s "$B/api-reference/endpoint/sync.md"         -o $D/api/sync.md
curl -s "$B/api-reference/endpoint/async-submit.md" -o $D/api/async-submit.md
curl -s "$B/api-reference/endpoint/async-check.md"  -o $D/api/async-check.md
curl -s "$B/api-reference/endpoint/usage-query.md"  -o $D/api/usage-query.md
curl -s "$B/api-reference/errors.md"                -o $D/api/errors.md

curl -s "$B/documentation/index.md"                 -o $D/product/index.md
curl -s "$B/documentation/somark-vs-oxr.md"         -o $D/product/somark-vs-oxr.md
curl -s "$B/documentation/free-tier-rules.md"       -o $D/product/free-tier-rules.md
curl -s "$B/documentation/image-persistence.md"     -o $D/product/image-persistence.md
curl -s "$B/documentation/catalog-tree.md"          -o $D/product/catalog-tree.md
curl -s "$B/documentation/mcp.md"                   -o $D/product/mcp.md
curl -s "$B/qa.md"                                  -o $D/product/qa.md
curl -s "$B/changelog.md"                           -o $D/product/changelog.md

curl -s "$B/open-source-tools/oxr/index.md"         -o $D/oxr/index.md
curl -s "$B/open-source-tools/oxr/sync.md"          -o $D/oxr/sync.md

curl -s "$B/api-reference/openapi.json"             -o $D/openapi/api.json
curl -s "$B/open-source-tools/oxr/openapi.json"     -o $D/openapi/oxr.json
```

全站页面索引：`https://docs.somark.cn/llms.txt`（抓取时用它核对是否有新增页面）。

---

## 五、未存档但可能后续需要

按需再抓，不在当前链路上：

- `documentation/get-started-overview.md`、`documentation/api.md`、`documentation/cli.md`、`documentation/sdk.md`、`documentation/skill.md`
- `cli-sdk/index.md`、`cli-sdk/usage.md`
- `open-source-tools/oxr/async-submit.md`、`open-source-tools/oxr/async-check.md`
- `api-reference/endpoint/pdf2office-*.md`（PDF 转 Office，当前用不到）
- 生态集成页（飞书 / Coze / Dify / RAGFlow / FastGPT / OpenClaw / DeepSeek Harness）
