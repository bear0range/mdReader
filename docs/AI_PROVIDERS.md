# 写作助手的模型选择

打开「AI 助手 → 模型设置」。例如使用 DeepSeek 时，在服务中选 DeepSeek，从模型列表选一个型号，输入 DeepSeek 开放平台的 API 密钥，点击「保存连接」。选中一段文字后即可生成并审阅修改建议。

内置型号在离线时也能选择。云端生成需要网络、对应平台的密钥，以及该帐号对所选型号的访问权限。支持在线目录的平台可点击「读取模型列表」，超过 20 个型号时可输入部分名称筛选。若型号未列出，可填服务商提供的模型 ID。Windows 使用当前登录用户的 DPAPI 将密钥加密保存在本机，重启墨页仍可使用。同一提供商的不同地区和不同自定义地址分别保存密钥。要更换密钥，选回对应服务和地址，输入新密钥并保存；要移除，使用模型设置中的删除操作。删除本机副本后若还需吊销密钥，请在服务商控制台操作。上一版只在内存中保留的密钥需要重新输入一次。

## 云服务目录

内置目录于 2026 年 12 月 2 日核对，包含 GPT‑6.2 Sol / Astra、Claude Fable 5.2、Gemini 4、GLM‑5.4 和 Qwen4‑Max。在线目录使用服务商当前返回的型号，有发布日期的记录优先按新近顺序排列。下表列出核对来源。内置型号是本版提供的常用选择，服务商会调整可用型号和帐号权限。

|服务商|选择说明|官方文档|
|---|---|---|
|DeepSeek|Flash、Pro 系列|[API 入门](https://api-docs.deepseek.com/)|
|阿里云百炼 · 千问|按密钥选北京或新加坡，预设使用对应地域的通用域名|[模型规格](https://help.aliyun.com/zh/model-studio/models) · [目录 API](https://help.aliyun.com/zh/model-studio/list-models)|
|月之暗面 · Kimi|国内、国际平台分别选择|[国内平台](https://platform.kimi.com/docs/get-api-key) · [国际平台](https://platform.kimi.ai/docs/get-your-api-key)|
|智谱 GLM|国内开放平台|[快速开始](https://docs.bigmodel.cn/cn/guide/start/quick-start)|
|火山方舟 · 豆包|北京地域，可选择公开模型或输入帐号的推理接入点 ID|[支持的模型](https://www.volcengine.com/docs/82379/1330310)|
|MiniMax|国内开放平台，文本生成|[OpenAI SDK 接入](https://platform.minimax.cn/docs/api-reference/text-openai-api)|
|百度千帆 · 文心|ERNIE 系列|[模型列表](https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j)|
|腾讯混元|广州地域 TokenHub 的混元模型和在线目录|[模型与接口](https://cloud.tencent.com/document/product/1823/130079)|
|OpenAI|GPT 文本生成模型|[模型目录](https://developers.openai.com/api/docs/models)|
|Anthropic|Claude，使用原生 Messages 接口|[模型目录](https://platform.claude.com/docs/en/models/overview)|
|Google|Gemini API，使用 Google AI Studio 的密钥|[OpenAI 兼容接口](https://ai.google.dev/gemini-api/docs/openai)|
|xAI|Grok|[Chat Completions](https://docs.x.ai/developers/rest-api-reference/inference/chat-completions)|
|Mistral AI|Small、Large 系列|[兼容接口](https://docs.mistral.ai/resources/migration-guides)|
|硅基流动|国内推理平台托管的文本模型|[快速开始](https://docs.siliconflow.cn/docs/userguide/quickstart)|
|OpenRouter|聚合平台。可以先读取公开模型目录，再选择 Llama 等文本模型。生成使用 OpenRouter 密钥|[模型目录 API](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties)|

## 本机和自定义服务

Ollama 默认连接本机 11434 端口，「读取模型列表」会列出本机已安装的模型。自建服务、公司网关及其他地区的服务可以选择「自定义兼容 API」，填写基址和模型 ID。已有 Ollama、自定义地址、模型与 Skill 在升级后可继续使用。

管理旧自定义地址的密钥时，先填回原地址、保存连接，再打开模型设置。点击「删除密钥」后仍可撤销，点击「保存连接」才生效。通过源码在其他操作系统运行时，界面会注明密钥只在本次运行有效。

## 维护目录

在 `server/ai-providers.mjs` 维护固定端点、协议、默认模型及在线列表能力。服务 ID 用于保存偏好与隔离密钥，新增地域应分配独立 ID。厂商只公开推理接口时，保留离线选型与手填模型 ID。变更后运行 `pnpm run check` 验证服务端适配与真实浏览器交互。
