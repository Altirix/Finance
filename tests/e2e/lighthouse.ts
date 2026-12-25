/*
 * Lighthouse on the main screens: signed in, with the sample accounts, as a slow phone sees them.
 * Usage: pnpm lighthouse. The reports go in reports/lighthouse.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { startServer } from './support/server.ts';
import { signIn } from './support/sign-in.ts';

const SCREENS = ['/overview', '/accounts', '/holdings', '/tax'];
/** The lowest score, of 1, that passes. Each is held against the median of the runs. */
const FLOORS = { performance: 0.75, accessibility: 0.95, 'best-practices': 0.9 };
const REPORTS = fileURLToPath(new URL('../../reports/lighthouse', import.meta.url));

/** The session of someone who is signed in, as a Cookie header. */
async function sessionOf(origin: string): Promise<string> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(origin);
    await signIn(page);
    await page.waitForURL('**/overview');
    const cookies = await page.context().cookies(origin);
    return cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  } finally {
    await browser.close();
  }
}

const config = (origin: string, cookie: string) => ({
  ci: {
    collect: {
      url: SCREENS.map((path) => origin + path),
      numberOfRuns: 3,
      settings: {
        chromeFlags: '--headless=new --no-sandbox',
        extraHeaders: JSON.stringify({ Cookie: cookie }),
      },
    },
    assert: {
      assertions: Object.fromEntries(
        Object.entries(FLOORS).map(([category, minScore]) => [
          `categories:${category}`,
          ['error', { minScore, aggregationMethod: 'median-run' }],
        ]),
      ),
    },
    upload: { target: 'filesystem', outputDir: REPORTS },
  },
});

/** Lighthouse with the browser of the browser tests. Gives its exit code. */
async function run(file: string): Promise<number> {
  const lighthouse = spawn('lhci', ['autorun', `--config=${file}`], {
    stdio: 'inherit',
    env: { ...process.env, CHROME_PATH: chromium.executablePath() },
  });
  const [code] = (await once(lighthouse, 'exit')) as [number | null];
  return code ?? 1;
}

const server = await startServer();
try {
  rmSync(REPORTS, { recursive: true, force: true });
  mkdirSync(REPORTS, { recursive: true });
  const file = `${REPORTS}/lighthouserc.json`;
  writeFileSync(file, JSON.stringify(config(server.origin, await sessionOf(server.origin))));
  process.exitCode = await run(file);
} finally {
  await server.stop();
}
