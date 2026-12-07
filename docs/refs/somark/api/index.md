> ## Documentation Index
> Fetch the complete documentation index at: https://docs.somark.cn/llms.txt
> Use this file to discover all available pages before exploring further.

# 概览

> SoMark 文档智能解析 API 基础信息、鉴权方式与接口列表

## Base URL

```
https://somark.cn/api/v1
```

> [!NOTE]
>
> 原地址 `https://somark.tech/api/v1` 将继续有效。为了获得最佳性能和未来的功能支持，建议迁移至新地址。

## 鉴权

所有接口均通过请求体中的 `api_key` 字段传入 API 密钥，格式为 `sk-***`。

```bash theme={null}
# multipart/form-data 示例
-F "api_key=sk-your-api-key"
```

## 接口列表

如果你需要在一次请求里直接拿到结果，优先使用[同步解析](https://docs.somark.cn/api-reference/endpoint/sync.md)，适合交互式调用、小到中等文件、需要立刻展示结果的场景。如果文件较大、页数较多、处理时间可能较长，或者你要做批量任务、后台任务编排，优先使用异步解析：先提交[异步任务](https://docs.somark.cn/api-reference/endpoint/async-submit.md)，再通过 [结果查询](https://docs.somark.cn/api-reference/endpoint/async-check.md) 基于 `task_id` 轮询结果，更稳妥，也更容易做重试和队列控制。额度和账号状态可通过[用量查询](https://docs.somark.cn/api-reference/endpoint/usage-query.md)查看。

需要把 PDF 转换为 Word 或 PPT 时，可以使用 [PDF 转 Office 同步转换](https://docs.somark.cn/api-reference/endpoint/pdf2office-sync.md)，或者先[提交异步转换任务](https://docs.somark.cn/api-reference/endpoint/pdf2office-async-submit.md)，再通过[异步结果查询](https://docs.somark.cn/api-reference/endpoint/pdf2office-async-check.md)获取下载地址。

| 接口 | 方法 | 路径 | 说明 |
| - | - | - | - |
| 同步解析 | POST | `/parse/sync` | 上传文件或提交文件链接，立即返回解析结果 |
| 异步解析 | POST | `/parse/async` + `/parse/async_check` | 上传文件或提交文件链接，再基于 `task_id` 轮询结果 |
| PDF 转 Office（同步） | POST | `/convert/sync` | 上传 PDF，同步获取 Word 或 PPT 下载地址 |
| PDF 转 Office（异步） | POST | `/convert/async` + `/convert/async_check` | 提交转换任务，再基于 `task_id` 轮询状态和下载地址 |
| 用量查询 | POST | `/usage` | 查询当前 API 密钥的剩余额度与账号信息 |

> [!NOTE]
>
> **路径迁移提示**：自本版本起，所有解析接口路径从 `/extract/` 变更为 `/parse/`。旧路径（`/extract/acc_sync`、`/extract/async`、`/extract/async_check`）将于 `2026-12-31` 停用，请在此之前迁移至新路径。

## 使用限制

* 文件来源：请上传 `file`，或填写 `file_url` 文件下载链接；请勿同时提供两项。`file_url` 需为可直接打开或下载文件的公开链接或有效预签名链接
* 文件大小：单文件最大 **200MB**
* 页数限制：单次最多 **300 页**
* PDF 转 Office：仅支持 PDF，文件大小和页数限制与解析接口一致
* 调用频率：**QPS 4**（每账号）

## 支持的文件格式

`pdf` `png` `jpg` `jpeg` `bmp` `tiff` `jp2` `dib` `ppm` `pgm` `pbm` `gif` `heic` `heif` `webp` `xpm` `tga` `dds` `xbm` `doc` `docx` `ppt` `pptx` `xlsx` `xlsm` `xls`

## 可识别的文档元素

![标题](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E6%A0%87%E9%A2%98.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=9f8a53e551693b954194e176eadb617a)标题![文字段](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E6%96%87%E5%AD%97%E6%AE%B5.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=4cf36413a73acc0068b8487823592976)文字段![图片](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%9B%BE%E7%89%87.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=73ddc445d445494414bb3892417b1875)图片![图例](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%9B%BE%E4%BE%8B.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=f06418f6495a58c0c5fa6fecf0679748)图例![表格](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E8%A1%A8%E6%A0%BC.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=e3079c324e45dae0d223a7e390753b14)表格![表例](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E8%A1%A8%E4%BE%8B.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=f927e7f04c1571bcabb15fa83156ec96)表例![公式](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%85%AC%E5%BC%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=2f76a543d6710bcc4665512268f222f8)公式![页眉](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E9%A1%B5%E7%9C%89.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=dcddb88a7b2ed21f3b2735800175f090)页眉![页脚](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E9%A1%B5%E8%84%9A.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=225add72be26b3fc9e42272f100cead9)页脚![侧边栏](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E4%BE%A7%E8%BE%B9%E6%A0%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=1a31efcbbdc229996ed8502d18a96a73)侧边栏![脚注](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E8%84%9A%E6%B3%A8.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=fe78efb097fe7885865c9e24fdcab2de)脚注![目录](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E7%9B%AE%E5%BD%95.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=7e7939f79f4fb23c1071403baf6f31df)目录![目录条目](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E7%9B%AE%E5%BD%95%E6%9D%A1%E7%9B%AE.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=de3b35db3624c9ab97a4b91929599cd0)目录条目![选项](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E9%80%89%E9%A1%B9.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=657ec593723f803e43e3637ea821e1b8)选项![代码段](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E4%BB%A3%E7%A0%81%E6%AE%B5.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=48574c42391c2117bce29ee62e0a099f)代码段![填空空白](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%A1%AB%E7%A9%BA%E7%A9%BA%E7%99%BD.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=0b5e31383fa659098fad9539a76a49e1)填空空白![参考文献](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8F%82%E8%80%83%E6%96%87%E7%8C%AE.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=757bf1aac35041ed83899c850045c8f9)参考文献![二维码](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E4%BA%8C%E7%BB%B4%E7%A0%81.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=ab5f1acb8cbc1bcaa8e69bf9711a0e25)二维码![印章](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8D%B0%E7%AB%A0.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=866c073e09c95f03f7215126d8cf025e)印章![化学结构式](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8C%96%E5%AD%A6%E7%BB%93%E6%9E%84%E5%BC%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=1c90a25d538bfc8d44dc9744b5490a20)化学结构式![化学方程式](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8C%96%E5%AD%A6%E6%96%B9%E7%A8%8B%E5%BC%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=6e181921c9cf0375b93b360360ee90b1)化学方程式

## 错误码

所有接口返回统一的 `code` 字段，非 `0` 时表示出错。完整错误码列表见[错误码参考](https://docs.somark.cn/api-reference/errors.md)。


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.