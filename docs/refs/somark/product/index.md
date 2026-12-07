> ## Documentation Index
> Fetch the complete documentation index at: https://docs.somark.cn/llms.txt
> Use this file to discover all available pages before exploring further.

# SoMark 简介

> SoMark 产品能力与核心特性概览

# 欢迎使用 SoMark

SoMark准确、快速、经济的将PDF、PPT、图片等各场景下多种格式文档转换为机器可读的结构化结果，为LLM的训练及RAG等应用提供数据弹药。

> [card] 99% 识别准确率
>
> 基础文字识别准确率达到 99%，支持原文坐标回溯，精确定位每个元素。

> [card] 100 页最快 5 秒
>
> 高速解析，支持集群横向扩展，轻松应对大规模批量处理需求。

> [card] 按需付费
>
> 按量计费或一次性授权，私有化部署最低仅需一张 RTX 3090 显卡。

> [card] 21 种文档组件
>
> 识别标题、表格、公式、图片、化学结构式、印章、二维码等 21 种元素类型。

> [card] 多格式输出
>
> 输出 Markdown、JSON，适配训练数据与 RAG 应用场景。

> [card] 多场景适配
>
> 支持论文、研报、白皮书、合同、教育题库、政府文件等主流文档场景。

## 支持的文件格式

`pdf` `png` `jpg` `jpeg` `bmp` `tiff` `jp2` `dib` `ppm` `pgm` `pbm` `gif` `heic` `heif` `webp` `xpm` `tga` `dds` `xbm` `doc` `docx` `ppt` `pptx` `xlsx` `xlsm` `xls`

## 支持的文档元素

支持识别以下 21 种文档元素：

| 类别 | 元素 |
| - | - |
| 文本结构 | 标题 `title`、文字段 `text`、页眉 `header`、页脚 `footer`、脚注 `footnote` |
| 图片与表格 | 图片 `figure`、图例 `figure_caption`、表格 `table`、表例 `table_caption` |
| 专业内容 | 公式 `equation`、化学结构式 `cs`、化学方程式 `cs_equation`、代码段 `code` |
| 导航与版面 | 侧边栏 `sider`、目录 `cate`、目录条目 `cate_item` |
| 教育与结构化项 | 选项 `choice`、填空空白 `blank`、参考文献 `reference` |
| 特殊元素 | 二维码 `qrcode`、印章 `stamp` |

![标题](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E6%A0%87%E9%A2%98.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=9f8a53e551693b954194e176eadb617a)标题![文字段](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E6%96%87%E5%AD%97%E6%AE%B5.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=4cf36413a73acc0068b8487823592976)文字段![图片](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%9B%BE%E7%89%87.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=73ddc445d445494414bb3892417b1875)图片![图例](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%9B%BE%E4%BE%8B.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=f06418f6495a58c0c5fa6fecf0679748)图例![表格](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E8%A1%A8%E6%A0%BC.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=e3079c324e45dae0d223a7e390753b14)表格![表例](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E8%A1%A8%E4%BE%8B.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=f927e7f04c1571bcabb15fa83156ec96)表例![公式](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%85%AC%E5%BC%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=2f76a543d6710bcc4665512268f222f8)公式![页眉](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E9%A1%B5%E7%9C%89.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=dcddb88a7b2ed21f3b2735800175f090)页眉![页脚](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E9%A1%B5%E8%84%9A.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=225add72be26b3fc9e42272f100cead9)页脚![侧边栏](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E4%BE%A7%E8%BE%B9%E6%A0%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=1a31efcbbdc229996ed8502d18a96a73)侧边栏![脚注](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E8%84%9A%E6%B3%A8.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=fe78efb097fe7885865c9e24fdcab2de)脚注![目录](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E7%9B%AE%E5%BD%95.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=7e7939f79f4fb23c1071403baf6f31df)目录![目录条目](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E7%9B%AE%E5%BD%95%E6%9D%A1%E7%9B%AE.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=de3b35db3624c9ab97a4b91929599cd0)目录条目![选项](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E9%80%89%E9%A1%B9.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=657ec593723f803e43e3637ea821e1b8)选项![代码段](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E4%BB%A3%E7%A0%81%E6%AE%B5.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=48574c42391c2117bce29ee62e0a099f)代码段![填空空白](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%A1%AB%E7%A9%BA%E7%A9%BA%E7%99%BD.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=0b5e31383fa659098fad9539a76a49e1)填空空白![参考文献](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8F%82%E8%80%83%E6%96%87%E7%8C%AE.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=757bf1aac35041ed83899c850045c8f9)参考文献![二维码](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E4%BA%8C%E7%BB%B4%E7%A0%81.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=ab5f1acb8cbc1bcaa8e69bf9711a0e25)二维码![印章](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8D%B0%E7%AB%A0.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=866c073e09c95f03f7215126d8cf025e)印章![化学结构式](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8C%96%E5%AD%A6%E7%BB%93%E6%9E%84%E5%BC%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=1c90a25d538bfc8d44dc9744b5490a20)化学结构式![化学方程式](https://mintcdn.com/soulcode-aa7e5a93/I8QD66YzkFVIEkWW/images/%E5%8C%96%E5%AD%A6%E6%96%B9%E7%A8%8B%E5%BC%8F.png?fit=max\&auto=format\&n=I8QD66YzkFVIEkWW\&q=85\&s=6e181921c9cf0375b93b360360ee90b1)化学方程式

## 快速开始

请参阅 [入门总览](https://docs.somark.cn/documentation/get-started-overview.md) 开始使用；如果你想先看接口能力和限制，可直接跳到 [API 概览](https://docs.somark.cn/api-reference/index.md)，常见问题见 [FAQ](https://docs.somark.cn/qa.md)。


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.