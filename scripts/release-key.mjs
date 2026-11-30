import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs/promises';

const [privatePath, publicPath] = process.argv.slice(2);
let privateKey;
try {
  privateKey = await fs.readFile(privatePath);
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
  const keys = generateKeyPairSync('ed25519');
  privateKey = keys.privateKey.export({ format: 'pem', type: 'pkcs8' });
  await fs.writeFile(privatePath, privateKey, { flag: 'wx', mode: 0o600 });
}
const key = createPublicKey(privateKey);
if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key.');
await fs.writeFile(publicPath, key.export({ format: 'pem', type: 'spki' }));
