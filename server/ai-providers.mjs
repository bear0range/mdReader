// The first model in each preset is the initial selection. Keep this list usable offline.
function cloud(id, name, endpoint, models, { protocol = 'openai', supportsModelList = true } = {}) {
  return {
    id,
    name,
    endpoint,
    models,
    protocol,
    editableEndpoint: false,
    requiresKey: true,
    supportsModelList,
  };
}

// Official writing-model catalogs reviewed 2026-12-02 (see docs/AI_PROVIDERS.md).
const qwen = ['qwen3.8-flash', 'qwen4-max', 'qwen3.7-plus', 'qwen-plus'];
const kimi = ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'];
const presetsOnly = { supportsModelList: false };

export const providers = [
  {
    id: 'ollama',
    name: '本机 Ollama',
    endpoint: 'http://127.0.0.1:11434',
    models: [],
    protocol: 'ollama',
    editableEndpoint: true,
    requiresKey: false,
    supportsModelList: true,
  },
  cloud('deepseek', 'DeepSeek', 'https://api.deepseek.com', ['deepseek-flash', 'deepseek-v4-pro']),
  cloud(
    'qwen',
    '通义千问 · 阿里云百炼（北京）',
    'https://dashscope.aliyuncs.com/compatible-mode/v1',
    qwen,
  ),
  cloud(
    'qwen-intl',
    '通义千问 · 阿里云百炼（新加坡）',
    'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    qwen,
  ),
  cloud('moonshot', 'Kimi · 月之暗面（国内）', 'https://api.moonshot.cn/v1', kimi),
  cloud('moonshot-intl', 'Kimi · Moonshot（国际）', 'https://api.moonshot.ai/v1', kimi),
  cloud(
    'zhipu',
    '智谱 GLM',
    'https://open.bigmodel.cn/api/paas/v4',
    ['glm-5.4', 'glm-5.3-flash', 'glm-5.3'],
    presetsOnly,
  ),
  cloud('doubao', '豆包 · 火山方舟（北京）', 'https://ark.cn-beijing.volces.com/api/v3', [
    'doubao-seed-2-1-lite-260915',
    'doubao-seed-2-1-pro-260915',
    'doubao-seed-evolving',
  ]),
  cloud(
    'minimax',
    'MiniMax（国内）',
    'https://api.minimax.cn/v1',
    ['MiniMax-M3.1-Flash', 'MiniMax-M3'],
    presetsOnly,
  ),
  cloud('baidu', '文心 · 百度千帆', 'https://qianfan.baidubce.com/v2', [
    'ernie-5.5-flash-preview',
    'ernie-5.1',
    'ernie-light-dt-1.0',
  ]),
  cloud(
    'hunyuan',
    '腾讯混元 · TokenHub（广州）',
    'https://tokenhub.tencentmaas.com/v1',
    ['hy4-flash', 'hy4', 'hy3'],
  ),
  cloud('openai', 'OpenAI · GPT', 'https://api.openai.com/v1', [
    'gpt-6.2-sol',
    'gpt-6.2-astra',
    'gpt-5.4-mini',
  ]),
  cloud(
    'anthropic',
    'Anthropic · Claude',
    'https://api.anthropic.com/v1',
    ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-fable-5-2'],
    { protocol: 'anthropic' },
  ),
  cloud('gemini', 'Google · Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', [
    'gemini-4-hydrogen',
    'gemini-4-argon',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-3.8-flash',
  ]),
  cloud('xai', 'xAI · Grok', 'https://api.x.ai/v1', ['grok-4.7', 'grok-4.3']),
  cloud('mistral', 'Mistral AI', 'https://api.mistral.ai/v1', [
    'mistral-medium-latest',
    'mistral-small-latest',
    'mistral-large-latest',
  ]),
  cloud('siliconflow', '硅基流动（国内）', 'https://api.siliconflow.cn/v1', [
    'deepseek-ai/DeepSeek-V4.1-Flash',
    'deepseek-ai/DeepSeek-V4-Pro',
  ]),
  cloud('openrouter', 'OpenRouter · 多模型平台', 'https://openrouter.ai/api/v1', [
    'openai/gpt-6.2-sol',
    'google/gemini-4-neon',
    'z-ai/glm-5.4',
    'qwen/qwen4-max',
    'meta-llama/llama-3.3-70b-instruct',
    'openrouter/auto',
  ]),
  {
    id: 'custom',
    name: '自定义兼容 API',
    endpoint: '',
    models: [],
    protocol: 'openai',
    editableEndpoint: true,
    requiresKey: false,
    supportsModelList: true,
  },
];
