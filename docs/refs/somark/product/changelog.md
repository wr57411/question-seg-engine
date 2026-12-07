> ## Documentation Index
> Fetch the complete documentation index at: https://docs.somark.cn/llms.txt
> Use this file to discover all available pages before exploring further.

# 更新日志

> SoMark 产品版本更新与问题修复记录

**2026.10.20**

v0.0.22

### OXR-1.0 开源

开放文档解析模型 OXR-1.0 的源码和权重。你可以自行部署，把 PDF 或文档图片转换为 Markdown 和带版面坐标的 JSON，也可以通过 OXR Free API 免注册试用。[OXR 项目文档](https://docs.somark.cn/open-source-tools/oxr/index.md) · [开源公告](https://somark.cn/oxr)

**2026.10.15**

v0.0.21

### Docision 源码和模型

公开 Docision 的推理代码和 Docision-1.0 模型权重。你可以对同一张文档图片提出多道题，由模型从预设候选项中作答，用于文档分类、信息核对和业务分流。[Docision 项目文档](https://docs.somark.cn/open-source-tools/docision/index.md) · [首个源码提交](https://github.com/SoMarkAI/docision/commit/853ca9670c706f4788acceab9402c7b36b45d1ea)

**2026.9.30**

v0.0.20

### mJev 推理工具和模型权重

提供 mJev 的推理代码和 `mJev-Qwen3-VL-4B-RLCD` 权重。你可以围绕同一张图像或同一段视频提出多道问题，获取模型选择的答案和各候选项的得分。[mJev 项目文档](https://docs.somark.cn/open-source-tools/mjev/index.md) · [权重上传记录](https://huggingface.co/SoMarkAI/mJev-Qwen3-VL-4B-RLCD/commit/29898dbe2fe6c7b90a5114f290977c8fcd307ede)

**2026.8.24**

v0.0.19

### 🚀 功能更新

* PDF 转 Office API 上线：新增 PDF 转 Word 和 PPT 接口，支持同步转换，以及提交任务后查询结果的异步转换。
* 衍生功能上线：
  * 本地文件转在线文档：将 PDF、图片、Word、PPT 或 Excel 发布为飞书、钉钉或 Notion 中可编辑的文档、电子表格或结构化数据表。
  * 文档插图本地存储：将解析结果中的远程图片下载到本地，并自动将 Markdown 图片链接改为本地相对路径。
  * 文档目录树：提取文档标题层级和目录结构，用于构建导航、定位原文或按章节切分内容。

**2026.8.14**

v0.0.18

### 🚀 功能更新

* API Key 数量提升：单用户可创建 API Key 上限增加至 30 个
* 特色功能上线：免费体验与 API 同步上线“图内文字识别”，可识别并提取文档插图中的文字
* 生态集成更新：新增 deepseek-harness 的 SoMark 插件 `@deepseek-ai/dsh-tool-somark`，现可直接调用 SoMark

**2026.7.6**

v0.0.17

### 🚀 功能更新

* 公式识别优化：公式解析准确率进一步提升，复杂公式还原更稳定
* PDF 预览加速：官网免费体验中的 PDF 预览加载更快，响应更及时
* 生态集成更新：除飞书多维表格、Coze、Dify、FastGPT 外，现也可以在RAGFlow中直接调用SoMark

**2026.5.25**

v0.0.16

### 🚀 功能更新

* 安全性认证：SoMark 获网信部算法备案
* 功能新增：
  * CLI & SDK 上线：支持通过命令行和 SDK 快速接入 SoMark
  * Excel 解析上线：新增 Excel 文件解析支持
  * 免费体验新增 md-raw：解析结果支持查看 Markdown 源码
* 功能优化：
  * 文中图片还原、表中图片还原强化：优化文中图片和表中图片的识别与还原效果
  * 图片理解多语言优化：中文文档中的图片默认输出中文理解，其他语言默认输出英文理解
  * 跨页表格拼接优化：提升跨页表格合并稳定性与连续性
  * SoMarkDown 功能优化：SoMarkDown Viewer 升级本地存储能力，并支持拖拽调整区域大小
  * 官网 UI 换新：界面与交互体验全面升级

**2026.4.18**

v0.0.15

### 🚀 功能更新

* API 免费额度开放
  * 每位用户每月可享 2,000 页 免费解析额度
  * 每日免费额度消耗上限为 500 页
* API 功能拓展
  * 输出格式 `output_formats` 新增 zip 格式，支持打包下载 Markdown 及图片
  * 新增元素输出格式配置参数 `element_formats`，支持自定义图片、公式、表格、化学式的输出格式
  * 特色功能开放参数配置 `feature_config`，支持跨页文字拼接、跨页表格拼接、标题层级识别、图片语义理解、表中图片还原、文中图片还原及页眉页脚保留开关控制

**2026.3.26**

v0.0.14

### 🚀 功能更新

* 免费体验与 API 同步上线“特色功能”
* 跨页表格拼接：跨页表格合二为一，数据呈现一览无余
* 跨页文本拼接：跨页文本合二为一，打通文本信息的跨页隔断
* 标题层级识别：智能识别标题等级，让文档结构一目了然
* 图片理解：视觉信息转化为文字描述，解释图片背后的逻辑
* 抗水印、印章干扰：穿透水印干扰，直取纯净文本
* 嵌入式图片还原：细致还原文字段落中的图片和表格单元格内的图片

**2026.2.28**

v0.0.12

### 🚀 功能更新

* 【扩展 Office 格式支持】：新增 doc, docx, ppt, pptx 文件解析支持

### 🔧 问题修复

* 解决并发请求限制导致的报错问题

**2026.1.9**

v0.0.9

### 🚀 功能更新

* 【免费体验】解析速度大幅提升，免费体验响应更快
* 【免费体验】更新验证码交互方式，免费体验操作更轻松

### 🔧 问题修复

* 移动端适配问题修复
* 【免费体验】多种图片格式兼容性问题修复

**2025.12.9**

v0.0.8（beta 版正式发布）

### 🚀 功能更新

* 嵌入式图片还原
* 图片理解与描述
* 抗水印干扰、印章识别

### 🔧 问题修复

* 修复历史解析记录丢失问题

**2025.11.25**

v0.0.5

### 🔧 问题修复

* 修复 bug 问题
* 优化免费体验相关交互体验

**2025.10.25**

v0.0.3

### 🚀 功能更新

* API 使用统计：支持查看 API Key 近 30 天使用记录
* 界面全新升级：操作更清爽，体验更现代

### ✨ 使用体验优化

* 文件上传逻辑增强：强化文件验证与处理机制，上传更稳定可靠
* 免费额度升级：免费解析现支持更大文件，并可使用 API 额度进行抵扣，使用更灵活

### 🔧 问题修复

* 修复大文件解析偶发失败的问题，提升处理稳定性


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.