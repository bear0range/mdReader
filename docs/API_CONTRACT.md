# 本机接口

生产页面和 API 同源。无公共账户或租户模型，服务以启动它的操作系统用户身份工作。写请求发送 JSON 对象。成功返回下表的结构；错误为 {error: string}，400 表示格式错误，403 表示权限边界，404 表示不存在，409 表示版本或工作区冲突，413/415 表示超限或类型不支持，429 表示生成任务占用，502 表示模型服务失败。无分页；文件树按目录在前、中文自然顺序显示，历史最多 50 条。文件操作可带 root 查询参数，校验当前工作区。

|方法与路径（前缀 /api）|输入|响应|
|---|---|---|
|GET /workspace|无|root、name、递归 tree、recentRoots|
|GET /workspace?startup=1|启动工作台|文件会话返回 desktopRoot 和同目录文稿以优先打开目标；普通工作区继续返回完整文件树|
|GET /desktop/open-requests|仅 Windows 文件会话|requests，每项含 id 与单个 .md 文件名，按投递顺序读取|
|DELETE /desktop/open-requests|JSON 对象含 id|确认已处理的本地启动请求；重复确认返回 ok|
|POST /workspace/choose|空对象，用户主动选择|root 为绝对路径，取消为 null|
|POST /workspace|root 为已存在目录绝对路径|新工作区|
|POST /entry|path、type=file/folder、可选 content|path|
|PATCH /entry|path、newPath|新 path|
|DELETE /entry|path|ok，移入回收目录|
|GET /file|path 查询参数|path、content、revision、可选 draft|
|PUT /file|path、content、revision|新 revision|
|PUT /draft、DELETE /draft|path，写时附 content、baseRevision|ok|
|GET /history|path 查询参数|versions，每项为 id、createdAt|
|POST /history/restore|path、id、revision|恢复后的文件和版本|
|POST /asset|path 为文稿路径、name、data 为 Base64|相对当前文稿的 url|
|GET /asset|path 为工作区相对图片路径|图像二进制|
|GET /preferences、PUT /preferences|写时为 key、value|键值映射或 ok|
|GET /skins、PATCH /skins|读取皮肤库，或修改 selected、motionEnabled|返回 selected、motionEnabled、custom|
|POST /skins、DELETE /skins|导入完整 v1 皮肤包，或按 id 移除自定义皮肤|返回更新后的皮肤库。协议见[皮肤制作说明](SKINS.md)。|
|POST /export|format = docx/pdf/html、name、html；可附 path、markdown|附件字节及 MIME|
|GET /ai/settings|无|provider、endpoints、models、skills、hasKey、keyedProviders、providers、keyStorage|
|PUT /ai/settings|provider、model、可选 key，Ollama 或 custom 可带 endpoint|key 省略时保留该地址的凭据，新值替换，空串删除。返回配置摘要|
|GET /ai/models|无|当前已保存服务的模型 ID 列表 {models}|
|POST /ai/models|草稿 provider，可选 endpoint、key|只读取该连接的模型列表，成功和失败均保留原有设置|
|POST /ai/skills、DELETE /ai/skills|新增 name、prompt；编辑附 id；删除用 id|配置摘要|
|POST /ai/generate|target、context、instruction，可带生成前界面展示的 connection（provider、endpoint、model）|replacement、model、provider。其他窗口更换配置后返回 409，取消通过终止请求|
|GET /updates、POST /updates/check|读取状态或立即检查|version、state、message、channel、activeChannel、authenticated；有新版附 availableVersion|
|GET /updates/events|订阅同源 SSE|首条消息返回快照，其后推送发现、下载进度、错误或待重启状态|
|POST /updates/install|空对象，已发现签名新版|开始下载并核验，安装完成返回 ready；下载中提供 downloaded、total|
|PUT /updates/token|token，空串清除本次会话令牌|返回授权来源和状态，令牌仅在服务进程内使用|

前端在发起 AI 请求时记录原文、选区源码起止偏移，用户采纳前再次对比原文。服务端不通过模型直接修改文件。用户采纳后走与普通编辑相同的保存和历史链路。

`providers` 为本机提供的目录。每项包含 id、name、endpoint、models、protocol、requiresKey、editableEndpoint 和 supportsModelList。预设地址由服务端校验。keyedProviders 列出各自已配置端点在本机保存了密钥的服务 ID。读取草稿模型目录时，密钥仅用于匹配的服务与地址。
