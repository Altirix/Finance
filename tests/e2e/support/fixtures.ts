import { expect, test as base, type Page } from '@playwright/test';
import { startServer } from './server.ts';

export { expect };

/** The password of the sample data (apps/api/dev/main.ts). */
export const PASSWORD = 'sample-password';

/**
 * Each test has a server of its own, so no test sees what another one did. Every test also fails
 * when the page logs an error, breaks the content security policy or asks another host for
 * anything.
 */
export const test = base.extend<{ faults: string[]; signedIn: Page }>({
  // Playwright reads the names of the fixtures a fixture needs from this pattern.
  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, use) => {
    const server = await startServer();
    await use(server.origin);
    await server.stop();
  },
  faults: [
    async ({ page, baseURL }, use) => {
      const faults: string[] = [];
      page.on('pageerror', (error) => faults.push(`error: ${error.message}`));
      page.on('console', (message) => {
        // A refused request logs a line of its own; the tests look at what the app then says.
        const refused = message.text().startsWith('Failed to load resource');
        if (message.type() === 'error' && !refused) faults.push(`console: ${message.text()}`);
      });
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.protocol !== 'data:' && url.origin !== baseURL) faults.push(`asked ${url.origin}`);
      });
      await use(faults);
      expect(faults).toEqual([]);
    },
    { auto: true },
  ],
  signedIn: async ({ page }, use) => {
    await page.goto('/');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('link', { name: 'Accounts', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Add account' })).toBeVisible();
    await use(page);
  },
});
