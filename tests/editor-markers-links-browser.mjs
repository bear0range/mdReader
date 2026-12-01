import assert from 'node:assert/strict';

// Read Chromium's painted pseudo-element boxes. A computed "left" may use a
// different containing block from the element that owns the pseudo-element.
async function boxFor(cdp, selector, pseudoType) {
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  assert.ok(nodeId, selector);
  let target = { nodeId };
  if (pseudoType) {
    const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: 1 });
    const pseudo = node.pseudoElements?.find((p) => p.pseudoType === pseudoType);
    assert.ok(pseudo, selector + '::' + pseudoType);
    target = { backendNodeId: pseudo.backendNodeId };
  }
  const { model } = await cdp.send('DOM.getBoxModel', target);
  return {
    left: model.border[0],
    right: model.border[2],
    top: model.border[1],
    bottom: model.border[5],
  };
}

function precedes(bar, marker, label) {
  assert.ok(bar.right < marker.left, label + ' ' + JSON.stringify({ bar, marker }));
}
function sameColumn(bar, reference, label) {
  assert.ok(
    Math.abs(bar.left - reference.left) <= 1,
    label + ' ' + JSON.stringify({ bar, reference }),
  );
}

async function checkGutter(page, cdp, field, rich) {
  const input = [
    '# 标题',
    '',
    '正文',
    '',
    '',
    '88. 双位数',
    '    - [x] 嵌套任务',
    '',
    '> - 引用列表',
    '>   续行',
    '',
    '- 普通项目',
    '',
    '```txt',
    '- 代码内',
    '```',
  ].join('\n');
  await field.fill(input);
  const sourceRows = page.locator('.md-source-line');
  assert.equal(await sourceRows.count(), input.split('\n').length);
  const sourceFirst = await boxFor(cdp, '.md-source-line', 'before');
  for (const row of [5, 6, 8, 9, 14]) {
    const selector = '.md-source-line:nth-child(' + (row + 1) + ')';
    const bar = await boxFor(cdp, selector, 'before');
    const content = await page.locator(selector).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return { left: range.getBoundingClientRect().left };
    });
    precedes(bar, content, 'source row ' + row);
    sameColumn(bar, sourceFirst, 'source row ' + row);
  }
  await page.locator('#mode').click();
  await rich.getByRole('heading').click();
  const base = await boxFor(cdp, '.ProseMirror h1 .md-line-anchor', 'before');
  const ordered = '.ProseMirror > ol > li';
  const checked = ordered + ' ul li[data-checked]';
  const quote = '.ProseMirror > blockquote';
  const empty = '.ProseMirror > p:has(> br.ProseMirror-trailingBreak)';
  const paragraph = ' > .md-item-body > p';
  for (const [row, prefix, type] of [
    [ordered + paragraph, ordered, 'marker'],
    [checked + paragraph, checked + ' input'],
    [quote + ' p', quote],
    [quote + ' p', quote + ' li', 'marker'],
    [quote + ' .md-break-mark', quote],
    ['.ProseMirror > ul p', '.ProseMirror > ul > li', 'marker'],
    [empty, '.ProseMirror > p'],
  ]) {
    const bar = await boxFor(cdp, row, 'before');
    sameColumn(bar, base, row);
    precedes(bar, await boxFor(cdp, prefix, type), row);
  }
  await rich.getByText('嵌套任务', { exact: true }).click();
  const active = await boxFor(cdp, checked + ' .md-line-anchor', 'before');
  const checkbox = await boxFor(cdp, checked + ' input');
  sameColumn(active, base, 'active task');
  precedes(active, checkbox, 'active task');
  assert.ok(
    active.bottom >= checkbox.top && active.top <= checkbox.bottom,
    'active marker and checkbox share a row',
  );
  const continuation = await boxFor(cdp, quote + ' .md-break-mark', 'before');
  const firstQuote = await boxFor(cdp, quote + ' p', 'before');
  assert.ok(continuation.top > firstQuote.bottom, 'the soft break starts a new marked row');
  await clickText(page, rich.locator('blockquote p'), '续行', false);
  const selectedLine = await boxFor(cdp, quote + ' .md-line-anchor', 'before');
  sameColumn(selectedLine, base, 'active continuation');
  assert.ok(selectedLine.top > firstQuote.bottom && selectedLine.top < continuation.bottom);
  assert.equal(
    await rich.locator('blockquote p').evaluate((p) => getComputedStyle(p, '::before').opacity),
    '1',
  );
  await page.locator('#mode').click();
  assert.equal(await field.inputValue(), input);
}

export async function clickText(page, scope, needle, alt) {
  await scope.scrollIntoViewIfNeeded();
  const point = await scope.evaluate((el, needle) => {
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const text = nodes.currentNode;
      const offset = text.textContent.indexOf(needle);
      if (offset < 0) continue;
      const r = document.createRange();
      const mid = offset + Math.floor(needle.length / 2);
      r.setStart(text, mid);
      r.setEnd(text, mid + 1);
      const box = r.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    throw Error('Could not locate text: ' + needle);
  }, needle);
  if (alt) await page.keyboard.down('Alt');
  try {
    await page.mouse.click(point.x, point.y);
  } finally {
    if (alt) await page.keyboard.up('Alt');
  }
}

async function checkLinks(page, field) {
  const origin = 'https://moye-test.invalid';
  const text = [
    '[带标题的链接](' + origin + '/article?q=1#intro)',
    '',
    '裸网址 ' + origin + '/plain',
    '',
    '行内代码 `' + origin + '/inline`',
    '',
    '```txt',
    origin + '/fenced',
    '```',
    '',
    '[危险链接](javascript:alert%281%29)',
  ].join('\n');
  await field.fill(text);
  const context = page.context();
  const editorURL = page.url();
  const opened = [],
    downloads = [],
    dialogs = [];
  const trackPage = (p) => opened.push(p);
  const trackDownload = (d) => downloads.push(d);
  const trackDialog = async (d) => {
    dialogs.push(d.message());
    await d.dismiss();
  };
  context.on('page', trackPage);
  page.on('download', trackDownload);
  page.on('dialog', trackDialog);
  const intercept = (route) => route.fulfill({ contentType: 'text/plain', body: 'article' });
  await context.route(origin + '/**', intercept);
  try {
    for (const mode of ['source', 'rich']) {
      if (mode === 'rich') await page.locator('#mode').click();
      const row = (needle, richSelector) =>
        page
          .locator(mode === 'source' ? '.md-source-line' : '.ProseMirror ' + richSelector)
          .filter({ hasText: needle })
          .first();
      await clickText(page, row('带标题的链接', 'a'), '带标题的链接', false);
      for (const [needle, selector] of [
        ['/inline', 'code'],
        ['/fenced', 'pre code'],
        ['危险链接', 'p'],
      ])
        await clickText(page, row(needle, selector), needle, true);
      for (const [needle, selector, destination] of [
        ['带标题的链接', 'a', '/article?q=1#intro'],
        ['/plain', 'p', '/plain'],
      ]) {
        const [popup] = await Promise.all([
          context.waitForEvent('page', { timeout: 5000 }),
          clickText(page, row(needle, selector), needle, true),
        ]);
        await popup.waitForURL(origin + destination);
        assert.equal(await popup.evaluate(() => window.opener), null);
        await popup.close();
      }
      assert.equal(page.url(), editorURL);
    }
    assert.equal(opened.length, 4);
    assert.deepEqual(downloads, []);
    assert.deepEqual(dialogs, []);
    await page.locator('#mode').click();
    assert.equal(await field.inputValue(), text);
  } finally {
    context.off('page', trackPage);
    page.off('download', trackDownload);
    page.off('dialog', trackDialog);
    await context.unroute(origin + '/**', intercept);
  }
}

export async function testEditorMarkersAndLinks(page, cdp) {
  await page.evaluate(() => import('/src/app/workspace.css'));
  await page.locator('#root').evaluate((el) => el.classList.add('manuscript'));
  const field = page.getByRole('textbox', { name: 'Markdown 源码' });
  await checkGutter(page, cdp, field, page.locator('.ProseMirror'));
  await checkLinks(page, field);
  console.log(
    'PASS rich and source gutter positions, nested markers, and Alt+left link navigation.',
  );
}
