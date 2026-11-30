import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const md = /\.(md|markdown|mdown|mkd)$/i;
const maxBytes = 16 * 1024 * 1024;
const guide = `# 开始写作

这是工作区里的第一篇 Markdown 文档。可以在这里试写，也可以新建文稿。

## 从一个想法开始

写下一句话，给它加上标题，再把相关内容移进同一个文件夹。修改会保存到本机的 Markdown 文件。

## 今天的清单

- [ ] 新建我的第一篇文稿
- [ ] 试用源码与排版视图
- [ ] 从大纲跳转到一个标题

> 写作从一个值得记住的念头开始。
`;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Explorer and the main workspace can run in different Windows processes. Serialize
// their revision check and replacement of the same file. The OS releases a pipe
// when its owner exits, including after a crash; no lockfile is left in the document folder.
async function saveWithLock(file, operation) {
  if (process.platform !== 'win32') return operation();
  const pipe = '\\\\.\\pipe\\moye-save-' + hash(file.toUpperCase());
  const deadline = Date.now() + 5000;
  for (;;) {
    const guard = net.createServer((socket) => socket.destroy());
    try {
      guard.listen(pipe);
      await once(guard, 'listening');
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (Date.now() >= deadline) fail(409, '另一个窗口正在保存此文件，请稍后重试');
      await delay(25);
      continue;
    }
    try {
      return await operation();
    } finally {
      await new Promise((resolve) => guard.close(resolve));
    }
  }
}

async function info(p) {
  try {
    return await fs.lstat(p);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function relativeName(value) {
  if (typeof value !== 'string' || value.length > 2048) fail(400, '路径无效');
  const parts = value.split('/');
  if (
    parts.some(
      (p, index) =>
        !p ||
        (p.startsWith('.') && !(index === parts.length - 1 && md.test(p))) ||
        /[. ]$/.test(p) ||
        /[<>:"|?*\\\x00-\x1f]/.test(p) ||
        /^(con|nul|prn|aux|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(p),
    )
  ) {
    fail(400, '请使用有效的工作区相对路径');
  }
  return value;
}

function within(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// Refuse every symbolic link in a document path, including the final file.
async function target(root, relative, mayBeNew = false) {
  relativeName(relative);
  const parts = relative.split('/');
  let p = root;
  for (const [i, part] of parts.entries()) {
    p = path.join(p, part);
    const st = await info(p);
    if (!st) {
      if (mayBeNew && i === parts.length - 1) return p;
      fail(404, '文件或文件夹不存在');
    }
    if (st.isSymbolicLink()) fail(403, '无法访问链接路径');
    if (i < parts.length - 1 && !st.isDirectory()) fail(400, '上级路径不是文件夹');
  }
  return p;
}

function contentString(s) {
  if (typeof s !== 'string') fail(400, '缺少文档内容');
  if (Buffer.byteLength(s) > maxBytes) fail(413, '文档超过 16 MiB');
  return s;
}

async function readDocument(root, name) {
  relativeName(name);
  if (!md.test(name)) fail(400, '请选择 Markdown 文件');
  const p = await target(root, name);
  const stat = await fs.stat(p);
  if (!stat.isFile()) fail(400, '请选择普通文件');
  if (stat.size > maxBytes) fail(413, '文档超过 16 MiB');
  const bytes = await fs.readFile(p);
  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail(415, '文档需要使用 UTF-8 编码');
  }
  return { content, revision: hash(bytes), path: name };
}

async function atomicWrite(p, content) {
  const tmp = path.join(path.dirname(p), '.mdreader-' + randomUUID() + '.tmp');
  const handle = await fs.open(tmp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, p);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

async function readJson(p, fallback) {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function json(res, data, status = 200) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(data));
  return true;
}

async function tree(root, prefix = '', siblingsOnly = false) {
  const entries = await fs.readdir(path.join(root, prefix), { withFileTypes: true });
  const list = [];
  for (const e of entries) {
    if ((e.name.startsWith('.') && !(e.isFile() && md.test(e.name))) || e.isSymbolicLink())
      continue;
    const name = prefix ? prefix + '/' + e.name : e.name;
    try {
      relativeName(name);
    } catch {
      continue;
    }
    if (e.isDirectory() && !siblingsOnly) {
      try {
        list.push({ type: 'folder', path: name, name: e.name, children: await tree(root, name) });
      } catch (error) {
        if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(error.code)) throw error;
      }
    } else if (e.isFile() && md.test(name)) list.push({ type: 'file', path: name, name: e.name });
  }
  return list.sort(
    (a, b) =>
      Number(b.type === 'folder') - Number(a.type === 'folder') ||
      a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
  );
}

function imageFormat(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    return ['png', 'image/png'];
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return ['jpg', 'image/jpeg'];
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return ['gif', 'image/gif'];
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    return ['webp', 'image/webp'];
  fail(415, '支持 PNG、JPEG、GIF 和 WebP 图片');
}

export async function createWorkspaceService({ dataDir, initialRoot, fileSession = false }) {
  await fs.mkdir(dataDir, { recursive: true });
  dataDir = await fs.realpath(dataDir);
  const privateRoot = path.join(dataDir, 'storage');
  await fs.mkdir(privateRoot, { recursive: true });
  const configFile = path.join(privateRoot, 'workspace.json');
  let config = await readJson(configFile, { recentRoots: [] });
  const defaultRoot = path.join(dataDir, '文稿');
  const desktopRoot = fileSession ? await fs.realpath(initialRoot) : null;
  // A file on a drive root or in the user's home is editable without treating its
  // entire subtree as a workspace. The regular workspace picker retains its boundary.
  const shallowRoot =
    desktopRoot &&
    (within(desktopRoot, privateRoot) || desktopRoot === path.parse(desktopRoot).root)
      ? desktopRoot
      : null;
  let root;
  async function openRoot(p) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) fail(400, '请输入文件夹的绝对路径');
    const resolved = await fs.realpath(p);
    if (
      within(privateRoot, resolved) ||
      (resolved !== shallowRoot &&
        (within(resolved, privateRoot) || resolved === path.parse(resolved).root))
    ) {
      fail(403, '请选择独立的文稿文件夹');
    }
    if (!(await fs.stat(resolved)).isDirectory()) fail(400, '工作区需要是文件夹');
    const next = {
      recentRoots: [resolved, ...config.recentRoots.filter((r) => r !== resolved)].slice(0, 12),
    };
    await atomicWrite(configFile, JSON.stringify(next));
    config = next;
    root = resolved;
  }
  const chosen = initialRoot ?? config.recentRoots.find(Boolean);
  if (initialRoot || (chosen && (await info(chosen)))) await openRoot(chosen);
  else {
    const firstUse = !(await info(defaultRoot));
    await fs.mkdir(defaultRoot, { recursive: true });
    if (firstUse) await fs.writeFile(path.join(defaultRoot, '开始写作.md'), guide, { flag: 'wx' });
    await openRoot(defaultRoot);
  }

  function workspaceView(startup = false) {
    return tree(root, '', root === shallowRoot || (startup && root === desktopRoot)).then(
      (entries) => ({
        root,
        name: path.basename(root) || root,
        tree: entries,
        recentRoots: config.recentRoots,
        ...(desktopRoot && { desktopRoot }),
      }),
    );
  }

  // The mirrored hierarchy allows renaming all the history and drafts when a folder moves.
  function docState(name) {
    return path.join(privateRoot, hash(root), relativeName(name));
  }
  function draftPath(name) {
    return path.join(docState(name), '.draft.json');
  }
  async function history(name) {
    const dir = path.join(docState(name), '.versions');
    const versions = (await info(dir)) ? await fs.readdir(dir) : [];
    return versions
      .filter((id) => /^\d{13}-[0-9a-f-]{36}\.md$/.test(id))
      .sort()
      .reverse()
      .map((id) => ({ id, createdAt: new Date(Number(id.slice(0, 13))).toISOString() }));
  }
  async function save(name, content, revision) {
    contentString(content);
    return saveWithLock(await target(root, name), () => saveRevision(name, content, revision));
  }
  async function saveRevision(name, content, revision) {
    const previous = await readDocument(root, name);
    if (revision !== previous.revision) fail(409, '文件已发生变化，请先保留草稿并重新读取');
    const nextRevision = hash(content);
    if (nextRevision !== revision) {
      const dir = path.join(docState(name), '.versions');
      await fs.mkdir(dir, { recursive: true });
      await atomicWrite(path.join(dir, Date.now() + '-' + randomUUID() + '.md'), previous.content);
      await atomicWrite(await target(root, name), content);
      for (const v of (await history(name)).slice(50)) await fs.unlink(path.join(dir, v.id));
    }
    const draft = await readJson(draftPath(name), null);
    if (draft?.content === content) await fs.rm(draftPath(name), { force: true });
    return { path: name, revision: nextRevision };
  }
  async function ownedEntry(name) {
    const p = await target(root, name);
    const st = await fs.stat(p);
    if (root === shallowRoot && st.isDirectory()) fail(403, '请在独立工作区中管理文件夹');
    if (!st.isDirectory() && !(st.isFile() && md.test(name)))
      fail(403, '只能管理 Markdown 文档和文稿文件夹');
    return { p, dir: st.isDirectory() };
  }
  async function carryImportedImages(name, destination) {
    const parent = path.posix.dirname(name);
    const nextParent = path.posix.dirname(destination);
    if (parent === nextParent) return;
    const sources = new Set();
    const collect = (text) => {
      for (const match of text.matchAll(/\bassets\/([a-f0-9]{64}\.(?:png|jpg|gif|webp))\b/g))
        sources.add(match[1]);
    };
    collect((await readDocument(root, name)).content);
    const draft = await readJson(draftPath(name), null);
    if (draft) collect(draft.content);
    for (const version of await history(name))
      collect(await fs.readFile(path.join(docState(name), '.versions', version.id), 'utf8'));
    for (const file of sources) {
      const current = path.posix.join(parent, 'assets', file);
      if (!(await info(path.join(root, current)))) continue;
      const source = await target(root, current);
      const nextDir = path.posix.join(nextParent, 'assets');
      await fs.mkdir(await target(root, nextDir, true), { recursive: true });
      const to = await target(root, path.posix.join(nextDir, file), true);
      try {
        await fs.copyFile(source, to, fs.constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (hash(await fs.readFile(source)) !== hash(await fs.readFile(to)))
          fail(409, '目标目录中存在不同内容的同名图片');
      }
    }
  }
  async function dispatch(req, res, url, body) {
    const route = req.method + ' ' + url.pathname;
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '请求格式无效');
    if (route !== 'POST /api/workspace' && (await fs.realpath(root)) !== root)
      fail(403, '工作区路径已更改，请重新选择');
    const expectedRoot = url.searchParams.get('root');
    if (expectedRoot !== null && expectedRoot !== root) fail(409, '工作区已切换，请重新打开文档');
    const name = req.method === 'GET' ? url.searchParams.get('path') : body?.path;
    if (root === shallowRoot) {
      for (const value of [name, body.newPath]) {
        if (typeof value !== 'string') continue;
        const localAsset = route === 'GET /api/asset' && /^assets\/[^/]+$/.test(value);
        if (value.includes('/') && !localAsset) fail(403, '此窗口仅打开当前目录的文稿');
      }
      if (route === 'POST /api/entry' && body.type === 'folder')
        fail(403, '请在独立工作区中管理文件夹');
    }
    switch (route) {
      case 'GET /api/workspace':
        return json(res, await workspaceView(url.searchParams.get('startup') === '1'));
      case 'POST /api/workspace':
        await openRoot(body.root);
        return json(res, await workspaceView());
      case 'GET /api/file':
        return json(res, {
          ...(await readDocument(root, name)),
          draft: await readJson(draftPath(name), null),
        });
      case 'PUT /api/file':
        return json(res, await save(name, body.content, body.revision));
      case 'POST /api/entry': {
        const p = await target(root, name, true);
        if (await info(p)) fail(409, '名称已存在');
        if (body.type === 'folder') await fs.mkdir(p);
        else if (body.type === 'file' && md.test(name))
          await fs.writeFile(p, contentString(body.content ?? ''), { flag: 'wx' });
        else fail(400, '请选择文件夹或使用 Markdown 扩展名');
        return json(res, { path: name }, 201);
      }
      case 'PATCH /api/entry': {
        const { p, dir } = await ownedEntry(name);
        const dest = await target(root, body.newPath, true);
        if (await info(dest)) fail(409, '目标名称已存在');
        if ((!dir && !md.test(dest)) || within(p, dest)) fail(400, '移动目标无效');
        const fromState = docState(name),
          toState = docState(body.newPath);
        if (!dir) await carryImportedImages(name, body.newPath);
        await fs.rename(p, dest);
        try {
          if (await info(fromState)) {
            await fs.mkdir(path.dirname(toState), { recursive: true });
            await fs.rename(fromState, toState);
          }
        } catch (error) {
          await fs.rename(dest, p);
          throw error;
        }
        return json(res, { path: body.newPath });
      }
      case 'DELETE /api/entry': {
        const { p } = await ownedEntry(name);
        const trash = path.join(root, '.mdreader-trash');
        const ts = await info(trash);
        if (ts && (!ts.isDirectory() || ts.isSymbolicLink())) fail(403, '工作区回收目录不可用');
        await fs.mkdir(trash, { recursive: true });
        const bin = path.join(trash, randomUUID());
        await fs.mkdir(bin);
        const dest = path.join(bin, path.basename(p));
        await fs.writeFile(
          path.join(bin, '.origin.json'),
          JSON.stringify({ path: name, deletedAt: new Date().toISOString() }),
        );
        await fs.rename(p, dest);
        const fromState = docState(name);
        try {
          if (await info(fromState))
            await fs.rename(fromState, path.join(privateRoot, 'deleted-' + path.basename(bin)));
        } catch (error) {
          await fs.rename(dest, p);
          throw error;
        }
        return json(res, { ok: true });
      }
      case 'PUT /api/draft': {
        await readDocument(root, name);
        if (!/^[0-9a-f]{64}$/.test(body.baseRevision)) fail(400, '草稿缺少基础版本');
        const draft = {
          content: contentString(body.content),
          baseRevision: body.baseRevision,
          updatedAt: new Date().toISOString(),
        };
        await fs.mkdir(docState(name), { recursive: true });
        await atomicWrite(draftPath(name), JSON.stringify(draft));
        return json(res, { ok: true });
      }
      case 'DELETE /api/draft':
        await readDocument(root, name);
        await fs.rm(draftPath(name), { force: true });
        return json(res, { ok: true });
      case 'GET /api/history':
        await readDocument(root, name);
        return json(res, { versions: await history(name) });
      case 'POST /api/history/restore': {
        await readDocument(root, name);
        if (!(await history(name)).some((v) => v.id === body.id)) fail(404, '历史版本不存在');
        const content = await fs.readFile(path.join(docState(name), '.versions', body.id), 'utf8');
        const saved = await save(name, content, body.revision);
        await fs.rm(draftPath(name), { force: true });
        return json(res, { ...saved, content });
      }
      case 'POST /api/asset': {
        await readDocument(root, name);
        if (typeof body.data !== 'string' || body.data.length > Math.ceil(maxBytes / 3) * 4)
          fail(413, '图片数据缺失或超过 16 MiB');
        const bytes = Buffer.from(body.data, 'base64');
        if (bytes.toString('base64') !== body.data) fail(400, '图片数据格式错误');
        const [ext] = imageFormat(bytes);
        const assets = path.posix.join(path.posix.dirname(name), 'assets');
        const dir = await target(root, assets, true);
        await fs.mkdir(dir, { recursive: true });
        const file = hash(bytes) + '.' + ext;
        const dest = await target(root, assets + '/' + file, true);
        if (!(await info(dest))) await atomicWrite(dest, bytes);
        return json(res, { url: 'assets/' + file }, 201);
      }
      case 'GET /api/asset': {
        const p = await target(root, name);
        if (!/\.(png|jpe?g|gif|webp)$/i.test(p)) fail(415, '不支持此图片格式');
        const st = await fs.stat(p);
        if (!st.isFile() || st.size > maxBytes) fail(413, '图片不可读取或过大');
        const bytes = await fs.readFile(p);
        const [, mime] = imageFormat(bytes);
        res.writeHead(200, {
          'content-type': mime,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
        });
        res.end(bytes);
        return true;
      }
      default:
        return false;
    }
  }
  let queue = Promise.resolve();
  return {
    async handle(req, res, url, body = {}) {
      if (
        ![
          '/api/workspace',
          '/api/file',
          '/api/entry',
          '/api/draft',
          '/api/history',
          '/api/history/restore',
          '/api/asset',
        ].includes(url.pathname)
      )
        return false;
      const run = queue.then(() => dispatch(req, res, url, body));
      queue = run.catch(() => {});
      try {
        return await run;
      } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes(error.code)) fail(404, '文件或文件夹不存在');
        if (['EEXIST', 'ENOTEMPTY', 'EBUSY'].includes(error.code))
          fail(409, '目标已存在或正被使用');
        if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) fail(403, '文件或文件夹权限不足');
        throw error;
      }
    },
  };
}
