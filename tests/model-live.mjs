import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const ollama = new URL(process.env.MOYE_TEST_OLLAMA_URL || 'http://127.0.0.1:11434');
assert.ok(
  ollama.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(ollama.hostname),
  'Test requires a local Ollama service',
);
const model = process.env.MOYE_TEST_MODEL || 'qwen2.5:0.5b';
const probe = await fetch(new URL('/api/version', ollama), {
  signal: AbortSignal.timeout(5000),
}).catch(() => null);
assert.ok(probe?.ok, 'Start Ollama with a local model first; see docs/AI_VERIFICATION.md');
console.log('Ollama', await probe.json());
const dir = await mkdtemp(join(tmpdir(), 'moye-live-ai-'));
const cwd = fileURLToPath(new URL('../', import.meta.url));
await mkdir(join(dir, 'documents'));
const app = spawn(process.execPath, [join(cwd, 'server/main.mjs')], {
  cwd,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'inherit'],
  env: {
    ...process.env,
    MOYE_PORT: '0',
    MOYE_DEV: '0',
    MOYE_DATA_DIR: dir,
    MOYE_WORKSPACE: join(dir, 'documents'),
  },
});
const closed = once(app, 'close');
const logs = createInterface({ input: app.stdout });
try {
  const [line] = await Promise.race([
    once(logs, 'line', { signal: AbortSignal.timeout(12000) }),
    closed.then(([code]) => {
      throw new Error('Test app exited ' + code);
    }),
  ]);
  const base = JSON.parse(line).url;
  async function request(route, method = 'GET', body) {
    const response = await fetch(base + '/api/ai/' + route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(200000),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  for (const provider of ['ollama', 'custom']) {
    const endpoint = provider === 'ollama' ? ollama.origin : new URL('/v1', ollama).href;
    const settings = await request('settings', 'PUT', { provider, endpoint, model });
    assert.equal(settings.models[provider], model);
    assert.equal((await request('settings')).provider, provider);
    const { models } = await request('models');
    assert.ok(models.includes(model), 'Model not present in ' + JSON.stringify(models));
    const target = 'The color is red.';
    const instruction =
      'Replace the word red with blue. Keep all other words unchanged. Return only the edited English sentence.';
    const started = performance.now();
    const result = await request('generate', 'POST', {
      target,
      context: 'A short color note.',
      instruction,
    });
    assert.equal(result.provider, provider);
    assert.equal(result.model, model);
    console.log(
      JSON.stringify({
        provider,
        model,
        ms: Math.round(performance.now() - started),
        target,
        replacement: result.replacement,
      }),
    );
    assert.equal(result.replacement.trim(), 'The color is blue.');
  }
} finally {
  logs.close();
  app.kill();
  await closed;
  const target = resolve(dir);
  if (dirname(target) === resolve(tmpdir()) && basename(target).startsWith('moye-live-ai-')) {
    await rm(target, { recursive: true, force: true });
  }
}
