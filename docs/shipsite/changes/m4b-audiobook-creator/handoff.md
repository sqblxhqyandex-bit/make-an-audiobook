# /m4b-audiobook-creator 工程交接

## 工具交接

访客能力说明（英文页面文案）：Build a chaptered M4B with an available cover from text or an ebook and download it to this device.

需求指定的交接含义：在浏览器里把文本或电子书按章节生成带章节与封面的 M4B 有声书并下载到本机。

## 本次页面改动

- 在 `m4b-audiobook-creator.html` 的工具下方 `seo-copy` 区域前插入六个固定顺序章节：
  1. What is M4B, and how is it different from MP3?
  2. How chapters and cover are kept (chapter table measured on this page)
  3. A real conversion: one chaptered EPUB to M4B, with chapters and durations
  4. Playing M4B on iPhone / Apple Books and Android
  5. FAQ: file size and uploading to a store
  6. Back to the generator and choose M4B export
- 页面原有 `seo-copy` 各节全部保留，未删除路由、语言、统计脚本或 consent 配置。
- H1 后的工具提示原为两句，已改为一句：Create one narrated M4B with available chapters and cover, downloaded locally. E-book or text stays on this device. 该文案仍保留“本机下载、文本/电子书、章节与封面”的交接含义。
- `index.html` 的 H1 后没有额外提示段落，符合“最多一句短提示”，未做改动。
- 页面未写死任何具体价格；仅保留现有 `/pricing` 研究预览链接与站内套餐说明入口。

## 证据来源

### 采用的可复现、已授权样例

- `samples/last-ferry/source-and-settings.json`
  - 标题：The Last Ferry Home
  - 作者：Make an Audiobook
  - 日期：2026-12-03
  - 授权：CC0-1.0 (original demonstration material)
  - EPUB SHA-256：`6740d292ae2afbf4b3c4feccda6a7d05b343c968d36fbf893ce82e59b5b0d6ba`
  - M4B SHA-256：`e9e2d176ac1b50db332d33d63ce6a87ac451a2b37c0a59dbb46149ac823e9d7d`
- 现有工作台实现用于说明章节与封面保留机制：
  - `book-import.js`：EPUB 阅读顺序、导航/NCX 标题解析、补充章节判定、JPEG/PNG 封面读取（上限 3 MB）。
  - `audio-packaging.js`：M4B AAC 封装、`chpl` 章节原子（上限 255）、封面写入、下载文件生成。
- 页面已有 worked example 继续保留：The Last Ferry Home 三个故事章节成为三个章节标记。

### 明确未采用或未能核验的样例

- `samples/epub-chapters.epub`：本次 Agent 环境仅获得文件名与二进制占位，无法读取其 EPUB 结构或实测音频结果；未据此编写章节表或时长。列为待办。
- `samples/chaptered-text.txt`：可读到确切输入：
  ```text
  Chapter 1
  The last train left at midnight.

  Chapter 2
  By morning the platform was quiet.
  ```
  按 `book-import.js` 的纯文本规则可拆为两个章节标题（Chapter 1、Chapter 2），但仓库内没有该输入对应的实测音频时长记录；页面未把推导出的章节当作实测时长证据。
- `samples/epub-audiobook.zip`：本次仅获得文件名与二进制占位，未读取内部文件，因此没有引用其中任何数据。

## 确切输入与设置（The Last Ferry Home）

来源文件字段明确记录：

- 输入：The Last Ferry Home EPUB（`samples/last-ferry/source-and-settings.json` 记录其 sha256）。
- 章节：
  - The Empty Pier — 193 words
  - A Light in the Window — 203 words
  - Across the Water — 199 words
  - totalStoryWords：595
- 设置：
  - engine：`fast`
  - voice：`af_heart`
  - speed：`1`
  - multiVoice：`false`
- 相对页面描述：用户在章节步骤选择三个故事章节，取消“Additional book sections”中的出版信息；音频步骤保持 M4B 格式。

## 实测结果（仓库记录值）

- `chapter1AudioSeconds`：69.408 秒（第一章音频）
- `wholeMp3AudioSeconds`：214.248 秒（整本 MP3 音频）
- `observedWarmGenerationUiMs`：10334 毫秒（记录界面观察值）
- 硬件记录：AMD Ryzen 9 8945HX、32 logical processors、Chrome headless on Windows
- `the-last-ferry-home.m4b` sha256：`e9e2d176ac1b50db332d33d63ce6a87ac451a2b37c0a59dbb46149ac823e9d7d`
- 其他已记录文件 sha256 见 `samples/last-ferry/source-and-settings.json` 全文。

页面第 3 节明确只写仓库有记录的时长：第一章 69.408 秒、整本 MP3 214.248 秒；第 2、3 章没有单独记录时长，页面标注为 “Not separately recorded”，没有编造。

## 独立核对

已在本次改动中执行的独立核对：

1. 章节字数求和：193 + 203 + 199 = 595，与 `totalStoryWords: 595` 一致。
2. 第一章时长 69.408 秒小于整本 MP3 时长 214.248 秒，数量级一致。
3. 页面引用的 EPUB 与 M4B sha256 与 `source-and-settings.json` 完全一致。
4. 六个新章节标题顺序与需求顺序一致；关键词均在自然句中覆盖：m4b、m4b audiobook、m4b with chapters、m4b audiobook chapters and cover、m4b vs mp3 audiobook。
5. 检查 `m4b-audiobook-creator.html` H1 后只有一句提示；`index.html` H1 后没有提示段落。

未在本次 Agent 环境执行的项目，不冒充已执行：

- 未在浏览器中重新生成 M4B 文件。
- 未重新解码或解析 `the-last-ferry-home.m4b` 的 `chpl` 原子与封面。
- 未独立复跑 Fast/Heart 1× 的音频生成。

## 待办与缺失证据

1. **第 2、3 章单独时长待实测**：需要复跑 The Last Ferry Home 或读取已生成的 M4B/逐章音频，记录 The Empty Pier、A Light in the Window、Across the Water 的逐章起止与时长，并独立核验。
2. **`samples/epub-chapters.epub` 待读取与复现**：当前无法读取该二进制样例，无法确认其章节表与时长；需在支持 ZIP/EPUB 解析的运行环境执行并记录输入 SHA-256、章节、设置与输出文件 SHA-256。
3. **The Last Ferry Home EPUB 文件可用性待确认**：页面与 JSON 引用 `/samples/last-ferry/the-last-ferry-home.epub`，但本次仅直接读取到 `source-and-settings.json`；需确认该 EPUB 在发布文件集中存在且 sha256 与记录一致。
4. **封面嵌入实证待独立核对**：页面保留“JPEG/PNG 封面在支持范围内嵌入”的既有产品说明；本次未从 The Last Ferry Home 实测文件中独立验证封面是否实际嵌入。
5. **播放器兼容性矩阵未做**：iPhone / Apple Books、Android 步骤来自现有站点说明与常识性操作路径，未在物理设备上逐项复测；页面已明确章节支持取决于播放器。
