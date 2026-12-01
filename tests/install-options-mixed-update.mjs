import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const target = path.resolve(process.argv[2] || 'release/Moye-1.3.0-win-x64-Setup.exe');
const expected = path.basename(target).match(/^Moye-(\d+\.\d+\.\d+)-win-x64-Setup\.exe$/)?.[1];
assert.ok(expected, 'Pass the target Windows installer.');
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moye-update-')));
const id = randomUUID().replaceAll('-', '');
const shell = path.join(os.tmpdir(), 'moye-shell-' + id);
const reg = 'HKCU\\Software\\MoyeEditor.InstallTests\\' + id;
const scheme = reg + '\\Software\\Classes\\moye-mdreader\\shell\\open\\command';
const desktop = path.join(shell, 'Desktop', '墨页.lnk');
const menu = path.join(shell, 'Programs', '墨页.lnk');
const data = path.join(temp, 'user-data');
const workspace = path.join(temp, 'manuscripts');
const active = path.join(temp, 'current install');
const old = path.join(temp, 'legacy install');
const foreign = path.join(temp, 'other vendor', 'Moye.exe');
const entry = (dir) => path.join(dir, 'Moye.exe');
const env = {
  ...process.env,
  MOYE_INSTALL_TEST_ID: id,
  MOYE_DATA_DIR: data,
  MOYE_WORKSPACE: workspace,
  MOYE_PORT: '0',
};
const run = (file, args, extra = {}) =>
  exec(file, args, { env: { ...env, ...extra }, windowsHide: true, timeout: 180000 });
async function shortcut(file, newTarget = '') {
  const script =
    '$sh=New-Object -ComObject WScript.Shell;$ln=$sh.CreateShortcut($env:MOYE_TEST_LINK);if($env:MOYE_TEST_TARGET){$ln.TargetPath=$env:MOYE_TEST_TARGET;$ln.WorkingDirectory=[IO.Path]::GetDirectoryName($env:MOYE_TEST_TARGET);$ln.Save()};Write-Output $ln.TargetPath';
  const result = await run(
    'powershell.exe',
    ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { MOYE_TEST_LINK: file, MOYE_TEST_TARGET: newTarget },
  );
  return result.stdout.trim();
}
const setScheme = (exe) => run('reg.exe', ['add', scheme, '/ve', '/d', '"' + exe + '"', '/f']);
const pointer = () => fs.readFile(path.join(active, 'current.txt'), 'utf8');
let service;
try {
  await fs.mkdir(workspace);
  await run(path.resolve('release/Moye-1.0.1-win-x64-Setup.exe'), [
    '--root',
    old,
    '--quiet',
    '--no-shortcut',
  ]);
  await run(path.resolve('release/Moye-1.1.0-win-x64-Setup.exe'), [
    '--root',
    active,
    '--quiet',
    '--desktop-shortcut',
  ]);
  const before = await pointer();
  const app = path.join(active, 'versions', before.trim().split(/\r?\n/)[0]);
  const versionFile = path.join(app, 'version.json');
  const embedded = JSON.parse(await fs.readFile(versionFile, 'utf8'));
  assert.equal(embedded.version, '1.1.0');
  if (process.argv.includes('--published')) {
    const signed = JSON.parse(await fs.readFile(fileURLToPath(embedded.feed), 'utf8'));
    assert.ok(
      verify(
        null,
        Buffer.from(signed.payload),
        embedded.publicKey,
        Buffer.from(signed.signature, 'base64'),
      ),
    );
    const manifest = JSON.parse(Buffer.from(signed.payload, 'base64').toString());
    assert.equal(manifest.version, expected);
    assert.equal(await fs.realpath(fileURLToPath(manifest.url)), await fs.realpath(target));
    console.log('PASS original 1.1.0 embedded public key and published local feed.');
  } else {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const keyfile = path.join(temp, 'qa-key.pem'),
      feed = path.join(temp, 'channel #1.json');
    await fs.writeFile(keyfile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    await run(process.execPath, [
      'scripts/release-manifest.mjs',
      expected,
      target,
      pathToFileURL(target).href,
      keyfile,
      feed,
    ]);
    await fs.unlink(keyfile);
    await fs.writeFile(
      versionFile,
      JSON.stringify({
        ...embedded,
        feed: pathToFileURL(feed).href,
        publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
      }),
    );
  }
  await fs.mkdir(path.dirname(foreign));
  // An executable name, an authentic launcher and even a plausible version pointer are insufficient.
  // The matched package must also contain the previously shipped application itself.
  const oldPointer = await fs.readFile(path.join(old, 'current.txt'), 'utf8');
  const oldId = oldPointer.trim().split(/\r?\n/)[0];
  const impostor = path.join(path.dirname(foreign), 'versions', oldId);
  await fs.mkdir(impostor, { recursive: true });
  await fs.writeFile(path.join(path.dirname(foreign), 'current.txt'), oldPointer);
  await fs.copyFile(entry(old), foreign);
  await fs.copyFile(entry(old), path.join(impostor, 'Moye.exe'));
  await fs.copyFile(
    path.join(old, 'versions', oldId, 'version.json'),
    path.join(impostor, 'version.json'),
  );
  await fs.writeFile(path.join(impostor, 'server.mjs'), '// Different program');
  await setScheme(foreign);
  await shortcut(menu, entry(old));
  assert.equal(await shortcut(desktop), entry(active));
  service = spawn(path.join(app, 'node.exe'), ['server.mjs'], {
    cwd: app,
    env: { ...env, MOYE_INSTALL_ROOT: active, MOYE_RELEASE_FILE: versionFile },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const reader = createInterface({ input: service.stdout });
  const [line] = await Promise.race([
    once(reader, 'line'),
    once(service, 'exit').then(() => {
      throw new Error('Installed 1.1.0 exited before opening its local service.');
    }),
  ]);
  const { url } = JSON.parse(line);
  const initial = await (await fetch(url + '/api/updates')).json();
  assert.equal(initial.version, '1.1.0');
  const draft = { type: 'file', path: '正在编辑.md', content: '# 升级时正在编写的文稿' };
  const workspaceView = await (await fetch(url + '/api/workspace')).json();
  assert.equal(workspaceView.root, workspace);
  const created = await fetch(url + '/api/entry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  });
  assert.equal(created.status, 201);
  const check = async () => {
    const response = await fetch(url + '/api/updates/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const blockedScheme = await check();
  assert.equal(blockedScheme.state, 'error');
  assert.match(blockedScheme.message, /启动协议/);
  assert.equal(await pointer(), before);
  assert.ok((await run('reg.exe', ['query', scheme, '/ve'])).stdout.includes(foreign));
  await setScheme(entry(old));
  await shortcut(menu, foreign);
  const blockedMenu = await check();
  assert.equal(blockedMenu.state, 'error');
  assert.match(blockedMenu.message, /快捷方式/);
  assert.equal(await shortcut(menu), foreign);
  assert.equal(await pointer(), before);
  console.log(
    'PASS unrecognized protocol and shortcut each reject the update, retain ownership and restore active version.',
  );
  await shortcut(menu, entry(old));
  const result = await check();
  assert.equal(result.state, 'ready', result.message);
  const now = (await pointer()).trim().split(/\r?\n/)[0];
  const version = JSON.parse(
    await fs.readFile(path.join(active, 'versions', now, 'version.json'), 'utf8'),
  ).version;
  assert.equal(version, expected);
  assert.ok((await run('reg.exe', ['query', scheme, '/ve'])).stdout.includes(entry(active)));
  assert.equal(await shortcut(menu), entry(active));
  assert.equal(await shortcut(desktop), entry(active));
  assert.equal((await fs.stat(entry(old))).isFile(), true);
  const retained = await (
    await fetch(url + '/api/file?' + new URLSearchParams({ path: draft.path }))
  ).json();
  assert.equal(retained.content, draft.content);
  assert.equal(await fs.readFile(path.join(workspace, draft.path), 'utf8'), draft.content);
  console.log(
    'PASS real 1.1.0 updater installed ' +
      version +
      ' with detached 1.0.1 entries, fixed protocol and shortcuts, and preserved both roots and the open manuscript.',
  );
} finally {
  if (service && service.exitCode === null) {
    const closed = once(service, 'exit');
    service.kill();
    await closed;
  }
  await run('reg.exe', ['delete', reg, '/f']).catch(() => {});
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
  await fs.rm(shell, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
}
