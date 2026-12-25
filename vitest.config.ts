import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*/vitest.config.ts',
      'apps/*/vitest.config.ts',
      'tools/*/vitest.config.ts',
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}'],
      // json-summary is for the coverage badge.
      reporter: ['text-summary', 'lcov', 'json-summary'],
      reportOnFailure: true,
      // Floors just under what is covered now. Raise them when coverage goes up.
      thresholds: {
        'packages/core/src/**': { lines: 98, branches: 90 },
        'apps/api/src/**': { lines: 80, branches: 70 },
        'apps/web/src/**': { lines: 70, branches: 55 },
      },
    },
  },
});
