import assert from 'node:assert/strict';
import { builtInSkins } from '../src/skins/catalog.ts';

const keys = ['bold', 'italic', 'quote', 'bullet', 'ordered', 'code', 'table', 'undo', 'redo'];
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function openGallery(page) {
  await button(page, '设置').click();
  await button(page, '打开皮肤库').click();
  await page.locator('.skin-gallery-root').waitFor();
}
async function closeGallery(page) {
  await button(page, '关闭对话框').click();
  await button(page, '关闭对话框').click();
}
async function choose(page, id) {
  await page.locator('button[data-skin-id="' + id + '"]').click();
  await page.waitForFunction((id) => document.documentElement.dataset.skin === id, id);
}

function luminance(rgb) {
  const linear = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function contrast(foreground, background) {
  const a = luminance(foreground),
    b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Read the colors actually painted, resolving Chromium's color-mix() and
// modern color(srgb ...) syntax via its own CSS color parser.
function readToolbar() {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const root = getComputedStyle(document.documentElement);
  const paper = rgb(root.getPropertyValue('--paper'));
  const ink = rgb(getComputedStyle(document.querySelector('.moye-editor')).color);
  const tools = [...document.querySelectorAll('.format-bar button[data-skin-tool]')].map((el) => ({
    name: el.dataset.skinTool,
    tone: el.dataset.skinTone,
    title: el.title,
    shortcut: el.getAttribute('aria-keyshortcuts'),
    enabled: !el.disabled && el.getAttribute('aria-pressed') !== 'true',
    color: rgb(getComputedStyle(el).color),
  }));
  return { paper, ink, tools };
}

async function checkCatalog(page) {
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForFunction(
      (scheme) => document.documentElement.dataset.theme === scheme,
      scheme,
    );
    for (const skin of builtInSkins) {
      await choose(page, skin.id);
      const { paper, ink, tools } = await page.evaluate(readToolbar);
      const label = scheme + '/' + skin.id;
      assert.equal(tools.length, keys.length, label);
      assert.ok(contrast(ink, paper) >= 4.5, label + ' body contrast');
      const visibleColors = new Set();
      for (const key of keys) {
        const tool = tools.find((el) => el.name === key);
        const expected = skin.details.controls.tools[key];
        assert.ok(tool && expected && tool.title.includes(expected.label), label + '/' + key);
        assert.equal(tool.tone, expected.tone);
        assert.ok(tool.shortcut && /Ctrl|⌘/.test(tool.title), label + '/' + key + ' shortcut');
        if (tool.enabled) {
          assert.ok(contrast(tool.color, paper) >= 3, label + '/' + key + ' icon contrast');
          visibleColors.add(tool.color.join());
        }
      }
      assert.ok(visibleColors.size >= 2, label + ' distinct toolbar tones');
    }
  }
}

async function checkInput(page, expectedEffect) {
  const row = page.locator('.moye-editor > p').last();
  await row.click();
  await page.keyboard.press('End');
  const previous = await row.textContent();
  await page.locator('.skin-typing-fx').waitFor({ state: 'detached', timeout: 2500 });
  // A MutationObserver also detects a briefly emitted effect when animation is off.
  const effects = await page.evaluateHandle(() => {
    const seen = [];
    const observer = new MutationObserver(() => {
      const particle = document.querySelector('.skin-typing-fx');
      if (particle) seen.push(particle.dataset.effect);
    });
    observer.observe(document.querySelector('.skin-typing-layer'), { childList: true });
    return { seen, observer };
  });
  await page.keyboard.type('x');
  assert.equal(await row.textContent(), previous + 'x');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const recorded = await effects.evaluate(({ seen, observer }) => {
    observer.disconnect();
    return seen;
  });
  await effects.dispose();
  if (expectedEffect) assert.ok(recorded.includes(expectedEffect), JSON.stringify(recorded));
  else assert.deepEqual(recorded, []);
  await page.keyboard.press('Backspace');
  assert.equal(await row.textContent(), previous);
}

export async function testSkinDetails(page) {
  const initial = await page.locator('html').getAttribute('data-skin');
  await checkCatalog(page);
  await choose(page, 'letterpress');
  await closeGallery(page);
  const textStyle = await page.evaluate(() => ({
    grid: getComputedStyle(document.querySelector('.canvas')).backgroundImage,
    rule: getComputedStyle(document.querySelector('.moye-editor h1')).borderBottomWidth,
    quote: getComputedStyle(document.querySelector('.moye-editor blockquote')).borderRightWidth,
    selection: getComputedStyle(document.querySelector('.moye-editor p'), '::selection')
      .backgroundColor,
  }));
  assert.match(textStyle.grid, /gradient/);
  assert.ok(parseFloat(textStyle.rule) > 0 && parseFloat(textStyle.quote) > 0);
  assert.ok(!['rgba(0, 0, 0, 0)', 'transparent'].includes(textStyle.selection));
  const bold = page.locator('.format-bar [data-skin-tool="bold"]');
  const radius = await bold.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius));
  assert.ok(radius <= 1, 'square corners on the letterpress toolbar: ' + radius);
  assert.match(await bold.getAttribute('title'), /重压铅字.*Ctrl\+B/);
  await bold.hover();
  await page.mouse.down();
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('.format-bar [data-skin-tool="bold"]')).transform !==
      'none',
  );
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await checkInput(page, 'pixel');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.documentElement.dataset.skinAnimate === 'false');
  await checkInput(page, null);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openGallery(page);
  const toggle = page.getByRole('switch', { name: '皮肤动效' });
  await toggle.click();
  await page.waitForFunction(() => document.documentElement.dataset.skinAnimate === 'false');
  await closeGallery(page);
  await checkInput(page, null);
  await page.keyboard.press('Control+s');
  await openGallery(page);
  await toggle.click();
  await page.waitForFunction(() => document.documentElement.dataset.skinAnimate === 'true');
  const legacy = {
    schemaVersion: 1,
    id: 'minimal-custom',
    name: '最小皮肤',
    author: 'QA',
    category: '自定义',
    colors: builtInSkins[0].colors,
    font: 'sans',
    motion: 'none',
  };
  await page.getByLabel('选择皮肤包').setInputFiles({
    name: 'minimal.moye-skin.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await page.waitForFunction(() => document.documentElement.dataset.skin === 'minimal-custom');
  assert.equal(await page.locator('html').getAttribute('data-skin-press'), 'none');
  assert.match(await bold.getAttribute('title'), /粗体.*Ctrl\+B/);
  assert.ok(!(await bold.getAttribute('title')).includes('重压铅字'));
  await button(page, '删除皮肤').click();
  await button(page, '确认删除').click();
  await button(page, '全部').click();
  await choose(page, initial);
  console.log(
    'PASS 20 skins in light and dark, 180 authored tool terms and painted tones, active press, readable manuscript styling, typing feedback with both motion overrides, and legacy packages.',
  );
}
