> ## Documentation Index
> Fetch the complete documentation index at: https://docs.somark.cn/llms.txt
> Use this file to discover all available pages before exploring further.

# SoMark 计费规则

> 了解 SoMark 文档解析和 PDF 转 Office API 的计费规则、免费额度和用量查询。

SoMark 的文档解析和 PDF 转 Office API 均按页计费。

## 免费用量规则

获取 API 密钥后，你可以直接使用账户的免费额度。文档解析和 PDF 转 Office 共用该额度。

| 规则 | 说明 |
| - | - |
| 每日 | 最多 **500 页**，每天 `00:00` 刷新 |
| 每月 | 最多 **2,000 页**，每月 1 日 `00:00` 刷新 |

### 使用说明

1. 系统会先消耗免费用量。
2. 当日免费用量达到 **`500`** 页上限后，将开始消耗付费用量。
3. 当月免费用量达到 **`2000`** 页上限后，将开始消耗付费用量。

你可以通过[**用量查询**](https://docs.somark.cn/api-reference/endpoint/usage-query.md)接口查看当前剩余免费用量和付费用量。

## 付费 API 计费规则

| API | 计费页数 | 单价 |
| - | - | - |
| 文档解析（同步和异步） | 按解析页数扣减用量 | 标准版 **¥0.04/页** |
| PDF 转 Office | 按输入 PDF 的页数计费 | **¥0.04/页** |

### 用量扣减

* **失败任务**。文档解析只有在返回结果时才扣减页数。解析失败且未返回结果，或 PDF 转 Office 转换失败时，不扣减页数。
* **单次任务超过剩余免费额度**。系统先扣完当前可用的免费页数，再从付费用量中扣减剩余页数。例如，当前剩余 3 页可用免费额度，成功处理一份 10 页 PDF 时，会扣减 **3 页免费用量和 7 页付费用量**。
* **异步查询**。查询同一 `task_id` 的状态或结果时，不额外扣减页数。

### 购买和查看付费用量

成长版提供预付费页包，具体页数和价格按购买方案确定。[SoMark 定价](https://somark.cn/pricing)

付费用量在套餐有效期内可用。你可以在 API 工作台的**购买记录**中查看每笔订单的剩余页数和到期时间。[购买用量与查看订单](https://somark.cn/workbench/purchase)

## 查询用量和处理余额不足

在 `POST /usage` 的响应中查看以下字段。

| 字段 | 含义 |
| - | - |
| `remaining_free_pages_today` | 今日剩余免费页数 |
| `remaining_free_pages_this_month` | 本月剩余免费页数 |
| `remaining_paid_pages` | 所有未过期付费套餐的剩余页数之和 |

如果解析请求返回 `1108`，请购买有效套餐。如果返回 `1123`，请检查套餐剩余页数，并在补足用量后重试。[API 错误码](https://docs.somark.cn/api-reference/errors.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.