/*
 * Fails when a package that a server or browser runs has a licence that may not ship with
 * Finance (PolyForm Noncommercial 1.0.0). Dev tools are not checked: they never ship.
 * Usage: node tools/ci/licences.ts
 */
import { execFileSync } from 'node:child_process';
import process from 'node:process';

/** The list of Balance. A new licence goes in here once it is known to be fit to ship. */
const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MPL-2.0',
  'Unlicense',
  'Zlib',
]);

const json = execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], { encoding: 'utf8' });
const byLicence = JSON.parse(json) as Record<string, { name: string }[]>;
const groups = Object.entries(byLicence);
if (groups.length === 0) throw new Error('pnpm listed no packages');
// "(MIT OR GPL-2.0)" may be used as MIT. "AND" is rare: it is refused, for a person to look at.
const allowed = (licence: string) =>
  licence
    .replace(/^\(|\)$/g, '')
    .split(' OR ')
    .some((id) => ALLOWED.has(id));
const refused = groups.filter(([licence]) => !allowed(licence));
for (const [licence, packages] of refused) {
  console.error(`${licence}: ${packages.map((p) => p.name).join(', ')}`);
}
if (refused.length > 0) process.exitCode = 1;
else console.log(`${groups.flatMap(([, p]) => p).length} packages, every licence allowed.`);
