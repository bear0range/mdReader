import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { desktopInbox } from '../server/desktop-open.mjs';

test('desktop inbox reads completed basename requests in order and acknowledges exactly one delivery', async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-inbox-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const inbox = desktopInbox(temp);
  assert.deepEqual(await inbox.list(), []);
  const dir = path.join(temp, 'open-requests');
  await fs.mkdir(dir);
  const id = (n) => '123456789000' + n + '-' + 'a'.repeat(32);
  const put = (n, file, ext = '.json') =>
    fs.writeFile(path.join(dir, id(n) + ext), JSON.stringify({ id: id(n), path: file }));
  await put(2, '中 # & (2).MD');
  await put(1, '.notes.md');
  await put(3, 'queued.md', '.pending');
  await put(4, '../other.md');
  await put(5, 'a.txt');
  assert.deepEqual(await inbox.list(), [
    { id: id(1), path: '.notes.md' },
    { id: id(2), path: '中 # & (2).MD' },
  ]);
  await assert.rejects(inbox.acknowledge('../outside'), { status: 400 });
  await inbox.acknowledge(id(1));
  await inbox.acknowledge(id(1));
  assert.equal((await inbox.list())[0].id, id(2));
});
