import * as fs from 'node:fs/promises';
import path from 'node:path';

const requestId = /^\d{13}-[a-f\d]{32}$/i;

// Only the Windows launcher creates requests, by renaming a complete JSON file into this inbox.
export function desktopInbox(dataDir) {
  const dir = path.join(dataDir, 'open-requests');
  return {
    async list() {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
      const requests = [];
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const id = entry.name.slice(0, -5);
        if (!entry.isFile() || !entry.name.endsWith('.json') || !requestId.test(id)) continue;
        try {
          const record = JSON.parse(await fs.readFile(path.join(dir, entry.name), 'utf8'));
          if (
            record?.id === id &&
            typeof record.path === 'string' &&
            !/[/\\:\x00-\x1f]/.test(record.path) &&
            /\.md$/i.test(record.path)
          )
            requests.push({ id, path: record.path });
        } catch (error) {
          if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        }
      }
      return requests;
    },
    async acknowledge(id) {
      if (typeof id !== 'string' || !requestId.test(id))
        throw Object.assign(new Error('文件打开请求编号无效'), { status: 400 });
      await fs.rm(path.join(dir, id + '.json'), { force: true });
    },
  };
}
