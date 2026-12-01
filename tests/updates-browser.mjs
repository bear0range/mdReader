import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const temp = await fs.mkdtemp(path.join(tmpdir(), 'moye-update-browser-'));
const workspace = path.join(temp, 'workspace');
const releaseFile = path.join(temp, 'version.json');
const feedFile = path.join(temp, 'manifest.json');
const packageFile = path.join(temp, 'fixture.bin');
const documentFile = path.join(workspace, '测试稿.md');
const keys = generateKeyPairSync('ed25519');
const packageSize = 8 * 1024 * 1024;

async function publish(version) {
  // The manifest has a trusted test signature. The intentional digest mismatch stops
  // the real updater at verification, before it could attempt to run a native installer.
  const manifest = {
    version,
    url: pathToFileURL(packageFile).href,
    size: packageSize,
    sha256: '0'.repeat(64),
  };
  const payload = Buffer.from(JSON.stringify(manifest)).toString('base64');
  const signature = sign(null, Buffer.from(payload), keys.privateKey).toString('base64');
  await fs.writeFile(feedFile, JSON.stringify({ payload, signature }));
}

let browser, service;
try {
  await fs.mkdir(workspace);
  await fs.writeFile(documentFile, '# 初稿\n\n准备编辑。');
  await fs.writeFile(packageFile, Buffer.alloc(packageSize, 0x61));
  await publish('2.0.0');
  await fs.writeFile(
    releaseFile,
    JSON.stringify({
      version: '1.0.0',
      feed: 'github://bear0range/mdReader',
      offlineFeed: pathToFileURL(feedFile).href,
      publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }),
    }),
  );

  const executablePath = [
    process.env.MOYE_BROWSER,
    process.env.MOYE_CHROME,
    process.env.CHROME_PATH,
    path.join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((file) => file && existsSync(file));
  assert.ok(executablePath, 'Set MOYE_BROWSER to a local Chromium/Chrome/Edge executable');
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-background-networking'],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  service = spawn(process.execPath, ['server/main.mjs'], {
    env: {
      ...process.env,
      MOYE_DATA_DIR: path.join(temp, 'profile'),
      MOYE_INSTALL_ROOT: temp,
      MOYE_RELEASE_FILE: releaseFile,
      MOYE_WORKSPACE: workspace,
      MOYE_FILE_SESSION: '0',
      MOYE_PORT: '0',
      MOYE_GITHUB_TOKEN: '',
      GH_TOKEN: '',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const line = await Promise.race([
    once(service.stdout, 'data').then(([data]) => data),
    once(service, 'exit').then(([code]) => {
      throw new Error('Update test service stopped during startup: ' + code);
    }),
  ]);
  const { url } = JSON.parse(line);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.locator('.ProseMirror h1').waitFor();
  await button('切换源码模式').click();
  const source = page.locator('.moye-source');
  const draft = '# 浏览器验收\n\n正在写作。';
  await source.fill(draft);
  const notice = page.getByRole('complementary', { name: '应用更新通知' });
  await notice.getByText('发现新版本 2.0.0').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.ok(await source.evaluate((element) => document.activeElement === element));
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('继续输入。');
  const saved = draft + '继续输入。';
  await notice.getByRole('button', { name: '查看更新' }).click();
  await page.getByText('本机离线目录', { exact: true }).waitFor();
  const available = await (await fetch(url + '/api/updates')).json();
  assert.equal(available.state, 'available');
  assert.equal(available.activeChannel, 'file');
  assert.equal(available.authenticated, false);

  // The local transfer can finish between two Playwright polling ticks. Observe the
  // actual accessible progress bar from its first render, before clicking install.
  const progress = page.locator('.update-settings').evaluate((panel) => {
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const meter = panel.querySelector('progress[aria-label="安装包下载进度"]');
        if (!meter || !meter.max) return;
        clearTimeout(timer);
        observer.disconnect();
        resolve(meter.max);
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(new Error('Install never rendered download progress'));
      }, 10000);
      observer.observe(panel, { childList: true, attributes: true, subtree: true });
    });
  });
  const [total] = await Promise.all([progress, button('下载并安装 2.0.0').click()]);
  assert.equal(total, packageSize);
  await page.getByText('安装包完整性校验失败。', { exact: true }).waitFor();
  assert.equal((await (await fetch(url + '/api/updates')).json()).errorCode, 'integrity');

  await publish('1.0.0');
  await button('重新检查').click();
  await page.getByText('本机签名发布目录中没有更新。', { exact: false }).waitFor();
  await button('关闭对话框').click();
  assert.equal(await source.inputValue(), saved);
  await page.getByText('已保存到本地', { exact: true }).first().waitFor();
  assert.equal(await fs.readFile(documentFile, 'utf8'), saved);
  assert.deepEqual(pageErrors, []);
  console.log(
    'PASS background signed offline discovery, nonmodal notice, explicit download, progress, integrity failure, retry and saved browser edits',
  );
} finally {
  await browser?.close();
  if (service && service.exitCode === null && service.signalCode === null) {
    const stopped = once(service, 'exit');
    service.kill();
    await stopped;
  }
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
