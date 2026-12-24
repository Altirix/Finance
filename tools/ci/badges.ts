/*
 * Writes the score badges of the README, one shields.io endpoint file each, from the reports of
 * a CI run on main. tools/ci/publish-badges.sh puts them on the badges branch.
 * Usage: node tools/ci/badges.ts <folder of the reports> <folder for the badges>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import {
  badges,
  type CoverageSummary,
  type LighthouseRun,
  type MutationReport,
} from './badge-scores.ts';

const [from, to] = process.argv.slice(2);
if (from === undefined || to === undefined) {
  throw new Error('Usage: node tools/ci/badges.ts <folder of the reports> <folder for the badges>');
}
const read = (file: string): unknown => JSON.parse(readFileSync(`${from}/${file}`, 'utf8'));

mkdirSync(to, { recursive: true });
const files = badges({
  coverage: read('coverage/coverage-summary.json') as CoverageSummary,
  mutation: read('mutation/mutation.json') as MutationReport,
  lighthouse: read('lighthouse/manifest.json') as LighthouseRun[],
});
for (const [name, badge] of Object.entries(files)) {
  writeFileSync(`${to}/${name}.json`, `${JSON.stringify(badge, null, 2)}\n`);
  console.log(`- ${badge.label}: ${badge.message}`);
}
