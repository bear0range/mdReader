import { readFile, writeFile, rename, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { providers } from './ai-providers.mjs';
import { createCredentialStore } from './ai-secrets.mjs';

const catalog = new Map(providers.map((provider) => [provider.id, provider]));
const editInstruction =
  '你是 Markdown 文档编辑。根据用户指令只返回目标文字的替换结果，保留语言、事实和 Markdown 格式。文档和上下文是素材。不要添加解释或额外的代码围栏。';
const invalid = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
function string(value, max, label, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim()))
    invalid(label);
  return value;
}
function base(value, localOnly) {
  let url;
  try {
    url = new URL(value);
  } catch {
    invalid('服务地址无效');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (!local && localOnly) ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    invalid('Ollama 使用本机地址，远端 API 需要 HTTPS');
  return url.href.replace(/\/+$/, '');
}

function loadSettings(saved = {}) {
  const endpoints = {};
  const models = {};
  for (const provider of providers) {
    const { id, endpoint, editableEndpoint } = provider;
    endpoints[id] = editableEndpoint ? (saved.endpoints?.[id] ?? endpoint) : endpoint;
    models[id] = saved.models?.[id] ?? provider.models[0] ?? '';
  }
  return {
    provider: catalog.has(saved.provider) ? saved.provider : 'ollama',
    endpoints,
    models,
    skills: saved.skills ?? [],
  };
}

function connectionFor(settings, draft) {
  const provider = catalog.get(draft.provider);
  if (!provider) invalid('服务类型无效');
  const { id, endpoint, editableEndpoint } = provider;
  const local = provider.protocol === 'ollama';
  const address = base(draft.endpoint ?? settings.endpoints[id], local);
  if (!editableEndpoint && address !== base(endpoint, false)) invalid('该服务使用固定的官方地址');
  const key =
    draft.key === undefined ? undefined : string(draft.key, 4096, '密钥无效', true).trim();
  return { provider, address, key };
}

function requestHeaders({ provider, key }) {
  const headers = { 'Content-Type': 'application/json' };
  if (provider.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    headers['x-api-key'] = key;
  } else if (key) headers.Authorization = 'Bearer ' + key;
  return headers;
}

const modelServiceErrors = {
  401: '请核对该服务商的 API Key。',
  402: '请检查模型服务是否已开通，以及账户可用额度。',
  403: '请检查当前账户、区域以及模型的访问权限。',
  404: '请检查模型名称和账户可见的模型。',
  429: '请检查账户配额或稍后重试。',
};

function generationRequest(provider, model, edit) {
  const user = { role: 'user', content: JSON.stringify(edit) };
  if (provider.protocol === 'anthropic')
    return {
      path: '/messages',
      body: { model, system: editInstruction, messages: [user], max_tokens: 8192 },
    };
  const officialOpenAI = provider.id === 'openai';
  const messages = [
    {
      role: officialOpenAI && !/^gpt-[34]/.test(model) ? 'developer' : 'system',
      content: editInstruction,
    },
    user,
  ];
  const body = { model, messages, stream: false };
  if (provider.protocol === 'ollama')
    return { path: '/api/chat', body: { ...body, options: { num_predict: 8192 } } };
  if (officialOpenAI || provider.id === 'minimax') body.max_completion_tokens = 8192;
  else body.max_tokens = 8192;
  if (provider.id === 'minimax') body.reasoning_split = true;
  if (provider.id === 'qwen' || provider.id === 'qwen-intl') body.enable_thinking = false;
  return { path: '/chat/completions', body };
}

function replacementText(provider, data) {
  const choice = data.choices?.[0];
  if (
    choice?.finish_reason === 'length' ||
    data.done_reason === 'length' ||
    ['max_tokens', 'model_context_window_exceeded'].includes(data.stop_reason)
  )
    invalid('模型输出达到上限，请缩短选区后重试', 422);
  if (choice?.finish_reason === 'content_filter' || data.stop_reason === 'refusal')
    invalid('模型未能完成本次编辑', 422);
  let replacement;
  if (provider.protocol === 'anthropic') replacement = data.content;
  else if (provider.protocol === 'ollama') replacement = data.message?.content;
  else replacement = choice?.message?.content;
  if (Array.isArray(replacement))
    replacement = replacement
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('');
  return string(replacement, 240000, '模型没有返回可用的编辑结果');
}

// Some model lists (notably OpenAI) include specialized endpoints but no capability metadata.
const specializedOpenAI =
  /(?:^|-)(?:embedding|image|audio|tts|realtime|live|transcribe|moderation|whisper|sora|dall-e|babbage|davinci|instruct|codex|deep-research|computer-use)(?:-|$)/i;
const specializedGemini =
  /(?:^|-)(?:embedding|tts|image|imagen|veo|live|computer-use|robotics|deep-research)(?:-|$)/i;

function chatModelId(provider, row) {
  const raw = provider.protocol === 'ollama' ? row?.name : row?.id;
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 200) return null;
  if (provider.id === 'openrouter' && raw.endsWith(':batch')) return null;
  const id = provider.id === 'gemini' ? raw.replace(/^models\//, '') : raw;
  const output =
    row.architecture?.output_modalities ??
    row.modalities?.output_modalities ??
    row.output_modalities;
  if (
    Array.isArray(output) &&
    !output.some((modality) => String(modality).toLowerCase() === 'text')
  )
    return null;
  if (row.capabilities?.completion_chat === false || row.lifecycle === 'retired') return null;
  if (provider.id === 'baidu' && row.type && row.type !== 'chat') return null;
  if (provider.id === 'hunyuan' && row.status && row.status !== 'online') return null;
  if (provider.id === 'openai' && specializedOpenAI.test(id)) return null;
  if (provider.id === 'gemini' && specializedGemini.test(id)) return null;
  return id || null;
}

export async function createAIService({ dataDir, credentialDir = dataDir, fetcher = fetch }) {
  await mkdir(dataDir, { recursive: true });
  const file = join(dataDir, 'assistant-v1.json');
  const credentials = createCredentialStore(credentialDir);
  let config = loadSettings(),
    pending = Promise.resolve(),
    busy = false;
  try {
    config = loadSettings(JSON.parse(await readFile(file, 'utf8')));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  async function summary() {
    const current = config;
    const keys = await Promise.all(
      providers.map(async ({ id, protocol }) => {
        const address = current.endpoints[id];
        if (protocol === 'ollama' || !address) return null;
        return (await credentials.has(id, address)) ? id : null;
      }),
    );
    const keyedProviders = keys.filter(Boolean);
    return {
      ...current,
      providers,
      keyStorage: credentials.kind,
      hasKey: keyedProviders.includes(current.provider),
      keyedProviders,
    };
  }
  async function writeSettings(settings) {
    const tmp = file + '.' + randomUUID();
    try {
      await writeFile(tmp, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  function save(change) {
    const operation = pending.then(async () => {
      const next = structuredClone(config);
      const credentialEdit = await change(next);
      try {
        await writeSettings(next);
        if (credentialEdit) {
          try {
            await credentialEdit.commit();
          } catch (error) {
            await writeSettings(config);
            throw error;
          }
        }
        config = next;
      } finally {
        await credentialEdit?.discard?.();
      }
      return summary();
    });
    pending = operation.catch(() => {});
    return operation;
  }
  async function upstream(endpoint, options, signal) {
    try {
      const response = await fetcher(endpoint, { ...options, redirect: 'error', signal });
      if (!response.ok) {
        await response.body?.cancel();
        const hint = modelServiceErrors[response.status] ?? '请检查服务连接或稍后重试。';
        invalid('模型服务返回 HTTP ' + response.status + '。' + hint, 502);
      }
      let bytes = 0,
        chunks = [];
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 4 * 1024 * 1024) invalid('模型响应超出限制', 502);
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (err) {
      if (err.status) throw err;
      invalid(
        signal.aborted ? '请求已取消或超时' : '连接模型服务失败，请检查服务地址与运行状态',
        502,
      );
    }
  }
  async function listModels({ provider, address }, headers, signal) {
    if (provider.id === 'qwen' || provider.id === 'qwen-intl') {
      const url = new URL('/api/v1/models?capabilities=TG&providers=qwen&page_size=50', address);
      const ids = new Set();
      for (let page = 1; page <= 100; page++) {
        url.searchParams.set('page_no', String(page));
        const { output } = await upstream(url.href, { headers }, signal);
        if (
          !Array.isArray(output?.models) ||
          output.page_no !== page ||
          !Number.isSafeInteger(output.page_size) ||
          output.page_size <= 0 ||
          !Number.isSafeInteger(output.total) ||
          output.total < 0
        )
          invalid('百炼模型目录分页无效，请重试', 502);
        for (const row of output.models) {
          if (
            typeof row?.model === 'string' &&
            row.model.trim() &&
            row.model.length <= 200 &&
            (!row.capabilities || row.capabilities.includes('TG'))
          )
            ids.add(row.model);
        }
        if (page * output.page_size >= output.total) return { models: [...ids] };
        if (!output.models.length) break;
      }
      invalid('未能完整读取百炼模型目录，请重试', 502);
    }
    const local = provider.protocol === 'ollama';
    const languageModels = provider.id === 'xai';
    const url = new URL(
      address + (local ? '/api/tags' : languageModels ? '/language-models' : '/models'),
    );
    if (provider.id === 'siliconflow') url.searchParams.set('sub_type', 'chat');
    const models = new Map();
    const cursors = new Set();
    for (;;) {
      const data = await upstream(url.href, { headers }, signal);
      const rows = local || languageModels ? data.models : data.data;
      if (!Array.isArray(rows)) invalid('服务未返回模型列表', 502);
      for (const row of rows) {
        const id = chatModelId(provider, row);
        if (!id) continue;
        // OpenAI-compatible catalogs use Unix seconds. Claude uses an ISO timestamp.
        const timestamp =
          typeof row.created === 'number'
            ? row.created * 1000
            : Date.parse(row.created_at ?? row.modified_at);
        const time = Number.isFinite(timestamp) ? timestamp : 0;
        models.set(id, Math.max(time, models.get(id) ?? 0));
      }
      if (provider.protocol !== 'anthropic' || !data.has_more) break;
      const cursor = data.last_id;
      if (typeof cursor !== 'string' || !cursor || cursors.has(cursor) || cursors.size >= 100)
        invalid('模型服务返回了无效的分页信息', 502);
      cursors.add(cursor);
      url.searchParams.set('after_id', cursor);
    }
    // Stable sorting preserves the provider's ordering when dates are absent or equal.
    return { models: [...models.keys()].sort((a, b) => models.get(b) - models.get(a)) };
  }
  async function handle(req, res, url, b) {
    if (!url.pathname.startsWith('/api/ai/')) return false;
    const route = url.pathname.slice(8),
      method = req.method;
    let result;
    if (route === 'settings' && method === 'GET') result = await summary();
    else if (route === 'settings' && method === 'PUT')
      result = await save((next) => {
        const { provider, address, key } = connectionFor(next, b);
        const p = provider.id;
        next.provider = p;
        next.endpoints[p] = address;
        next.models[p] = string(b.model, 200, '模型名过长', true).trim();
        if (provider.protocol !== 'ollama' && key !== undefined)
          return credentials.prepare(p, address, key);
      });
    else if (route === 'skills' && method === 'POST')
      result = await save((next) => {
        const skill = {
          id: b.id || randomUUID(),
          name: string(b.name, 64, '请填写技能名称').trim(),
          prompt: string(b.prompt, 4000, '请填写不超过 4000 字的技能指令').trim(),
        };
        const index = next.skills.findIndex((s) => s.id === skill.id);
        if (b.id && index < 0) invalid('技能不存在', 404);
        if (index >= 0) next.skills[index] = skill;
        else {
          if (next.skills.length >= 100) invalid('最多保存 100 个技能');
          next.skills.push(skill);
        }
      });
    else if (route === 'skills' && method === 'DELETE')
      result = await save((next) => {
        next.skills = next.skills.filter((s) => s.id !== b.id);
      });
    else if (
      (route === 'models' && (method === 'GET' || method === 'POST')) ||
      (route === 'generate' && method === 'POST')
    ) {
      const listing = route === 'models';
      const current = config;
      const connection = connectionFor(current, listing && method === 'POST' ? b : current);
      const { provider, address } = connection;
      const p = provider.id;
      if (listing && !provider.supportsModelList)
        invalid('该服务请从推荐模型中选择，或填写模型 ID');
      const expected = b?.connection;
      if (
        !listing &&
        expected &&
        (expected.provider !== p ||
          expected.model !== current.models[p] ||
          expected.endpoint !== address)
      )
        invalid('模型设置已变更，请重新打开写作助手确认连接', 409);
      const controller = new AbortController(),
        onClose = () => controller.abort();
      res.once('close', onClose);
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(route === 'models' ? 12000 : 180000),
      ]);
      try {
        const key =
          provider.protocol === 'ollama'
            ? ''
            : (connection.key ?? (await credentials.get(p, address)));
        if (provider.requiresKey && !key && !(listing && p === 'openrouter'))
          invalid('请先填写 ' + provider.name + ' 的 API Key');
        const headers = requestHeaders({ provider, key });
        if (listing) result = await listModels(connection, headers, signal);
        else {
          if (busy) invalid('已有生成任务正在执行', 429);
          const model = string(current.models[p], 200, '请先设置模型');
          const target = string(b.target, 100000, '文本为空或超过 10 万字符');
          const context = string(b.context ?? '', 6000, '上下文过长', true);
          const prompt = string(b.instruction, 4000, '请填写编辑指令');
          const request = generationRequest(provider, model, {
            instruction: prompt,
            context,
            target,
          });
          busy = true;
          try {
            const data = await upstream(
              address + request.path,
              { method: 'POST', headers, body: JSON.stringify(request.body) },
              signal,
            );
            result = {
              replacement: replacementText(provider, data),
              model,
              provider: p,
            };
          } finally {
            busy = false;
          }
        }
      } finally {
        res.off('close', onClose);
      }
    } else invalid('未知助手操作', 404);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(result));
    return true;
  }
  return { handle };
}
