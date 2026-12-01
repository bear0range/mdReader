import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import appPackage from '../package.json' with { type: 'json' };
import { problem, releaseChannel, requestRelease, selectReleaseSource } from './release-source.mjs';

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

function verifyManifest(envelope, release) {
  const { payload, signature } = envelope ?? {};
  const key = createPublicKey(release.publicKey);
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    typeof payload !== 'string' ||
    typeof signature !== 'string' ||
    !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))
  )
    throw problem('integrity', '发布清单签名无效。');
  const manifest = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
  if (
    !versionFormat.test(manifest?.version) ||
    !versionFormat.test(release.version) ||
    !Number.isSafeInteger(manifest.size) ||
    manifest.size <= 0 ||
    manifest.size > maxInstaller ||
    !/^[0-9a-f]{64}$/.test(manifest.sha256) ||
    typeof manifest.url !== 'string'
  )
    throw problem('channel', '发布清单格式错误。');
  return manifest;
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
  request = requestRelease,
  environment = process.env,
  firstCheckMs = 3000,
  checkIntervalMs = 30 * 60 * 1000,
}) {
  const channel = releaseChannel(release.feed);
  const configured = Boolean(installRoot && channel !== 'none' && release.publicKey);
  let sessionToken = '';
  const token = () =>
    channel === 'github'
      ? sessionToken || environment.MOYE_GITHUB_TOKEN || environment.GH_TOKEN || ''
      : '';
  const authorization = () => ({
    authenticated: Boolean(token()),
    tokenSource: sessionToken ? 'session' : token() ? 'environment' : 'none',
  });
  const listeners = new Set();
  let active, pending;
  let status = {
    version: release.version,
    channel,
    activeChannel: channel,
    ...authorization(),
    state: configured ? 'idle' : 'unconfigured',
    message: configured
      ? '启动后将定期检查签名更新。'
      : '此构建未连接发布渠道，可用新版安装包升级。',
  };

  function state(name, message, fields = {}) {
    status = {
      version: release.version,
      channel,
      activeChannel: status.activeChannel,
      ...authorization(),
      state: name,
      message,
      ...fields,
    };
    const event = 'data: ' + JSON.stringify(status) + '\n\n';
    for (const res of listeners) {
      if (!res.destroyed) res.write(event);
    }
    return status;
  }

  async function apply(candidate) {
    const { manifest, download } = candidate;
    const fields = { availableVersion: manifest.version, total: manifest.size, downloaded: 0 };
    const message = '正在下载并验证 ' + manifest.version + '…';
    state('downloading', message, fields);
    const cache = path.join(dataDir, 'updates');
    await fs.mkdir(cache, { recursive: true });
    const stage = await fs.mkdtemp(path.join(cache, 'download-'));
    try {
      const installer = path.join(stage, 'Moye-Setup.exe');
      const hash = createHash('sha256');
      const output = await fs.open(installer, 'wx');
      let lastProgress = 0;
      try {
        for await (const chunk of await download()) {
          hash.update(chunk);
          await output.writeFile(chunk);
          fields.downloaded += chunk.length;
          if (Date.now() - lastProgress >= 250 || fields.downloaded === fields.total) {
            state('downloading', message, fields);
            lastProgress = Date.now();
          }
        }
        await output.sync();
      } finally {
        await output.close();
      }
      if (fields.downloaded !== fields.total || hash.digest('hex') !== manifest.sha256)
        throw problem('integrity', '安装包完整性校验失败。');
      try {
        await install(installer, installRoot, manifest.version);
      } catch {
        throw problem('install', '安装新版失败，请检查磁盘空间、安装目录权限后重试。');
      }
      pending = undefined;
      return state('ready', manifest.version + ' 已验证并安装，重新打开墨页后生效。', fields);
    } finally {
      await fs.rm(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  async function discover(manual) {
    pending = undefined;
    state('checking', '正在检查签名更新…', { activeChannel: channel });
    const source = await selectReleaseSource(release, token(), request);
    status.activeChannel = source.channel;
    const result = await source.discover();
    const manifest = verifyManifest(result.envelope, release);
    const download = result.bind(manifest);
    const offline = channel === 'github' && source.channel === 'file';
    if (!newer(manifest.version, release.version))
      return state(
        'current',
        offline
          ? '本机签名发布目录中没有更新。配置 GitHub 令牌可检查在线版本。'
          : '当前已是最新版本。',
      );
    if (!manual) {
      const rejected = await fs
        .readFile(path.join(installRoot, 'rejected-version.txt'), 'utf8')
        .catch((err) => {
          if (err.code === 'ENOENT') return '';
          throw err;
        });
      if (rejected.trim() === manifest.version)
        return state(
          'rollback',
          manifest.version + ' 启动失败，已保留上一版。点击检查更新可重试。',
          { availableVersion: manifest.version },
        );
    }
    pending = { manifest, download };
    // Previously installed file/HTTPS channels retain the automatic upgrade contract.
    if (channel !== 'github') return apply(pending);
    return state(
      'available',
      (offline ? '本机签名目录有新版 ' : '发现已签名的新版本 ') + manifest.version + '。',
      { availableVersion: manifest.version, total: manifest.size },
    );
  }

  function execute(operation) {
    if (!active) {
      active = operation()
        .catch((err) => {
          pending = undefined;
          let code = err.updateCode;
          let detail = code ? err.message : '更新服务读取发布数据失败，请检查发布配置后重试。';
          if (
            !code &&
            ['ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'ABORT_ERR', 'EPIPE'].includes(err.code)
          ) {
            code = 'network';
            detail = '网络连接中断，请检查代理和网络后重试。';
          } else if (!code && ['ENOENT', 'ENOTDIR'].includes(err.code)) {
            code = 'channel';
            detail = '本机发布清单或安装包不存在，请检查离线发布目录。';
          }
          return state('error', detail, { errorCode: code || 'channel' });
        })
        .finally(() => {
          active = undefined;
        });
    }
    return active;
  }

  function check(manual = false) {
    if (!configured || status.state === 'ready') return Promise.resolve(status);
    return execute(() => discover(manual));
  }
  function json(res, code, value) {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(value));
    return true;
  }

  const timers = configured
    ? [setTimeout(check, firstCheckMs).unref(), setInterval(check, checkIntervalMs).unref()]
    : [];
  return {
    close() {
      timers.forEach(clearTimeout);
      for (const res of listeners) res.end();
      listeners.clear();
    },
    async handle(req, res, url, body = {}) {
      const actions = {
        '/api/updates': 'GET',
        '/api/updates/check': 'POST',
        '/api/updates/install': 'POST',
        '/api/updates/token': 'PUT',
        '/api/updates/events': 'GET',
      };
      if (!Object.hasOwn(actions, url.pathname)) return false;
      if (req.method !== actions[url.pathname])
        return json(res, 405, { error: '不支持此请求方法' });
      switch (url.pathname) {
        case '/api/updates/events':
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Accel-Buffering': 'no',
          });
          res.write('data: ' + JSON.stringify(status) + '\n\n');
          listeners.add(res);
          res.once('close', () => listeners.delete(res));
          return true;
        case '/api/updates/token': {
          if (channel !== 'github' || !configured)
            return json(res, 409, { error: '此安装未配置 GitHub 更新渠道。' });
          if (active) return json(res, 409, { error: '正在检查或安装更新，请稍后更改授权。' });
          if (
            typeof body.token !== 'string' ||
            body.token.length > 1024 ||
            !/^[\x21-\x7E]*$/.test(body.token.trim())
          )
            return json(res, 400, { error: '令牌格式无效。' });
          sessionToken = body.token.trim();
          pending = undefined;
          if (status.state === 'ready')
            return json(
              res,
              200,
              state('ready', status.message, { availableVersion: status.availableVersion }),
            );
          return json(
            res,
            200,
            state('idle', '更新访问授权已设置，可重新检查版本。', { activeChannel: channel }),
          );
        }
        case '/api/updates/check':
          return json(res, 200, await check(true));
        case '/api/updates/install':
          if (status.state === 'ready') return json(res, 200, status);
          if (!pending || !['available', 'downloading'].includes(status.state))
            return json(res, 409, { error: '请先检查并确认可用的新版本。' });
          return json(res, 200, await execute(() => apply(pending)));
        default:
          return json(res, 200, status);
      }
    },
  };
}
