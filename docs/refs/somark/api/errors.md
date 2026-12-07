> ## Documentation Index
> Fetch the complete documentation index at: https://docs.somark.cn/llms.txt
> Use this file to discover all available pages before exploring further.

# 错误码

> API 返回的错误码及说明

所有接口返回统一格式，`code` 非 `0` 时表示出错，错误原因见 `message` 字段。

> [accordion] 成功
>
> | code | 说明 |
> | - | - |
> | `0` | 成功 |

> [accordion] 认证与授权
>
> > [!WARNING]
> >
> > 遇到认证错误时，请检查 API Key 格式（`sk-***`）及账号订阅状态。
>
> | code | 说明 |
> | - | - |
> | `1107` | 无效的 API Key |
> | `1108` | 没有有效订单，请先购买套餐 |
> | `1123` | 套餐剩余页数不足 |

> [accordion] 频率限制
>
> | code | 说明 |
> | - | - |
> | `1101` | 提取请求过于频繁 |
> | `1124` | QPS 超限 |

> [accordion] 文件问题
>
> | code | 说明 |
> | - | - |
> | `1104` | 不支持的文件类型 |
> | `1106` | 无效或损坏的 PDF 文件 |
> | `1111` | 文件不存在 |
> | `1118` | 文件大小超出限制（最大 200MB） |
> | `1132` | 文件超出 200MB/300 页限制，请分割后上传 |
> | `1143` | 暂时无法下载该文件，请确认链接有效且可访问后重试 |

> [accordion] 参数错误
>
> | code | 说明 |
> | - | - |
> | `1105` | 无效的输出格式 |
> | `1133` | 参数错误 |
> | `1140` | file 与 file\_url 不能同时为空，请至少提供其中一项 |
> | `1141` | file 与 file\_url 不能同时存在，请仅提供其中一项 |
> | `1142` | 文件链接不正确，请确认链接可直接打开或下载文件后重试 |

> [accordion] 任务错误
>
> | code | 说明 |
> | - | - |
> | `1102` | 解析任务超时 |
> | `1120` | 任务记录不存在 |
> | `1137` | 解析任务失败 |
> | `1138` | Office 文件转换失败 |
> | `1144` | PDF 转 Office 同步任务超时 |


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.