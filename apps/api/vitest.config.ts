import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: '@finance/api', include: ['test/**/*.test.ts'], testTimeout: 20_000 },
});
