/*
 * Coverage of the lines a pull request adds or changes. The floors in vitest.config.ts are for
 * everything together, so untested new code can hide behind old tests; here it cannot.
 * Usage: node tools/ci/changed-coverage.ts <base commit>, after `pnpm test:coverage`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { changedLines, coverageReport, lineHits } from './changed-lines.ts';

const MIN_PERCENT = 80;

const base = process.argv[2];
if (base === undefined) throw new Error('Usage: node tools/ci/changed-coverage.ts <base commit>');
const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const root = git('rev-parse', '--show-toplevel').trim();
const diff = git('diff', '--unified=0', '--no-color', '--no-ext-diff', `${base}...HEAD`);
const hits = lineHits(readFileSync(`${root}/coverage/lcov.info`, 'utf8'), root);
const { text, percent } = coverageReport(hits, changedLines(diff));
console.log(`### Changed-line coverage\n\n${text}\n\nThe floor is ${MIN_PERCENT}%.`);
if (percent < MIN_PERCENT) process.exitCode = 1;
