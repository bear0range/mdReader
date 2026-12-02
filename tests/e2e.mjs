import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { testExplorerOpen } from './desktop-open-browser.mjs';
import { clickText } from './editor-markers-links-browser.mjs';

const dir = await mkdtemp(join(tmpdir(), 'moye-acceptance-'));
const evidence = resolve('test-results');
await mkdir(evidence, { recursive: true });
const calls = [];
const model = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const data = Array.from({ length: 25 }, (_, i) => ({ id: 'catalogue-item-' + i }));
    data.push({ id: 'integration-fixture' });
    res.end(JSON.stringify({ data }));
    return;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const input = JSON.parse(raw);
  const query = JSON.parse(input.messages.at(-1).content);
  calls.push(query);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      choices: [
        { message: { content: query.target.replaceAll('原句', '修订') }, finish_reason: 'stop' },
      ],
    }),
  );
});
model.listen(0, '127.0.0.1');
await once(model, 'listening');
const server = spawn(process.execPath, ['server/main.mjs'], {
  env: { ...process.env, MOYE_DATA_DIR: dir, MOYE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser, page;
try {
  const [line] = await once(server.stdout, 'data'),
    { url } = JSON.parse(line);
  const request = async (route, method = 'GET', body) => {
    const r = await fetch(url + '/api/' + route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert(r.ok, route + ' ' + r.status);
    return r.json();
  };
  assert.equal(
    (await fetch(url + '/api/workspace', { headers: { origin: 'https://external.invalid' } }))
      .status,
    403,
  );
  assert.equal((await fetch(url + '/api/workspace', { method: 'POST', body: 'bad' })).status, 415);
  const { root } = await request('workspace');
  const executable =
    process.env.MOYE_BROWSER ||
    [
      process.env['ProgramFiles(x86)'] + '/Microsoft/Edge/Application/msedge.exe',
      process.env.ProgramFiles + '/Google/Chrome/Application/chrome.exe',
      '/usr/bin/chromium',
    ].find(existsSync);
  browser = await chromium.launch({
    executablePath: executable,
    headless: true,
    args: ['--disable-background-networking'],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(pathToFileURL(resolve('index.html')).href);
  const desktopEntry = page.getByRole('link', { name: '打开墨页' });
  await desktopEntry.waitFor({ state: 'visible' });
  assert.equal(await desktopEntry.getAttribute('href'), 'moye-mdreader://open');
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('Browser:', msg.text());
  });
  page.on('response', async (r) => {
    if (r.url().includes('/api/export'))
      console.log('Export HTTP', r.status(), !r.ok() ? await r.text() : 'OK');
  });
  await page.goto(url);
  await page.locator('.ProseMirror h1').waitFor();
  await page.screenshot({ path: join(evidence, 'workspace.png') });
  await page.getByRole('button', { name: '新建文档', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input').fill('验收.md');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('tab', { name: '验收.md' }).waitFor();
  // Use the shipped toolbar (including focus changes), then verify the marks after reloading.
  const formatting = page.getByRole('toolbar', { name: '文档排版' });
  const bold = formatting.getByRole('button', { name: '粗体', exact: true });
  const italic = formatting.getByRole('button', { name: '斜体', exact: true });
  const undo = formatting.getByRole('button', { name: '撤销', exact: true });
  const redo = formatting.getByRole('button', { name: '重做', exact: true });
  const ordered = formatting.getByRole('button', { name: '有序列表', exact: true });
  const bullet = formatting.getByRole('button', { name: '无序列表', exact: true });
  const editor = page.locator('.ProseMirror');
  await editor.click();
  assert.ok(await undo.isDisabled());
  assert.ok(await redo.isDisabled());
  assert.match(await ordered.getAttribute('title'), /Ctrl\+Shift\+7/);
  await page.keyboard.insertText('第一段落');
  await undo.click();
  assert.ok(await undo.isDisabled());
  assert.ok(await redo.isEnabled());
  await page.keyboard.press('Control+y');
  assert.ok(await redo.isDisabled());
  await page.keyboard.press('Control+Shift+7');
  assert.equal(await ordered.getAttribute('aria-pressed'), 'true');
  await bullet.click();
  assert.equal(await ordered.getAttribute('aria-pressed'), 'false');
  assert.equal(await bullet.getAttribute('aria-pressed'), 'true');
  await bullet.click();
  assert.equal(await editor.locator('ol, ul').count(), 0);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('第二段落');
  await bold.click();
  await italic.click();
  assert.equal(await bold.getAttribute('aria-pressed'), 'true');
  assert.equal(await italic.getAttribute('aria-pressed'), 'true');
  const color = (element) => getComputedStyle(element).backgroundColor;
  assert.notEqual(await bold.evaluate(color), await italic.evaluate(color));
  await page.keyboard.press('Control+s');
  await diskContains('第二段落');
  await page.getByText('已保存到本地', { exact: true }).first().waitFor();
  await page.reload();
  await editor.locator('p strong em, p em strong').filter({ hasText: '第二段落' }).waitFor();
  const firstParagraph = editor.locator('p').filter({ hasText: '第一段落' });
  assert.equal(await firstParagraph.locator('strong,em').count(), 0);
  await firstParagraph.click();
  assert.equal(await bold.getAttribute('aria-pressed'), 'false');
  assert.equal(await italic.getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: '切换源码模式' }).click();
  const source = page.locator('textarea').first();
  const content = '# 验收笔记\n\n原句和 **原句**。\n\n## 结论\n\n公式 $x^2$。';
  await source.fill(content);
  await page.keyboard.press('Control+s');
  async function diskContains(s) {
    for (let i = 0; i < 80; i++) {
      if ((await readFile(join(root, '验收.md'), 'utf8')).includes(s)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error('Expected file content: ' + s);
  }
  await diskContains('验收笔记');
  await page.reload();
  await source.waitFor();
  assert.equal(await source.inputValue(), content);
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await page.getByRole('button', { name: '模型设置', exact: true }).click();
  for (const selector of ['.assistant-slot', '.ai-pane']) {
    assert.equal(
      await page.locator(selector).evaluate((el) => getComputedStyle(el).borderRadius),
      '0px',
      selector + ' fills its docked corners',
    );
  }
  const providerPicker = page.getByLabel('服务', { exact: true });
  const modelPicker = page.getByLabel('模型', { exact: true });
  const secretInput = page.locator('.ai-pane input[type=password]');
  const initial = await request('ai/settings');
  const cloudLists = [];
  let catalogueError = false;
  // Exercise automatic discovery without passing synthetic credentials to public services.
  await page.route('**/api/ai/models', async (route) => {
    const draft = route.request().postDataJSON();
    if (draft?.provider === 'custom' && new URL(draft.endpoint).hostname === '127.0.0.1') {
      return route.continue();
    }
    cloudLists.push(draft);
    await route.fulfill({
      status: catalogueError ? 502 : 200,
      json: catalogueError
        ? { error: '测试模型目录暂时不可用' }
        : { models: ['fixture-current-model'] },
    });
  });
  for (const provider of ['openai', 'gemini', 'anthropic', 'deepseek']) {
    await providerPicker.selectOption(provider);
    assert.equal(await page.getByLabel('服务地址').count(), 0);
    const preset = initial.providers.find((p) => p.id === provider);
    await modelPicker.selectOption(preset.models.at(-1));
    assert.equal(await modelPicker.inputValue(), preset.models.at(-1));
    assert.equal(await secretInput.inputValue(), '');
    await secretInput.fill('ui-fixture-' + provider);
  }
  assert.equal((await request('ai/settings')).provider, initial.provider);
  assert.deepEqual(cloudLists, []);
  const selectedModel = await modelPicker.inputValue();
  await page.screenshot({ path: join(evidence, 'ai-model-picker.png') });
  await page.getByRole('button', { name: '保存连接' }).click();
  await page.getByText('管理自定义 Skill').waitFor();
  const saved = await request('ai/settings');
  assert.equal(saved.provider, 'deepseek');
  assert.equal(saved.models.deepseek, selectedModel);
  assert.deepEqual(saved.keyedProviders, ['deepseek']);
  await page.getByTitle('关闭助手').click();
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await page.getByRole('button', { name: '模型设置', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.ai-pane select[aria-label="服务"]')?.value === 'deepseek',
  );
  assert.equal(await modelPicker.inputValue(), selectedModel);
  assert.equal(await secretInput.inputValue(), '');
  await modelPicker
    .locator('option[value="fixture-current-model"], option')
    .filter({ hasText: 'fixture-current-model' })
    .waitFor({ state: 'attached' });
  assert.equal(cloudLists.length, 1);
  assert.equal(cloudLists[0]?.provider, 'deepseek');
  assert.equal(cloudLists[0]?.key, undefined);
  catalogueError = true;
  await page.getByRole('button', { name: '读取模型列表' }).click();
  await page.getByRole('alert').filter({ hasText: '测试模型目录暂时不可用' }).waitFor();
  await modelPicker.selectOption('fixture-current-model');
  await page.getByRole('button', { name: '删除密钥', exact: true }).click();
  await page.getByRole('button', { name: '撤销删除', exact: true }).click();
  await secretInput.fill('ui-fixture-replacement');
  assert.ok(cloudLists.every((item) => item.key === undefined));
  catalogueError = false;
  await page.getByRole('button', { name: '保存连接' }).click();
  await page.getByText('管理自定义 Skill').waitFor();
  assert.equal((await request('ai/settings')).models.deepseek, 'fixture-current-model');
  await page.getByRole('button', { name: '模型设置', exact: true }).click();
  await page.getByRole('button', { name: '删除密钥', exact: true }).click();
  await page.getByRole('button', { name: '保存连接' }).click();
  await page.getByText('管理自定义 Skill').waitFor();
  assert.equal((await request('ai/settings')).hasKey, false);
  assert.ok(cloudLists.every((item) => item.provider === 'deepseek' && item.key === undefined));
  await page.getByRole('button', { name: '模型设置', exact: true }).click();
  await providerPicker.selectOption('custom');
  await page.getByLabel('服务地址').fill('http://127.0.0.1:' + model.address().port + '/v1');
  await page.getByRole('button', { name: '读取模型列表' }).click();
  const filterModels = page.getByLabel('筛选模型', { exact: true });
  await filterModels.fill('absent-model');
  await page.getByText('没有匹配的模型', { exact: false }).waitFor();
  await filterModels.fill('INTEGRATION');
  await modelPicker.selectOption('integration-fixture');
  assert.equal(
    await modelPicker.locator('option').filter({ hasText: 'catalogue-item-23' }).count(),
    0,
  );
  await filterModels.fill('');
  assert.equal(await modelPicker.inputValue(), 'integration-fixture');
  assert.equal((await request('ai/settings')).provider, 'deepseek');
  await page.getByRole('button', { name: '保存连接' }).click();
  await page.getByText('管理自定义 Skill').click();
  await page.getByLabel('技能名称').fill('校对');
  await page.getByLabel('编辑指令').fill('修改目标中的措辞');
  await page.getByRole('button', { name: '添加技能' }).click();
  await page.getByRole('button', { name: '校对', exact: true }).waitFor();
  await page.getByTitle('返回助手').click();
  await page.getByLabel('编辑任务').selectOption({ label: '校对' });
  await source.evaluate((el) => {
    const pos = el.value.lastIndexOf('原句');
    el.focus();
    el.setSelectionRange(pos, pos + 2);
    el.dispatchEvent(new Event('select', { bubbles: true }));
    document.dispatchEvent(new Event('selectionchange'));
  });
  await page.getByRole('button', { name: '生成修改建议' }).click({ timeout: 7000 });
  await page.getByRole('button', { name: '采纳' }).waitFor();
  assert.equal(calls.at(-1).target, '原句');
  assert(calls.at(-1).context.includes('结论'));
  assert.equal(await source.inputValue(), content);
  await page.screenshot({ path: join(evidence, 'proposal.png') });
  await page.getByRole('button', { name: '采纳' }).click();
  await diskContains('原句和 **修订**');
  await page.getByLabel('编辑任务').selectOption('format');
  await page.getByRole('button', { name: '生成修改建议' }).click();
  await page.getByRole('button', { name: '放弃' }).click();
  assert.equal(calls.at(-1).target, await source.inputValue());
  await page.getByTitle('关闭助手').click();
  await page.getByRole('button', { name: '切换源码模式' }).click();
  await page.locator('.ProseMirror .katex').waitFor();
  for (const [format, label] of [
    ['docx', 'Word 文档 (.docx)'],
    ['pdf', 'PDF 文档 (.pdf)'],
    ['html', '网页 (.html)'],
  ]) {
    console.log('Browser export', format);
    await page.getByRole('button', { name: '导出', exact: true }).click();
    const downloadPromise = page.waitForEvent('download', { timeout: 90000 });
    await page.getByRole('button', { name: label, exact: true }).click();
    const download = await downloadPromise,
      file = join(dir, 'result.' + format);
    await download.saveAs(file);
    const bytes = await readFile(file);
    assert(bytes.length > 100);
    if (format === 'pdf') assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    if (format === 'docx') {
      const pandoc = process.env.MOYE_PANDOC || resolve('.tools/pandoc/pandoc.exe');
      assert(
        execFileSync(pandoc, [file, '-t', 'plain'], { encoding: 'utf8' }).includes('验收笔记'),
      );
    }
    if (format === 'html') assert(bytes.toString().includes('<math'));
  }
  await page.getByRole('button', { name: '进入专注模式' }).click();
  assert.equal(await page.locator('.app.is-focused').count(), 1);
  await page.keyboard.press('Escape');
  // Use an actual relative Markdown target, preserving the editing tab and resolving headings.
  const target = '链接 目标.md';
  const paragraphs = '中间段落。\n\n'.repeat(50);
  const linkedContent = '[跳至章节](#结尾)\n\n' + paragraphs + '## 结尾\n\n' + paragraphs;
  await writeFile(join(root, target), linkedContent);
  await page.getByRole('button', { name: '切换源码模式' }).click();
  const withLink = content + '\n\n[阅读目标](./链接%20目标.md#结尾)';
  await source.fill(withLink);
  await page.keyboard.press('Control+s');
  await diskContains('阅读目标');
  await clickText(
    page,
    page.locator('.md-source-line').filter({ hasText: '阅读目标' }),
    '阅读目标',
    true,
  );
  await page.getByRole('tab', { name: target, selected: true }).waitFor();
  await page.waitForFunction(() => {
    const editor = document.querySelector('textarea.moye-source');
    return editor?.value.slice(editor.selectionStart).startsWith('## 结尾');
  });
  await page.getByRole('button', { name: '切换源码模式' }).click();
  const localLink = editor.getByRole('link', { name: '跳至章节' });
  await localLink.scrollIntoViewIfNeeded();
  const heading = editor.getByRole('heading', { name: '结尾' });
  const onScreen = (el) => {
    const bounds = el.getBoundingClientRect();
    return bounds.top >= 0 && bounds.top < innerHeight;
  };
  assert.equal(await heading.evaluate(onScreen), false);
  await localLink.click({ modifiers: ['Alt'] });
  await page.waitForFunction(() => {
    const top = document.querySelector('.ProseMirror h2')?.getBoundingClientRect().top;
    return top >= 0 && top < innerHeight;
  });
  assert.equal(await readFile(join(root, target), 'utf8'), linkedContent);
  await page.getByRole('tab', { name: '验收.md', exact: true }).click();
  await editor.getByRole('link', { name: '阅读目标' }).waitFor();
  assert.equal(await readFile(join(root, '验收.md'), 'utf8'), withLink);
  const { revision } = await request('file?path=' + encodeURIComponent('验收.md'));
  await request('draft', 'PUT', {
    path: '验收.md',
    content: '从中断中恢复',
    baseRevision: revision,
  });
  await page.reload();
  assert.equal(
    await page.locator('.document-alert').evaluate((el) => getComputedStyle(el).borderRadius),
    '0px',
    'recovery banner fills the seam between toolbar and document',
  );
  await page.getByRole('button', { name: /恢复草稿/ }).click();
  await diskContains('从中断中恢复');
  await writeFile(join(root, '验收.md'), '外部修改', 'utf8');
  await page.getByRole('button', { name: '切换源码模式' }).click();
  await source.fill('保存冲突测试');
  await page.keyboard.press('Control+s');
  await page.getByText('磁盘版本冲突', { exact: true }).first().waitFor();
  assert.equal(await readFile(join(root, '验收.md'), 'utf8'), '外部修改');
  assert.deepEqual(errors, []);
  await testExplorerOpen(browser, dir);
  console.log(
    'PASS real-browser workspace → create → save → reopen → custom Skill → selected rewrite/diff/apply → whole-document diff/discard → DOCX/PDF/HTML → focus → draft recovery → external conflict. Model endpoint is a protocol fixture. Screenshots: test-results/',
  );
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(evidence, 'failed-step.png') });
    console.error((await page.locator('body').innerText()).slice(-1800));
  }
  throw error;
} finally {
  await browser?.close();
  const ended = once(server, 'exit').catch(() => {});
  server.kill();
  await ended;
  model.closeAllConnections();
  model.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
