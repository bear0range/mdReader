import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { builtInSkins } from '../src/skins/catalog.ts';

// Only explicit regeneration updates the shipped gallery previews. All captures
// use this synthetic field notebook, never the user's workspace or preferences.
const refreshPreviews = process.argv.includes('--refresh-previews');
const evidence = path.resolve('test-results/scenes');
const previews = path.resolve('public/skins/previews');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-scenes-'));
const root = path.join(temp, '山行笔记');
const manuscript = [
  '# 山径观察手记',
  '清晨七点，渡口的雾还没有散。沿着溪流往上走，脚步声渐渐被松针吸收。翻开手记，先记下今天看见的三种光。',
  '> 在山里认路，有时靠的是声音。溪水在左侧，风从林梢落下来。',
  '## 沿溪入山',
  '石桥过后，山路分成两支。我们选择靠水的一侧，每隔一段便停下，记录树冠和水面的变化。',
  '| 地点 | 所见 | 记录方式 |\n| --- | --- | --- |\n| 渡口 | 薄雾贴近水面 | 铅笔速写 |\n| 松林 | 林隙里的斜光 | 明暗对照 |',
  '## 随身物品',
  '- 素描本与铅笔\n- 指北针\n- 折叠地图',
  '## 断面记录',
  '```text\n07:10  渡口  182 m\n09:35  林线  406 m\n```',
  '![河谷](河谷.jpg)',
  '## 观测日志',
  ...Array.from(
    { length: 300 },
    (_, i) => '第 ' + (i + 1) + ' 站。山溪在石滩分成两股，北岸的松林渐渐变密。',
  ),
].join('\n\n');
let browser, service;
try {
  await fs.mkdir(root);
  await fs.mkdir(evidence, { recursive: true });
  if (refreshPreviews) await fs.mkdir(previews, { recursive: true });
  await fs.mkdir(path.join(root, '图录'));
  await fs.writeFile(path.join(root, '山径观察手记.md'), manuscript);
  await fs.writeFile(path.join(root, '图录', '溪谷地貌.md'), '# 溪谷地貌');
  await fs.copyFile('public/skins/art/misty-li-river.jpg', path.join(root, '河谷.jpg'));
  service = spawn(process.execPath, ['server/main.mjs'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      MOYE_PORT: '0',
      MOYE_WORKSPACE: root,
      MOYE_DATA_DIR: path.join(temp, 'data'),
      MOYE_FILE_SESSION: '0',
    },
  });
  const [data] = await once(service.stdout, 'data');
  const { url } = JSON.parse(data);
  const executablePath = [
    process.env.MOYE_BROWSER,
    process.env.ProgramFiles + '/Google/Chrome/Application/chrome.exe',
    process.env['ProgramFiles(x86)'] + '/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((p) => p && existsSync(p));
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
  });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  await page.getByRole('button', { name: '山径观察手记.md', exact: true }).click();
  await page.locator('.moye-editor h1').filter({ hasText: '山径观察手记' }).waitFor();
  const button = (name) => page.getByRole('button', { name, exact: true });
  async function assertRadii(skin, selectors, allowed = ['5px', '8px', '12px']) {
    const radii = await page.evaluate(
      (selectors) =>
        selectors.map((selector) => {
          const element = document.querySelector(selector);
          return [selector, element && getComputedStyle(element).borderRadius];
        }),
      selectors,
    );
    for (const [selector, radius] of radii) {
      assert.ok(allowed.includes(radius), skin + ' ' + selector + ' radius: ' + radius);
    }
  }
  async function select(id, checkGallery = false) {
    await button('浏览视觉皮肤').click();
    await page.locator('[data-skin-id="' + id + '"]').click();
    await page.waitForFunction((id) => document.documentElement.dataset.scene === id, id);
    if (checkGallery) {
      await assertRadii(id, [
        '.modal',
        '.skin-jacket',
        '.skin-tile',
        '.skin-tile .skin-cover',
        '.skin-sample-pages',
        '.skin-demo-tools button',
      ]);
      await assertRadii(
        id,
        ['.skin-jacket > .skin-cover', '.skin-demo-tools', '.skin-demo-sheet'],
        ['0px'],
      );
      for (const selector of ['.skin-jacket', '.skin-sample-pages']) {
        const overflow = await page
          .locator(selector)
          .evaluate((el) => getComputedStyle(el).overflow);
        assert.match(overflow, /^(clip|hidden)$/, id + ' ' + selector + ' clips child fills');
      }
    }
    await button('关闭对话框').click();
    await page.waitForFunction(
      () =>
        !document
          .getAnimations()
          .some((a) => a.effect?.pseudoElement?.startsWith('::view-transition')),
    );
  }
  const rows = [];
  const glyphs = new Set();
  const caret = page.locator('.scene-caret:not([hidden])');
  async function placeCaret() {
    await page.locator('.moye-editor h1').evaluate((heading) => {
      heading.closest('[contenteditable]').focus();
      const text = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT).nextNode();
      window.getSelection().collapse(text, 3);
    });
    await page.waitForFunction(() => {
      const marker = document.querySelector('.scene-caret:not([hidden])');
      const rect = getSelection().getRangeAt(0).getBoundingClientRect();
      return marker && Math.abs(marker.getBoundingClientRect().left - rect.left) < 2;
    });
  }
  const reveals = await page.evaluateHandle(() => {
    const names = new Set();
    const record = (event) => {
      if (!event.pseudoElement && event.target.matches?.('.scene-paint'))
        names.add(event.animationName);
    };
    document.addEventListener('animationstart', record);
    return { names, record };
  });
  for (const skin of builtInSkins) {
    await select(skin.id, true);
    await assertRadii(
      skin.id,
      [
        '.sidebar',
        '.brand-row',
        '.tabbar',
        '.document-bar',
        '.format-bar',
        '.scene-desk',
        '.outline',
        '.statusbar',
      ],
      ['0px'],
    );
    const gaps = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      return [
        box('.tabbar').left - box('.sidebar').right,
        box('.document-bar').top - box('.tabbar').bottom,
        box('.format-bar').top - box('.document-bar').bottom,
        box('.scene-desk').top - box('.format-bar').bottom,
        box('.outline').left - box('.scene-desk').right,
        box('.statusbar').top - box('.scene-desk').bottom,
      ];
    });
    assert.deepEqual(gaps, [0, 0, 0, 0, 0, 0], skin.id + ' connected panel edges');
    await button('导出').click();
    await page.locator('.doc-actions .popover').waitFor();
    await assertRadii(skin.id, [
      '.doc-actions .popover',
      '.doc-actions .popover button',
      '.workspace-switch',
      '.file-row.current',
      '.tab.active',
      '.scene-shelf-button',
      '.format-bar [data-skin-tool="bold"]',
      '.manuscript',
      '.moye-editor blockquote',
      '.moye-editor pre',
      '.moye-editor table',
      '.moye-editor img',
    ]);
    const tableStyle = await page.locator('.moye-editor table').evaluate((table) => {
      const style = getComputedStyle(table);
      return { borders: style.borderCollapse, clip: style.overflow };
    });
    assert.equal(tableStyle.borders, 'separate', skin.id + ' rounded table perimeter');
    assert.match(tableStyle.clip, /^(clip|hidden)$/, skin.id + ' table cells clipped to perimeter');
    await page.keyboard.press('Escape');
    await page.locator('.doc-actions .popover').waitFor({ state: 'detached' });
    const dimensions = await page.evaluate(async () => {
      const image = new Image();
      image.src = JSON.parse(
        getComputedStyle(document.querySelector('.scene-paint')).backgroundImage.slice(4, -1),
      );
      await image.decode();
      await document.fonts.ready;
      return [image.naturalWidth, image.naturalHeight];
    });
    assert.deepEqual(dimensions, [3840, 2160], skin.id + ' workspace painting');
    assert.equal(await page.locator('.scene-shelf-art strong').textContent(), skin.name);
    assert.equal(await page.locator('.scene-front, .canvas figcaption').count(), 0);
    await page.locator('.canvas').evaluate((el) => (el.scrollTop = 0));
    await page.locator('.scene-paint').evaluate((el) =>
      Promise.all(
        el
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      ),
    );
    const stats = await page.evaluate(() => {
      const canvas = document.querySelector('.canvas'),
        front = document.querySelector('.scene-paint');
      return {
        paper: getComputedStyle(document.querySelector('.manuscript')).backgroundColor,
        overflow: canvas.scrollWidth - canvas.clientWidth,
        paintingFits: ['top', 'bottom', 'left', 'right'].every(
          (edge) =>
            Math.abs(front.getBoundingClientRect()[edge] - canvas.getBoundingClientRect()[edge]) <
            2,
        ),
        animations:
          front.getAnimations({ subtree: true }).length +
          document.querySelector('.scene-shelf-button').getAnimations({ subtree: true }).length,
      };
    });
    assert.ok(stats.overflow <= 1, skin.id + ' horizontal overflow');
    assert.equal(stats.paper, 'rgba(0, 0, 0, 0)', skin.id + ' transparent manuscript');
    assert.ok(stats.paintingFits, skin.id + ' artwork confined to the editor viewport');
    const bands = await page.evaluate(() =>
      ['.tabbar', '.format-bar', '.sidebar'].map(
        (selector) => getComputedStyle(document.querySelector(selector), '::before').maskImage,
      ),
    );
    assert.ok(
      bands[0].includes(skin.id + '-band.svg') && bands[1].includes(skin.id + '-band.svg'),
      skin.id + ' separate toolbar engraving',
    );
    assert.ok(bands[2].includes(skin.id + '-side.svg'), skin.id + ' sidebar artwork');
    await page.evaluate(async () => {
      for (const selector of ['.tabbar', '.sidebar']) {
        const mask = getComputedStyle(document.querySelector(selector), '::before').maskImage;
        const im = new Image();
        im.src = JSON.parse(mask.slice(4, -1));
        await im.decode();
      }
    });
    assert.ok(stats.animations > 0 && stats.animations <= 4, skin.id + ' ambient tracks');
    const moved = await page.locator('.scene-shelf-art .scene-moving').evaluate((el) => {
      const track = el.getAnimations()[0],
        duration = track.effect.getTiming().duration;
      const frame = (fraction) => {
        track.currentTime = duration * fraction;
        const style = getComputedStyle(el);
        return style.transform + ' / ' + style.opacity;
      };
      const first = frame(0.12),
        second = frame(0.85);
      track.currentTime = 0;
      return first !== second;
    });
    assert.ok(moved, skin.id + ' engraved detail changes position or opacity');
    await placeCaret();
    const glyph = caret.locator('svg[data-caret-scene="' + skin.id + '"]');
    await glyph.waitFor();
    assert.ok(
      await glyph.evaluate((el) => el.getAnimations({ subtree: true }).length >= 2),
      skin.id + ' active insertion line and animated scene detail',
    );
    glyphs.add(await glyph.innerHTML());
    const box = await caret.boundingBox();
    await page.screenshot({
      path: path.join(evidence, 'caret-' + skin.id + '.png'),
      clip: { x: Math.floor(box.x - 36), y: Math.floor(box.y - 20), width: 112, height: 82 },
    });
    await page.locator('.moye-editor').evaluate((editor) => editor.blur());
    rows.push({ id: skin.id, ...stats });
    await page.mouse.move(0, 0);
    const bytes = await page.screenshot({
      type: 'jpeg',
      quality: 84,
      path: path.join(evidence, skin.id + '.jpg'),
    });
    if (refreshPreviews) await fs.writeFile(path.join(previews, skin.id + '.jpg'), bytes);
    await page.screenshot({
      type: 'jpeg',
      quality: 75,
      path: path.join(evidence, 'gray-' + skin.id + '.jpg'),
      style: 'html {filter:grayscale(1);} .scene-shelf-art strong {visibility:hidden;}',
    });
    for (const width of [800, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const fits = await page.evaluate(() => {
        const canvas = document.querySelector('.canvas');
        const sheet = document.querySelector('.manuscript').getBoundingClientRect();
        return (
          canvas.scrollWidth <= canvas.clientWidth + 1 && sheet.width <= canvas.clientWidth + 1
        );
      });
      assert.ok(fits, skin.id + ' fits ' + width + 'px');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  assert.equal(glyphs.size, 20, 'each skin has its own insertion artwork');
  await select('bocchi-live');
  await page
    .locator('.moye-editor p')
    .first()
    .click({ position: { x: 38, y: 10 } });
  await caret.waitFor();
  await page.waitForFunction(() => {
    const range = getSelection().getRangeAt(0);
    const tip = document.querySelector('.scene-caret').getBoundingClientRect();
    const actual = range.getBoundingClientRect();
    return (
      range.collapsed && Math.abs(tip.left - actual.left) < 2 && Math.abs(tip.top - actual.top) < 2
    );
  });
  await placeCaret();
  const guitarPosition = await caret.boundingBox();
  await page.locator('.moye-editor h2').first().hover();
  assert.equal(await page.locator('.guitar-pointer').count(), 0);
  assert.doesNotMatch(
    await page.locator('.moye-editor').evaluate((e) => getComputedStyle(e).cursor),
    /url\(/,
  );
  assert.equal((await caret.boundingBox()).x, guitarPosition.x);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
    (x) => document.querySelector('.scene-caret')?.getBoundingClientRect().x > x + 2,
    guitarPosition.x,
  );
  await page.keyboard.press('Shift+ArrowLeft');
  await caret.waitFor({ state: 'hidden' });
  await page.keyboard.press('ArrowLeft');
  await caret.waitFor();
  const editor = page.locator('.moye-editor');
  await editor.dispatchEvent('compositionstart');
  await caret.waitFor({ state: 'hidden' });
  await editor.dispatchEvent('compositionend');
  await caret.waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => {
    const svg = document.querySelector('.scene-caret:not([hidden]) svg');
    return svg && svg.getAnimations({ subtree: true }).length === 0;
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 3840, height: 2160 });
  await page.screenshot({ type: 'jpeg', quality: 88, path: path.join(evidence, 'bocchi-4k.jpg') });
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.deepEqual(
    await reveals.evaluate(({ names, record }) => {
      document.removeEventListener('animationstart', record);
      return [...names].sort();
    }),
    ['scene-scan', 'scene-step', 'scene-unfold'],
  );
  await reveals.dispose();
  // Preserve a visible paragraph and the editor node across different bindings.
  const block = page.getByText('第 155 站。', { exact: false });
  await block.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const top = () => block.evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  const original = await page.locator('.ProseMirror').elementHandle();
  await select('cedar-rain');
  const delta = Math.abs((await top()) - before);
  assert.ok(delta < 3, 'reading anchor shifted by ' + delta + 'px');
  assert.ok(await original.evaluate((el) => el === document.querySelector('.ProseMirror')));
  await original.dispose();
  const cdp = await page.context().newCDPSession(page);
  async function counts() {
    // Sample after transient compositor snapshots and React's passive cleanup.
    await page.waitForFunction(() => !document.activeViewTransition);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await cdp.send('HeapProfiler.collectGarbage');
    return cdp.send('Memory.getDOMCounters');
  }
  await select('green-terminal');
  await select('cedar-rain');
  const start = await counts();
  for (let i = 0; i < 12; i++) await select(i % 2 ? 'cedar-rain' : 'green-terminal');
  const end = await counts();
  assert.ok(
    end.nodes - start.nodes < 120 && end.jsEventListeners - start.jsEventListeners < 15,
    JSON.stringify({ start, end }),
  );
  const intervals = await page.evaluate(async () => {
    const canvas = document.querySelector('.canvas'),
      dt = [];
    let last = await new Promise(requestAnimationFrame);
    for (let i = 0; i < 90; i++) {
      canvas.scrollTop += 14;
      const now = await new Promise(requestAnimationFrame);
      dt.push(now - last);
      last = now;
    }
    return dt.sort((a, b) => a - b);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(
    await page
      .locator('.scene-moving')
      .first()
      .evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );
  await page.locator('.canvas').evaluate((el) => (el.scrollTop = 0));
  await button('切换源码模式').click();
  await page.locator('.moye-source').waitFor();
  const sourceEditor = page.locator('textarea.moye-source');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await sourceEditor.focus();
  await sourceEditor.evaluate((el) => el.setSelectionRange(4, 4));
  await caret.waitFor();
  const sourceX = (await caret.boundingBox()).x;
  await sourceEditor.press('ArrowRight');
  await page.waitForFunction(
    (x) => document.querySelector('.scene-caret')?.getBoundingClientRect().x > x + 2,
    sourceX,
  );
  await sourceEditor.press('Shift+ArrowRight');
  await caret.waitFor({ state: 'hidden' });
  await sourceEditor.evaluate((el) => el.blur());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const sourceLine = page.locator('.md-source-line').nth(250);
  await sourceLine.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const sourceTop = await sourceLine.evaluate((el) => el.getBoundingClientRect().top);
  await select('moye-classic');
  assert.ok(
    Math.abs((await sourceLine.evaluate((el) => el.getBoundingClientRect().top)) - sourceTop) < 3,
  );
  await page.locator('.canvas').evaluate((el) => (el.scrollTop = 0));
  await page.screenshot({ path: path.join(evidence, 'source.png') });
  await button('切换源码模式').click();
  await button('浏览视觉皮肤').click();
  await page
    .locator('.skin-tile img')
    .first()
    .evaluate((img) => img.decode());
  if (!refreshPreviews) {
    await button('浅色实景').click();
    const selected = page.locator('.skin-jacket img');
    await selected.evaluate((img) => img.decode());
    assert.match(await selected.getAttribute('src'), /previews/);
  }
  await page.screenshot({ path: path.join(evidence, 'gallery.png') });
  await button('关闭对话框').click();
  await page.setViewportSize({ width: 390, height: 844 });
  if (await button('收起文件栏').isVisible()) await button('收起文件栏').click();
  if (await button('关闭大纲').isVisible()) await button('关闭大纲').click();
  await page.screenshot({ path: path.join(evidence, 'mobile.png') });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  assert.equal(await fs.readFile(path.join(root, '山径观察手记.md'), 'utf8'), manuscript);
  const report = {
    viewport: [1440, 900],
    rows,
    delta,
    start,
    end,
    scrollMedianMs: intervals[45],
    scrollP95Ms: intervals[85],
  };
  await fs.writeFile(path.join(evidence, 'measurements.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await browser?.close();
  if (service && service.exitCode === null) {
    const stopped = once(service, 'exit');
    service.kill();
    await stopped;
  }
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 4 });
}
