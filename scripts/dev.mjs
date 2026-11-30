import { spawn } from 'node:child_process';
const server = spawn(process.execPath, ['server/main.mjs'], {
  stdio: 'inherit',
  env: { ...process.env, MOYE_PORT: '4174', MOYE_DEV: '1' },
});
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' });
let closing = false;
function close(code) {
  if (closing) return;
  closing = true;
  server.kill();
  vite.kill();
  process.exitCode = code ?? 0;
}
server.on('exit', close);
vite.on('exit', close);
process.on('SIGINT', () => close(0));
process.on('SIGTERM', () => close(0));
