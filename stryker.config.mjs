// Mutation testing of the sums in packages/core: Stryker changes the code in small ways, and a
// change that no test notices is a gap in the tests. Run it with `pnpm mutation`.
// A pull request mutates only the lines it changes: STRYKER_MUTATE holds `file:from-to` ranges,
// one a line, from tools/ci/changed-lines.ts. The nightly run does all of packages/core.

import process from 'node:process';

const changed = (process.env.STRYKER_MUTATE ?? '').split('\n').filter((l) => l.trim() !== '');

/** @type {import('@stryker-mutator/core').PartialStrykerOptions} */
export default {
  packageManager: 'pnpm',
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  vitest: { configFile: 'packages/core/vitest.config.ts', dir: 'packages/core' },
  mutate: changed.length > 0 ? changed : ['packages/core/src/**/*.ts', '!**/index.ts'],
  // Error messages: no test reads them word for word, on purpose.
  mutator: { excludedMutations: ['StringLiteral'] },
  ignoreStatic: true,
  coverageAnalysis: 'perTest',
  // json is for the mutation badge.
  reporters: ['clear-text', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  thresholds: { high: 90, low: 80, break: 80 },
  timeoutMS: 10_000,
  tempDirName: '.stryker-tmp',
};
