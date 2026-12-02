# 墨页 Windows 验收

## 1.7.0 模型更新与本机加密密钥

|需求|实现位置|实测结果|
|---|---|---|
|AI02 更新内置及在线目录|server/ai-providers.mjs、server/ai.mjs、src/assistant/Assistant.tsx|官方预设含 GPT‑6.2、Claude Fable 5.2、Gemini 4、Qwen4‑Max、GLM‑5.4。经墨页匿名访问 OpenRouter，取得 375 个目录项，含新型号；过滤批处理专用项。百炼两地域真实目录地址均返回预期的缺密钥错误，使用测试响应验证分页和文本型号筛选。|
|AI03 密钥加密、更换、删除|server/ai-secrets.mjs、server/main.mjs、src/assistant/Assistant.tsx|Windows 进程重启后可解密使用，主窗口和文件窗口共享替换、删除结果。扫描临时数据目录未发现合成密钥明文。损坏密文后提示重新输入或删除，错误时没有向模型服务发送请求。|
|用户操作与发行|tests/ai-credentials.test.mjs、tests/ai.test.mjs、tests/e2e.mjs、tests/updates-desktop.mjs|真实 Edge 验证自动读取、新型号选择、刷新失败保留选择、更换、撤销及保存删除。安装态验证本机加密文件与删除。完整项目检查通过，包括 43 项 Node 测试与浏览器套件。|

云端目录与推理权限取决于服务商和账户。本次未使用付费云密钥发起生成。Windows x64 安装包共 96,735,219 字节，SHA-256 为 `77a977ddbcfdd9c313432aeb88f8bc826980d0abd6ecf51d7b20cd5bc2066c02`。

从 1.6.1 的正式安装包实测升级至 1.7.0，旧窗口继续响应，重开成功。GitHub 稳定版标签指向源码提交 `1142f6646d8450f0fac15cfea1deecabfe9777cb`。发布程序经匿名更新通道回读清单与整个安装包，签名、版本、长度、SHA-256 均与本机验收产物一致。[1.7.0 稳定版](https://github.com/bear0range/mdReader/releases/tag/v1.7.0)

## 1.6.0 写作助手模型选择

|需求|实现|验证与结论|
|---|---|---|
|AI01 · S04 服务与模型选择|server/ai-providers.mjs、src/assistant/Assistant.tsx|真实 Edge 切换 OpenAI、Claude、Gemini、DeepSeek，保存后重开，操作过程无需填写地址。26 项目录用例验证模糊筛选、零匹配及保留选择。通过。|
|AI01 · S08 连接与生成|server/ai.mjs、tests/ai.test.mjs、tests/e2e.mjs|7 项 AI 自动化测试覆盖旧配置、会话密钥隔离、固定地址、草稿读取、请求协议和错误。浏览器以协议测试服务走通生成、差异和采纳。本机真实 Qwen 在 Ollama 与自定义兼容 API 下均把指定英文句子中的 red 改为 blue。通过。|
|AI01 公开服务目录|写作助手的草稿模型列表接口|通过墨页匿名读取 OpenRouter 公共目录，取得 472 个模型 ID，原有连接仍为 Ollama。数量随服务变化。通过。|
|INFRA 发行|tests/updates-desktop.mjs、tests/desktop-reopen-upgrade.mjs|真实 Windows 临时安装成功，安装态读取目录、免地址保存、导出中文 PDF/DOCX、签名更新、启动回退、保留文稿、从 1.5.1 升级及窗口重开均通过。|

发布源码独立检出并按锁文件离线安装依赖，完整 `pnpm run check` 通过，包括 41 项 Node 测试和浏览器套件。开发期间并行写入的皮肤素材曾导致主工作区图像解码检查失败。最终从 1.5.1 已提交的 4K 素材重新构建、验证全部 20 套皮肤，并使用该构建生成安装包。

安装包 `Moye-1.6.0-win-x64-Setup.exe` 为 96,993,312 字节，SHA-256 为 `C5A53492357B557A490973A25633BCD795C8AA70A35AB8227A32D1029EC8D933`。云厂商的付费生成未使用真实帐号逐家测试。厂商协议由测试响应验证，真实推理使用本机模型。

GitHub 稳定版标签 `v1.6.0` 指向源码提交 `232bb022019c6c84f302474c707c8f9de4155929`。从公开最新版本匿名下载签名清单，以发布公钥验证 Ed25519 签名。从 GitHub 官方资产 CDN 分段读取完整安装包，逐段核对 Content-Range，按文件顺序计算 SHA-256，字节数和摘要均与签名清单及本机验收包一致。[1.6.0 稳定版](https://github.com/bear0range/mdReader/releases/tag/v1.6.0)

## 1.5.0 视觉皮肤 Windows 发行

`pnpm run check` 通过，覆盖 37 项 Node 测试、编辑与导出、20 款皮肤、灰度截图、三档窗口宽度和长文切换。逐款原图与评分见[视觉皮肤实屏评审](VISUAL_SKINS.md)。

Windows x64 安装包为 `Moye-1.5.0-win-x64-Setup.exe`，共 85,383,050 字节，SHA-256 为 `4F0E649A180CCEB04333FE57DD5F3F837905F932778CCE7C3369FD928454FE93`。GitHub 渠道清单的 Ed25519 签名及其记录的版本、下载地址、长度、摘要通过本机校验。直接从安装包内读取 20 张实景图，SHA-256 均与验收图片一致。

实际安装后，从服务读取 20 张离线封面并导入皮肤模板，成功导出中文 PDF 和 DOCX。签名自动更新、启动故障回退、文稿保留通过。使用两个正式安装包从 1.4.0 升级至 1.5.0，升级中旧服务继续响应，关闭与重开窗口通过。[1.5.0 发行页](https://github.com/bear0range/mdReader/releases/tag/v1.5.0)

隔离的 Windows 测试还覆盖安装位置与快捷方式选择、离线重装、修复失败回滚、资源管理器打开中文路径和跨目录开窗。1.1.0 原版客户端使用内置公钥验证本次签名清单，成功从同时含 1.0.1 和 1.1.0 入口的安装环境升级到 1.5.0，并保留文稿。

## 1.4.0 皮肤、按钮和书写反馈

|需求|实现|实测证据|
|---|---|---|
|U13 皮肤接口与分享|server/skins.mjs、skin-art.mjs、src/skins/client.ts、public/skins/schema-v1.json|浏览器导出内置皮肤为带封面的独立文件，重新导入、切换明暗、刷新、删除，原文保持一致。服务测试覆盖并发写入、文件窗口与主工作台共用以及进程重启恢复。|
|U14 内置 20 套|src/skins/catalog.ts、public/skins/art、SkinGallery.tsx|四个分类各五套，浏览器成功解码 20 张不同的本地封面。逐项点击并核对实际应用的色板，在 1440、800、390 像素宽度检查画廊布局和控件。|
|U15 每套专属的交互|src/skins/builtin-details.ts、appearance.tsx、skin-details.css、TypingFeedback.tsx、src/App.tsx|20 套明暗主题逐项检查 180 个工具词条、实际色值与快捷键。实测按压、标题、引用、纸纹、输入反馈、动效关闭与系统减少动态。两种编辑模式的中文组字仅在确认时触发，粘贴及撤销均无输入反馈。无 details 的 v1 皮肤仍可导入。|

完整 `pnpm run check` 通过，包括 37 项单元与集成测试和四组真实浏览器流程。美术、界面、协议与主控分别完成封面和色板、工作台与预览、持久化与独立浏览器测试、整合与发行。初测发现工具色样的选择器优先级问题，修复后基于浏览器实际绘制颜色复测。另一处测试将方角误期望为 1px，校正为设计所用的直角后复测。[封面总览](screenshots/skin-catalog.jpg) · [制作与测试接口](SKINS.md)

Windows 最终安装包共 82,549,922 字节，SHA-256 为 `D0CD8E2F68A61827B2DE1574B221A1E5BF4AACF263430708DA1FDD496A0FF750`。从实际安装的服务读取全部封面和 JSON Schema，导入作者模板，导出 PDF、DOCX，并验证签名更新、故障回退及保留用户文稿。另用两个正式安装包执行 1.3.1 → 1.4.0 升级，更新期间旧服务持续响应，三个窗口轮次全部通过。

从 `97d3fbc` 发布到 `bear0range/mdReader` 的公开稳定渠道。发布后以未登录客户端重新取得最新签名清单和完整安装包，清单与本地已验签内容相同，下载文件的大小和 SHA-256 与上述结果一致。U13–U15 验收通过。[1.4.0 正式发行记录](https://github.com/bear0range/mdReader/releases/tag/v1.4.0)

## 1.3.1 行标位置与打开链接

|需求|对应代码|验收记录|
|---|---|---|
|U11|src/editor/editor.css、line-format.ts、views.ts|使用 Chromium 读出真实行标、列表标记、任务框、引用线的边界。普通行、空行、嵌套列表、引用内软换行与当前行均共用左侧行标栏。另用九位序号检查编号与行标之间仍有间距。|
|U12|src/editor/document-links.ts、Editor.tsx、markdown.ts、src/App.tsx|两种模式的 Markdown 链接及裸网址经 Alt＋左键在新页面打开。普通单击、代码内的网址及不安全地址均未打开页面。实际工作台从源码打开带空格文件名的相对链接并定位标题，在富文本内点击同文标题链接跨过 50 个段落，源文与目标文的磁盘内容均保留。|

完整 `pnpm run check` 通过。独立使用 `node tests/editor-browser.mjs` 和 `node tests/e2e.mjs` 复测通过。几何断言和链接点击用例见 [浏览器回归](../tests/editor-markers-links-browser.mjs)。

最终 Windows 安装包共 80,301,998 字节，SHA-256 为 `317E0A8C98BD0E6205CBFEB7C6B0503302B713769ABF3B89FFCFBBC070E2FBCB`。安装态验证了本机签名清单、三个窗口轮次、升级回退、文稿保留及 PDF 和 DOCX 导出。另用原版 1.3.0 运行中升级到 1.3.1，确认升级时原窗口的本机服务仍可响应，关闭重开后新版能启动。

已从源码提交 `78a759f` 发布到指定私有仓库。通过客户端的稳定版接口重新读取签名清单并下载完整安装包，签名清单、文件大小和 SHA-256 均与本地验收结果一致。U11、U12 验收通过。[1.3.1 私有发行记录](https://github.com/bear0range/mdReader/releases/tag/v1.3.1)

## 1.3.0 更新通知与旧版检查修复

1.1.0 故障发生在安装阶段。卸载项指向用户选择的 1.1.0 目录，开始菜单与协议指向另一个已验证的 1.0.1；原安装器拒绝接管这些入口。在隔离安装中证实旧版可以读取本机 file URI、验证发行签名并下载完整安装包，然后重现相同错误。

|需求|实现与回归|
|---|---|
|U09|私有 GitHub Releases 与本机离线目录共用受信任公钥。覆盖受限授权、CDN 跳转时移除授权头、标签与文件名绑定、错误签名和文件摘要、限流、更新期间状态与 SSE。真实 Chromium 验证定时发现、编辑中收到通知、用户确认下载、进度反馈、校验失败及重新检查。|
|U10|仅当卸载登记属于当前安装，并且遗留的本地启动器、活动版本和服务文件指纹符合已发布的 1.0.1 时接回旧入口。测试另外使用其他程序及替换过服务文件的目录，验证安装拒绝接管并保留原版本指针。|

生产构建、30 项自动化测试、工作台端到端、编辑器浏览器测试和更新浏览器测试通过。最终安装包 `Moye-1.3.0-win-x64-Setup.exe` 共 80,300,485 字节，SHA-256 为 `20B16EC43B69C73A66A6CC89112B7AE475F5AFC7FB749CF44F224D2EDACCA0A3`。实际安装后复核签名、自动升级、故障回退、文稿保留、三次窗口启动和 PDF / DOCX 导出均通过。

使用最终包执行 `tests/install-options-mixed-update.mjs release/Moye-1.3.0-win-x64-Setup.exe --published`，真实 1.1.0 内置公钥验证兼容清单成功，升级至 1.3.0 后原文稿可读、两处安装目录保留。运行中升级回归也已通过，原编辑窗口在升级时持续响应。

私有稳定版 `v1.3.0` 已从源码提交 `eae80c5` 发布。发布程序核对 GitHub 上安装包和 `release.json` 两项资产的大小与摘要，再通过客户端使用的最新稳定版接口读取签名清单并重新下载整个安装包。远端清单与本地验签结果一致，下载得到的 80,300,485 字节与上述 SHA-256 完全匹配。U09、U10 验收通过。[GitHub 私有发行记录](https://github.com/bear0range/mdReader/releases/tag/v1.3.0)

## 1.2.0 默认应用、列表与工具栏

|需求|对应实现|观察结果|
|---|---|---|
|U05 默认打开 .md|desktop/InstallAssociations.cs、FileSession.cs、Launcher.cs；server/desktop-open.mjs、src/app/useWorkspace.ts|从安装时登记的命令打开含中文、空格、括号、& 和 # 的路径。相同目录在一个窗口中打开多个标签，重复打开激活现有标签；另一目录打开独立窗口。|
|U06 列表切换与行标|src/editor/lists.ts、source-lists.ts、editor.css；src/App.tsx|对当前项取消、转换及切回，保留邻项、嵌套、任务和有序编号。修正连续写为 `1.` 的列表拆分后后段编号重置。亮暗主题中实测两位序号、行标及任务框各自可辨。|
|U07 撤销重做灰态|src/editor/document-history.ts、Editor.tsx；src/App.tsx|新文稿两键均禁用。输入、撤销至起点、重做、新分支、切换模式和切换文稿均根据真实历史更新。两个文稿交替操作后独立核对磁盘内容。|
|U08 快捷键提示|src/editor/shortcuts.ts、src/app/Controls.tsx、App.tsx|真实 Chrome 检查悬停提示及辅助技术键位，实际执行列表、标题、格式及撤销重做，键盘与点击结果一致。|

工作区与文件窗口同时尝试基于同一版本保存时，实测只有一笔写入成功，另一笔收到 409 冲突，磁盘内容与成功写入一致。浏览器端到端测试还在工作区根目录包含应用数据的情形中验证了文件打开及保存，文件窗口只列出同层文稿。[列表界面截图](screenshots/list-markers.png)。

最终 1.2.0 安装包为 80,291,089 字节，SHA-256 为 `ABEED80F1300E8912CD6B73DE39CAF95490FE9119C922DB33185F162396D4BD3`。生产构建、24 项自动化测试和两组浏览器流程全部通过。独立产品复核确认连续写作 `1.` 的中间项转换后，其余项的编号和层级正确，两个文件的撤销历史相互独立。

使用同一最终安装包运行 `install-options.mjs`、`install-options-open.mjs` 与 `updates-desktop.mjs --window` 均返回 0。验证了首次接受和拒绝、后续安装不重复询问、由注册命令冷启动和热打开、卸载清理、签名升级及坏版本回退。三个原生窗口均成功加载并关闭。安装态成功生成 PDF（19,471 字节）和 DOCX（10,605 字节）。安装测试将 Windows 注册表和设置交接目标隔离，核对了系统设置 URI，保留了测试机器真实的默认应用选择。U05–U08 验收通过。

另使用真实 1.1.0 与 1.2.0 安装包运行 `desktop-reopen-upgrade.mjs`。运行中升级后旧窗口的本机服务仍能响应，关闭再开进入新版本，三个窗口轮次均通过。

## 1.1.0 行编辑与安装维护

|需求|对应实现|验收依据|
|---|---|---|
|U01 已有行与空行|src/editor/Editor.tsx、markdown.ts、editor.css|在两种模式创建连续空行，比较文首、中间与末尾的行标。独立 Chrome 验收逐步保存、重开，核对富文本空段数及磁盘上的 CRLF。|
|U02 当前行和选区格式|src/editor/line-format.ts、source-format.ts、src/App.tsx|Chrome 操作实际 B / I 按钮，比较普通、粗体、斜体、组合四种背景。跨链接、混合格式、选区边缘含空格的样例经保存与重开验证，正文和链接目标正确。|
|U03 安装目录与桌面选项|desktop/InstallDialog.cs、Setup.cs、InstallIntegration.cs|实际 Windows 安装窗口填写带空格的路径，勾选桌面快捷方式。离线重装可取消桌面快捷方式；后台更新沿用原先选择。|
|U04 维修与卸载|desktop/InstallMaintenance.cs、InstallFiles.cs、InstallIntegration.cs|在隔离的 Windows 用户登记测试位置读取并执行卸载命令；验证离线维修、使用中拒绝卸载、外来文件保留、旧版原地升级与改选新目录。|

本轮修复了源码选区跨越链接或已有强调时可能留下字面星号，以及 Windows 短路径导致运行中卸载检查漏判的问题。源码选区修复由产品复核者独立验证，覆盖 5 个源码样例、4 个富文本对照样例。截图使用独立测试文稿。[查看工具栏与当前行](screenshots/line-format.png)。

发行前 `pnpm run check` 通过，包括类型检查、生产构建、20 项自动化测试、完整应用流程与独立编辑器浏览器回归。该次运行中，1000 行连续文本与 1000 项列表首次定位分别耗时 19 ms 和 11 ms。单机测量值仅作本次回归对照。

最终安装包 `Moye-1.1.0-win-x64-Setup.exe` 共 80,280,509 字节，SHA-256 为 `014BF203DA76C3D0817BC01C8150B717C9F11795A40A8F233B8FEDE3F974C151`。实际安装后，连续打开和关闭窗口两次，再使用预热的 Edge 配置打开第三次，三个窗口均连接到各自的本机服务。更新清单签名、安装包摘要、自动升级、启动故障回退与测试草稿保留均通过。安装态导出的 PDF 为 19,471 字节，DOCX 为 10,605 字节。

使用上述最终安装包执行 `tests/install-options.mjs` 返回 0。测试从隔离登记项读取完整卸载命令，启动真实卸载窗口并完成卸载。另已验证 1.0.1 原地升级及更换目录、注册冲突时恢复原有启动器和版本指针、保留工作区文稿与无关快捷方式。本轮 U01 至 U04 全部验收通过。

## 1.0.1 启动修复

在实际 Windows 安装中复现启动器返回 0 却没有编辑窗口。隔离复现实验确认，当已有 Edge 进程持有墨页专用配置，Chromium 会转交启动请求。1.0.0 误把短命请求进程退出视为用户关闭编辑器。1.0.1 跟踪属于墨页配置的真实窗口，服务在该窗口关闭后才停止。安装器同时替换旧版启动器。

同一配置目录下连续两次打开和关闭，以及预先打开 Edge 再启动第三次，均看到了编辑窗口，并实际读取到本地工作区。直接以 file URL 打开仓库根目录的 index.html 可见“打开墨页”；Windows 安装程序注册对应启动入口。19 项自动化测试、完整编辑器浏览器流程与安装态回归分别运行。修复包 SHA-256 为 `8B1510416BE8F0A56E652D25CB077F1EF0765E3C8A7C616A647D9B507A90412B`。

## 1.0.0 功能验收记录

验收日期为 2026-11-30，针对本仓库 Windows x64 构建。基线共 25 项，含 15 项基本功能、8 项第四节需求及 2 项基础设施。来源、负责角色、用户旅程和可测试条件见 [产品基线](PRODUCT_REQUIREMENTS.md)。任务依赖及角色所有权见 [开发计划](DEVELOPMENT_PLAN.md)。

## 基本功能

|需求|来源|功能|任务|实现位置|实测证据|实现与验收|
|---|---|---|---|---|---|---|
|B01|BASIC|即时渲染、所见即所得|T02|src/editor/Editor.tsx、markdown.ts|编辑器模型与浏览器回归，表格/任务、连续输入、落盘|DONE · 通过|
|B02|BASIC|文件树和文件管理|T01/T03|server/workspace.mjs、src/app/Sidebar.tsx|真实目录 CRUD、重命名、回收目录、路径边界|DONE · 通过|
|B03|BASIC|多标签|T03|src/app/useWorkspace.ts、App.tsx|新建第二个文档，刷新保持两个标签和当前文档；窄屏滚动可见|DONE · 通过|
|B04|BASIC|保存与自动保存|T01/T03|server/workspace.mjs、useWorkspace.ts|显式保存、750 ms 空闲自动保存、外部改写返回 409|DONE · 通过|
|B05|BASIC|文档大纲|T02/T03|src/editor/markdown.ts、Editor.tsx、app/Inspector.tsx|引用夹杂的长文大纲回归，所点顶层标题落在屏幕 y=168|DONE · 通过|
|B06|BASIC|KaTeX 数学|T02|src/editor/views.ts|真实浏览器 KaTeX DOM；Word XML 存在可编辑 m:oMath|DONE · 通过|
|B07|BASIC|Mermaid|T02|src/editor/views.ts|真实浏览器渲染 Mermaid，源码模式按需导出 PNG|DONE · 通过|
|B08|BASIC|源码切换|T02|src/editor/Editor.tsx、source.ts|源码/富文本切换、CRLF 与混合行尾未编辑字节回归|DONE · 通过|
|B09|BASIC|粘贴、拖入图片|T01/T02|src/editor/Editor.tsx、server/workspace.mjs|真实剪贴及拖入、磁盘去重、刷新及跨目录移动后成功解码|DONE · 通过|
|B10|BASIC|PDF 与 Word 导出|T05|server/export.mjs、src/editor/views.ts|浏览器实际下载，Pandoc 回读 DOCX；Poppler 与目视检查 A4 PDF|DONE · 通过|
|B11|BASIC|主题与交互反馈|T03|src/app/workspace.css、App.tsx、server/main.mjs|暗色与三个屏宽视觉复验，偏好持久化和状态反馈|DONE · 通过|
|B12|BASIC|中文输入与撤销重做|T02|src/editor/commands.ts、Editor.tsx|浏览器中文组合输入一次提交、撤销重做回归|DONE · 通过|
|B13|BASIC|长文编辑|T02/T06|src/editor/markdown.ts、src/app/useWorkspace.ts|真实浏览器 139,890 字节、1,000 标题，打开到可用 107 ms，输入 70 ms，落盘 885 ms|DONE · 通过|
|B14|BASIC|历史备份与异常恢复|T01/T03|server/workspace.mjs、src/app/Inspector.tsx|真实服务草稿重启恢复、历史还原；冲突时保留草稿副本与磁盘原文|DONE · 通过|
|B15|BASIC|安装及自动更新|T05/T06|desktop/、server/updates.mjs、scripts/release-local.ps1|真实安装与签名升级、坏版本回退、关闭回收；详见发行验收|DONE · 通过|

## 第四节产品规划

|需求|来源|功能|任务|实现位置|实测证据|实现与验收|
|---|---|---|---|---|---|---|
|S01|SECTION-4|沉浸编辑、精细排版|T03|src/App.tsx、src/app/workspace.css|真实浏览器专注模式、Esc 返回及移动布局验证|DONE · 通过|
|S02|SECTION-4|本地工作空间|T01/T03|server/workspace.mjs、src/app/useWorkspace.ts|不同真实目录独立草稿和最近工作区；原生文件持久化|DONE · 通过|
|S03|SECTION-4|理解上下文与选区改写|T02/T04|src/editor/source.ts、src/assistant/Assistant.tsx、server/ai.mjs|重复文字命中第二处、CRLF 精确替换、相邻上下文入模，陈旧提案禁用|DONE · 通过|
|S04|SECTION-4|多模型切换|T04|src/assistant/Assistant.tsx、server/ai.mjs|模型列表读取/手填、设置回读；请求核对所选模型|DONE · 通过|
|S05|SECTION-4|自定义 Skill|T04|src/assistant/Assistant.tsx、server/ai.mjs|新增、更新、删除、重载；真实 UI 创建校对 Skill 并生成方案|DONE · 通过|
|S06|SECTION-4|全文排版|T04|src/assistant/Assistant.tsx、server/ai.mjs|E2E 比对全文请求与当前原文一致，生成后放弃，磁盘保留原文|DONE · 通过|
|S07|SECTION-4|AI 修改差异预览|T03/T04|src/assistant/Assistant.tsx|增删视图、采纳、放弃、输入变更后旧提案失效|DONE · 通过|
|S08|SECTION-4|Ollama 与自定义 API|T04|server/ai.mjs、tests/model-live.mjs|官方 Ollama CPU、本地兼容端点分别真实生成，失败/截断单独契约测试|DONE · 通过|

## 基础设施

|需求|来源|功能|任务|实现位置|实测证据|实现与验收|
|---|---|---|---|---|---|---|
|I01|INFRA|本机权限、数据与运行|T01/T05|server/main.mjs、workspace.mjs、ai.mjs|Host/来源约束、跨站拒绝、凭据不落盘、拒绝链接越界、并发写保护|DONE · 通过|
|I02|INFRA|测试与交付|T00/T06|scripts/、desktop/、tests/|类型检查、构建、19 个测试、两组浏览器回归；安装与更新实测|DONE · 通过|

## 运行结果

- `pnpm run check` 在本机退出码为 0。生产构建完成。Node test 共 19 项通过、0 失败、0 跳过，覆盖 4 项存储、8 项编辑、3 项模型适配器、4 项发行更新。
- 完整流程在真实 Chromium 与本机磁盘上经过新建 → 源码写作 → 保存及刷新 → 新建 Skill → 指定第二处同名选区 → 生成、审阅并采纳 → 全文排版并放弃 → PDF/Word/HTML 导出 → 专注模式 → 草稿恢复 → 外部冲突。此确定性流程的模型端点是协议 fixture。独立的真实推理使用本机 Ollama 和 qwen2.5:0.5b，分别验证了原生与兼容两种接口。见 [AI 验证记录](AI_VERIFICATION.md)。
- 独立浏览器编辑器回归覆盖排版 DOM、任务切换、公式与 Mermaid、中文组合输入、粘贴、撤销重做、源码与富文本选择及图表导出。视觉复核在 1440×900、780×900、390×844 三种尺寸进行。见 [设计验收](DESIGN_SYSTEM.md) 与 [产品独立复核](PRODUCT_REVIEW.md)。
- 导出测试验证 DOCX 中的标题、图片资源及 Office Math 数学节点，检查一页 A4 PDF 的文字、公式、图像和页尾。安装与本机签名渠道验收见 [发行交接](DISTRIBUTION.md)。

## 缺陷与回归

|级别|发现的问题|修复及验证|
|---|---|---|
|P1|Edge 命令行有时退出码为 0，却没有写出 PDF|改由浏览器打印接口生成文件；端到端实际下载、独立 PDF 视觉确认和安装态导出通过|
|P1|源码 textarea 规范化 Windows 换行，AI 可能改到相邻文字|双向映射源码偏移与控件偏移；纯 CRLF 和混合换行、中文选区、按字节比较全部复验|
|P1|Windows 安装解压的个别依赖许可文件名过长|缩短打包路径后实际安装、启动、更新与回退验证通过|
|P2|引用块中的标题使后续大纲跳转错位|大纲与编辑器共享顶层标题定义；真实滚动坐标复核通过|
|P2|移动单篇文稿后导入图片相对路径失效|复制导入图片，保留共享原件，真实浏览器在新目录重新解码两张图片|
|P2|窄屏恢复会话时当前标签可能位于可视区外|恢复后将当前标签滚入可见范围；移动尺寸回归通过|

## 适用范围与限制

最终 Windows x64 安装包为 `Moye-1.0.0-win-x64-Setup.exe`，大小 80,178,921 字节，SHA-256 为 `50125708CCEDF006D7AD7D42372696B50AAC0E1BCCE5179C9E096EBCC606BD11`。实际安装后的服务成功导出 19,471 字节中文 PDF 和 10,605 字节 DOCX。包内公钥验证本机更新清单的 Ed25519 签名通过；升级后启动、损坏回退、草稿保留、窗口关闭与服务退出均已验证。

Windows 桌面首发。本机已验证 Edge 和 Chrome 所使用的 Chromium 渲染路径。中文输入检验包括浏览器真实组合事件与提交，未遍历所有物理输入法、候选窗、系统版本或移动真机。性能耗时是本机单次测量。Word 与 PDF 格式的分页可能受系统字体影响。移动单文稿后，用户手写的跨目录相对链接需自行核对。

正式安装包采用本机签名更新源，生产 HTTPS 发布服务需要发行者配置。初次安装文件没有商业代码签名证书。本地模型测试使用合成文本，未调用商业云模型，未发生 API 费用。未执行公网部署。需求矩阵中的验收结论基于上述范围，未发现仍开放的 P0 或 P1。
