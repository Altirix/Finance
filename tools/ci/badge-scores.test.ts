import { expect, it } from 'vitest';
import { badges } from './badge-scores.ts';

const run = (isRepresentativeRun: boolean, performance: number, accessibility = 1) => ({
  isRepresentativeRun,
  summary: { performance, accessibility },
});
const mutants = (...statuses: string[]) => ({ mutants: statuses.map((status) => ({ status })) });
const REPORTS = {
  coverage: { total: { lines: { pct: 92.48 } } },
  mutation: {
    files: {
      'a.ts': mutants('Killed', 'Timeout', 'Ignored', 'CompileError'),
      'b.ts': mutants('Killed', 'Survived', 'NoCoverage'),
    },
  },
  lighthouse: [run(true, 0.8), run(false, 0.2), run(true, 0.57)],
};

it('writes a badge for each score', () => {
  expect(badges(REPORTS)).toEqual({
    coverage: { schemaVersion: 1, label: 'coverage', message: '92.4%', color: 'brightgreen' },
    // Three caught of five: the ignored one and the one that did not compile do not count.
    mutation: { schemaVersion: 1, label: 'mutation score', message: '60%', color: 'red' },
    // The lowest median, not the lowest run.
    'lighthouse-performance': {
      schemaVersion: 1,
      label: 'lighthouse performance',
      message: '57%',
      color: 'red',
    },
    'lighthouse-accessibility': {
      schemaVersion: 1,
      label: 'lighthouse accessibility',
      message: '100%',
      color: 'brightgreen',
    },
  });
});

it('never rounds a score up', () => {
  const coverage = { total: { lines: { pct: 89.99 } } };
  expect(badges({ ...REPORTS, coverage }).coverage).toMatchObject({
    message: '89.9%',
    color: 'yellow',
  });
});

it('refuses a report with no score in it', () => {
  expect(() => badges({ ...REPORTS, mutation: { files: {} } })).toThrow('mutation score');
  expect(() => badges({ ...REPORTS, lighthouse: [] })).toThrow('lighthouse performance');
});
