import { rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync(new URL('../lib', import.meta.url), { recursive: true, force: true });

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outfile: 'lib/index.js',
  external: [
    'firebase-admin',
    'firebase-admin/*',
    'firebase-functions',
    'firebase-functions/*',
    '@google-cloud/firestore',
    '@google-cloud/firestore/*',
  ],
  logLevel: 'info',
});
