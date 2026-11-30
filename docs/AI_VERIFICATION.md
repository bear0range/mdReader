# AI 本地真实推理验收

2026 年 11 月 30 日，Windows x64。验收脚本启动隔离的墨页服务进程，使用系统分配的回环端口、临时设置目录和空工作区。每个适配器均经过设置写入、设置回读、模型列表查询和改写请求。脚本结束后关闭该进程并清理临时工作区。

## 模型和运行条件

| 项目 | 本次实测 |
| --- | --- |
| 运行时 | Ollama 0.40.19，官方 Windows AMD64 便携版，ollama.exe 的 Authenticode 签名为 Valid，签名者为 Ollama Inc. |
| 推理设备 | CPU，Ollama 日志记录 inference compute 为 cpu |
| 模型 | qwen2.5:0.5b，494.03M 参数，GGUF Q4_K_M |
| 模型权重 | 397,807,936 字节，SHA-256 为 c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515 |
| 隔离 | 服务监听 127.0.0.1:11287，模型和运行时均存放在项目忽略目录。关闭 Ollama 云功能，每次请求结束后释放模型 |
| 测试素材 | 人工构造英文句子，指令要求将颜色 red 改为 blue，保留其他词和句号 |

模型和程序的来源见 [Ollama 的 Qwen 2.5 模型](https://ollama.com/library/qwen2.5:0.5b)和 [Ollama 官方发布资产](https://github.com/ollama/ollama/releases/tag/v0.40.19)。

## 观测结果

输入均为 “The color is red.”。断言检查真实模型列表包含选定模型、响应来自指定适配器与模型、修改文本精确匹配预期。两条记录各为一次请求，耗时包含本次调用的模型加载和推理。

| 墨页提供方 | Ollama 接口 | 模型实际返回 | 本次耗时 | 结果 |
| --- | --- | --- | --- | --- |
| Ollama 原生 | /api/tags，/api/chat | The color is blue. | 1,043 ms | 通过 |
| 自定义兼容 API | /v1/models，/v1/chat/completions | The color is blue. | 1,025 ms | 通过 |

服务日志记录两个生成接口均返回 HTTP 200。测试没有使用密钥或付费服务。该验收覆盖本地双协议连通性和一次指令遵循；第三方托管服务的账户权限、计费与模型输出质量需使用相应服务另行验证。长文整理能力取决于实际选用的模型及上下文长度。

## 复验

准备正在运行的本机 Ollama 和已下载的 qwen2.5:0.5b。可先使用官方 CLI 的 `ollama pull qwen2.5:0.5b` 下载免费权重，再在项目根目录执行以下命令。脚本自行启动测试用墨页实例。

```powershell
node tests/model-live.mjs
```

默认模型地址为 http://127.0.0.1:11434。需要测试另一回环端口或模型时，通过进程环境变量覆盖。

```powershell
$env:MOYE_TEST_OLLAMA_URL = 'http://127.0.0.1:11287'
$env:MOYE_TEST_MODEL = 'qwen2.5:0.5b'
node tests/model-live.mjs
```

切换模型后，输出差异会使严格文案断言失败，控制台会同时打印实际生成文本。复验脚本不自动拉取模型，不写入日常墨页的设置。
