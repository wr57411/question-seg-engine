> ## Documentation Index
> Fetch the complete documentation index at: https://docs.somark.cn/llms.txt
> Use this file to discover all available pages before exploring further.

# SoMark与OXR对比

> 对比 SoMark 与 OXR 的解析速度、精度、能力覆盖和使用方式。

**SoMark** 是由独立模型驱动的生产级文档解析服务，解析精度更高，对文档元素和结构的识别也更细致。

**OXR** 是同一团队开发的开源文档解析模型，可解析 PDF 和常见图片。你可以通过免费 API 试用，也可以自行部署。两者均可输出 Markdown 和 JSON。

## 解析速度对比

| 使用方式 | 解析速度 |
| - | - |
| 自部署 | 在同等解析条件下，即使 OXR 使用多张 GPU，SoMark 私有化部署的解析速度仍更快。 |
| SoMark API | 解析 100 页长文档最快用时 **5 秒**。 |

## 解析能力对比

| 对比项 | SoMark | OXR |
| - | - | - |
| 识别元素 | **21 类** 标题、文字段、页眉、页脚、脚注、图片、图例、表格、表例、公式、化学结构式、化学方程式、代码段、侧边栏、目录、目录条目、选项、填空空白、参考文献、二维码、印章 | **13 类** 标题、正文文本、页眉、页脚、脚注、图片／图形、图注／表注、表格、公式、化学结构式、化学方程式、代码块、印章 |
| 结构处理 | 支持跨页表格和正文拼接、标题层级识别，并可减轻水印和印章干扰 | 保留版面坐标和阅读顺序 |
| 图片处理 | 还原正文和表格中的图片、识别图内文字、生成图片描述 | 识别图片区域并输出图片 |
| 文件格式 | **26 种** `pdf` `doc` `docx` `ppt` `pptx` `xls` `xlsx` `xlsm` `png` `jpg` `jpeg` `bmp` `tiff` `jp2` `dib` `ppm` `pgm` `pbm` `gif` `heic` `heif` `webp` `xpm` `tga` `dds` `xbm` | `pdf` `png` `jpg` `jpeg` `bmp` `tif` `tiff` `webp` |

## 使用方式对比

| 对比项 | SoMark | OXR |
| - | - | - |
| 在线体验 | 在 [SoMark 在线体验](https://somark.cn/playground) 上传 PDF、图片或 Office 文件 | 在 [OXR 在线 Demo](https://free-oxr.somark.cn) 上传 PDF 或常见图片 |
| 在线 API | [SoMark API](https://docs.somark.cn/api-reference/index.md) 需要 API 密钥 | [Free OXR API](https://docs.somark.cn/open-source-tools/oxr.md#oxr-free-api) 免注册、免申请 API 密钥。请求排队处理，适合测试 |
| 在线 API 单次上限 | 单次 **200 MB、300 页** | 单次 **10 MB、20 页** |
| 免费用量 | 每日最多 **500 页**、每月最多 **2,000 页**。超额后消耗付费用量。[SoMark 计费规则](https://docs.somark.cn/documentation/free-tier-rules.md) | Free OXR API 免费调用 |
| 部署方式 | 支持商业私有化部署，可按业务需求定制 | 从 [GitHub](https://github.com/SoMarkAI/OXR) 获取代码和模型，自部署后可离线运行，且无固定文件大小或页数上限 |

两者均提供 HTTP API。你可以复用 [SoMark CLI 和 SDK](https://docs.somark.cn/cli-sdk/index.md)，按所用服务配置地址和鉴权。请求参数和响应的具体差异见 [SoMark与OXR接入差异](https://docs.somark.cn/open-source-tools/oxr/integration)。

## 按需求选择

* **SoMark** 适合对解析速度、精度和复杂文档结构识别有要求的生产流程。你可以用实际业务文件验证解析结果。[在线体验 SoMark](https://somark.cn/playground)
* **OXR** 适合免注册测试 PDF 或常见图片，也适合需要自行部署和扩展开源模型的场景。


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.