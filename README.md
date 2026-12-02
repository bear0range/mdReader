# 墨页 · Mòyè

Windows 本地 Markdown 编辑器。可在排版视图和源码间切换，文件直接保存在选定的文件夹。写作助手可选用本机 Ollama、内置云模型或自定义兼容服务，先显示修改差异，采纳后才进入文稿。

## 安装使用

![墨页桌面工作台](public/skins/previews/moye-classic.jpg)

下载并双击 [Moye-1.7.2-win-x64-Setup.exe](https://github.com/bear0range/mdReader/releases/download/v1.7.2/Moye-1.7.2-win-x64-Setup.exe)，选择安装目录，按需勾选桌面快捷方式，然后在开始菜单打开“墨页”。Windows 10/11 x64 需要 .NET Framework 4.7.2 或更高版本，以及 Edge 或 Chrome。安装包内含 Node 与 Pandoc。首次启动会创建可编辑的“开始写作.md”。

需要修复时，运行安装目录中的 `Reinstall.exe`。需要卸载时，关闭墨页，在 Windows「控制面板 → 程序和功能」中选择「墨页」，也可运行安装目录中的 `Uninstall.exe`。卸载会保留文稿和工作区。

首次交互安装完成后，会询问是否将墨页设为 `.md` 默认应用。选择「是」，在 Windows 默认应用设置里为 `.md` 选择「墨页」并确认。以后双击文稿就会打开原文件；同一目录的文稿进入同一窗口的不同标签。稍后也可到「设置 → 应用 → 默认应用」更改选择。

安装后也可双击仓库根目录的 `index.html`，点击“打开墨页”。浏览器第一次询问是否打开外部应用时，选择打开。该按钮调用当前 Windows 用户的桌面安装；运行开发服务器时，相同入口直接显示编辑器。

1. 点击左上工作区选择器，浏览或输入本地文件夹。左栏可创建文件和目录，文件右侧菜单可移动、改名和移入回收目录。
2. 点击文档开始输入。顶部工具栏可设置标题、列表、表格与强调，右侧大纲可跳转。源码视图支持直接输入 Markdown、LaTeX 和 Mermaid 围栏。停止输入后自动保存，Ctrl+S 可立即保存。Ctrl+E 切换源码，Ctrl+K 搜索文件，Ctrl+N 新建。
3. 将图片粘贴或拖到文稿，图片存入文稿旁的 assets 文件夹。文件异常中断后可恢复草稿；点击“历史版本”还原快照。遇到外部修改，先另存草稿副本，可保留双方的工作。
4. 在「AI 助手 → 模型设置」选择服务商和模型，云服务填入该服务商的 API 密钥，再点「保存连接」。国内、国际密钥请选择对应地区。支持在线目录的服务可以「读取模型列表」。选择 Ollama 可读取本机已安装的模型，选择「自定义兼容 API」可连接自己的服务。Windows 会用当前用户的凭据加密保存密钥。回到相同的服务设置即可更换或删除。[支持的服务和模型](docs/AI_PROVIDERS.md)
5. 选中文字，运行“润色选区”或自定义 Skill；全文任务使用“全文排版”。生成前可核对服务地址和发送范围，生成后可查看增删、采纳或放弃。更改后的原文会使旧提案失效。
6. 右上“导出”可下载 Word、PDF 或 HTML。设置中可更改主题或检查更新。专注模式保留编辑区，按 Esc 可退出。

墨页会在启动时及运行期间每 30 分钟检查新版。收到提示后，点击「查看更新 → 下载并安装」。显示已安装后，保存文稿、关闭并重新打开墨页即可生效。也可从「设置 → 应用更新」检查。发行机可使用本机签名目录。1.4.0 起，其他电脑可匿名读取该仓库的公开稳定版。[下载最新版本](https://github.com/bear0range/mdReader/releases/latest)

编辑区左侧的行标能帮你分辨已经创建的空行和文末余白。选中文字后，点粗体或斜体可格式化选区；只有光标时，同一按钮会格式化当前行。在空行开启格式后，新输入的文字会沿用它。粗体和斜体各有自己的提示色，可同时开启。

行标沿编辑区左侧对齐，列表编号、项目符号、任务框和引用线排在它的右侧。在排版或源码视图中，按住 Alt 并用鼠标左键点击文中链接即可打开。网页在新窗口或标签页打开。链接到工作区内另一篇 Markdown 文稿时，墨页会打开或选中对应标签。带 `#标题` 的链接还会跳到目标标题。普通点击仍可放置光标并编辑。

工具栏会高亮光标所在行的列表类型。点击高亮按钮可取消该项列表，点击另一种可转换类型。有序列表用 Ctrl+Shift+7，无序列表用 Ctrl+Shift+8。悬停在带快捷键的按钮上可查看键位。撤销和重做分别使用 Ctrl+Z 和 Ctrl+Y，当前文稿无法执行的操作会变灰。

## 更换或制作皮肤

![20 款视觉皮肤的工作台实景](docs/screenshots/scene-color.jpg)

打开文件栏底部的「皮肤馆」，选择「浅色实景」可比较 20 款皮肤的实际工作台。点击封面即可应用，切换后会保留阅读位置。经典、二次元、游戏和风景各有 5 套，都提供明亮和深色版本。每套有独立的工具按钮词条、按压与输入反馈，以及标题、引用、光标和纸面细节。皮肤库可试用按钮或关闭动效，应用也会遵循系统的减弱动态效果设置。

从「导出皮肤」得到包含配色和封面的 `.moye-skin.json`，发送给其他用户后，对方点「导入皮肤」即可使用。作者也可以下载模板制作自己的皮肤。自定义皮肤保存在本机，工作区里的 Markdown 文件保持原样。[制作说明](docs/SKINS.md) · [示例文件](public/skins/example.moye-skin.json) · [JSON Schema](public/skins/schema-v1.json)

## 源码构建

已实测 Node.js 24.22.3、pnpm 11.25.0 与 Windows x64。在仓库根目录执行：

```powershell
pnpm install --frozen-lockfile
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/get-pandoc.ps1
pnpm run build
pnpm start
```

打开 http://127.0.0.1:4174。开发模式使用 `pnpm dev`，访问 http://127.0.0.1:5173。两种模式的后端默认占用同一端口，切换前关闭已有进程。可选环境变量列在 .env.example，使用 PowerShell 的 $env: 语法在进程启动前设置。

```powershell
pnpm run check
node scripts/bundle.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release-local.ps1
node tests/updates-desktop.mjs release/Moye-1.7.2-win-x64-Setup.exe --window
```

check 包括类型检查、生产构建、单元与集成测试、完整用户流程和独立编辑器浏览器测试。模型实测另见 [AI 验收](docs/AI_VERIFICATION.md)。启动新版本前的本机验证可使用 [安装与更新说明](docs/DISTRIBUTION.md)。

## 项目目录

|位置|用途|
|---|---|
|src/app、src/App.tsx|写作工作台、文件树、标签、自动保存与恢复|
|src/editor|ProseMirror 文档模式、源码位置映射、数学和图表|
|src/assistant、src/updates|AI 设置、技能、差异审阅与更新设置|
|server|本机文件、导出、模型、更新及 HTTP 接口|
|desktop、scripts|Windows 窗口、安装器、构建与 GitHub 发行|
|tests|存储、编辑、适配器、浏览器、实际安装与升级回归|
|docs|产品基线、契约、设计、架构、验收与交接|

参见[项目验收报告](docs/TEST_REPORT.md)、[架构和数据](docs/ARCHITECTURE.md)、[接口](docs/API_CONTRACT.md)及[维护交接](docs/HANDOVER.md)。
