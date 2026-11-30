import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const exec = promisify(execFile);
const [previous, next] = process.argv.slice(2);
if (!next) throw new Error('Usage: node tests/desktop-reopen-upgrade.mjs OLD_SETUP NEW_SETUP');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-reopen-'));
const root = path.join(temp, 'app');
const data = path.join(temp, 'test-data');
const env = { ...process.env, MOYE_DATA_DIR: data, MOYE_INSTALL_TEST_ID: randomUUID().replaceAll('-', '') };
try {
  await fs.mkdir(data);
  await exec(path.resolve(previous), ['--root', root, '--quiet', '--no-shortcut'], {env, windowsHide: true});
  const active = (await fs.readFile(path.join(root, 'current.txt'), 'utf8')).trim();
  const metadata = path.join(root, 'versions', active, 'version.json');
  const {version} = JSON.parse(await fs.readFile(metadata, 'utf8'));
  // The test explicitly upgrades while its first window is running.
  await fs.writeFile(metadata, JSON.stringify({version}));
  const result = await exec('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/updates-window.ps1',
    '-InstallRoot', root, '-DataDir', data, '-UpgradeSetup', path.resolve(next),
  ], {env, windowsHide: true, timeout: 100000});
  console.log(result.stdout.trim());
} finally {
  await fs.rm(temp, {recursive: true, force: true, maxRetries: 6, retryDelay: 300});
}
