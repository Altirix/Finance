import { readFile } from 'node:fs/promises';
import { expect, test } from '../support/fixtures.ts';

test('signs in through the provider, and back to the same page', async ({ page }) => {
  await page.goto('/holdings?sign-in=cancelled');
  await expect(page.getByText(/The sign-in at sample sign-in was stopped/)).toBeVisible();
  await page.getByRole('button', { name: 'Continue with sample sign-in' }).click();
  await expect(page.getByRole('heading', { name: 'Holdings' })).toBeVisible();
  await expect(page).toHaveURL(/\/holdings$/);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Holdings' })).toBeVisible();
});

test('signs in by itself, and comes back to the page that was opened', async ({ page }) => {
  await page.goto('/holdings');
  await expect(page.getByRole('heading', { name: 'Holdings' })).toBeVisible();
  await expect(page).toHaveURL(/\/holdings$/);
});

test('adds an account, updates its value, renames it and deletes it', async ({
  signedIn: page,
}) => {
  await page.getByRole('link', { name: 'Add account' }).click();
  await page.getByRole('combobox', { name: 'Provider' }).click();
  await page.getByRole('option', { name: 'AJ Bell' }).click();
  await page.getByRole('combobox', { name: 'Value', exact: true }).click();
  await page.getByRole('option', { name: 'Type it in' }).click();
  // By its role: the chart on the screen before has a "Value" choice, which can still be there.
  await page.getByRole('textbox', { name: 'Value', exact: true }).fill('1500.5');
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

test('can be added to the Home Screen as a full-screen app', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.json');
  const manifest = await (await page.request.get('/manifest.json')).json();
  // The scope has to cover the address that the provider sends the browser back to.
  expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' });
  for (const { src, sizes } of manifest.icons) {
    const icon = await (await page.request.get(src)).body();
    // A PNG file has its width and height at bytes 16 and 20.
    expect(`${icon.readUInt32BE(16)}x${icon.readUInt32BE(20)}`).toBe(sizes);
  }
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

test('hides amounts until the eye is pressed, at each opening', async ({ signedIn: page }) => {
  await page.goto('/more');
  await page.getByRole('button', { name: /Hide amounts when Finance opens/ }).click();
  await page.goto('/overview');
  await page.getByRole('button', { name: 'Show amounts' }).click();
  await expect(page.locator('.amount-hero__amount')).toHaveText(/\d/);
  await page.reload();
  await expect(page.locator('.amount-hero__amount')).toHaveText(/••••/);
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
