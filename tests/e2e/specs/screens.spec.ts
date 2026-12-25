import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';

/*
 * Every screen that a link leads to, in both themes: it can be read and worked by everyone
 * (WCAG 2.2 AA, by axe) and fits the window. The screens are found by following links from the
 * first one, so a new screen is checked without a new test.
 */

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** `/accounts/<id>` for every account: one of each kind is enough. */
const kindOf = (path: string) => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');

/** What is wrong with the screen as it is now, one line each. */
async function faultsOf(page: Page, screen: string): Promise<string[]> {
  // The bar at the bottom covers whatever is behind it until the page is scrolled, and axe takes a
  // field that is half covered for a small one. In a window as tall as the page nothing is covered.
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ ...size, height: Math.max(size.height, tall) });
  // Halfway through a fade, text has less contrast than it ends with.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG)
    // The large pale "404" is decoration, hidden from screen readers; the title says it in words.
    .exclude('.status-page__code')
    .analyze();
  const faults = violations.map((v) => {
    const where = v.nodes.slice(0, 3).map((node) => node.target.join(' '));
    return `${screen}: ${v.help} (${v.id}) at ${where.join(', ')}`;
  });
  const past = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (past > 0) faults.push(`${screen}: ${past}px wider than the window`);
  await page.setViewportSize(size);
  return faults;
}

const settled = async (page: Page) => {
  await expect(page.locator('#screen-title')).toBeVisible();
  // A form on a desktop window is a panel beside its page, with a title of its own.
  await expect(page.locator('.desk-panel:not(:has(#panel-title))')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
};

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme, contextOptions: { reducedMotion: 'reduce' } });

    test('sign-in is accessible and fits', async ({ page }) => {
      // With a problem to show: without one it goes to the provider by itself.
      await page.goto('/?sign-in=cancelled');
      await settled(page);
      expect(await faultsOf(page, 'sign-in')).toEqual([]);
    });

    test('every screen is accessible and fits', async ({ signedIn: page }) => {
      // It opens every screen of the app in turn, which takes about a minute on a CI runner.
      test.setTimeout(180_000);
      const seen = new Set<string>();
      // The second one opens from a button, not a link.
      const queue = ['/overview', '/overview/values/new', '/no-such-screen'];
      const faults: string[] = [];
      for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
        if (seen.has(kindOf(path))) continue;
        seen.add(kindOf(path));
        await page.goto(path);
        await settled(page);
        faults.push(...(await faultsOf(page, kindOf(path))));
        const links = await page
          .locator('a[href^="/"]')
          .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).pathname));
        queue.push(...links);
      }
      expect(faults).toEqual([]);
      for (const known of [
        '/accounts',
        '/accounts/:id',
        '/accounts/:id/edit',
        '/accounts/new',
        '/more',
      ]) {
        expect([...seen]).toContain(known);
      }
    });
  });
}

test('a sheet keeps the focus, and Escape gives it back', async ({ signedIn: page }) => {
  await page.getByRole('link', { name: /Stocks ISA/ }).click();
  const opener = page.getByRole('button', { name: 'Update value', exact: true });
  await opener.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  expect(await faultsOf(page, 'update value')).toEqual([]);
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    // Not `:focus`: it misses the calendar button inside a date field.
    expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
});
