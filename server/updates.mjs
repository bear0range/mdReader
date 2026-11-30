import fs from 'node:fs/promises';
import { createReadStream, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import appPackage from '../package.json' with { type: 'json' };

const run = promisify(execFile);
const maxInstaller = 512 * 1024 * 1024;
const versionFormat = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

function newer(candidate, current) {
  const previous = current.split('.').map(Number);
  for (const [index, part] of candidate.split('.').map(Number).entries()) {
    if (part !== previous[index]) return part > previous[index];
  }
  return false;
}

async function* readURL(raw, limit, localFeed) {
  const url = new URL(raw);
  let stream;
  if (url.protocol === 'file:' && localFeed && !url.hostname) {
    stream = createReadStream(fileURLToPath(url));
  } else if (url.protocol === 'https:' && !url.username && !url.password) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error('发布服务器响应 ' + response.status);
    stream = response.body;
  } else {
    throw new Error('发布地址须使用 HTTPS 或本地离线发布目录');
  }
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw new Error('更新文件大小超过限制');
    yield chunk;
  }
}

function readRelease() {
  if (!process.env.MOYE_RELEASE_FILE) return { version: appPackage.version };
  return JSON.parse(readFileSync(process.env.MOYE_RELEASE_FILE, 'utf8').replace(/^\uFEFF/, ''));
}

async function installSetup(file, installRoot, version) {
  await run(file, ['--quiet', '--root', installRoot, '--no-shortcut', '--update', version], {
    windowsHide: true,
    timeout: 300000,
  });
}

export function createUpdateService({
  dataDir,
  release = readRelease(),
  installRoot = process.env.MOYE_INSTALL_ROOT,
  install = installSetup,
}) {
  const configured = Boolean(installRoot && release.feed && release.publicKey);
  let status = {
    version: release.version,
    state: configured ? 'idle' : 'unconfigured',
    message: configured
      ? '启动时自动检查已签名的版本。'
      : '此构建未连接发布渠道，可用新版安装包升级。',
  };
  let active;
  const state = (name, message) => (status = { ...status, state: name, message });

  async function prepare(manual) {
    state('checking', '正在检查更新…');
    const localFeed = new URL(release.feed).protocol === 'file:';
    const chunks = [];
    for await (const chunk of readURL(release.feed, 16384, localFeed)) chunks.push(chunk);
    const { payload, signature } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const key = createPublicKey(release.publicKey);
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      typeof payload !== 'string' ||
      typeof signature !== 'string' ||
      !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))
    ) {
      throw new Error('发布清单签名无效');
    }
    const manifest = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
    if (
      !versionFormat.test(manifest.version) ||
      !versionFormat.test(release.version) ||
      !Number.isSafeInteger(manifest.size) ||
      manifest.size <= 0 ||
      manifest.size > maxInstaller ||
      !/^[0-9a-f]{64}$/.test(manifest.sha256)
    )
      throw new Error('发布清单格式错误');
    if (!newer(manifest.version, release.version)) return state('current', '当前已是最新版本。');
    if (!manual) {
      const rejected = await fs
        .readFile(path.join(installRoot, 'rejected-version.txt'), 'utf8')
        .catch((err) => {
          if (err.code === 'ENOENT') return '';
          throw err;
        });
      if (rejected.trim() === manifest.version) {
        return state(
          'rollback',
          manifest.version + ' 启动失败，已保留上一版。点击检查更新可重新安装。',
        );
      }
    }

    state('downloading', '正在下载并验证 ' + manifest.version + '…');
    const cache = path.join(dataDir, 'updates');
    await fs.mkdir(cache, { recursive: true });
    const stage = await fs.mkdtemp(path.join(cache, 'download-'));
    try {
      const installer = path.join(stage, 'Moye-Setup.exe');
      const hash = createHash('sha256');
      const output = await fs.open(installer, 'wx');
      let length = 0;
      try {
        for await (const chunk of readURL(manifest.url, manifest.size, localFeed)) {
          hash.update(chunk);
          await output.writeFile(chunk);
          length += chunk.length;
        }
        await output.sync();
      } finally {
        await output.close();
      }
      if (length !== manifest.size || hash.digest('hex') !== manifest.sha256)
        throw new Error('安装包完整性校验失败');
      await install(installer, installRoot, manifest.version);
      return state('ready', manifest.version + ' 已验证并安装，重新打开墨页后生效。');
    } finally {
      await fs.rm(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  function check(manual = false) {
    if (!configured || status.state === 'ready') return Promise.resolve(status);
    if (!active)
      active = prepare(manual)
        .catch((err) => state('error', '检查失败：' + err.message))
        .finally(() => {
          active = undefined;
        });
    return active;
  }

  if (configured) {
    setTimeout(check, 3000).unref();
    setInterval(check, 24 * 3600 * 1000).unref();
  }
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/updates' && url.pathname !== '/api/updates/check') return false;
      const action = url.pathname.endsWith('/check');
      const valid = req.method === (action ? 'POST' : 'GET');
      const result = valid ? (action ? await check(true) : status) : { error: '不支持此请求方法' };
      res.writeHead(valid ? 200 : 405, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(result));
      return true;
    },
  };
}
