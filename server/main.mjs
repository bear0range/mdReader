import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createWorkspaceService } from './workspace.mjs';
import { desktopInbox } from './desktop-open.mjs';
import { createAIService } from './ai.mjs';
import { createUpdateService } from './updates.mjs';
import { maxSkinUploadBytes, skinLibrary } from './skins.mjs';
import { makeExport } from './export.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.basename(here) === 'server' ? path.dirname(here) : here;
const dist = path.resolve(process.env.MOYE_DIST || path.join(appDir, 'dist'));
const dataDir = path.resolve(
  process.env.MOYE_DATA_DIR ||
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'MoyeEditor'),
);
const workspace = await createWorkspaceService({
  dataDir,
  initialRoot: process.env.MOYE_WORKSPACE,
  fileSession: process.env.MOYE_FILE_SESSION === '1',
});
const inbox = process.env.MOYE_FILE_SESSION === '1' ? desktopInbox(dataDir) : null;
// A new file window starts with the user's editor and model preferences. Separate
// writable profiles keep simultaneous windows from overwriting each other's state.
const baseProfile = inbox && process.env.MOYE_BASE_DATA_DIR;
if (baseProfile && path.resolve(baseProfile) !== dataDir) {
  try {
    await fs.copyFile(
      path.join(baseProfile, 'assistant-v1.json'),
      path.join(dataDir, 'assistant-v1.json'),
      fs.constants.COPYFILE_EXCL,
    );
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EEXIST') throw error;
  }
}
const ai = await createAIService({ dataDir, credentialDir: baseProfile || dataDir });
const updates = await createUpdateService({ dataDir });
const fail = (code, msg) => {
  throw Object.assign(new Error(msg), { status: code });
};
const json = (res, value) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
};
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
};
let prefs = {},
  prefQueue = Promise.resolve();
const prefPath = path.join(dataDir, 'ui-v1.json');
try {
  prefs = JSON.parse(await fs.readFile(prefPath, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  if (baseProfile) {
    try {
      const mainPrefs = JSON.parse(await fs.readFile(path.join(baseProfile, 'ui-v1.json'), 'utf8'));
      for (const key of ['moye.v1.theme', 'moye.v1.source']) {
        if (typeof mainPrefs[key] === 'string') prefs[key] = mainPrefs[key];
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
async function readBody(req, maxBytes = 32 * 1024 * 1024) {
  if (['GET', 'HEAD'].includes(req.method)) return {};
  if (!/^application\/json\b/i.test(req.headers['content-type'] || ''))
    fail(415, '需要 application/json');
  const chunks = [];
  let length = 0;
  if (Number(req.headers['content-length']) > maxBytes) fail(413, '内容过大');
  for await (const part of req) {
    length += part.length;
    if (length > maxBytes) fail(413, '内容过大');
    chunks.push(part);
  }
  if (!length) return {};
  try {
    const b = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw Error();
    return b;
  } catch {
    fail(400, 'JSON 格式无效');
  }
}
const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host,
      port = server.address().port;
    const localHosts = ['127.0.0.1:' + port, 'localhost:' + port];
    if (
      !localHosts.includes(host) &&
      !(process.env.MOYE_DEV === '1' && ['localhost:5173', '127.0.0.1:5173'].includes(host))
    )
      fail(403, '仅允许本机地址');
    const url = new URL(req.url, 'http://' + host);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname.startsWith('/api/')) {
      const origin = req.headers.origin;
      const origins = localHosts.map((h) => 'http://' + h);
      if (process.env.MOYE_DEV === '1')
        origins.push('http://127.0.0.1:5173', 'http://localhost:5173');
      if (
        (origin && !origins.includes(origin)) ||
        ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])
      )
        fail(403, '请求来源未获允许');
      if (url.pathname === '/api/skins') {
        const body = await readBody(req, maxSkinUploadBytes);
        return json(res, skinLibrary(baseProfile || dataDir, req.method, body));
      }
      const body = await readBody(req);
      if (inbox && url.pathname === '/api/desktop/open-requests') {
        if (req.method === 'GET') return json(res, { requests: await inbox.list() });
        if (req.method === 'DELETE') {
          await inbox.acknowledge(body.id);
          return json(res, { ok: true });
        }
        fail(405, '请求方法无效');
      }
      if (url.pathname === '/api/workspace/choose' && req.method === 'POST') {
        if (process.platform !== 'win32') fail(501, '此平台请直接输入目录路径');
        const picker =
          "[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms;$d=New-Object Windows.Forms.FolderBrowserDialog;$d.ShowNewFolderButton=$true;$d.Description='Select Markdown workspace';try{if($d.ShowDialog() -eq 'OK'){[Console]::Write($d.SelectedPath)}}finally{$d.Dispose()}";
        const { stdout } = await promisify(execFile)(
          'powershell.exe',
          ['-NoProfile', '-STA', '-Command', picker],
          { windowsHide: true, timeout: 300000 },
        );
        return json(res, { root: stdout.trim() || null });
      }
      if (
        (await workspace.handle(req, res, url, body)) ||
        (await ai.handle(req, res, url, body)) ||
        (await updates.handle(req, res, url, body))
      )
        return;
      if (url.pathname === '/api/preferences') {
        if (req.method === 'PUT') {
          if (
            typeof body.key !== 'string' ||
            !/^moye\.v1\.(theme$|source$|tabs:|last:)/.test(body.key) ||
            body.key.length > 4096 ||
            (body.value !== null && (typeof body.value !== 'string' || body.value.length > 65536))
          )
            fail(400, '偏好设置无效');
          const write = prefQueue.then(async () => {
            const next = { ...prefs };
            if (body.value === null) delete next[body.key];
            else next[body.key] = body.value;
            const serialized = JSON.stringify(next);
            if (serialized.length > 4e6) fail(413, '偏好设置过大');
            await fs.writeFile(prefPath + '.tmp', serialized);
            await fs.rename(prefPath + '.tmp', prefPath);
            prefs = next;
          });
          prefQueue = write.catch(() => {});
          await write;
          return json(res, { ok: true });
        }
        if (req.method === 'GET') return json(res, prefs);
      }
      if (url.pathname === '/api/export' && req.method === 'POST') {
        const bytes = await makeExport(body, {
          workspace,
          root: url.searchParams.get('root'),
          appDir,
        });
        res.setHeader(
          'Content-Type',
          {
            pdf: 'application/pdf',
            docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            html: 'text/html; charset=utf-8',
          }[body.format],
        );
        res.setHeader('Content-Disposition', 'attachment');
        res.end(bytes);
        return;
      }
      fail(404, '接口不存在');
    }
    if (!['GET', 'HEAD'].includes(req.method)) fail(405, '请求方法无效');
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(dist, '.' + relative);
    if (!file.startsWith(dist + path.sep)) fail(403, '文件路径无效');
    const bytes = await fs.readFile(file);
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch (e) {
    if (res.headersSent || res.destroyed) return;
    res.statusCode = e.status || { ENOENT: 404, EISDIR: 404, EACCES: 403 }[e.code] || 500;
    if (res.statusCode === 500) console.error('Request failed:', e.code || e.name, e.message);
    json(res, {
      error: e.status
        ? e.message
        : res.statusCode === 404
          ? '未找到文件'
          : '操作失败，请查看本地服务日志',
    });
  }
});
server.listen(Number(process.env.MOYE_PORT ?? 4174), '127.0.0.1', () =>
  console.log(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port })),
);
