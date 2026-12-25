import type { Page } from '@playwright/test';

/** Leads through the sample SSO provider (apps/api/dev/sample-sso.ts) and back. */
export const signIn = (page: Page) =>
  page.getByRole('button', { name: 'Continue with sample sign-in' }).click();
