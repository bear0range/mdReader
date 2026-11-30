import fs from 'node:fs/promises';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';

const root = process.argv[2];
const files = {};
for (const name of await fs.readdir(root, { recursive: true })) {
  const file = path.join(root, name);
  if (!(await fs.stat(file)).isFile()) continue;
  const hash = createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  files[name.split(path.sep).join('/')] = hash.digest('hex');
}
await fs.writeFile(path.join(root, 'moye-files.json'), JSON.stringify(files));
