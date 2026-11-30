import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const setup = path.resolve(process.argv[2] || 'release/Moye-1.2.0-win-x64-Setup.exe');
const legacy = path.resolve(process.argv[3] || 'release/Moye-1.0.1-win-x64-Setup.exe');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-setup-'));
const id = randomUUID().replaceAll('-', '');
const data = path.join(temp, 'writing-data');
const env = { ...process.env, MOYE_INSTALL_TEST_ID: id, MOYE_DATA_DIR: data };
const bin = (file, args) => execute(file, args, { env, windowsHide: true, timeout: 120000 });
const exists = async (p) =>
  fs.access(p).then(
    () => true,
    () => false,
  );
const reg = 'HKCU\\Software\\MoyeEditor.InstallTests\\' + id;
const registration = reg + '\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MoyeEditor';
const protocol = reg + '\\Software\\Classes\\moye-mdreader\\shell\\open\\command';
const fileCommand = reg + '\\Software\\Classes\\MoyeEditor.Markdown\\shell\\open\\command';
const candidates = reg + '\\Software\\Classes\\.md\\OpenWithProgids';
const capabilities = reg + '\\Software\\MoyeEditor\\Capabilities\\FileAssociations';
const registeredApps = reg + '\\Software\\RegisteredApplications';
const userChoice =
  reg + '\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.md\\UserChoice';
const shell = path.join(os.tmpdir(), 'moye-shell-' + id);
const start = path.join(shell, 'Programs', '墨页.lnk'),
  desktop = path.join(shell, 'Desktop', '墨页.lnk');
const query = async (p, value) =>
  (await bin('reg.exe', ['query', p, ...(value ? ['/v', value] : ['/ve'])])).stdout;
const active = async (root) =>
  (await fs.readFile(path.join(root, 'current.txt'), 'utf8')).trim().split(/\r?\n/)[0];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function vanish(file) {
  for (let n = 0; n < 50 && (await exists(file)); n++) await delay(100);
  assert.equal(await exists(file), false, file);
}
let ui, service;
try {
  await fs.mkdir(data);
  const sentinel = path.join(data, '日记.md');
  await fs.writeFile(sentinel, '需要保留的原文');
  const root = path.join(temp, 'Custom location');
  await fs.mkdir(root);
  const extra = path.join(root, '私人备忘.md');
  await fs.writeFile(extra, 'user file');
  await bin('reg.exe', ['add', userChoice, '/v', 'ProgId', '/d', 'Existing.Editor', '/f']);
  await bin('reg.exe', ['add', candidates, '/v', 'Existing.Editor', '/t', 'REG_SZ', '/f']);
  ui = spawn(setup, [], { env, windowsHide: false, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  ui.stderr.on('data', (chunk) => {
    diagnostic += chunk.toString();
  });
  const exited = once(ui, 'exit');
  await bin('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    'tests/install-options-ui.ps1',
    '-TargetProcess',
    String(ui.pid),
    '-Folder',
    root,
    '-ExpectDefault',
  ]);
  assert.equal((await exited)[0], 0, diagnostic);
  ui = undefined;
  const repair = path.join(root, 'Reinstall.exe'),
    uninstall = path.join(root, 'Uninstall.exe');
  assert.ok(await exists(repair));
  assert.ok(await exists(uninstall));
  assert.ok(await exists(start));
  assert.ok(await exists(desktop));
  const registered = (await query(registration, 'UninstallString')).match(/REG_SZ\s+"([^"]+)"\s*$/);
  assert.ok(registered);
  assert.equal(await fs.realpath(registered[1]), await fs.realpath(uninstall));
  assert.match(await query(registration, 'QuietUninstallString'), /Uninstall\.exe" --quiet/);
  assert.match(await query(registration, 'ModifyPath'), /Reinstall\.exe/);
  assert.match(await query(protocol), /Moye\.exe/);
  assert.match(await query(fileCommand), /Moye\.exe" --open "%1"/);
  assert.match(await query(candidates, 'MoyeEditor.Markdown'), /REG_NONE/i);
  assert.match(await query(capabilities, '.md'), /MoyeEditor.Markdown/);
  assert.match(await query(registeredApps, 'MoyeEditor'), /Software\\MoyeEditor\\Capabilities/);
  assert.match(await query(userChoice, 'ProgId'), /Existing.Editor/);
  const handoff = path.join(shell, 'default-settings-request.txt');
  assert.match(
    await fs.readFile(handoff, 'utf8'),
    /^ms-settings:defaultapps(?:\?registeredAppUser=MoyeEditor)?$/,
  );
  await fs.unlink(handoff);
  ui = spawn(setup, [], { env, windowsHide: false, stdio: 'ignore' });
  const reinstalled = once(ui, 'exit');
  await bin('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    'tests/install-options-ui.ps1',
    '-TargetProcess',
    String(ui.pid),
    '-Folder',
    root,
    '-KeepDesktopChoice',
  ]);
  assert.equal((await reinstalled)[0], 0);
  ui = undefined;
  assert.equal(await exists(handoff), false);
  console.log(
    'PASS .md candidate and quoted command, first interactive Settings handoff, no repeated prompt or UserChoice changes.',
  );
  console.log(
    'PASS actual WinForms location + desktop choice, Start menu, registered uninstall, repair and protocol.',
  );
  let first = await active(root);
  const version = path.join(root, 'versions', first);
  await fs.writeFile(path.join(version, 'extra-user.md'), 'discard nothing');
  await fs.writeFile(path.join(version, 'dist', 'index.html'), 'user changed a package file');
  await bin(repair, ['--quiet']);
  assert.notEqual(await active(root), first);
  let app = path.join(root, 'versions', await active(root));
  assert.match(await fs.readFile(path.join(app, 'dist', 'index.html'), 'utf8'), /<html/i);
  const versionFile = path.join(app, 'version.json');
  const meta = JSON.parse(await fs.readFile(versionFile, 'utf8'));
  await fs.writeFile(versionFile, JSON.stringify({ ...meta, version: '0.0.1' }));
  await bin(setup, ['--quiet', '--root', root, '--no-shortcut', '--update', meta.version]);
  assert.ok(await exists(desktop));
  assert.match(await query(registration, 'DisplayVersion'), new RegExp(meta.version));
  await bin(repair, ['--quiet', '--no-desktop-shortcut']);
  assert.equal(await exists(desktop), false);
  assert.ok(await exists(start));
  console.log(
    'PASS offline reinstall, recovered packaged page, update retained desktop choice, repair removed only desktop link.',
  );
  const oldPointer = await fs.readFile(path.join(root, 'current.txt'), 'utf8');
  const oldState = await fs.readFile(path.join(root, '.moye-install.json'), 'utf8');
  const oldProgram = await fs.readFile(path.join(root, 'Moye.exe'));
  const foreignLink =
    '$w=New-Object -ComObject WScript.Shell;$l=$w.CreateShortcut($env:MOYE_FOREIGN_LINK);$l.TargetPath=$env:ComSpec;$l.Save()';
  await execute(
    'powershell.exe',
    ['-NoProfile', '-EncodedCommand', Buffer.from(foreignLink, 'utf16le').toString('base64')],
    { env: { ...env, MOYE_FOREIGN_LINK: desktop } },
  );
  const foreignBytes = await fs.readFile(desktop);
  await assert.rejects(bin(repair, ['--quiet', '--desktop-shortcut']));
  assert.equal(await fs.readFile(path.join(root, 'current.txt'), 'utf8'), oldPointer);
  assert.equal(await fs.readFile(path.join(root, '.moye-install.json'), 'utf8'), oldState);
  assert.deepEqual(await fs.readFile(path.join(root, 'Moye.exe')), oldProgram);
  assert.deepEqual(await fs.readFile(desktop), foreignBytes);
  console.log(
    'PASS failed repair restored launcher and active-version pointer; foreign shortcut preserved.',
  );
  app = path.join(root, 'versions', await active(root));
  service = spawn(path.join(app, 'node.exe'), ['server.mjs'], {
    cwd: app,
    env: { ...env, MOYE_PORT: '0' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  await once(service.stdout, 'data');
  await assert.rejects(bin(uninstall, ['--quiet']));
  assert.ok(await exists(path.join(root, 'current.txt')));
  const ended = once(service, 'exit');
  service.kill();
  await ended;
  service = undefined;
  ui = spawn(registered[1], [], { env, windowsHide: false, stdio: 'ignore' });
  const uninstalled = once(ui, 'exit');
  await bin('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    'tests/install-options-ui.ps1',
    '-TargetProcess',
    String(ui.pid),
    '-Uninstall',
  ]);
  assert.equal((await uninstalled)[0], 0);
  ui = undefined;
  await vanish(uninstall);
  assert.equal(await exists(repair), false);
  assert.equal(await exists(start), false);
  assert.deepEqual(await fs.readFile(desktop), foreignBytes);
  await fs.unlink(desktop);
  await assert.rejects(query(registration, 'UninstallString'));
  await assert.rejects(query(protocol));
  await assert.rejects(query(fileCommand));
  await assert.rejects(query(candidates, 'MoyeEditor.Markdown'));
  await assert.rejects(query(capabilities, '.md'));
  await assert.rejects(query(registeredApps, 'MoyeEditor'));
  assert.match(await query(candidates, 'Existing.Editor'), /Existing.Editor/);
  assert.match(await query(userChoice, 'ProgId'), /Existing.Editor/);
  assert.equal(await fs.readFile(extra, 'utf8'), 'user file');
  assert.equal(await fs.readFile(sentinel, 'utf8'), '需要保留的原文');
  assert.equal(await fs.readFile(path.join(version, 'extra-user.md'), 'utf8'), 'discard nothing');
  assert.equal(
    await fs.readFile(path.join(version, 'dist', 'index.html'), 'utf8'),
    'user changed a package file',
  );
  console.log(
    'PASS live service blocked uninstall, closed uninstall removed only owned files and registrations.',
  );

  const old = path.join(temp, 'Legacy'),
    next = path.join(temp, 'Moved');
  await bin(legacy, ['--quiet', '--root', old, '--no-shortcut']);
  await bin('reg.exe', [
    'add',
    protocol,
    '/ve',
    '/d',
    '"' + path.join(old, 'Moye.exe') + '"',
    '/f',
  ]);
  await fs.writeFile(path.join(old, 'notes.md'), 'legacy user');
  await bin(setup, ['--quiet', '--root', next, '--desktop-shortcut']);
  assert.ok(await exists(path.join(old, 'Uninstall.exe')));
  await bin(path.join(old, 'Uninstall.exe'), ['--quiet']);
  await vanish(path.join(old, 'Uninstall.exe'));
  assert.equal(await fs.readFile(path.join(old, 'notes.md'), 'utf8'), 'legacy user');
  assert.match(await query(registration, 'InstallLocation'), /Moved/);
  assert.match(await query(protocol), /Moved/);
  assert.ok(await exists(desktop));
  const oldLeft = await fs.readdir(old);
  assert.deepEqual(oldLeft, ['notes.md']);
  await bin(path.join(next, 'Uninstall.exe'), ['--quiet']);
  await vanish(path.join(next, 'Uninstall.exe'));
  assert.equal(await exists(next), false);
  console.log(
    'PASS migrated 1.0.1 to a new location, removed legacy program, retained new registration and user files.',
  );

  const stay = path.join(temp, 'Same location');
  await bin(legacy, ['--quiet', '--root', stay, '--no-shortcut']);
  await bin('reg.exe', [
    'add',
    protocol,
    '/ve',
    '/d',
    '"' + path.join(stay, 'Moye.exe') + '"',
    '/f',
  ]);
  await bin(setup, ['--quiet']);
  assert.ok(await exists(path.join(stay, 'Reinstall.exe')));
  assert.match(await query(registration, 'InstallLocation'), /Same location/);
  await bin(path.join(stay, 'Uninstall.exe'), ['--quiet']);
  await vanish(path.join(stay, 'Uninstall.exe'));
  assert.equal(await exists(stay), false);
  console.log('PASS recognized 1.0.1 automatically and upgraded in place.');

  const declineRoot = path.join(temp, 'Declined default');
  ui = spawn(setup, [], { env, windowsHide: false, stdio: 'ignore' });
  const declined = once(ui, 'exit');
  await bin('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    'tests/install-options-ui.ps1',
    '-TargetProcess',
    String(ui.pid),
    '-Folder',
    declineRoot,
    '-ExpectDefault',
    '-DeclineDefault',
  ]);
  assert.equal((await declined)[0], 0);
  ui = undefined;
  assert.equal(await exists(handoff), false);
  assert.match(await query(userChoice, 'ProgId'), /Existing.Editor/);
  assert.match(await query(fileCommand), /Moye\.exe" --open "%1"/);
  await bin(path.join(declineRoot, 'Uninstall.exe'), ['--quiet']);
  await vanish(path.join(declineRoot, 'Uninstall.exe'));
  console.log(
    'PASS declining the prompt preserved the existing default and kept Open With available.',
  );

  const conflict = path.join(temp, 'Occupied');
  await fs.mkdir(conflict);
  await fs.writeFile(path.join(conflict, 'Moye.exe'), 'belongs to user');
  await assert.rejects(bin(setup, ['--quiet', '--root', conflict, '--no-shortcut']));
  assert.equal(await fs.readFile(path.join(conflict, 'Moye.exe'), 'utf8'), 'belongs to user');
  assert.deepEqual(await fs.readdir(conflict), ['Moye.exe']);
  console.log('PASS refused colliding filenames in a mixed-use folder.');
} finally {
  if (ui?.exitCode === null) ui.kill();
  if (service?.exitCode === null) service.kill();
  await bin('reg.exe', ['delete', reg, '/f']).catch(() => {});
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  await fs.rm(shell, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
