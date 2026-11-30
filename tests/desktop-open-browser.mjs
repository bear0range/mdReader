import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import path from 'node:path';

export async function testExplorerOpen(browser, temp) {
  // Model a document lying directly in the user's home, with the profile below it.
  const folder = path.join(temp, 'Explorer files');
  const data = path.join(folder, 'application-data');
  const inbox = path.join(data, 'open-requests');
  await fs.mkdir(inbox, { recursive: true });
  const baseProfile = path.join(temp, 'main-window-settings');
  await fs.mkdir(baseProfile);
  await fs.writeFile(
    path.join(baseProfile, 'ui-v1.json'),
    JSON.stringify({ 'moye.v1.theme': '"dark"', 'moye.v1.last:other': '"private tab"' }),
  );
  const first = '第一次 # & (1).md',
    second = '下一篇.MD';
  const send = async (file) => {
    const id = Date.now() + '-' + randomUUID().replaceAll('-', '');
    const dest = path.join(inbox, id);
    await fs.writeFile(dest + '.tmp', JSON.stringify({ id, path: file }));
    await fs.rename(dest + '.tmp', dest + '.json');
  };
  await fs.writeFile(path.join(folder, first), '直接在资源管理器点开的原文');
  await fs.writeFile(path.join(folder, second), '第二个文件');
  await fs.writeFile(path.join(folder, '开始.md'), '其他文档');
  await send(first);
  const proc = spawn(process.execPath, ['server/main.mjs'], {
    env: {
      ...process.env,
      MOYE_FILE_SESSION: '1',
      MOYE_WORKSPACE: folder,
      MOYE_DATA_DIR: data,
      MOYE_BASE_DATA_DIR: baseProfile,
      MOYE_PORT: '0',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const exited = once(proc, 'exit');
  const page = await browser.newPage();
  try {
    const [line] = await Promise.race([
      once(proc.stdout, 'data'),
      exited.then(() => {
        throw Error('Desktop service did not start');
      }),
    ]);
    const { url } = JSON.parse(line);
    const preferences = await (await fetch(url + '/api/preferences')).json();
    assert.deepEqual(preferences, { 'moye.v1.theme': '"dark"' });
    const root = await (await fetch(url + '/api/workspace')).json();
    assert.equal(root.desktopRoot, root.root);
    assert.ok(root.tree.every((node) => node.type === 'file'));
    const denied = await fetch(url + '/api/entry', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'application-data' }),
    });
    assert.equal(denied.status, 403);
    await page.goto(url);
    const active = (name) => page.getByRole('tab', { name, exact: true, selected: true });
    await active(first).waitFor();
    const rich = page.locator('.ProseMirror');
    await rich.getByText('直接在资源管理器点开的原文').waitFor();
    await rich.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('，保存');
    await send(second);
    await active(second).waitFor();
    await send(first);
    await active(first).waitFor();
    assert.equal(await page.getByRole('tab', { name: first, exact: true }).count(), 1);
    await rich.getByText('直接在资源管理器点开的原文，保存').waitFor();
    await page.keyboard.press('Control+s');
    await page.getByText('已保存到本地', { exact: true }).first().waitFor();
    assert.equal(
      await fs.readFile(path.join(folder, first), 'utf8'),
      '直接在资源管理器点开的原文，保存',
    );
    await page.waitForFunction(
      async () => (await (await fetch('/api/desktop/open-requests')).json()).requests.length === 0,
    );
    console.log(
      'PASS Explorer cold open, warm second tab, repeat activation, original file saved, broad-root directory protection.',
    );
  } finally {
    await page.close();
    proc.kill();
    await exited;
  }
}
