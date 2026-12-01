import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { builtInSkins } from '../src/skins/catalog.ts';
import { maxSkinUploadBytes, skinLibrary, validateSkin } from '../server/skins.mjs';
import example from '../public/skins/example.moye-skin.json' with { type: 'json' };

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY/jPwPAfAAUAAf+mXJtdAAAAAElFTkSuQmCC';
const errorStatus = (status) => (error) => error.status === status;

test('all twenty builtin skins export portable v1 manifests and the example validates', async () => {
  validateSkin(example);
  assert.equal(new Set(builtInSkins.map((s) => s.id)).size, 20);
  assert.equal(builtInSkins.length, 20);
  for (const category of ['经典', '二次元', '游戏', '风景'])
    assert.equal(builtInSkins.filter((s) => s.category === category).length, 5);
  for (const skin of builtInSkins) {
    const bytes = await fs.readFile(new URL('../public' + skin.art, import.meta.url));
    const mime = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' }[
      path.extname(skin.art)
    ];
    validateSkin({
      ...skin,
      id: 'copy-' + skin.id,
      art: 'data:image/' + mime + ';base64,' + bytes.toString('base64'),
    });
  }
});

test('v1 validates both palettes, strict field types, supported actions and bounded static artwork', () => {
  const cover = 'data:image/png;base64,' + png;
  validateSkin({ ...example, art: cover });
  for (const override of [
    { schemaVersion: 2 },
    { id: '../notes' },
    { id: 'ab--cd' },
    { name: '  ' },
    { author: '有\n换行' },
    { css: 'body{}' },
    { onClick: 'event' },
    { motion: 'url' },
    { scene: 'unknown-scene' },
    { font: 'network-font' },
    { category: 'unknown' },
    { colors: { light: example.colors.light } },
    { colors: { ...example.colors, dark: { ...example.colors.dark, paper: 'url(x)' } } },
    { colors: { ...example.colors, light: { ...example.colors.light, accent: '#abc' } } },
  ])
    assert.throws(() => validateSkin({ ...example, ...override }), errorStatus(400));
  for (const art of [
    'https://example.invalid/a.png',
    '/skins/art/x.png',
    'data:image/svg+xml;base64,' + png,
    'data:image/webp;base64,' + png,
    cover + '_',
    cover.slice(0, -4),
  ])
    assert.throws(() => validateSkin({ ...example, art }), errorStatus(415));
  const giant = Buffer.from(png, 'base64');
  giant.writeUInt32BE(4097, 16);
  assert.throws(
    () => validateSkin({ ...example, art: 'data:image/png;base64,' + giant.toString('base64') }),
    errorStatus(413),
  );
  const oversized = 'data:image/webp;base64,' + Buffer.alloc(1024 * 1024 + 1).toString('base64');
  assert.throws(() => validateSkin({ ...example, art: oversized }), errorStatus(413));
});

test('v1 keeps optional details compatible and validates plain text button terms and preset choices', () => {
  const controls = {
    shape: 'pill',
    press: 'spring',
    typing: 'petal',
    tools: {
      bold: { label: '星'.repeat(16), tone: 'ink' },
      redo: { label: '🌸'.repeat(16), tone: 'accent' },
    },
  };
  const page = {
    heading: 'rule',
    quote: 'tint',
    texture: 'grain',
    caret: 'accent',
    selection: 'decoration',
  };
  for (const details of [{}, { controls }, { page }, { controls, page }])
    validateSkin({ ...example, details });
  for (const details of [
    { controls: { shape: 'x' } },
    { controls: { press: 'new' } },
    { controls: { typing: 'inject' } },
    { controls: { tools: { unknown: controls.tools.bold } } },
    { controls: { tools: { bold: { label: '🌸'.repeat(17), tone: 'ink' } } } },
    { controls: { tools: { bold: { label: '<b>x</b>', tone: 'ink' } } } },
    { controls: { tools: { bold: { label: '加粗', tone: '#abcabc' } } } },
    { controls: { tools: { bold: { label: '加粗' } } } },
    { page: { texture: 'url()' } },
    { page: { caret: 'RED' } },
    { page: { theme: 'b' } },
  ])
    assert.throws(() => validateSkin({ ...example, details }), errorStatus(400));
});

async function launch(servers, env) {
  const processHandle = spawn(process.execPath, ['server/main.mjs'], {
    env: { ...process.env, ...env, MOYE_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exited = once(processHandle, 'exit');
  const stop = async () => {
    if (processHandle.exitCode === null && processHandle.signalCode === null) processHandle.kill();
    await exited;
  };
  servers.push(stop);
  const [message] = await Promise.race([
    once(processHandle.stdout, 'data'),
    exited.then(([code]) => {
      throw Error('Test server exited ' + code);
    }),
  ]);
  const { url } = JSON.parse(message);
  const request = (method = 'GET', body, headers = {}) =>
    fetch(url + '/api/skins', {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { request, stop };
}

test('main and file windows share a transactional skin library and keep selection across a restart', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-skin-test-'));
  const servers = [];
  try {
    const profile = path.join(dir, 'profile');
    const docs = path.join(dir, 'notes');
    await fs.mkdir(docs);
    const { request: main } = await launch(servers, {
      MOYE_DATA_DIR: profile,
      MOYE_WORKSPACE: docs,
    });
    const fileEnv = {
      MOYE_DATA_DIR: path.join(dir, 'file-window'),
      MOYE_FILE_SESSION: '1',
      MOYE_BASE_DATA_DIR: profile,
      MOYE_WORKSPACE: docs,
    };
    const { request: file, stop: stopFile } = await launch(servers, fileEnv);
    const initial = { selected: 'moye-classic', motionEnabled: true, custom: [] };
    assert.deepEqual(await (await main()).json(), initial);
    assert.equal((await main('POST', example, { origin: 'https://other.invalid' })).status, 403);
    assert.equal((await main('POST', { ...example, id: 'moye-classic' })).status, 409);
    const results = await Promise.all([main('POST', example), file('POST', example)]);
    assert.deepEqual(results.map((res) => res.status).sort(), [200, 409]);
    assert.deepEqual((await (await main()).json()).custom, [example]);
    const patch = await Promise.all([
      file('PATCH', { selected: 'chiikawa-picnic' }),
      main('PATCH', { motionEnabled: false }),
    ]);
    assert.ok(patch.every((response) => response.ok));
    assert.equal((await file('PATCH', { selected: 'absent', motionEnabled: true })).status, 404);
    assert.equal(
      (await file('POST', { ...example, art: 'x'.repeat(maxSkinUploadBytes) })).status,
      413,
    );
    assert.equal((await main('DELETE', { id: 'chiikawa-picnic' })).status, 409);
    await stopFile();
    const { request: reopened } = await launch(servers, fileEnv);
    const library = await (await reopened()).json();
    assert.deepEqual(library, {
      selected: 'chiikawa-picnic',
      motionEnabled: false,
      custom: [example],
    });
    assert.equal((await reopened('PATCH', { selected: example.id })).status, 200);
    const removed = await (await reopened('DELETE', { id: example.id })).json();
    assert.deepEqual(removed, { ...initial, motionEnabled: false });
    assert.deepEqual(skinLibrary(profile, 'GET'), removed);
  } finally {
    await Promise.all(servers.map((stop) => stop()));
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
