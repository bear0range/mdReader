import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { testSkinDetails } from './skin-details-browser.mjs';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-skins-'));
const root = path.join(temp, '山海手记');
const evidence = path.resolve('test-results/skins');
const text =
  '# 雨后的书店\n\n## 写在扉页\n\n雨停的时候，门口的风铃响了。我把刚读完的一页折好，又把它慢慢展开。\n\n> 留一段安静的时间，给纸上的世界。';
const source = path.join(root, '雨后的书店.md');
let browser, service;
try {
  await fs.mkdir(root);
  await fs.mkdir(evidence, { recursive: true });
  await fs.writeFile(source, text);
  service = spawn(process.execPath, ['server/main.mjs'], {
    env: {
      ...process.env,
      MOYE_DATA_DIR: path.join(temp, 'data'),
      MOYE_WORKSPACE: root,
      MOYE_PORT: '0',
      MOYE_FILE_SESSION: '0',
      MOYE_RELEASE_FILE: '',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const { url } = await Promise.race([
    once(service.stdout, 'data').then(([data]) => JSON.parse(data)),
    once(service, 'exit').then(([code]) => {
      throw Error('Service exited: ' + code);
    }),
  ]);
  const executablePath = [
    process.env.MOYE_BROWSER,
    process.env.MOYE_CHROME,
    process.env.CHROME_PATH,
    path.join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((file) => file && existsSync(file));
  assert.ok(executablePath, 'A local Chromium browser is required');
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
    colorScheme: 'light',
  });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const status = async () => (await fetch(url + '/api/skins')).json();
  const selected = (id) =>
    page.waitForFunction((v) => document.documentElement.dataset.skin === v, id);
  const openGallery = async () => {
    await button('设置').click();
    await button('打开皮肤库').click();
    await page.locator('.skin-gallery-root').waitFor();
  };
  await page.goto(url);
  await page.locator('.ProseMirror h1').waitFor();
  await openGallery();
  const tiles = page.locator('button[data-skin-id]');
  await tiles.first().waitFor();
  await testSkinDetails(page);
  const ids = await tiles.evaluateAll((items) => items.map((el) => el.dataset.skinId));
  assert.equal(ids.length, 20);
  assert.equal(new Set(ids).size, 20);
  const artURLs = new Set();
  const actualPalettes = new Set();
  for (const id of ids) {
    const tile = page.locator('button[data-skin-id="' + id + '"]');
    await tile.click();
    await selected(id);
    assert.equal((await status()).selected, id);
    actualPalettes.add(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      ),
    );
    const src = await tile.locator('img').getAttribute('src');
    const { width, height } = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    }, src);
    assert.ok(width >= 140 && height >= 90, id + ' cover');
    artURLs.add(src);
  }
  assert.equal(artURLs.size, 20);
  assert.ok(actualPalettes.size >= 15, 'distinct applied palettes');
  for (const label of ['经典', '二次元', '游戏', '风景']) {
    await button(label).click();
    assert.equal(await tiles.count(), 5);
  }
  await button('游戏').click();
  await tiles.first().click();
  const chosen = (await status()).selected;
  for (const [width, height] of [
    [1440, 920],
    [800, 850],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: path.join(evidence, 'gallery-' + width + '.png') });
    const dimensions = await page.getByRole('dialog').evaluate((el) => ({
      width: el.clientWidth,
      scroll: el.scrollWidth,
      right: el.getBoundingClientRect().right,
      screen: innerWidth,
    }));
    assert.ok(
      dimensions.scroll <= dimensions.width + 1 && dimensions.right <= dimensions.screen + 1,
      JSON.stringify(dimensions),
    );
  }
  await page.setViewportSize({ width: 1440, height: 920 });
  const toggle = page.getByRole('switch', { name: '皮肤动效' });
  await toggle.click();
  await page.waitForFunction(async () => !(await (await fetch('/api/skins')).json()).motionEnabled);
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出皮肤').click()]);
  const saved = path.join(temp, download.suggestedFilename());
  await download.saveAs(saved);
  const pack = JSON.parse(await fs.readFile(saved, 'utf8'));
  assert.equal(pack.id, 'copy-' + chosen);
  assert.match(pack.art, /^data:image\/(?:png|jpeg|webp);base64,/);
  const importer = page.getByLabel('选择皮肤包');
  await importer.setInputFiles(saved);
  await selected(pack.id);
  assert.equal((await status()).custom.length, 1);
  await importer.setInputFiles({
    name: 'invalid.moye-skin.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"schemaVersion":99}'),
  });
  await page.getByRole('alert').first().waitFor();
  assert.equal((await status()).selected, pack.id);
  await page.reload();
  await selected(pack.id);
  assert.equal((await status()).motionEnabled, false);
  await button('设置').click();
  await button('深色').click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  const darkInk = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--ink').trim().toUpperCase(),
  );
  assert.equal(darkInk, pack.colors.dark.ink.toUpperCase());
  await button('关闭对话框').click();
  await page.screenshot({ path: path.join(evidence, 'workspace-dark.png') });
  await openGallery();
  await button('删除皮肤').click();
  // A confirmation can be inline or part of the delete control.
  const confirm = page.getByRole('button', { name: '确认删除', exact: true });
  if (await confirm.isVisible()) await confirm.click();
  await selected('moye-classic');
  assert.equal((await status()).custom.length, 0);
  assert.equal(await fs.readFile(source, 'utf8'), text);
  assert.deepEqual(errors, []);
  console.log(
    'PASS all 20 installed skins, four filters, 20 unique decoded covers, responsive gallery, motion preference, portable art export/import, invalid input, reload, dark palette, deletion and unchanged manuscript.',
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
