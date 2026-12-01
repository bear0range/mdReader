# Windows 发行与更新

## 安装与启动

1.0.1 修复了 Edge 把窗口请求交给已有进程时，启动器提前关闭本地服务的问题。安装器会同时更新已有安装的启动器，并为当前用户注册 `moye-mdreader://open`。在仓库根目录直接打开 `index.html` 后，可通过“打开墨页”进入桌面编辑器。

Windows 10/11 x64 用户运行 `release/Moye-1.3.0-win-x64-Setup.exe`，在安装窗口中输入或浏览选择安装目录，并选择是否创建桌面快捷方式。完成后从开始菜单选择「墨页」。程序使用当前用户权限。安装包内含 Node.js、Pandoc、编译后的本地服务和前端。系统须具备 .NET Framework 4.7.2 或更新版本，及 Microsoft Edge 或 Google Chrome。

程序默认安装在 `%LOCALAPPDATA%\Programs\Moye`，数据默认位于 `%LOCALAPPDATA%\MoyeEditor`。工作区可以是用户选择的其他目录。开始菜单快捷方式指向所选安装目录内的 `Moye.exe`。启动器选择空闲的本机端口，在浏览器应用窗口内显示编辑器。关闭窗口会停止本机服务。

安装器会把墨页注册为当前用户的 Markdown 打开方式。首次交互安装后选择「是」，会进入 Windows 默认应用设置。为 `.md` 选择「墨页」并确认即可；选择「否」仍可通过资源管理器的「打开方式」使用墨页。静默更新会保留用户选择。Windows 11 的受支持版本可直接进入墨页的设置项，Windows 10 从默认应用页面按扩展名选择。[Microsoft 默认应用设置说明](https://learn.microsoft.com/en-us/windows/apps/develop/launch/launch-default-apps-settings)

默认打开命令将完整文稿路径交给启动器。同目录再次打开文件时，现有窗口会添加或激活对应标签。其他目录使用独立窗口，主工作区可继续编辑。文件窗口的草稿、浏览器配置与标签按目录保存在数据目录的 `file-sessions` 下。新文件窗口从主工作台继承已保存的主题、源码视图和模型配置。

如需重装，可直接运行安装目录内的 `Reinstall.exe`，无需重新下载安装包。卸载前请保存文稿并关闭墨页，然后在「控制面板 → 程序和功能」中选择「墨页」并点击「卸载」，或运行安装目录内的 `Uninstall.exe`。文稿、草稿和设置保留，重新安装后可继续使用。诊断日志位于数据目录内的 `desktop.log`。

若从 1.0.1 升级并改选新目录，开始菜单、已选择的桌面快捷方式和控制面板条目会指向新位置。旧目录会保留，关闭旧版后可通过其中的 `Uninstall.exe` 清理旧程序。

## 生成安装包

先安装锁定依赖、构建前端并运行 `node scripts/bundle.mjs`。将 Windows x64 的 Pandoc 和其版权文件解压到 `.tools/pandoc/`，然后运行以下命令。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release-local.ps1
```

打包脚本使用系统自带的 .NET Framework C# 编译器、PATH 中的 x64 Node 运行时、`dist/`、`.tools/build/server.mjs` 和 `.tools/pandoc/pandoc.exe`。可用 `-PandocPath`、`-ServerBundle` 指定其他输入。产物及 SHA-256 在生成结束时输出。首次安装包由分发者通过其可信渠道交付，本项目生成的 PE 没有 Windows Authenticode 代码签名。

## 发行渠道

正式渠道为私有 GitHub 仓库 `bear0range/mdReader` 的最新稳定 Release。安装包内置 Ed25519 公钥、本仓库标识和发行机离线目录地址。无 GitHub 授权且离线目录可用时，界面显示本机检查结果。其他机器需要在更新设置中提供该私有仓库的 Contents 只读令牌。输入框中的令牌仅在本次运行有效；持续授权可通过 `MOYE_GITHUB_TOKEN` 配置。GitHub 下载使用固定仓库的 REST API，跳转至资产 CDN 时会移除授权头。联网请求使用显式 HTTPS 代理或 Windows 系统代理。

发布新版本时，递增 `package.json` 版本，运行完整构建与回归、`node scripts/bundle.mjs` 和 `scripts/release-local.ps1`。最后一条命令复用受限目录 `.tools/release-signing/` 的发行密钥，一次构建安装包并签出两份清单。`release/channel/release.json` 为已安装旧版保留本机升级路径，`release/github/v<版本>/release.json` 指向该版本的私有 Release 资产。保持旧版更新目录的位置，并备份私钥。

在提交并推送已验收的源代码后，执行以下命令。发布进程使用 `MOYE_PUBLISH_TOKEN`（指定私有仓库的 Contents 读写权限）。已获授权的维护者也可在发布或回读命令后显式添加 `--use-git-credential`，使用该私有仓库已有的 Git 登录。客户端仅需只读权限。

```powershell
node scripts/publish-release.mjs --check-files
node scripts/publish-release.mjs
node scripts/publish-release.mjs --verify-only
```

发布脚本核对目标仓库为私有、已推送提交与版本标签一致。它先向草稿 Release 上传安装包及签名清单，比较服务返回的大小和 SHA-256 后再发布。发布结束会沿客户端使用的通道重新读取最新清单并下载核对整个安装包。重新执行时会校验并复用相同内容的资产。

跨机器发行可以向 `release-local.ps1` 传入 `-Feed` 与 `-PublicKeyFile`，然后在受控环境签名并上传至自己的发布服务。项目未配置公开发布服务器。若独立生成发布密钥，在安全目录执行以下命令。每次发布均需递增三段式版本号，并为下一版本继续配置渠道。

```powershell
openssl genpkey -algorithm ED25519 -out publisher-private.pem
openssl pkey -in publisher-private.pem -pubout -out publisher-public.pem
```

在项目目录执行以下示例，示例域名和密钥路径应替换为实际值。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package.ps1 -Version 1.3.0 -Feed https://updates.example.org/moye/release.json -PublicKeyFile D:\keys\publisher-public.pem
node scripts/release-manifest.mjs 1.3.0 release/Moye-1.3.0-win-x64-Setup.exe https://updates.example.org/moye/Moye-1.3.0-win-x64-Setup.exe D:\keys\publisher-private.pem release/release.json
```

1.3.0 启动三秒后、随后每 30 分钟检查一次，也可手动检查。发现已签名的新版后，本机服务向已打开的编辑器推送事件。选择下载安装后，服务校验安装包大小与 SHA-256，再运行安装器原子切换版本指针。当前窗口可继续写作。若新版主工作台启动失败，启动器尝试上一版并恢复版本指针。旧版独立离线渠道延续其自动安装行为。

启动器设置 `MOYE_RELEASE_FILE`、`MOYE_INSTALL_ROOT`、`MOYE_DIST`、`MOYE_PANDOC`、`MOYE_DATA_DIR`、`MOYE_PORT`。发布公钥和清单地址只能通过受信任的本机发行配置提供。当前用户可以通过 `MOYE_DATA_DIR` 覆盖数据的位置。

若一次启动回退，后台检查会跳过导致失败的版本，直至出现更新版本或用户在设置中手动重试。自动安装也会在切换版本前再次核对清单版本号，避免在旧进程内覆盖用户已经安装的较新版本。

## 验证

```powershell
node --test tests/updates.test.mjs
node tests/updates-desktop.mjs release/Moye-1.3.0-win-x64-Setup.exe
node tests/updates-desktop.mjs release/Moye-1.3.0-win-x64-Setup.exe --window
node tests/desktop-reopen-upgrade.mjs release/Moye-1.2.0-win-x64-Setup.exe release/Moye-1.3.0-win-x64-Setup.exe
node tests/install-options.mjs release/Moye-1.3.0-win-x64-Setup.exe release/Moye-1.0.1-win-x64-Setup.exe
node tests/install-options-open.mjs release/Moye-1.3.0-win-x64-Setup.exe
node tests/install-options-mixed-update.mjs release/Moye-1.3.0-win-x64-Setup.exe --published
```

第一条命令覆盖签名、完整性、重复检查、重试以及协议和版本限制。第二条命令在临时目录静默安装实际发行包，启动本地服务、读取编辑器首页，然后通过临时签名的本地清单驱动自动更新，验证新版启动、启动损坏回退和数据保留。第三条命令额外打开实际应用窗口，通过其进程和页面标题确认加载，关闭后检查启动器与本地服务均已退出。临时目录与密钥在测试结束时清理。`Moye.exe --verify` 可在本机仅探测已安装版本的服务与页面，并通过进程退出码报告结果。

安装验收同时检查本机发行清单对实际安装包的签名和摘要，并直接从已安装的服务导出含中文的 PDF 与 DOCX。PDF 检查页对象和结束标记，DOCX 检查 ZIP 文件头。

`tests/install-options.mjs` 在临时目录启动真实安装窗口，通过 Windows UI 自动化填写路径、勾选桌面快捷方式并完成安装。它为注册表、开始菜单和桌面快捷方式使用独立测试位置，随后验证离线重装、旧版迁移、有程序占用时的卸载保护以及用户文件保留。

`tests/install-options-open.mjs` 使用已安装的打开命令和隔离的 Edge 窗口验证首次打开、同目录切换标签、再次激活、跨目录打开及原工作台文稿保留。系统默认应用的最后选择由用户在 Windows 设置中完成。

`tests/install-options-mixed-update.mjs` 需要保留 1.0.1 和 1.1.0 的原版安装包。它在隔离目录重现两个旧版本各自持有部分系统入口的情形。`--published` 使用发行机为真实旧客户端生成的本机签名清单，验证直接升级、拒绝接管外部程序及原文稿保留。
