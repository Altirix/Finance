import { readFile } from 'node:fs/promises';
import { expect, test } from '../support/fixtures.ts';
import { signIn } from '../support/sign-in.ts';

test('signs in through the provider, back to the same page, and out', async ({ page }) => {
  const button = page.getByRole('button', { name: 'Continue with sample sign-in' });
  await page.goto('/holdings?sign-in=cancelled');
  await expect(page.getByText(/The sign-in at sample sign-in was stopped/)).toBeVisible();
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Holdings' })).toBeVisible();
  await expect(page).toHaveURL(/\/holdings$/);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Holdings' })).toBeVisible();
  await page.goto('/more');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(button).toBeVisible();
  await page.goto('/accounts');
  await expect(button).toBeVisible();
});

test('adds an account, updates its value, renames it and deletes it', async ({
  signedIn: page,
}) => {
  await page.getByRole('link', { name: 'Add account' }).click();
  // By its role: the chart on the screen before has a "Value" choice, which can still be there.
  await page.getByRole('textbox', { name: 'Value', exact: true }).fill('1500.5');
  await page.getByRole('combobox', { name: 'Provider' }).click();
  await page.getByRole('option', { name: 'AJ Bell' }).click();
  await page.getByLabel('Name').fill('My ISA');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByRole('heading', { name: 'My ISA' })).toBeVisible();
  await expect(page.getByText('1,500.50').first()).toBeVisible();

  await page.getByRole('button', { name: 'Update value', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Value', { exact: true }).fill('1600');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('1,600.00').first()).toBeVisible();

  await page.getByRole('link', { name: 'Edit account' }).click();
  await page.getByLabel('Name').fill('Renamed ISA');
  await page.getByRole('button', { name: 'Save' }).click();
  // On a desktop window the account is in view beside its form: wait until the form has closed.
  await expect(page.getByRole('heading', { name: 'Edit account' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Renamed ISA' })).toBeVisible();

  // Read again from the server, not from the page's memory.
  await page.reload();
  await expect(page.getByText('1,600.00').first()).toBeVisible();

  await page.getByRole('link', { name: 'Edit account' }).click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByText('Renamed ISA was deleted.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Renamed ISA/ })).toHaveCount(0);
});

test('keeps the picked theme after a reload', async ({ signedIn: page }) => {
  const html = page.locator('html');
  const before = await html.getAttribute('data-theme');
  await page.goto('/more');
  await page.getByRole('button', { name: /Use the (light|dark) theme/ }).click();
  await expect(html).not.toHaveAttribute('data-theme', before ?? '');
  const picked = (await html.getAttribute('data-theme')) ?? '';
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', picked);
});

test('exports all data as a zip file', async ({ signedIn: page }) => {
  await page.goto('/more');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export all data/ }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^finance-\d{4}-\d{2}-\d{2}\.zip$/);
  // A zip file starts with "PK".
  expect((await readFile(await download.path())).subarray(0, 2).toString()).toBe('PK');
});
