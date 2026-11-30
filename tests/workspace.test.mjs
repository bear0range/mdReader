import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createWorkspaceService } from '../server/workspace.mjs';

async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mdreader-storage-'));
  const dataDir = path.join(base, 'profile');
  let service = await createWorkspaceService({ dataDir });
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
      if (!(await service.handle(req, res, new URL(req.url, 'http://localhost'), body)))
        res.writeHead(404).end();
    } catch (error) {
      res
        .writeHead(error.status ?? 500, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(base, { recursive: true, force: true });
  });
  async function request(method, route, body, status = 200) {
    const result = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + route, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = result.headers.get('content-type')?.includes('application/json')
      ? await result.json()
      : Buffer.from(await result.arrayBuffer());
    assert.equal(result.status, status, JSON.stringify(data));
    return data;
  }
  return {
    base,
    dataDir,
    url: 'http://127.0.0.1:' + server.address().port,
    request,
    restart: async () => {
      service = await createWorkspaceService({ dataDir });
    },
  };
}

test(
  'Windows workspace and Explorer sessions cannot overwrite each other on concurrent saves',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const first = await setup(t),
      other = await setup(t);
    const { root } = await first.request('GET', 'workspace');
    await other.request('POST', 'workspace', { root });
    const name = '同一份.md';
    await first.request('POST', 'entry', { type: 'file', path: name, content: '原稿' }, 201);
    const { revision } = await first.request('GET', 'file?path=' + encodeURIComponent(name));
    const responses = await Promise.all(
      [first, other].map((session, index) =>
        fetch(session.url + '/api/file', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: name, revision, content: '窗口' + index }),
        }),
      ),
    );
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      await fs.readFile(path.join(root, name), 'utf8'),
      '窗口' + responses.findIndex((r) => r.ok),
    );
  },
);

test('native Markdown, nested tree, hash conflict, history and trash survive the editing lifecycle', async (t) => {
  const { request } = await setup(t);
  const { root, tree } = await request('GET', 'workspace');
  assert.equal(tree[0].type, 'file');
  const original = '\ufeff# 研究笔记\r\n\r\n第一版。\r\n';
  await request('POST', 'entry', { type: 'folder', path: '研究' }, 201);
  const name = '研究/笔记.md';
  await request('POST', 'entry', { type: 'file', path: name, content: original }, 201);
  await request('POST', 'entry', { type: 'file', path: name }, 409);
  const first = await request('GET', 'file?path=' + encodeURIComponent(name));
  assert.equal(first.content, original);
  const saves = await Promise.all(['版本甲', '版本乙'].map((content) => fetchConcurrent(content)));
  async function fetchConcurrent(content) {
    try {
      return (await request('PUT', 'file', { path: name, revision: first.revision, content }))
        .revision;
    } catch (error) {
      assert.equal(error.actual, 409);
      return null;
    }
  }
  assert.equal(saves.filter(Boolean).length, 1);
  const changed = await request('GET', 'file?path=' + encodeURIComponent(name));
  assert.equal(await fs.readFile(path.join(root, name), 'utf8'), changed.content);
  const updated = { ...changed, content: '草稿', baseRevision: changed.revision };
  await request('PUT', 'draft', updated);
  await request('PATCH', 'entry', { path: '研究', newPath: '资料' });
  const next = '资料/笔记.md',
    query = '?path=' + encodeURIComponent(next);
  assert.equal((await request('GET', 'file' + query)).draft.content, '草稿');
  const { versions } = await request('GET', 'history' + query);
  assert.equal(versions.length, 1);
  const restored = await request('POST', 'history/restore', {
    path: next,
    id: versions[0].id,
    revision: changed.revision,
  });
  assert.equal(restored.content, original);
  assert.equal((await request('GET', 'file' + query)).draft, null);
  assert.equal((await request('GET', 'history' + query)).versions.length, 2);
  await request('DELETE', 'entry', { path: '资料' });
  await request('GET', 'file' + query, undefined, 404);
  const trash = path.join(root, '.mdreader-trash');
  const [id] = await fs.readdir(trash);
  assert.equal(await fs.readFile(path.join(trash, id, next), 'utf8'), original);
  assert.equal(
    (await request('GET', 'workspace')).tree.some((e) => e.name.startsWith('.')),
    false,
  );
});

test('workspace selection, separate drafts, conditional save, recovery after restart', async (t) => {
  const { base, request, restart } = await setup(t);
  const ws = await request('GET', 'workspace');
  const external = path.join(base, 'external');
  await fs.mkdir(external);
  const name = '文件.markdown';
  await fs.writeFile(path.join(external, name), 'existing');
  const opened = await request('POST', 'workspace', { root: external });
  assert.equal(opened.tree.length, 1);
  assert.ok(opened.recentRoots.includes(ws.root));
  const file = await request('GET', 'file?path=' + encodeURIComponent(name));
  await request(
    'PUT',
    'file?root=' + encodeURIComponent(ws.root),
    { ...file, content: 'wrong' },
    409,
  );
  await request('PUT', 'draft', { path: name, baseRevision: file.revision, content: 'composing' });
  await restart();
  assert.equal((await request('GET', 'workspace')).root, opened.root);
  assert.equal(
    (await request('GET', 'file?path=' + encodeURIComponent(name))).draft.content,
    'composing',
  );
  await request('PUT', 'file', { ...file, content: 'composing' });
  const saved = await request('GET', 'file?path=' + encodeURIComponent(name));
  assert.equal(saved.draft, null);
  await fs.writeFile(path.join(external, name), 'external edit');
  await request('PUT', 'file', { ...saved, content: 'clobber' }, 409);
  assert.equal(await fs.readFile(path.join(external, name), 'utf8'), 'external edit');
});

test('image import uses portable relative links and byte-deduplicates within the document folder', async (t) => {
  const { request } = await setup(t);
  await request('POST', 'entry', { path: '专题', type: 'folder' }, 201);
  const name = '专题/插图.md';
  await request('POST', 'entry', { path: name, type: 'file' }, 201);
  const data =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp1sAAAAASUVORK5CYII=';
  const payload = { path: name, name: '../evil.svg', data };
  const { url } = await request('POST', 'asset', payload, 201);
  assert.match(url, /^assets\/[a-f0-9]{64}\.png$/);
  assert.equal((await request('POST', 'asset', payload, 201)).url, url);
  assert.deepEqual(
    await request('GET', 'asset?path=' + encodeURIComponent('专题/' + url)),
    Buffer.from(data, 'base64'),
  );
  await request(
    'POST',
    'asset',
    { ...payload, data: Buffer.from('<svg/>').toString('base64') },
    415,
  );
  await request('POST', 'asset', { ...payload, data: '!invalid' }, 400);
  const doc = await request('GET', 'file?path=' + encodeURIComponent(name));
  await request('PUT', 'file', {
    path: name,
    revision: doc.revision,
    content: '![图片](' + url + ')',
  });
  await request('PATCH', 'entry', { path: name, newPath: '迁移后的插图.md' });
  assert.deepEqual(
    await request('GET', 'asset?path=' + encodeURIComponent(url)),
    Buffer.from(data, 'base64'),
  );
  assert.deepEqual(
    await request('GET', 'asset?path=' + encodeURIComponent('专题/' + url)),
    Buffer.from(data, 'base64'),
  );
});

test('restricted paths, workspace symlinks, move collisions and invalid encodings are rejected', async (t) => {
  const { base, dataDir, request } = await setup(t);
  const { root } = await request('GET', 'workspace');
  for (const p of [
    '../outside.md',
    '/escape.md',
    'a\\b.md',
    'x.md:ads',
    'CON.md',
    '.private/note.md',
  ]) {
    await request('POST', 'entry', { path: p, type: 'file' }, 400);
  }
  await request('POST', 'workspace', { root: dataDir }, 403);
  await fs.writeFile(path.join(root, 'broken.md'), Buffer.from([255, 254, 0, 97]));
  await request('GET', 'file?path=broken.md', undefined, 415);
  await request('POST', 'entry', { path: 'notes', type: 'folder' }, 201);
  await request('PATCH', 'entry', { path: 'notes', newPath: 'notes/sub' }, 400);
  await request('PATCH', 'entry', { path: 'notes', newPath: 'broken.md' }, 409);
  const outside = path.join(base, 'safe');
  await fs.mkdir(outside);
  await fs.symlink(
    outside,
    path.join(root, 'shortcut'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await request('POST', 'entry', { path: 'shortcut/new.md', type: 'file' }, 403);
  assert.deepEqual(await fs.readdir(outside), []);
});
