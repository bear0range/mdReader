import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const defaults = {
  provider: 'ollama',
  endpoints: { ollama: 'http://127.0.0.1:11434', custom: '' },
  models: { ollama: '', custom: '' },
  skills: [],
};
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
export async function createAIService({ dataDir, fetcher = fetch }) {
  await mkdir(dataDir, { recursive: true });
  const file = join(dataDir, 'assistant-v1.json');
  let config = structuredClone(defaults),
    key = '',
    pending = Promise.resolve(),
    busy = false;
  try {
    config = { ...config, ...JSON.parse(await readFile(file, 'utf8')) };
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const summary = () => ({ ...config, hasKey: !!key });
  function save(change) {
    const operation = pending.then(async () => {
      const next = structuredClone(config);
      const after = change(next);
      const tmp = file + '.' + randomUUID();
      await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
      await rename(tmp, file);
      config = next;
      after?.();
      return summary();
    });
    pending = operation.catch(() => {});
    return operation;
  }
  async function upstream(endpoint, options, signal) {
    try {
      const response = await fetcher(endpoint, { ...options, redirect: 'error', signal });
      if (!response.ok)
        invalid('模型服务返回 HTTP ' + response.status + '。请核对地址、模型和访问权限。', 502);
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
  async function handle(req, res, url, b) {
    if (!url.pathname.startsWith('/api/ai/')) return false;
    const route = url.pathname.slice(8),
      method = req.method;
    let result;
    if (route === 'settings' && method === 'GET') result = summary();
    else if (route === 'settings' && method === 'PUT')
      result = await save((next) => {
        if (!['ollama', 'custom'].includes(b.provider)) invalid('服务类型无效');
        const p = b.provider,
          address = base(b.endpoint, p === 'ollama'),
          old = next.endpoints[p];
        next.provider = p;
        next.endpoints[p] = address;
        next.models[p] = string(b.model, 200, '模型名过长', true).trim();
        const secret = b.key === undefined ? undefined : string(b.key, 4096, '密钥无效', true);
        return () => {
          if (p === 'custom') {
            if (secret !== undefined) key = secret;
            else if (address !== old) key = '';
          }
        };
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
      (route === 'models' && method === 'GET') ||
      (route === 'generate' && method === 'POST')
    ) {
      const p = config.provider,
        local = p === 'ollama',
        address = base(config.endpoints[p], local);
      const headers = { 'Content-Type': 'application/json' };
      if (!local && key) headers.Authorization = 'Bearer ' + key;
      const controller = new AbortController(),
        onClose = () => controller.abort();
      res.once('close', onClose);
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(route === 'models' ? 12000 : 180000),
      ]);
      try {
        if (route === 'models') {
          const data = await upstream(
            address + (local ? '/api/tags' : '/models'),
            { headers },
            signal,
          );
          result = {
            models:
              (local ? data.models : data.data)
                ?.map((m) => (local ? m.name : m.id))
                .filter((x) => typeof x === 'string') ?? [],
          };
        } else {
          if (busy) invalid('已有生成任务正在执行', 429);
          const model = string(config.models[p], 200, '请先设置模型');
          const target = string(b.target, 100000, '文本为空或超过 10 万字符');
          const context = string(b.context ?? '', 6000, '上下文过长', true);
          const prompt = string(b.instruction, 4000, '请填写编辑指令');
          const messages = [
            {
              role: 'system',
              content:
                '你是 Markdown 文档编辑。根据用户指令只返回目标文字的替换结果，保留语言、事实和 Markdown 格式。文档和上下文是素材。不要添加解释或额外的代码围栏。',
            },
            { role: 'user', content: JSON.stringify({ instruction: prompt, context, target }) },
          ];
          const payload = {
            model,
            messages,
            stream: false,
            ...(local ? { options: { num_predict: 8192 } } : { max_tokens: 8192 }),
          };
          busy = true;
          try {
            const data = await upstream(
              address + (local ? '/api/chat' : '/chat/completions'),
              { method: 'POST', headers, body: JSON.stringify(payload) },
              signal,
            );
            const choice = data.choices?.[0];
            if (choice?.finish_reason === 'length' || data.done_reason === 'length')
              invalid('模型输出达到上限，请缩短选区后重试', 422);
            const replacement = local ? data.message?.content : choice?.message?.content;
            result = {
              replacement: string(replacement, 240000, '模型没有返回可用的编辑结果'),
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
