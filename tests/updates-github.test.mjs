import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createUpdateService } from '../server/updates.mjs';
import { githubFeed, proxySettings } from '../server/release-source.mjs';

const repo = 'https://api.github.com/repos/bear0range/mdReader/releases/';
const cdn = 'https://release-assets.githubusercontent.com/';
const version = '1.4.0';
const asset = 'Moye-' + version + '-win-x64-Setup.exe';
const web = 'https://github.com/bear0range/mdReader/releases/download/v' + version + '/' + asset;

async function action(service, method, route, data) {
  let body, status;
  assert.equal(
    await service.handle(
      { method },
      {
        writeHead(s) {
          status = s;
        },
        end(s) {
          body = JSON.parse(s);
        },
      },
      new URL('/api/updates' + route, 'http://localhost'),
      data,
    ),
    true,
  );
  return { body, status };
}

async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moye-private-release-'));
  const env = {};
  const keys = generateKeyPairSync('ed25519');
  const exe = Buffer.from('fixture installer bytes');
  const manifest = {
    version,
    size: exe.length,
    sha256: createHash('sha256').update(exe).digest('hex'),
    url: web,
  };
  function envelope(values = manifest, privateKey = keys.privateKey) {
    const payload = Buffer.from(JSON.stringify(values)).toString('base64');
    return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') };
  }
  const assets = [
    { name: 'release.json', id: 21, state: 'uploaded' },
    { name: asset, id: 22, state: 'uploaded', size: exe.length },
  ];
  const remote = { draft: false, prerelease: false, tag_name: 'v' + version, assets };
  const feed = path.join(dir, 'release.json');
  const feedURL = pathToFileURL(feed).href;
  const release = {
    version: '1.3.0',
    feed: githubFeed,
    offlineFeed: feedURL,
    publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
  };
  const requests = [],
    installed = [];
  const routes = new Map([
    [repo + 'latest', () => Response.json(remote)],
    [repo + 'assets/21', () => Response.redirect(cdn + 'manifest', 302)],
    [repo + 'assets/22', () => Response.redirect(cdn + 'installer', 302)],
    [cdn + 'manifest', () => Response.json(envelope())],
    [cdn + 'installer', () => new Response(exe)],
  ]);
  const service = createUpdateService({
    release,
    dataDir: dir,
    installRoot: dir,
    environment: env,
    firstCheckMs: 600000,
    ...options,
    async request(url, { headers, redirect }) {
      assert.equal(redirect, 'manual');
      requests.push({ url, headers });
      if (!routes.has(url)) throw new Error('unexpected request');
      return routes.get(url)();
    },
    async install(file, root, v) {
      assert.equal(root, dir);
      assert.equal(v, version);
      installed.push(await fs.readFile(file));
    },
  });
  t.after(async () => {
    service.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return {
    dir,
    env,
    exe,
    manifest,
    feed,
    keys,
    envelope,
    remote,
    routes,
    requests,
    installed,
    service,
    check: () => action(service, 'POST', '/check', {}),
    install: () => action(service, 'POST', '/install', {}),
    token: (token) => action(service, 'PUT', '/token', { token }),
  };
}

test('public stable release is checked and installed without an authorization header', async (t) => {
  const f = await fixture(t);
  const { body } = await f.check();
  assert.equal(body.state, 'available');
  assert.equal(body.activeChannel, 'github');
  assert.equal(body.authenticated, false);
  assert.equal((await f.install()).body.state, 'ready');
  assert.deepEqual(f.installed, [f.exe]);
  assert.deepEqual(
    f.requests.map((r) => r.url),
    [repo + 'latest', repo + 'assets/21', cdn + 'manifest', repo + 'assets/22', cdn + 'installer'],
  );
  assert.ok(f.requests.every((r) => !('Authorization' in r.headers)));
});

test('anonymous REST throttling falls back to the tagged public download and rejects unrelated redirects', async (t) => {
  const f = await fixture(t);
  const latest = 'https://github.com/bear0range/mdReader/releases/latest/download/release.json';
  const manifest = web.slice(0, web.lastIndexOf('/') + 1) + 'release.json';
  f.routes.set(repo + 'latest', () => new Response('', { status: 429 }));
  f.routes.set(latest, () => Response.redirect('https://example.invalid/v1.4.0/release.json', 302));
  assert.equal((await f.check()).body.errorCode, 'channel');
  assert.ok(!f.requests.some((r) => r.url.includes('example.invalid')));
  f.routes.set(latest, () => Response.redirect(manifest, 302));
  f.routes.set(manifest, () => Response.redirect(cdn + 'manifest', 302));
  f.routes.set(web, () => Response.redirect(cdn + 'installer', 302));
  assert.equal((await f.check()).body.state, 'available');
  assert.equal((await f.install()).body.state, 'ready');
  assert.deepEqual(f.installed, [f.exe]);
  assert.ok(f.requests.every((r) => !('Authorization' in r.headers)));
});

test('a rate-limited installer request can use its exact signed public URL after discovery', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.check()).body.state, 'available');
  f.routes.set(repo + 'assets/22', () => new Response('', { status: 429 }));
  f.routes.set(web, () => Response.redirect(cdn + 'installer', 302));
  assert.equal((await f.install()).body.state, 'ready');
  assert.deepEqual(f.installed, [f.exe]);
});

test('private release can be retried with a token; signed bytes, progress and restart status arrive over SSE', async (t) => {
  const f = await fixture(t);
  const events = [];
  const res = Object.assign(new EventEmitter(), {
    writeHead(code, headers) {
      assert.equal(code, 200);
      assert.match(headers['Content-Type'], /event-stream/);
    },
    write(data) {
      events.push(JSON.parse(data.slice(6)));
    },
    end() {},
  });
  await f.service.handle({ method: 'GET' }, res, new URL('http://localhost/api/updates/events'));
  assert.equal(events[0].state, 'idle');
  const latest = f.routes.get(repo + 'latest');
  f.routes.set(repo + 'latest', () => new Response('', { status: 404 }));
  assert.equal((await f.check()).body.errorCode, 'release_not_found');
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].headers.Authorization, undefined);
  f.routes.set(repo + 'latest', latest);
  const secret = 'fixture-token-not-real';
  const auth = await f.token(secret);
  assert.equal(auth.body.tokenSource, 'session');
  assert.equal(JSON.stringify(auth).includes(secret), false);
  const checked = await f.check();
  assert.equal(checked.body.state, 'available');
  assert.equal(checked.body.availableVersion, version);
  assert.equal(checked.body.channel, 'github');
  assert.equal(checked.body.activeChannel, 'github');
  assert.equal(f.installed.length, 0);
  const [one, two] = await Promise.all([f.install(), f.install()]);
  assert.equal(one.body.state, 'ready');
  assert.deepEqual(two, one);
  assert.deepEqual(f.installed, [f.exe]);
  for (const { url, headers } of f.requests.slice(1)) {
    assert.equal(headers.Authorization, url.startsWith(repo) ? 'Bearer ' + secret : undefined);
    if (!url.startsWith(repo)) assert.deepEqual(headers, {});
  }
  assert.ok(events.some((e) => e.state === 'checking'));
  assert.ok(events.some((e) => e.state === 'available'));
  assert.ok(events.some((e) => e.state === 'downloading' && e.downloaded === f.exe.length));
  assert.equal(events.at(-1).state, 'ready');
  assert.equal(
    events.some((e) => JSON.stringify(e).includes(secret)),
    false,
  );
  assert.deepEqual(await fs.readdir(path.join(f.dir, 'updates')), []);
});

test('when token is omitted an available signed offline channel works; a configured token always checks online', async (t) => {
  const f = await fixture(t);
  const local = path.join(f.dir, 'setup.exe');
  await fs.writeFile(local, f.exe);
  await fs.writeFile(
    f.feed,
    JSON.stringify(f.envelope({ ...f.manifest, url: pathToFileURL(local).href })),
  );
  const offline = await f.check();
  assert.equal(offline.body.state, 'available');
  assert.equal(offline.body.activeChannel, 'file');
  assert.equal(f.requests.length, 0);
  f.env.GH_TOKEN = 'environment-fixture';
  f.routes.set(repo + 'latest', () => new Response('', { status: 404 }));
  await f.token('temporary-fixture');
  assert.equal((await f.check()).body.errorCode, 'release_not_found');
  assert.equal(f.requests.at(-1).headers.Authorization, 'Bearer temporary-fixture');
  assert.equal((await f.token('')).body.tokenSource, 'environment');
  assert.equal((await f.check()).body.errorCode, 'release_not_found');
  assert.equal(f.requests.at(-1).headers.Authorization, 'Bearer environment-fixture');
  delete f.env.GH_TOKEN;
  const cleared = await f.token('');
  assert.equal(cleared.body.authenticated, false);
  assert.equal((await f.check()).body.activeChannel, 'file');
  assert.equal((await f.install()).body.state, 'ready');
  assert.deepEqual(f.installed, [f.exe]);
});

test('GitHub authorization, service availability, rate limits and incomplete releases surface distinct causes', async (t) => {
  const f = await fixture(t);
  f.env.MOYE_GITHUB_TOKEN = 'primary-fixture';
  f.env.GH_TOKEN = 'secondary-fixture';
  for (const [code, errorCode, headers] of [
    [401, 'auth_invalid'],
    [403, 'access_denied'],
    [429, 'rate_limited'],
    [403, 'rate_limited', { 'x-ratelimit-remaining': '0' }],
    [503, 'network'],
  ]) {
    f.routes.set(repo + 'latest', () => new Response('', { status: code, headers }));
    assert.equal((await f.check()).body.errorCode, errorCode);
  }
  assert.equal(f.requests[0].headers.Authorization, 'Bearer primary-fixture');
  f.routes.set(repo + 'latest', () => Response.json({ ...f.remote, prerelease: true }));
  assert.equal((await f.check()).body.errorCode, 'channel');
  f.routes.set(repo + 'latest', () => Response.json({ ...f.remote, assets: [] }));
  assert.equal((await f.check()).body.errorCode, 'channel');
  f.routes.set(repo + 'latest', () => {
    throw new Error('network exception with secret text');
  });
  const err = (await f.check()).body;
  assert.equal(err.errorCode, 'network');
  assert.doesNotMatch(err.message, /secret text/);
  assert.equal(f.installed.length, 0);
});

test('unexpected CDN redirects, inconsistent tag/asset binding and bad signatures or installer digest stop the update', async (t) => {
  const f = await fixture(t);
  await f.token('synthetic');
  const remoteManifest = f.routes.get(cdn + 'manifest');
  f.routes.set(repo + 'assets/21', () =>
    Response.redirect('https://example.invalid/untrusted', 302),
  );
  assert.equal((await f.check()).body.errorCode, 'channel');
  assert.ok(!f.requests.some((r) => r.url.includes('example.invalid')));
  f.routes.set(repo + 'assets/21', remoteManifest);
  f.routes.set(repo + 'assets/21', () =>
    Response.json(f.envelope({ ...f.manifest, version: '1.5.0' })),
  );
  assert.equal((await f.check()).body.errorCode, 'integrity');
  f.routes.set(repo + 'assets/21', () =>
    Response.json(f.envelope({ ...f.manifest, url: web.replace('bear0range', 'other') })),
  );
  assert.equal((await f.check()).body.errorCode, 'integrity');
  f.routes.set(repo + 'assets/21', () =>
    Response.json(f.envelope(f.manifest, generateKeyPairSync('ed25519').privateKey)),
  );
  assert.equal((await f.check()).body.errorCode, 'integrity');
  f.routes.set(repo + 'assets/21', remoteManifest);
  f.routes.set(cdn + 'installer', () => new Response(Buffer.alloc(f.exe.length)));
  assert.equal((await f.check()).body.state, 'available');
  assert.equal((await f.install()).body.errorCode, 'integrity');
  assert.deepEqual(f.installed, []);
  assert.deepEqual(await fs.readdir(path.join(f.dir, 'updates')), []);
});

test('periodic discovery detects newly published releases after the initial check, with no automatic install', async (t) => {
  const f = await fixture(t, { firstCheckMs: 5, checkIntervalMs: 30 });
  f.env.GH_TOKEN = 'periodic-fixture';
  f.routes.set(repo + 'latest', () => new Response('', { status: 404 }));
  const events = [];
  const res = Object.assign(new EventEmitter(), {
    writeHead() {},
    end() {},
    write(data) {
      events.push(JSON.parse(data.slice(6)));
    },
  });
  await f.service.handle({ method: 'GET' }, res, new URL('http://localhost/api/updates/events'));
  async function observed(state) {
    for (let n = 0; n < 100; n++) {
      if (events.some((e) => e.state === state)) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('never observed ' + state);
  }
  await observed('error');
  f.routes.set(repo + 'latest', () => Response.json(f.remote));
  await observed('available');
  assert.equal(f.installed.length, 0);
});

test('explicit proxy and bypass rules are scoped to release requests', async (t) => {
  const originalProxy = process.env.https_proxy,
    originalBypass = process.env.no_proxy;
  t.after(() => {
    if (originalProxy === undefined) delete process.env.https_proxy;
    else process.env.https_proxy = originalProxy;
    if (originalBypass === undefined) delete process.env.no_proxy;
    else process.env.no_proxy = originalBypass;
  });
  process.env.https_proxy = 'http://127.0.0.1:3128';
  process.env.no_proxy = 'localhost';
  assert.deepEqual(await proxySettings('https://api.github.com'), {
    HTTPS_PROXY: 'http://127.0.0.1:3128',
    NO_PROXY: 'localhost',
  });
});
