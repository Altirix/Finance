/*
 * What a phone downloads to open the app: the scripts and styles of the build, compressed.
 * Usage: node tools/ci/bundle-size.ts, after `pnpm build`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';

/** In kB (1,000 bytes). Raise one on purpose, and say why in the pull request. */
const LIMITS = { '.js': 160, '.css': 15 };

const folder = fileURLToPath(new URL('../../apps/web/dist/assets/', import.meta.url));
const files = readdirSync(folder);
for (const [type, limit] of Object.entries(LIMITS)) {
  const sizes = files
    .filter((name) => extname(name) === type)
    .map((name) => brotliCompressSync(readFileSync(folder + name)).length);
  if (sizes.length === 0) throw new Error(`The build has no ${type} file`);
  const size = sizes.reduce((sum, n) => sum + n, 0) / 1000;
  console.log(`${type}: ${size.toFixed(1)} of ${limit} kB`);
  if (size > limit) process.exitCode = 1;
}
