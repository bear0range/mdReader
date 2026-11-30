import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const execute = promisify(execFile);
const setup = path.resolve(process.argv[2] || 'release/Moye-1.2.0-win-x64-Setup.exe');
const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'moye-open-')));
const root = path.join(temp, 'App with spaces'),
  base = path.join(temp, 'isolated-user-data');
const id = randomUUID().replaceAll('-', ''),
  registration = 'HKCU\\Software\\MoyeEditor.InstallTests\\' + id;
const original = path.join(temp, '日常工作区'),
  folder = path.join(temp, '外部 文件夹'),
  second = path.join(temp, '另一文件夹');
const env = {
  ...process.env,
  MOYE_INSTALL_TEST_ID: id,
  MOYE_DATA_DIR: base,
  MOYE_WORKSPACE: original,
};
const bin = (file, args) => execute(file, args, { env, windowsHide: true, timeout: 90000 });
const contexts = [],
  launchers = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function dataFor(directory) {
  const hash = createHash('sha256').update(directory.toUpperCase()).digest('hex').slice(0, 32);
  return path.join(base, 'file-sessions', hash);
}
async function startBrowser(data) {
  const profile = path.join(data, 'browser');
  await fs.mkdir(profile, { recursive: true });
  const choices = [
    path.join(
      process.env['ProgramFiles(x86)'] || '',
      'Microsoft',
      'Edge',
      'Application',
      'msedge.exe',
    ),
    path.join(process.env.ProgramFiles || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  let executable;
  for (const file of choices)
    if (
      await fs.access(file).then(
        () => true,
        () => false,
      )
    ) {
      executable = file;
      break;
    }
  assert.ok(executable, 'No system browser was found.');
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: executable,
    headless: false,
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-mode',
      '--disable-features=msEdgeFirstRunExperience',
    ],
  });
  contexts.push(context);
  return context;
}
function launch(exe, args, hidden = true) {
  const proc = spawn(exe, args, { env, windowsHide: hidden, stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  proc.stderr.on('data', (chunk) => {
    errors += chunk.toString();
  });
  const finished = once(proc, 'exit');
  const run = { proc, finished, errors: () => errors };
  launchers.push(run);
  return run;
}
async function active(context, file) {
  const limit = Date.now() + 30000;
  while (Date.now() < limit) {
    for (const page of context.pages()) {
      if (!page.url().startsWith('http://127.0.0.1:')) continue;
      const name = await page
        .locator('[role=tab][aria-selected=true]')
        .getAttribute('title', { timeout: 900 })
        .catch(() => null);
      if (name === file) return page;
    }
    await delay(100);
  }
  throw Error(
    'Tab ' +
      file +
      ' did not become active; pages: ' +
      context
        .pages()
        .map((p) => p.url())
        .join(', ') +
      '; launcher states: ' +
      launchers.map((r) => r.proc.exitCode + '/' + r.errors()).join(', '),
  );
}
async function expectExit(run) {
  const limit = Date.now() + 18000;
  while (run.proc.exitCode === null && Date.now() < limit) await delay(100);
  assert.equal(
    run.proc.exitCode,
    0,
    run.errors() || 'Launcher did not exit after a completed request.',
  );
}
try {
  await Promise.all([original, folder, second, base].map((p) => fs.mkdir(p)));
  const a = '第一份 & 工作.md',
    b = '第二份 (更新) #2.MD',
    c = '同名目录外.md',
    mainFile = '工作中.md';
  await Promise.all(
    [
      [original, mainFile, '# 编辑中的主窗'],
      [folder, a, '# 首份外部文档'],
      [folder, b, '# 第二份外部文档'],
      [second, c, '# 独立的目录'],
    ].map(([dir, file, text]) => fs.writeFile(path.join(dir, file), text)),
  );
  await bin(setup, ['--quiet', '--root', root]);
  const raw = await bin('reg.exe', [
    'query',
    registration + '\\Software\\Classes\\MoyeEditor.Markdown\\shell\\open\\command',
    '/ve',
  ]);
  const assoc = raw.stdout.match(/REG_SZ\s+"([^"]+)" --open "%1"/);
  assert.ok(assoc, 'Expected a registered command that quotes executable and document.');
  const exe = assoc[1];
  assert.equal(await fs.realpath(exe), await fs.realpath(path.join(root, 'Moye.exe')));
  const externalContext = await startBrowser(dataFor(folder));
  const cold = launch(exe, ['--open', path.join(folder, a)]);
  const externalPage = await active(externalContext, a);
  assert.match(await externalPage.locator('.ProseMirror').innerText(), /首份外部文档/);
  const mainContext = await startBrowser(base),
    main = launch(exe, []);
  const mainPage = await active(mainContext, mainFile);
  await mainPage.locator('.ProseMirror').click();
  await mainPage.keyboard.press('End');
  await mainPage.keyboard.insertText(' 保留中的写作内容');
  const warm = launch(exe, ['--open', path.join(folder, b)]);
  const reused = await active(externalContext, b);
  assert.equal(reused, externalPage);
  await expectExit(warm);
  assert.equal(await externalPage.locator('[role=tab]').count(), 2);
  assert.equal(cold.proc.exitCode, null);
  const repeat = launch(exe, ['--open', path.join(folder, a)]);
  assert.equal(await active(externalContext, a), externalPage);
  await expectExit(repeat);
  assert.equal(await externalPage.locator('[role=tab]').count(), 2);
  assert.equal(await active(mainContext, mainFile), mainPage);
  assert.match(await mainPage.locator('.ProseMirror').innerText(), /保留中的写作内容/);
  const otherContext = await startBrowser(dataFor(second)),
    other = launch(exe, ['--open', path.join(second, c)]);
  const otherPage = await active(otherContext, c);
  assert.notEqual(new URL(otherPage.url()).origin, new URL(externalPage.url()).origin);
  assert.notEqual(new URL(mainPage.url()).origin, new URL(externalPage.url()).origin);
  assert.deepEqual(
    (await fs.readdir(path.join(dataFor(folder), 'open-requests'))).filter((n) =>
      n.endsWith('.json'),
    ),
    [],
  );
  const settings = JSON.parse(
    await fs.readFile(path.join(base, 'storage', 'workspace.json'), 'utf8'),
  );
  assert.deepEqual(settings.recentRoots, [original]);
  for (const [page, run] of [
    [otherPage, other],
    [externalPage, cold],
    [mainPage, main],
  ]) {
    await page.close();
    await expectExit(run);
  }
  assert.match(await fs.readFile(path.join(original, mainFile), 'utf8'), /保留中的写作内容/);
  await bin(path.join(root, 'Reinstall.exe'), ['--quiet']);
  const pointer = path.join(root, 'current.txt'),
    snapshot = await fs.readFile(pointer, 'utf8');
  const versions = snapshot.trim().split(/\r?\n/);
  assert.equal(versions.length, 2);
  const serverModule = path.join(root, 'versions', versions[0], 'server.mjs');
  // Change only the temporary installation to simulate a startup failure scoped to an Explorer document.
  const bundle = await fs.readFile(serverModule, 'utf8');
  await fs.writeFile(
    serverModule,
    "if(process.env.MOYE_FILE_SESSION==='1')throw Error('QA file session failure');\n" + bundle,
  );
  const failed = launch(exe, ['--open', path.join(folder, a)], false);
  await bin('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    'tests/install-options-ui.ps1',
    '-TargetProcess',
    String(failed.proc.pid),
    '-DismissError',
  ]);
  assert.equal((await failed.finished)[0], 1);
  assert.equal(await fs.readFile(pointer, 'utf8'), snapshot);
  await assert.rejects(fs.access(path.join(root, 'rejected-version.txt')), { code: 'ENOENT' });
  console.log('PASS file-session startup error reported without rolling back the installation.');
  console.log(
    'PASS registered command cold open, quoted Unicode path, warm second tab, repeated-file activation, independent folder window, main editor text and workspace retained, window/service exit.',
  );
} finally {
  await Promise.allSettled(contexts.map((ctx) => ctx.close()));
  for (const run of launchers)
    if (run.proc.exitCode === null) {
      // Stop only the tracked temporary launcher and its own child processes if a regression left them running.
      await execute('taskkill.exe', ['/pid', String(run.proc.pid), '/t', '/f'], {
        windowsHide: true,
      }).catch(() => {});
    }
  await bin('reg.exe', ['delete', registration, '/f']).catch(() => {});
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 });
  await fs.rm(path.join(os.tmpdir(), 'moye-shell-' + id), {
    recursive: true,
    force: true,
    maxRetries: 6,
    retryDelay: 300,
  });
}
