import { spawnSync } from 'node:child_process';
import { createHash, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  githubFeed,
  proxySettings,
  requestRelease,
  selectReleaseSource,
} from '../server/release-source.mjs';
import pkg from '../package.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const repo = 'bear0range/mdReader';
const apiPath = '/repos/' + repo;
const tag = 'v' + pkg.version;
const name = 'Moye-' + pkg.version + '-win-x64-Setup.exe';
const installer = path.join(root, 'release', name);
const envelopeFile = path.join(root, 'release', 'github', tag, 'release.json');
const publicKey = path.join(root, '.tools', 'release-signing', 'publisher-public.pem');

async function hash(stream) {
  const digest = createHash('sha256');
  for await (const chunk of stream) digest.update(chunk);
  return digest.digest('hex');
}

function git(args, input) {
  // Credential-helper output must stay inside this publisher process.
  const result = spawnSync(
    'git',
    ['-c', 'safe.directory=' + path.resolve(root).replaceAll('\\', '/'), ...args],
    {
      cwd: root,
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  if (result.error) throw Error('无法启动 Git：' + result.error.code);
  if (result.status !== 0)
    throw Error(
      input ? '现有 GitHub 登录无法供此发布进程使用，请检查 Git 凭据助手。' : '读取 Git 提交失败。',
    );
  return result.stdout.trim();
}

function credential() {
  const configured = process.env.MOYE_PUBLISH_TOKEN || process.env.GH_TOKEN;
  if (configured) return configured;
  if (!process.argv.includes('--use-git-credential'))
    throw Error('请为发布进程配置 MOYE_PUBLISH_TOKEN（该仓库 Contents 写权限）。');
  const result = git(
    ['credential', 'fill'],
    'protocol=https\nhost=github.com\npath=' + repo + '.git\nusername=bear0range\n\n',
  );
  const token = result.match(/^password=([^\r\n]+)$/m)?.[1];
  if (!token) throw Error('当前账户没有可用于该仓库的 GitHub 发布授权。');
  return token;
}

// Only fixed first-party API/upload origins receive publisher authorization. Native
// https.request does not automatically follow redirects or forward credentials.
async function api(token, method, route, { json, file, missing = false } = {}) {
  const origin = file ? 'https://uploads.github.com' : 'https://api.github.com';
  const agent = new https.Agent({ proxyEnv: await proxySettings(origin), keepAlive: false });
  try {
    const body = json && Buffer.from(JSON.stringify(json));
    const headers = {
      'User-Agent': 'Moye-Release-Publisher',
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body || file) {
      headers['Content-Type'] = file ? 'application/octet-stream' : 'application/json';
      headers['Content-Length'] = file ? (await fs.stat(file)).size : body.length;
    }
    const response = await new Promise((resolve, reject) => {
      const req = https.request(
        origin + apiPath + route,
        { method, agent, headers, signal: AbortSignal.timeout(300000) },
        resolve,
      );
      req.once('error', reject);
      if (file)
        createReadStream(file)
          .on('error', (e) => req.destroy(e))
          .pipe(req);
      else req.end(body);
    });
    if (missing && response.statusCode === 404) {
      response.resume();
      return null;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      response.resume();
      throw Error(
        'GitHub ' + method + ' ' + route.split('?')[0] + ' → HTTP ' + response.statusCode,
      );
    }
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    agent.destroy();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (
    args.some(
      (arg) =>
        !['--use-git-credential', '--verify-only', '--check-files', '--preflight'].includes(arg),
    )
  )
    throw Error('未知发布选项。');
  async function publisher() {
    const token = credential();
    const repository = await api(token, 'GET', '');
    if (repository.full_name?.toLowerCase() !== repo.toLowerCase())
      throw Error('GitHub 返回的仓库名称与指定的发布目标不符。');
    if (typeof repository.private !== 'boolean') throw Error('GitHub 没有返回可确认的仓库信息。');
    return { token, publicRelease: !repository.private };
  }
  if (args.includes('--preflight')) {
    await publisher();
    console.log('Authenticated to ' + repo + '.');
    return;
  }
  const key = await fs.readFile(publicKey);
  const envelope = JSON.parse(await fs.readFile(envelopeFile, 'utf8'));
  if (!verify(null, Buffer.from(envelope.payload), key, Buffer.from(envelope.signature, 'base64')))
    throw Error('本地发布清单签名无效。');
  const manifest = JSON.parse(Buffer.from(envelope.payload, 'base64'));
  const digest = await hash(createReadStream(installer));
  if (
    manifest.version !== pkg.version ||
    manifest.url !== 'https://github.com/' + repo + '/releases/download/' + tag + '/' + name ||
    manifest.size !== (await fs.stat(installer)).size ||
    manifest.sha256 !== digest
  )
    throw Error('安装包、版本和已签名发布清单不一致。');
  const assets = [
    { file: installer, name, digest },
    {
      file: envelopeFile,
      name: 'release.json',
      digest: await hash(createReadStream(envelopeFile)),
    },
  ];
  if (args.includes('--check-files')) {
    console.log('Verified signed release inputs for ' + tag);
    return;
  }
  const { token, publicRelease } = await publisher();
  if (!args.includes('--verify-only')) {
    const head = git(['rev-parse', 'HEAD']);
    if ((await api(token, 'GET', '/git/ref/heads/main')).object.sha !== head)
      throw Error('先将已验收的本地提交推送到 main。');
    const tagged = await api(token, 'GET', '/git/ref/tags/' + tag, { missing: true });
    if (tagged && (await api(token, 'GET', '/commits/' + tag)).sha !== head)
      throw Error('版本标签已指向另一提交。');
    const latest = await api(token, 'GET', '/releases/latest', { missing: true });
    if (latest && latest.tag_name.localeCompare(tag, 'en', { numeric: true }) > 0)
      throw Error('远端已有更新版本，已停止发布。');
    let release = await api(token, 'GET', '/releases/tags/' + tag, { missing: true });
    if (!release)
      release = (await api(token, 'GET', '/releases?per_page=100')).find(
        (item) => item.tag_name === tag,
      );
    if (!release)
      release = await api(token, 'POST', '/releases', {
        json: {
          tag_name: tag,
          target_commitish: head,
          name: '墨页 ' + pkg.version,
          body: 'Windows x64 安装包与 Ed25519 签名更新清单。',
          draft: true,
          prerelease: false,
        },
      });
    if (release.draft && release.target_commitish !== head)
      throw Error('已有同名草稿，请核对其目标提交。');
    for (const asset of assets) {
      let found = release.assets.find((item) => item.name === asset.name);
      if (!found && release.draft)
        found = await api(
          token,
          'POST',
          '/releases/' + release.id + '/assets?name=' + encodeURIComponent(asset.name),
          { file: asset.file },
        );
      if (
        found?.state !== 'uploaded' ||
        found.digest !== 'sha256:' + asset.digest ||
        found.size !== (await fs.stat(asset.file)).size
      )
        throw Error('远端资产未通过校验：' + asset.name + '。保留已有资产供核对。');
    }
    if (release.draft)
      await api(token, 'PATCH', '/releases/' + release.id, {
        json: { draft: false, make_latest: 'true' },
      });
  }
  // Public releases must also be downloadable on a clean installation, without credentials.
  const source = await selectReleaseSource(
    { feed: githubFeed },
    publicRelease ? '' : token,
    requestRelease,
  );
  const remote = await source.discover();
  if (
    remote.envelope.payload !== envelope.payload ||
    remote.envelope.signature !== envelope.signature
  )
    throw Error('最新远端清单与本机已验证的签名清单不一致。');
  if ((await hash(await remote.bind(manifest)())) !== digest)
    throw Error('下载复核的安装包摘要不一致。');
  console.log(
    'Verified ' +
      repo +
      ' release ' +
      tag +
      ', installer bytes ' +
      manifest.size +
      ', SHA-256 ' +
      digest,
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
