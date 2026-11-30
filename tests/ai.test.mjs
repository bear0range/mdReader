import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createAIService } from '../server/ai.mjs';

async function setup(t, fetcher) {
  const dir = await mkdtemp(join(tmpdir(), 'moye-ai-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const service = await createAIService({ dataDir: dir, fetcher });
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
  return { request, dir };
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
test('Custom adapter keeps secrets only in memory; changing address removes old credential; no insecure remote HTTP', async (t) => {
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
