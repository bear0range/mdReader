import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const storageError = (message, status = 503) => Object.assign(new Error(message), { status });

// Only the fixed script is passed on the command line. stdin/stdout carry base64 bytes.
const dpapi = async (operation, bytes, binding) => {
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$entropy=[Convert]::FromBase64String([Console]::ReadLine())',
    '$value=[Convert]::FromBase64String([Console]::ReadLine())',
    '$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$result=[Security.Cryptography.ProtectedData]::' + operation + '($value,$entropy,$scope)',
    '[Console]::Write([Convert]::ToBase64String($result))',
  ].join(';');
  const executable = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  return new Promise((resolve, reject) => {
    const child = execFile(
      executable,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000, maxBuffer: 128 * 1024 },
      (error, output) => {
        if (error || !output.trim()) {
          reject(
            operation === 'Protect'
              ? storageError('Windows 无法加密保存此密钥，请重试。')
              : storageError('当前 Windows 账户无法解密此密钥，请重新输入或删除。', 409),
          );
        } else resolve(Buffer.from(output.trim(), 'base64'));
      },
    );
    child.stdin.on('error', () => {
      /* An early process exit is reported by execFile. */
    });
    child.stdin.end(binding.toString('base64') + '\n' + bytes.toString('base64') + '\n');
  });
};

function credentialId(provider, address) {
  return createHash('sha256')
    .update(JSON.stringify(['moye-api-key-v1', provider, address]))
    .digest();
}

export function createCredentialStore(dataDir) {
  if (process.platform !== 'win32') {
    const session = new Map();
    const id = (provider, address) => credentialId(provider, address).toString('hex');
    return {
      kind: 'session',
      has: (p, a) => session.has(id(p, a)),
      get: (p, a) => session.get(id(p, a)) ?? '',
      prepare: (p, a, key) => ({
        commit: () => (key ? session.set(id(p, a), key) : session.delete(id(p, a))),
      }),
    };
  }
  const dir = join(dataDir, 'ai-credentials');
  const filename = (binding) => join(dir, binding.toString('hex') + '.dpapi');
  return {
    kind: 'windows-dpapi',
    async has(provider, address) {
      try {
        return (await stat(filename(credentialId(provider, address)))).isFile();
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw storageError('无法访问本机模型密钥目录。');
      }
    },
    async get(provider, address) {
      const binding = credentialId(provider, address);
      let bytes;
      try {
        bytes = await readFile(filename(binding));
      } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw storageError('无法读取本机模型密钥。');
      }
      const plain = await dpapi('Unprotect', bytes, binding);
      try {
        return plain.toString('utf8');
      } finally {
        plain.fill(0);
      }
    },
    async prepare(provider, address, key) {
      const binding = credentialId(provider, address);
      const file = filename(binding);
      if (!key) return { commit: () => rm(file, { force: true }) };
      const plain = Buffer.from(key, 'utf8');
      let encrypted;
      try {
        encrypted = await dpapi('Protect', plain, binding);
      } finally {
        plain.fill(0);
      }
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const temp = file + '.' + randomUUID() + '.tmp';
      const discard = () => rm(temp, { force: true });
      try {
        await writeFile(temp, encrypted, { flag: 'wx', mode: 0o600 });
      } catch (error) {
        await discard();
        throw error;
      }
      return { commit: () => rename(temp, file), discard };
    },
  };
}
