import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

async function launch(dataDir, extraEnv = {}) {
  const proc = spawn(process.execPath, ['server/main.mjs'], {
    env: { ...process.env, MOYE_DATA_DIR: dataDir, MOYE_PORT: '0', ...extraEnv },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const lines = createInterface({ input: proc.stdout });
  const exited = once(proc, 'exit');
  const [line] = await Promise.race([
    once(lines, 'line'),
    exited.then(() => {
      throw new Error('AI test server exited during startup');
    }),
  ]);
  const { url } = JSON.parse(line);
  return {
    async request(method = 'GET', route = 'settings', body) {
      const res = await fetch(url + '/api/ai/' + route, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      const data = await res.json();
      assert.ok(res.ok, data.error);
      return data;
    },
    async close() {
      proc.kill();
      await exited;
      lines.close();
    },
  };
}

// Cover settings, temporary files and the encrypted store using synthetic keys only.
async function assertNoPlaintext(directory, secrets) {
  const protectedFiles = [];
  // Version 1 header and provider GUID used by Windows DPAPI blobs.
  const dpapiHeader = Buffer.from('01000000d08c9ddf0115d1118c7a00c04fc297eb', 'hex');
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) protectedFiles.push(...(await assertNoPlaintext(path, secrets)));
    else if (entry.isFile()) {
      const bytes = await readFile(path);
      if (bytes.subarray(0, dpapiHeader.length).equals(dpapiHeader)) protectedFiles.push(path);
      for (const value of secrets) {
        for (const encoding of ['utf8', 'utf16le']) {
          const plain = Buffer.from(value, encoding);
          assert.equal(
            bytes.includes(plain) || bytes.includes(Buffer.from(plain.toString('base64'))),
            false,
            'Credential exposed in ' + entry.name,
          );
        }
      }
    }
  }
  return protectedFiles;
}

test(
  'Windows encrypted credentials survive real backend restarts and stay isolated during change and deletion',
  {
    skip: process.platform !== 'win32',
    timeout: 90000,
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moye-credential-test-'));
    const profile = join(dir, 'main');
    const docs = join(dir, 'documents');
    await mkdir(docs);
    const oldKey = 'qa-old-' + randomUUID();
    const nextKey = 'qa-new-' + randomUUID();
    const auth = [];
    const fixture = http.createServer((req, res) => {
      auth.push({ url: req.url, token: req.headers.authorization });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'local-model' }] }));
    });
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    const origin = 'http://127.0.0.1:' + fixture.address().port;
    const config = { provider: 'custom', model: 'local-model', endpoint: origin + '/original' };
    let main, fileWindow;
    try {
      main = await launch(profile);
      assert.equal((await main.request()).keyStorage, 'windows-dpapi');
      const saved = await main.request('PUT', 'settings', { ...config, key: oldKey });
      assert.equal(saved.hasKey, true);
      assert.ok(!JSON.stringify(saved).includes(oldKey));
      assert.equal((await assertNoPlaintext(dir, [oldKey])).length, 1);
      await main.close();
      main = await launch(profile);
      assert.equal((await main.request()).hasKey, true);
      await main.request('GET', 'models');
      assert.deepEqual(auth.pop(), { url: '/original/models', token: 'Bearer ' + oldKey });

      fileWindow = await launch(join(dir, 'file-window'), {
        MOYE_BASE_DATA_DIR: profile,
        MOYE_WORKSPACE: docs,
        MOYE_FILE_SESSION: '1',
      });
      const shared = await fileWindow.request();
      assert.equal(shared.provider, 'custom');
      assert.equal(shared.hasKey, true);
      await fileWindow.request('PUT', 'settings', { ...config, key: nextKey });
      await main.request('GET', 'models');
      assert.equal(auth.pop().token, 'Bearer ' + nextKey);
      await main.request('POST', 'models', { provider: 'custom', endpoint: origin + '/different' });
      assert.deepEqual(auth.pop(), { url: '/different/models', token: undefined });
      const protectedFiles = await assertNoPlaintext(dir, [oldKey, nextKey]);
      assert.equal(
        protectedFiles.length,
        1,
        'Explorer and main windows must share one encrypted entry',
      );
      const corrupted = await readFile(protectedFiles[0]);
      corrupted[corrupted.length - 1] ^= 1;
      await writeFile(protectedFiles[0], corrupted);
      await assert.rejects(main.request('GET', 'models'), /解密/);
      assert.deepEqual(auth, []);

      await fileWindow.request('PUT', 'settings', { ...config, key: '' });
      assert.equal((await main.request()).hasKey, false);
      await main.request('GET', 'models');
      assert.deepEqual(auth.pop(), { url: '/original/models', token: undefined });
      await main.close();
      main = await launch(profile);
      assert.equal((await main.request()).hasKey, false);
      assert.equal((await main.request()).models.custom, 'local-model');
      assert.deepEqual(auth, []);
    } finally {
      await Promise.all([main?.close(), fileWindow?.close()]);
      await new Promise((resolve) => fixture.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
