/*
 * The design boards against the app.
 *   node tools/design/cli.ts compare           score every screen, then renew docs/design's pictures
 *   node tools/design/cli.ts compare --check   score only, change nothing
 *   node tools/design/cli.ts draw <screen>     start or replace a screen's boards from the app
 * Fails when a screen differs from its board by more than docs/design/screens.json allows.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page, type Request } from 'playwright';
import { format, resolveConfig } from 'prettier';
import { createServer } from 'vite';
import { driftOf, markupNow, stylesNow, toWebp } from './drift.ts';
import {
  boardFile,
  comparisonPage,
  DESIGN,
  driftProblem,
  pathOf,
  pictureFile,
  readFixture,
  readMap,
  SIZES,
  THEMES,
  type Screen,
  type Size,
  type Theme,
} from './map.ts';

const WEB = fileURLToPath(new URL('../../apps/web/', import.meta.url));
const STYLES = 'boards/board.css';
const map = readMap();
const fixture = readFixture();

function windowOf(browser: Browser, screen: Screen, size: Size, theme: Theme) {
  const { width, height } = map.sizes[size];
  return browser.newContext({
    viewport: { width, height: screen.heights?.[size] ?? height },
    colorScheme: theme,
    reducedMotion: 'reduce',
    locale: 'en-GB',
    timezoneId: 'Europe/London',
  });
}

/** With no request for this long, a dialog has all its data. */
const QUIET_MS = 500;

/** The screen in the app, on the fixture's day and with its answers in place of an API. */
async function openApp(context: BrowserContext, origin: string, screen: Screen): Promise<Page> {
  const page = await context.newPage();
  const answers = { ...fixture.answers, ...screen.answers };
  const faults: string[] = [];
  const waiting = new Set<Request>();
  let lastAnswer = 0;
  const answered = (request: Request) => {
    waiting.delete(request);
    lastAnswer = Date.now();
  };
  page.on('request', (request) => waiting.add(request));
  page.on('requestfinished', answered);
  page.on('requestfailed', answered);
  page.on('pageerror', (error) => faults.push(error.message));
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/v1', '');
    if (path in answers) return route.fulfill({ json: answers[path as keyof typeof answers] });
    faults.push(`the fixture has no answer for ${path}`);
    return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: '' } } });
  });
  await page.clock.setFixedTime(new Date(fixture.now));
  await page.goto(origin + pathOf(screen, fixture));
  await page.locator('#screen-title').first().waitFor();
  await page.waitForLoadState('networkidle');
  for (const name of screen.press ?? []) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('dialog').waitFor();
    // What opened can ask for data of its own. The load state "networkidle" is only for the page.
    const opened = Date.now();
    while (waiting.size > 0 || Date.now() - Math.max(opened, lastAnswer) < QUIET_MS) {
      await page.waitForTimeout(50);
    }
  }
  for (const [label, option] of Object.entries(screen.pick ?? {})) {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
  await still(page);
  if (faults.length > 0) throw new Error(`${screen.id}: ${faults.join('; ')}`);
  return page;
}

async function openBoard(context: BrowserContext, screen: Screen, size: Size, theme: Theme) {
  const page = await context.newPage();
  await page.goto(pathToFileURL(DESIGN + boardFile(screen.id, size)).href);
  await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
  await still(page);
  return page;
}

/** Fonts in, nothing moving, and the top of the page in view with no caret or focus ring. */
async function still(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().map((a) => a.finished));
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
}

/** Screens compared at the same time. */
const WORKERS = 4;

const base64 = async (page: Page) => (await page.screenshot()).toString('base64');

async function compare(browser: Browser, origin: string, check: boolean): Promise<string[]> {
  const jobs = map.screens.flatMap((screen) =>
    SIZES.flatMap((size) => THEMES.map((theme) => ({ screen, size, theme }))),
  );
  const scores = new Map<string, number>();
  mkdirSync(`${DESIGN}pictures`, { recursive: true });
  const left = [...jobs];
  const work = async () => {
    const measure = await browser.newPage();
    for (let job = left.shift(); job !== undefined; job = left.shift()) {
      const { screen, size, theme } = job;
      const context = await windowOf(browser, screen, size, theme);
      const app = await base64(await openApp(context, origin, screen));
      const board = await base64(await openBoard(context, screen, size, theme));
      await context.close();
      scores.set(`${screen.id}.${size}.${theme}`, await measure.evaluate(driftOf, { app, board }));
      if (check) continue;
      for (const [kind, png] of Object.entries({ app, board } as const)) {
        const file = DESIGN + pictureFile(kind as 'app' | 'board', screen.id, size, theme);
        writeFileSync(file, Buffer.from(await measure.evaluate(toWebp, png), 'base64'));
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, work));
  if (!check) writeFileSync(`${DESIGN}README.md`, comparisonPage(map));
  const worst = [...scores].sort(([, a], [, b]) => b - a);
  for (const [key, score] of worst) console.log(`${score.toFixed(1).padStart(5)}%  ${key}`);
  return worst.flatMap(([key, score]) => driftProblem(key, score, map) ?? []);
}

async function draw(browser: Browser, origin: string, ids: readonly string[]): Promise<void> {
  const write = async (file: string, text: string) => {
    const options = await resolveConfig(DESIGN + file);
    writeFileSync(DESIGN + file, await format(text, { ...options, filepath: DESIGN + file }));
    console.log(`docs/design/${file}`);
  };
  mkdirSync(`${DESIGN}boards`, { recursive: true });
  for (const id of ids) {
    const screen = map.screens.find((s) => s.id === id);
    if (screen === undefined) throw new Error(`docs/design/screens.json has no "${id}"`);
    for (const size of SIZES) {
      const context = await windowOf(browser, screen, size, 'light');
      const page = await openApp(context, origin, screen);
      const body = await page.evaluate(markupNow);
      const styles = await page.evaluate(stylesNow);
      await context.close();
      await write(
        boardFile(id, size),
        `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${screen.name}, ${size}</title><link rel="stylesheet" href="board.css"></head><body>${body}</body></html>`,
      );
      // The boards share one stylesheet of their own, so a change to the app's shows as drift.
      if (!existsSync(DESIGN + STYLES)) {
        const fonts = '../../../apps/web/src/assets/fonts/';
        await write(
          STYLES,
          styles.replace(/url\("[^"]*\/([^/"]+\.woff2)[^"]*"\)/g, `url("${fonts}$1")`),
        );
      }
    }
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command !== 'compare' && command !== 'draw') throw new Error('Say compare or draw');
const server = await createServer({
  root: WEB,
  configFile: `${WEB}vite.config.ts`,
  server: { port: 0, strictPort: false },
  logLevel: 'error',
});
await server.listen();
const origin = server.resolvedUrls?.local[0]?.replace(/\/$/, '');
if (origin === undefined) throw new Error('The app did not start');
const browser = await chromium.launch();
try {
  if (command === 'draw') await draw(browser, origin, rest);
  else {
    const problems = await compare(browser, origin, rest.includes('--check'));
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) process.exitCode = 1;
  }
} finally {
  await browser.close();
  await server.close();
}
