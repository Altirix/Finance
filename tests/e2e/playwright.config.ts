import { defineConfig } from '@playwright/test';

/**
 * The built web app in a real browser, against the real API on an in-memory Postgres
 * (support/server.ts). Run `pnpm build` first, then `pnpm e2e`.
 */
export default defineConfig({
  testDir: 'specs',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 3,
  // A test that passes only the second time is a fault to find, not to hide.
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { trace: 'retain-on-failure', locale: 'en-GB', timezoneId: 'Europe/London' },
  projects: [
    {
      name: 'phone',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'light' },
    },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 }, colorScheme: 'dark' } },
  ],
});
