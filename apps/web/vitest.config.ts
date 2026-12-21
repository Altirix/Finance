import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@finance/web',
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 20_000,
  },
});
