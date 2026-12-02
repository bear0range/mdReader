import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createAIService } from '../server/ai.mjs';

async function setup(t, fetcher, legacy) {
  const dir = await mkdtemp(join(tmpdir(), 'moye-ai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  if (legacy) await writeFile(join(dir, 'assistant-v1.json'), JSON.stringify(legacy));
  let service = await createAIService({ dataDir: dir, fetcher });
  async function request(route, method = 'GET', body = {}) {
    const res = Object.assign(new EventEmitter(), {
      setHeader() {},
      end(value) {
        this.value = JSON.parse(value);
      },
    });
    await service.handle({ method }, res, new URL('http://localhost/api/ai/' + route), body);
    return res.value;
  }
  return {
    request,
    dir,
    restart: async () => {
      service = await createAIService({ dataDir: dir, fetcher });
    },
  };
}
test('Ollama adapter sends context and selected model, skills persist across launch', async (t) => {
  const calls = [];
  const { request, dir } = await setup(t, async (url, options) => {
    calls.push({ url, options });
    return Response.json(
      url.endsWith('tags')
        ? { models: [{ name: 'local-test' }] }
        : { message: { content: '新段落' }, done: true },
    );
  });
  await request('settings', 'PUT', {
    provider: 'ollama',
    endpoint: 'http://localhost:11434',
    model: 'local-test',
  });
  assert.deepEqual(await request('models'), { models: ['local-test'] });
  const c = await request('skills', 'POST', { name: '精简', prompt: '减少重复' });
  assert.equal(c.skills.length, 1);
  await request('skills', 'POST', { id: c.skills[0].id, name: '修订', prompt: '改写句子' });
  assert.equal(JSON.parse(await readFile(join(dir, 'assistant-v1.json'))).skills[0].name, '修订');
  const response = await request('generate', 'POST', {
    target: '旧段落',
    context: '前文',
    instruction: '改写',
  });
  assert.equal(response.replacement, '新段落');
  const call = calls.at(-1);
  assert.match(call.url, /api\/chat$/);
  const payload = JSON.parse(call.options.body);
  assert.equal(payload.model, 'local-test');
  assert.deepEqual(JSON.parse(payload.messages[1].content), {
    instruction: '改写',
    context: '前文',
    target: '旧段落',
  });
  assert.equal((await request('skills', 'DELETE', { id: c.skills[0].id })).skills.length, 0);
});
test('Custom adapter hides secrets from settings and isolates credentials by address', async (t) => {
  const calls = [];
  const { request, dir } = await setup(t, async (url, o) => {
    calls.push([url, o.headers]);
    return Response.json({ choices: [{ message: { content: '更新' }, finish_reason: 'stop' }] });
  });
  const setting = {
    provider: 'custom',
    model: 'custom-model',
    endpoint: 'https://example.invalid/v1',
    key: 'fixture-only',
  };
  const result = await request('settings', 'PUT', setting);
  assert(!JSON.stringify(result).includes(setting.key));
  assert(!(await readFile(join(dir, 'assistant-v1.json'), 'utf8')).includes(setting.key));
  await request('generate', 'POST', { target: '正文', instruction: '排版' });
  assert.equal(calls[0][0], 'https://example.invalid/v1/chat/completions');
  assert.equal(calls[0][1].Authorization, 'Bearer fixture-only');
  assert.equal(
    (
      await request('settings', 'PUT', {
        ...setting,
        key: undefined,
        endpoint: 'https://other.invalid/v1',
      })
    ).hasKey,
    false,
  );
  await assert.rejects(
    request('settings', 'PUT', { ...setting, endpoint: 'http://example.invalid' }),
    /HTTPS/,
  );
});
test('Model failures, empty input, over-limit input and truncation never produce a proposal', async (t) => {
  let fail = true;
  const { request } = await setup(t, async () =>
    fail
      ? new Response(null, { status: 503 })
      : Response.json({ message: { content: '一半' }, done_reason: 'length' }),
  );
  await request('settings', 'PUT', {
    provider: 'ollama',
    endpoint: 'http://localhost:11434',
    model: 'tiny',
  });
  const ask = (target) => request('generate', 'POST', { target, instruction: '润色' });
  await assert.rejects(ask(''), /文本为空/);
  await assert.rejects(ask('a'.repeat(100001)), /超过/);
  await assert.rejects(ask('文稿'), /503/);
  fail = false;
  await assert.rejects(ask('文稿'), /达到上限/);
});

const edit = { target: '摘录', instruction: '润色', context: '第一章' };

test('Built-in services have working offline choices and route the selected model to the official API', async (t) => {
  const calls = [];
  const { request } = await setup(t, async (url, options) => {
    calls.push({
      url: new URL(url),
      headers: new Headers(options.headers),
      body: JSON.parse(options.body),
    });
    return Response.json(
      url.endsWith('/messages')
        ? {
            content: [
              { type: 'thinking', thinking: 'private' },
              { type: 'text', text: '润色后' },
            ],
            stop_reason: 'end_turn',
          }
        : { choices: [{ message: { content: '润色后' }, finish_reason: 'stop' }] },
    );
  });
  const { providers } = await request('settings');
  assert.equal(new Set(providers.map((p) => p.id)).size, providers.length);
  for (const [id, currentModels] of Object.entries({
    openai: ['gpt-6.2-sol', 'gpt-6.2-astra'],
    zhipu: ['glm-5.4'],
    qwen: ['qwen4-max'],
    gemini: ['gemini-4-neon'],
    anthropic: ['claude-fable-5-2'],
  })) {
    const preset = providers.find((p) => p.id === id);
    for (const model of currentModels) assert.ok(preset?.models.includes(model), model);
  }
  for (const [id, host] of Object.entries({
    openai: 'api.openai.com',
    anthropic: 'api.anthropic.com',
    gemini: 'generativelanguage.googleapis.com',
    deepseek: 'api.deepseek.com',
  })) {
    const preset = providers.find((p) => p.id === id);
    assert.ok(preset?.models.length, id + ' must offer offline choices');
    assert.equal(preset.editableEndpoint, false);
    const model = preset.models.at(-1);
    const saved = await request('settings', 'PUT', { provider: id, model, key: 'fixture-' + id });
    assert.equal(saved.models[id], model);
    assert.equal(saved.endpoints[id], preset.endpoint);
    const result = await request('generate', 'POST', edit);
    assert.deepEqual(result, { model, provider: id, replacement: '润色后' });
    const { url, headers, body } = calls.at(-1);
    assert.equal(url.hostname, host);
    assert.equal(body.model, model);
    assert.deepEqual(JSON.parse(body.messages.at(-1).content), edit);
    if (id === 'anthropic') {
      assert.equal(url.pathname, '/v1/messages');
      assert.equal(headers.get('x-api-key'), 'fixture-anthropic');
      assert.ok(headers.get('anthropic-version'));
      assert.ok(body.system);
      assert.equal(headers.get('authorization'), null);
    } else {
      assert.ok(url.pathname.endsWith('/chat/completions'));
      assert.equal(headers.get('authorization'), 'Bearer fixture-' + id);
      assert.equal(headers.get('x-api-key'), null);
      if (id === 'openai') {
        assert.equal(body.max_tokens, undefined);
        assert.ok(body.max_completion_tokens > 0);
      }
    }
  }
  assert.equal(calls.length, 4);
});

test('Account discovery handles Claude pagination, Gemini IDs and multi-provider text-only catalogues', async (t) => {
  const calls = [];
  const { request } = await setup(t, async (address, options) => {
    const url = new URL(address);
    calls.push(url);
    if (url.hostname === 'api.anthropic.com') {
      if (!url.searchParams.has('after_id'))
        return Response.json({
          data: [{ id: 'claude-one' }],
          has_more: true,
          last_id: 'cursor-1',
        });
      assert.equal(url.searchParams.get('after_id'), 'cursor-1');
      return Response.json({ data: [{ id: 'claude-one' }, { id: 'claude-two' }], has_more: false });
    }
    if (url.hostname === 'generativelanguage.googleapis.com')
      return Response.json({ data: [{ id: 'models/gemini-a' }, { id: 'gemini-b' }] });
    assert.equal(url.hostname, 'openrouter.ai');
    assert.equal(new Headers(options.headers).get('authorization'), null);
    return Response.json({
      data: [
        { id: 'org/undated-b' },
        { id: 'org/undated-a' },
        { id: 'org/text', created: 1760010000, architecture: { output_modalities: ['text'] } },
        { id: 'org/latest', created_at: '2026-12-01T00:00:00Z' },
        { id: 'org/pictures', architecture: { output_modalities: ['image'] } },
        { id: 'org/latest:batch', architecture: { output_modalities: ['text'] } },
      ],
    });
  });
  const preview = (provider, key) => request('models', 'POST', { provider, key });
  assert.deepEqual(await preview('anthropic', 'test-token'), {
    models: ['claude-one', 'claude-two'],
  });
  assert.deepEqual(await preview('gemini', 'test-token'), { models: ['gemini-a', 'gemini-b'] });
  assert.deepEqual(await preview('openrouter'), {
    models: ['org/latest', 'org/text', 'org/undated-b', 'org/undated-a'],
  });
  await assert.rejects(preview('minimax', 'test-token'));
  assert.equal(calls.length, 4);
  const after = await request('settings');
  assert.equal(after.provider, 'ollama');
  assert.deepEqual(after.keyedProviders, []);
});

test('Qwen regional catalogues page through text-generation models at the matching origin', async (t) => {
  const calls = [];
  const { request } = await setup(t, async (address, options) => {
    const url = new URL(address);
    calls.push(url.hostname);
    assert.equal(url.pathname, '/api/v1/models');
    assert.equal(url.searchParams.get('capabilities'), 'TG');
    assert.equal(url.searchParams.get('providers'), 'qwen');
    assert.ok(Number(url.searchParams.get('page_size')) > 0);
    const region = url.hostname === 'dashscope.aliyuncs.com' ? 'qwen' : 'qwen-intl';
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test-' + region);
    const page = Number(url.searchParams.get('page_no'));
    assert.ok(page === 1 || page === 2);
    return Response.json({
      output: {
        total: 2,
        page_no: page,
        page_size: 1,
        models: [{ model: 'qwen-page-' + page, capabilities: ['TG'] }],
      },
    });
  });
  for (const provider of ['qwen', 'qwen-intl']) {
    assert.deepEqual(await request('models', 'POST', { provider, key: 'test-' + provider }), {
      models: ['qwen-page-1', 'qwen-page-2'],
    });
  }
  assert.deepEqual(calls, [
    'dashscope.aliyuncs.com',
    'dashscope.aliyuncs.com',
    'dashscope-intl.aliyuncs.com',
    'dashscope-intl.aliyuncs.com',
  ]);
});

test('Previewing another connection never saves its settings or forwards a stored credential to it', async (t) => {
  const calls = [];
  const { request, dir, restart } = await setup(t, async (url, options) => {
    calls.push({ url, headers: new Headers(options.headers) });
    return Response.json({ data: [{ id: 'gpt-4.1' }], has_more: false });
  });
  const settings = () => request('settings');
  const stored = await request('settings', 'PUT', {
    provider: 'openai',
    model: 'gpt-4.1',
    key: 'fixture-one',
  });
  assert.ok(stored.keyedProviders.includes('openai'));
  await assert.rejects(request('models', 'POST', { provider: 'anthropic' }));
  await assert.rejects(
    request('settings', 'PUT', {
      provider: 'openai',
      model: 'gpt-4.1',
      endpoint: 'https://example.invalid/v1',
    }),
  );
  assert.equal(calls.length, 0);
  await request('models', 'POST', { provider: 'anthropic', key: 'fixture-two' });
  assert.equal(new URL(calls.at(-1).url).hostname, 'api.anthropic.com');
  assert.equal(calls.at(-1).headers.get('x-api-key'), 'fixture-two');
  assert.equal(calls.at(-1).headers.get('authorization'), null);
  assert.deepEqual(await settings(), stored);
  await request('models');
  assert.equal(calls.at(-1).headers.get('authorization'), 'Bearer fixture-one');
  await request('models', 'POST', { provider: 'custom', endpoint: 'https://alt.invalid/v1' });
  assert.equal(calls.at(-1).headers.get('authorization'), null);

  const changed = await request('settings', 'PUT', { provider: 'anthropic', model: 'claude-test' });
  assert.equal(changed.hasKey, false);
  await assert.rejects(
    request('generate', 'POST', {
      ...edit,
      connection: {
        provider: 'openai',
        endpoint: stored.endpoints.openai,
        model: 'gpt-4.1',
      },
    }),
    { status: 409 },
  );
  await assert.rejects(request('generate', 'POST', edit));
  assert.equal(calls.length, 3);
  await request('settings', 'PUT', {
    provider: 'anthropic',
    model: 'claude-test',
    key: 'fixture-two',
  });
  const restored = await request('settings', 'PUT', { provider: 'openai', model: 'gpt-4.1' });
  assert.equal(restored.hasKey, true);
  assert.deepEqual([...restored.keyedProviders].sort(), ['anthropic', 'openai']);
  for (const text of [
    JSON.stringify(restored),
    await readFile(join(dir, 'assistant-v1.json'), 'utf8'),
  ]) {
    assert.doesNotMatch(text, /fixture-one|fixture-two/);
  }
  await restart();
  const after = await settings();
  const persistent = process.platform === 'win32';
  assert.equal(after.keyStorage, persistent ? 'windows-dpapi' : 'session');
  assert.deepEqual([...after.keyedProviders].sort(), persistent ? ['anthropic', 'openai'] : []);
  assert.equal(after.hasKey, persistent);
  assert.equal(after.provider, 'openai');
  assert.equal(after.models.anthropic, 'claude-test');
});

test('1.5 settings keep the active service, custom/local addresses, models and skills after upgrade', async (t) => {
  const legacy = {
    provider: 'custom',
    endpoints: { custom: 'https://legacy.invalid/v1', ollama: 'http://localhost:8831' },
    models: { custom: 'my-deployment', ollama: 'my-local' },
    skills: [{ id: 'existing-skill', name: '旧技能', prompt: '保留段落层次' }],
  };
  const { request } = await setup(
    t,
    () => assert.fail('Offline migration cannot require a catalogue request'),
    legacy,
  );
  const upgraded = await request('settings');
  assert.equal(upgraded.provider, 'custom');
  assert.equal(upgraded.hasKey, false);
  assert.deepEqual(upgraded.skills, legacy.skills);
  for (const id of ['custom', 'ollama']) {
    assert.equal(upgraded.models[id], legacy.models[id]);
    assert.equal(upgraded.endpoints[id], legacy.endpoints[id]);
  }
  assert.ok(upgraded.providers.find((p) => p.id === 'anthropic')?.models.length);
});
