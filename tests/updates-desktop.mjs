import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, verify as verifySignature } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { version: projectVersion } = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
const installer = path.resolve(process.argv[2] || `release/Moye-${projectVersion}-win-x64-Setup.exe`);
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-desktop-'));
const root = path.join(temp, 'app');
const data = path.join(temp, '独立文稿');
const active = async () =>
  (await fs.readFile(path.join(root, 'current.txt'), 'utf8')).trim().split(/\r?\n/)[0];
const env = {
  ...process.env,
  MOYE_DATA_DIR: data,
  MOYE_INSTALL_ROOT: root,
  MOYE_INSTALL_TEST_ID: randomUUID().replaceAll('-', ''),
  MOYE_PORT: '0',
};
const verify = () =>
  exec(path.join(root, 'Moye.exe'), ['--verify'], { env, windowsHide: true, timeout: 60000 });
let service;
try {
  await fs.mkdir(data);
  await fs.writeFile(path.join(data, 'draft.md'), '# 需要保留的内容');
  await exec(installer, ['--root', root, '--quiet', '--no-shortcut'], {
    env,
    windowsHide: true,
    timeout: 180000,
  });
  await verify();
  if (process.argv.includes('--window')) {
    const result = await exec(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        'tests/updates-window.ps1',
        '-InstallRoot',
        root,
        '-DataDir',
        data,
      ],
      { env, windowsHide: true, timeout: 100000 },
    );
    console.log(result.stdout.trim());
  }
  const original = await active();
  const app = path.join(root, 'versions', original);
  const metadata = path.join(app, 'version.json');
  const shipped = JSON.parse(await fs.readFile(metadata, 'utf8'));
  const version = shipped.version;
  const offlineFeed = shipped.offlineFeed ?? shipped.feed;
  if (offlineFeed?.startsWith('file:')) {
    const signed = JSON.parse(await fs.readFile(new URL(offlineFeed), 'utf8'));
    assert.ok(
      verifySignature(
        null,
        Buffer.from(signed.payload),
        shipped.publicKey,
        Buffer.from(signed.signature, 'base64'),
      ),
    );
    const release = JSON.parse(Buffer.from(signed.payload, 'base64').toString());
    assert.equal(release.version, version);
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(installer)) digest.update(chunk);
    assert.equal(digest.digest('hex'), release.sha256);
    assert.equal((await fs.stat(installer)).size, release.size);
    console.log('PASS shipped local channel, trusted signature, setup digest and length');
  }
  const feed = path.join(temp, 'release.json');
  const pem = path.join(temp, 'test-private.pem');
  const keys = generateKeyPairSync('ed25519');
  await fs.writeFile(pem, keys.privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    mode: 0o600,
  });
  await exec(process.execPath, [
    'scripts/release-manifest.mjs',
    version,
    installer,
    pathToFileURL(installer).href,
    pem,
    feed,
  ]);
  await fs.unlink(pem);
  // Seed a trusted, offline QA channel in this test installation only.
  await fs.writeFile(
    metadata,
    JSON.stringify({
      version: '0.0.0',
      feed: pathToFileURL(feed).href,
      publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }),
    }),
  );
  service = spawn(path.join(app, 'node.exe'), ['server.mjs'], {
    cwd: app,
    env: { ...env, MOYE_RELEASE_FILE: metadata },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const reader = createInterface({ input: service.stdout });
  const line = await Promise.race([
    once(reader, 'line'),
    once(service, 'exit').then(() => {
      throw new Error('Service stopped before startup');
    }),
  ]);
  const { url } = JSON.parse(line[0]);
  const [major, minor, patch] = version.split('.').map(Number);
  if (major > 1 || (major === 1 && minor >= 6)) {
    const settings = await (await fetch(url + '/api/ai/settings')).json();
    for (const id of ['deepseek', 'openai', 'anthropic', 'gemini', 'openrouter']) {
      const preset = settings.providers.find((provider) => provider.id === id);
      assert.ok(preset?.models.length && !preset.editableEndpoint, id);
    }
    const model = settings.providers.find((provider) => provider.id === 'deepseek').models[0];
    const saved = await fetch(url + '/api/ai/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'deepseek', model, key: 'installer-contract-test' }),
    });
    assert.equal(saved.status, 200);
    const reread = await (await fetch(url + '/api/ai/settings')).json();
    assert.equal(reread.provider, 'deepseek');
    assert.equal(reread.models.deepseek, model);
    assert.equal(reread.endpoints.deepseek, 'https://api.deepseek.com');
    assert.ok(!JSON.stringify(reread).includes('installer-contract-test'));
    console.log('PASS installed AI provider catalog and saving a cloud model without an endpoint');
    if (major > 1 || minor >= 7) {
      assert.equal(reread.keyStorage, 'windows-dpapi');
      assert.ok(reread.hasKey);
      assert.ok(reread.providers.find((p) => p.id === 'openai').models.includes('gpt-6.2-sol'));
      const directory = path.join(data, 'ai-credentials');
      const blobs = (await fs.readdir(directory)).filter((name) => name.endsWith('.dpapi'));
      assert.equal(blobs.length, 1);
      const encrypted = await fs.readFile(path.join(directory, blobs[0]));
      assert.ok(encrypted.length > 32 && !encrypted.includes('installer-contract-test'));
      const removed = await fetch(url + '/api/ai/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'deepseek', model, key: '' }),
      });
      assert.equal(removed.status, 200);
      assert.equal((await removed.json()).hasKey, false);
      assert.deepEqual(await fs.readdir(directory), []);
      console.log('PASS installed model refresh, Windows DPAPI storage and credential deletion');
    }
  }
  if (major > 1 || (major === 1 && minor >= 4)) {
    const schema = await (await fetch(url + '/skins/schema-v1.json')).json();
    assert.equal(schema.properties.schemaVersion.const, 1);
    const example = await (await fetch(url + '/skins/example.moye-skin.json')).json();
    const imported = await fetch(url + '/api/skins', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(example),
    });
    assert.ok(imported.ok);
    assert.equal((await imported.json()).selected, example.id);
    const { builtInSkins } = await import('../src/skins/catalog.ts');
    for (const skin of builtInSkins) {
      const image = await fetch(url + skin.art);
      assert.equal(image.status, 200);
      assert.match(image.headers.get('content-type'), /^image\//);
      assert.ok((await image.arrayBuffer()).byteLength > 0);
    }
    console.log('PASS installed skin store, author template, schema and all 20 offline covers');
    if (major > 1 || minor > 6 || (minor === 6 && patch >= 1)) {
      for (const { id } of builtInSkins) {
        const resources = [
          'scenes/' + id + '.webp',
          'chrome/' + id + '-band.svg',
          'chrome/' + id + '-side.svg',
        ];
        for (const file of resources) {
          const asset = await fetch(url + '/skins/' + file);
          assert.equal(asset.status, 200, file);
          const expected = await fs.readFile(path.join('public/skins', file));
          assert.ok(Buffer.from(await asset.arrayBuffer()).equals(expected), file);
        }
      }
      console.log('PASS all 60 installed paintings, toolbar and sidebar illustrations match the release source');
    }
  }
  for (const [format, magic] of [
    ['pdf', '%PDF-'],
    ['docx', 'PK'],
  ]) {
    const response = await fetch(url + '/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format,
        name: '发行验收',
        html: '<h1>发行验收</h1><p>本机导出测试。</p>',
      }),
    });
    assert.equal(
      response.status,
      200,
      await (response.ok ? Promise.resolve(format) : response.text()),
    );
    const output = Buffer.from(await response.arrayBuffer());
    assert.equal(output.subarray(0, magic.length).toString(), magic);
    assert.ok(output.length > 1024);
    if (format === 'pdf') {
      assert.match(output.subarray(-150).toString(), /%%EOF/);
      assert.match(output.toString('latin1'), /\/Type\s*\/Page\b/);
    }
    console.log('PASS installed ' + format.toUpperCase() + ' export, ' + output.length + ' bytes');
  }
  const started = Date.now();
  let state;
  do {
    const response = await fetch(url + '/api/updates');
    assert.equal(response.status, 200);
    state = await response.json();
    if (state.state === 'error') throw new Error(state.message);
    if (state.state !== 'ready') await pause(500);
  } while (state.state !== 'ready' && Date.now() - started < 180000);
  assert.equal(state.state, 'ready');
  const closed = once(service, 'exit');
  service.kill();
  await closed;
  service = undefined;
  const next = await active();
  assert.notEqual(next, original);
  const newApp = path.join(root, 'versions', next);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(newApp, 'version.json'), 'utf8')).version,
    version,
  );
  await verify();
  // Simulate disk damage in the temporary installation, then start the native launcher again.
  await fs.writeFile(path.join(newApp, 'server.mjs'), "throw new Error('startup failure QA');");
  await verify();
  assert.equal(await active(), original);
  assert.equal(await fs.readFile(path.join(root, 'rejected-version.txt'), 'utf8'), version);
  assert.equal(await fs.readFile(path.join(data, 'draft.md'), 'utf8'), '# 需要保留的内容');
  console.log(
    'PASS native install, localhost editor startup, signed automatic update, upgraded startup, launch fallback, retained user data',
  );
} finally {
  if (service && service.exitCode === null) {
    const closed = once(service, 'exit');
    service.kill();
    await closed;
  }
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
}
