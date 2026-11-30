import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createUpdateService } from '../server/updates.mjs';

async function invoke(service, route = 'updates/check', method = 'POST') {
  let body, status;
  const handled = await service.handle(
    { method },
    {
      writeHead(code) {
        status = code;
      },
      end(text) {
        body = JSON.parse(text);
      },
    },
    new URL('/api/' + route, 'http://127.0.0.1'),
  );
  return { body, status, handled };
}

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-channel-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'installer.exe');
  const feed = path.join(dir, 'release.json');
  const bytes = Buffer.from('fixture release bytes for publisher authentication');
  await fs.writeFile(file, bytes);
  const key = generateKeyPairSync('ed25519');
  const manifest = {
    version: '1.10.0',
    url: pathToFileURL(file).href,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  const release = {
    version: '1.9.2',
    feed: pathToFileURL(feed).href,
    publicKey: key.publicKey.export({ format: 'pem', type: 'spki' }),
  };
  let installed = [];
  const service = createUpdateService({
    dataDir: dir,
    release,
    installRoot: dir,
    async install(file, root) {
      assert.equal(root, dir);
      installed.push(await fs.readFile(file));
    },
  });
  async function publish(changes = {}, signer = key.privateKey) {
    const payload = Buffer.from(JSON.stringify({ ...manifest, ...changes })).toString('base64');
    const signature = sign(null, Buffer.from(payload), signer).toString('base64');
    await fs.writeFile(feed, JSON.stringify({ payload, signature }));
  }
  return { dir, file, bytes, service, publish, installed };
}

test('signed local channel verifies bytes, prepares exactly one update during concurrent checks', async (t) => {
  const f = await fixture(t);
  await f.publish();
  const [a, b] = await Promise.all([invoke(f.service), invoke(f.service)]);
  assert.equal(a.body.state, 'ready');
  assert.deepEqual(b, a);
  assert.deepEqual(f.installed, [f.bytes]);
  assert.deepEqual(await fs.readdir(path.join(f.dir, 'updates')), []);
  await invoke(f.service);
  assert.equal(f.installed.length, 1);
});

test('untrusted signatures, incomplete downloads and modified bytes do not reach installation; fixed release retries', async (t) => {
  const f = await fixture(t);
  await f.publish({}, generateKeyPairSync('ed25519').privateKey);
  assert.match((await invoke(f.service)).body.message, /签名无效/);
  await f.publish({ size: f.bytes.length + 1 });
  assert.match((await invoke(f.service)).body.message, /完整性/);
  await f.publish({ sha256: '0'.repeat(64) });
  assert.match((await invoke(f.service)).body.message, /完整性/);
  await f.publish({ url: 'http://127.0.0.1/update.exe' });
  assert.equal((await invoke(f.service)).body.state, 'error');
  assert.equal(f.installed.length, 0);
  await f.publish();
  assert.equal((await invoke(f.service)).body.state, 'ready');
});

test('older and equal releases are ignored; missing channel, wrong method and unrelated paths are handled', async (t) => {
  const f = await fixture(t);
  for (const version of ['1.0.9', '1.9.2']) {
    await f.publish({ version });
    assert.equal((await invoke(f.service)).body.state, 'current');
  }
  assert.equal(f.installed.length, 0);
  const local = createUpdateService({ dataDir: f.dir, release: { version: '1.0.0' } });
  assert.equal((await invoke(local, 'updates', 'GET')).body.state, 'unconfigured');
  assert.equal((await invoke(local, 'updates/check', 'GET')).status, 405);
  assert.equal((await invoke(local, 'workspace', 'GET')).handled, false);
});

test('a rejected startup version is skipped in background until the user requests a retry', async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.dir, 'rejected-version.txt'), '1.10.0');
  await f.publish();
  let status;
  for (let attempt = 0; attempt < 50; attempt++) {
    status = (await invoke(f.service, 'updates', 'GET')).body.state;
    if (status === 'rollback') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(status, 'rollback');
  assert.equal(f.installed.length, 0);
  assert.equal((await invoke(f.service)).body.state, 'ready');
});
