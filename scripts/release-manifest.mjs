import { createHash, randomUUID, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';

const [version, file, downloadURL, privateKeyFile, output] = process.argv.slice(2);
if (!output || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(
    'Usage: node scripts/release-manifest.mjs VERSION SETUP.exe HTTPS_OR_FILE_URL PRIVATE.pem OUTPUT.json',
  );
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(file)) hash.update(chunk);
const manifest = {
  version,
  url: new URL(downloadURL).href,
  size: (await fs.stat(file)).size,
  sha256: hash.digest('hex'),
};
const payload = Buffer.from(JSON.stringify(manifest)).toString('base64');
const signature = sign(null, Buffer.from(payload), await fs.readFile(privateKeyFile)).toString(
  'base64',
);
const next = output + '.' + randomUUID();
try {
  await fs.writeFile(next, JSON.stringify({ payload, signature }, null, 2), { flag: 'wx' });
  await fs.rename(next, output);
} finally {
  await fs.rm(next, { force: true });
}
