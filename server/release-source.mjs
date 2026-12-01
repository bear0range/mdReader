import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import https from 'node:https';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const run = promisify(execFile);
export const githubFeed = 'github://bear0range/mdReader';
const repo = 'bear0range/mdReader';
const api = 'https://api.github.com/repos/' + repo + '/releases/';
const assetHosts = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export function problem(code, message) {
  return Object.assign(new Error(message), { updateCode: code });
}

// Apply proxy policy to update requests only. Never pass asset query strings
// or authorization headers to the system proxy resolver.
export async function proxySettings(origin) {
  const proxy =
    process.env.https_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.http_proxy ||
    process.env.HTTP_PROXY;
  if (proxy) return { HTTPS_PROXY: proxy, NO_PROXY: process.env.no_proxy || process.env.NO_PROXY };
  if (process.platform !== 'win32') return {};
  const command =
    '$u=[Uri]$env:MOYE_PROXY_ORIGIN;$p=[Net.WebRequest]::GetSystemWebProxy();' +
    'if(!$p.IsBypassed($u)){[Console]::Write($p.GetProxy($u).AbsoluteUri)}';
  const { stdout } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', command],
    {
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, MOYE_PROXY_ORIGIN: origin },
    },
  );
  return { HTTPS_PROXY: stdout.trim() || undefined };
}

export async function requestRelease(url, { headers = {}, signal }) {
  const agent = new https.Agent({
    proxyEnv: await proxySettings(new URL(url).origin),
    keepAlive: false,
  });
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, headers, signal }, (res) => {
      res.once('close', () => agent.destroy());
      resolve({
        status: res.statusCode,
        headers: new Headers(res.headers),
        body: Readable.toWeb(res),
      });
    });
    req.once('error', (error) => {
      agent.destroy();
      reject(error);
    });
  });
}

function filePath(raw) {
  const url = new URL(raw);
  if (
    url.protocol !== 'file:' ||
    url.hostname ||
    url.search ||
    url.hash ||
    /^\/[\\/]/.test(url.pathname)
  )
    throw problem('channel', '离线更新地址需要指向本机文件。');
  return fileURLToPath(url);
}

async function* limited(stream, limit) {
  let size = 0;
  for await (const item of stream) {
    size += item.length;
    if (size > limit) throw problem('integrity', '发布文件大小超过限制。');
    yield item;
  }
}

async function decodeJSON(stream, limit) {
  const chunks = [];
  for await (const chunk of limited(stream, limit)) chunks.push(chunk);
  try {
    return JSON.parse(
      Buffer.concat(chunks)
        .toString('utf8')
        .replace(/^\uFEFF/, ''),
    );
  } catch {
    throw problem('channel', '发布服务没有返回有效的 JSON 文件。');
  }
}

async function get(request, url, headers = {}, timeout = 60000) {
  try {
    return await request(url, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw problem('network', '无法连接发布服务器，请检查网络与 HTTPS 代理设置后重试。');
  }
}

async function httpError(response, github) {
  await response.body?.cancel();
  const status = response.status;
  if (github) {
    if (
      status === 429 ||
      (status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' ||
          response.headers.has('retry-after')))
    )
      throw problem('rate_limited', 'GitHub 请求额度暂时受限，请稍后重试。');
    if (status === 401) throw problem('auth_invalid', 'GitHub 拒绝了访问令牌，请检查是否已过期。');
    if (status === 403)
      throw problem(
        'access_denied',
        'GitHub 拒绝访问，请确认令牌具有该私有仓库的 Contents 读取权限。',
      );
    if (status === 404)
      throw problem(
        'release_not_found',
        'GitHub 未找到可读的发布资源，请检查仓库权限和已发布的稳定版。',
      );
  }
  throw problem('network', '发布服务器响应 HTTP ' + status + '，请稍后重试。');
}

async function githubAsset(request, asset, token) {
  // Build API URLs from validated numeric IDs, never from metadata URLs.
  const timeout = asset.name === 'release.json' ? 60000 : 30 * 60 * 1000;
  let response = await get(
    request,
    api + 'assets/' + asset.id,
    githubHeaders(token, 'application/octet-stream'),
    timeout,
  );
  for (
    let redirects = 0;
    redirects < 4 && [301, 302, 303, 307, 308].includes(response.status);
    redirects++
  ) {
    const location = URL.parse(response.headers.get('location') ?? '');
    await response.body?.cancel();
    if (
      !location ||
      location.protocol !== 'https:' ||
      !assetHosts.has(location.hostname) ||
      location.username ||
      location.password ||
      location.port
    ) {
      throw problem('channel', 'GitHub 资产重定向到了不受信任的地址。');
    }
    // A signed CDN URL authorizes this individual download. Never forward the API token.
    response = await get(request, location.href, {}, timeout);
  }
  if (response.status !== 200) await httpError(response, true);
  return response.body;
}

function githubHeaders(token, accept) {
  return {
    Accept: accept,
    Authorization: 'Bearer ' + token,
    'User-Agent': 'Moye-Desktop-Updater',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function assetNamed(release, name) {
  const matches = release.assets.filter((a) => a?.name === name);
  if (
    matches.length !== 1 ||
    !Number.isSafeInteger(matches[0].id) ||
    matches[0].id <= 0 ||
    matches[0].state !== 'uploaded'
  ) {
    throw problem('channel', 'GitHub 稳定版缺少可用的 ' + name + ' 资产。');
  }
  return matches[0];
}

async function githubRelease(token, request) {
  const result = await get(
    request,
    api + 'latest',
    githubHeaders(token, 'application/vnd.github+json'),
  );
  if (result.status !== 200) await httpError(result, true);
  const release = await decodeJSON(result.body, 1024 * 1024);
  if (
    !release ||
    release.draft !== false ||
    release.prerelease !== false ||
    !/^v\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(release.tag_name) ||
    !Array.isArray(release.assets)
  )
    throw problem('channel', 'GitHub 的最新发布缺少有效的稳定版本标签。');
  const manifestAsset = assetNamed(release, 'release.json');
  const envelope = await decodeJSON(await githubAsset(request, manifestAsset, token), 16384);
  return {
    envelope,
    bind(manifest) {
      const name = 'Moye-' + manifest.version + '-win-x64-Setup.exe';
      const downloadURL =
        'https://github.com/' + repo + '/releases/download/' + release.tag_name + '/' + name;
      if (release.tag_name !== 'v' + manifest.version || manifest.url !== downloadURL)
        throw problem('integrity', '签名清单与 GitHub 发布标签或安装包名称不匹配。');
      const installer = assetNamed(release, name);
      if (installer.size !== manifest.size)
        throw problem('integrity', 'GitHub 安装包大小与签名清单不一致。');
      return async () => limited(await githubAsset(request, installer, token), manifest.size);
    },
  };
}

export function releaseChannel(feed) {
  if (feed === githubFeed) return 'github';
  const protocol = URL.parse(feed)?.protocol;
  return protocol === 'file:' ? 'file' : protocol === 'https:' ? 'https' : 'none';
}

function webURL(raw) {
  const url = URL.parse(raw);
  if (url?.protocol !== 'https:' || url.username || url.password)
    throw problem('channel', '发布地址须使用 HTTPS。');
  return url.href;
}

export async function selectReleaseSource(release, token, request) {
  let feed = release.feed;
  const channel = releaseChannel(feed);
  if (channel === 'github' && token)
    return { channel, discover: () => githubRelease(token, request) };
  if (channel === 'github') {
    if (release.offlineFeed) {
      feed = release.offlineFeed;
      try {
        await fs.access(filePath(feed));
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        feed = null;
      }
    } else feed = null;
    if (!feed)
      throw problem(
        'auth_required',
        '请配置具备该私有仓库 Contents 读取权限的 GitHub 令牌，以检查在线更新。',
      );
  }
  const file = releaseChannel(feed) === 'file';
  async function stream(raw, timeout) {
    if (file && releaseChannel(raw) === 'file') return createReadStream(filePath(raw));
    if (channel === 'github') throw problem('channel', '签名离线清单需要引用本机安装包。');
    const response = await get(request, webURL(raw), {}, timeout);
    if (response.status !== 200) await httpError(response, false);
    return response.body;
  }
  return {
    channel: file ? 'file' : 'https',
    async discover() {
      const envelope = await decodeJSON(await stream(feed), 16384);
      return {
        envelope,
        bind: (manifest) => async () =>
          limited(await stream(manifest.url, 30 * 60 * 1000), manifest.size),
      };
    },
  };
}
