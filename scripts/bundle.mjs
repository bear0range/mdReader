import { build } from 'esbuild';
await build({
  entryPoints: ['server/main.mjs'],
  outfile: '.tools/build/server.mjs',
  bundle: true,
  external: ['playwright-core'],
  platform: 'node',
  target: 'node24',
  format: 'esm',
  banner: {
    js: "import {createRequire as _createRequire} from 'node:module';const require=_createRequire(import.meta.url);",
  },
});
