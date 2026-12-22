import { SignInStarted } from '@finance/core';
import { Events, type MutableToken } from 'oauth2-mock-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startSampleSso, type SampleSso } from '../dev/sample-sso';
import type { Database } from '../src/db/client';
import { sessions } from '../src/db/schema/index';
import { approveAt, openBrowser, openTestDb, ORIGIN } from './support';

let db: Database;
let sso: SampleSso;
const logged: string[] = [];

beforeAll(async () => {
  sso = await startSampleSso();
});
afterAll(() => sso.server.stop());
beforeEach(async () => {
  db = await openTestDb();
  sso.groups = [...sso.config.allowedGroups];
  logged.length = 0;
});

type Browser = ReturnType<typeof openBrowser>;
const open = (options: Parameters<typeof openBrowser>[1] = {}) =>
  openBrowser(db, { sso: sso.config, log: (_, text) => logged.push(text), ...options });

/** Presses the button: the provider's page to go to. */
async function start(browser: Browser, from = '/'): Promise<string> {
  const answer = await browser.send('POST', '/session', { from });
  expect(answer.status).toBe(200);
  return SignInStarted.parse(answer.json).url;
}

/** The provider sends the browser to `path`: where the app then shows itself. */
async function comeBack(browser: Browser, path: string): Promise<string> {
  const answer = await browser.send('GET', path, undefined, { 'sec-fetch-site': 'cross-site' });
  expect(answer.status).toBe(303);
  return answer.headers.get('location') ?? '';
}

const signIn = async (browser: Browser, from?: string) =>
  comeBack(browser, await approveAt(await start(browser, from)));

const statusOf = async (browser: Browser) => (await browser.send('GET', '/accounts')).status;

describe('signing in', () => {
  it('goes to the provider and back to the page that was open', async () => {
    const browser = open();
    const provider = sso.config.name;
    expect((await browser.send('GET', '/session')).json).toEqual({ signedIn: false, provider });
    expect(await statusOf(browser)).toBe(401);

    const url = new URL(await start(browser, '/allowances?year=2026'));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      redirect_uri: `${ORIGIN}/v1/session/callback`,
      scope: 'openid groups',
      code_challenge_method: 'S256',
    });
    expect(await comeBack(browser, await approveAt(url.href))).toBe(
      `${ORIGIN}/allowances?year=2026`,
    );
    expect((await browser.send('GET', '/session')).json).toEqual({ signedIn: true, provider });
    expect(await statusOf(browser)).toBe(200);
  });

  it('gives cookies that scripts and other sites cannot use', async () => {
    const browser = open();
    const begun = await browser.send('POST', '/session', { from: '/' });
    // Lax only until the browser is back: the provider is another site.
    expect(begun.headers.get('set-cookie')).toMatch(
      /^__Host-finance-sign-in=.*Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
    const back = await approveAt(SignInStarted.parse(begun.json).url);
    const cookies = (await browser.send('GET', back)).headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatch(/^__Host-finance-sign-in=; Max-Age=0/);
    expect(cookies[1]).toMatch(
      /^__Host-finance=.*Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Strict$/,
    );
    const [row] = await db.select().from(sessions);
    expect(browser.cookie()).not.toContain(row?.tokenHash);
  });

  it.each(['//evil.example/x', '/\\evil.example', '/.//evil.example', '/\t/evil.example'])(
    'never leads to another site: %j',
    async (from) => {
      expect(new URL(await signIn(open(), from)).origin).toBe(ORIGIN);
    },
  );

  it('refuses to start from another site, or for one', async () => {
    const browser = open();
    const send = (from: string, origin: string) =>
      browser.send('POST', '/session', { from }, { origin });
    expect((await send('/', 'https://evil.example')).status).toBe(403);
    expect((await send('https://evil.example', ORIGIN)).status).toBe(400);
  });
});

describe('a refused sign-in', () => {
  const refused = async (browser: Browser, path: string, problem: string) => {
    expect(await comeBack(browser, path)).toBe(`${ORIGIN}/?sign-in=${problem}`);
    expect(await db.select().from(sessions)).toEqual([]);
  };

  it('is one of someone in none of the groups', async () => {
    const browser = open();
    for (const groups of [[], ['others@example.org', 'finance_users']]) {
      sso.groups = groups;
      await refused(browser, await approveAt(await start(browser)), 'not_allowed');
    }
  });

  it.each<[string, (token: MutableToken) => void]>([
    ['for another sign-in', ({ payload }) => (payload['nonce'] = 'another')],
    ['for another app', ({ payload }) => (payload.aud = 'another')],
    ['of another provider', ({ payload }) => (payload.iss = 'https://evil.example')],
    ['that ran out', ({ payload }) => (payload.exp = payload.iat - 3600)],
  ])('is one with a token %s', async (_, change) => {
    const browser = open();
    const path = await approveAt(await start(browser));
    const { service } = sso.server;
    service.on(Events.BeforeTokenSigning, change);
    try {
      await refused(browser, path, 'failed');
    } finally {
      service.off(Events.BeforeTokenSigning, change);
    }
  });

  it('is one with a token that was changed after it was signed', async () => {
    sso.groups = [];
    const browser = open();
    const path = await approveAt(await start(browser));
    sso.server.service.once(Events.BeforeResponse, (response) => {
      const body = response.body as { id_token: string };
      const [head, payload = '', signature] = body.id_token.split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as object;
      const forged = JSON.stringify({ ...claims, groups: sso.config.allowedGroups });
      body.id_token = [head, Buffer.from(forged).toString('base64url'), signature].join('.');
    });
    await refused(browser, path, 'failed');
  });

  it('is one that the person stopped', async () => {
    const browser = open();
    const path = await approveAt(await start(browser));
    const state = new URLSearchParams(path.split('?')[1]).get('state') ?? '';
    const stopped = `/session/callback?error=access_denied&state=${state}`;
    await refused(browser, stopped, 'cancelled');
  });

  it('is one that another browser began, that is over, or that a later one replaced', async () => {
    const browser = open();
    const path = await approveAt(await start(browser));
    await refused(open(), path, 'expired');
    const other = open();
    await start(other);
    await refused(other, path, 'failed');
    await start(browser);
    await refused(browser, path, 'failed');
    await refused(browser, path, 'expired');
    browser.setCookie('__Host-finance-sign-in=rubbish');
    await refused(browser, path, 'expired');
  });

  it('is logged with the reason, and with nothing secret', async () => {
    const browser = open({ sso: { ...sso.config, clientSecret: 'not-the-secret' } });
    await refused(browser, await approveAt(await start(browser)), 'failed');
    expect(logged).toEqual(['sign-in failed: invalid_client']);
  });

  it('says that the provider is down, and works again once it is up', async () => {
    const browser = open();
    sso.server.service.once(Events.BeforeWellKnownOpenIdConfiguration, (response) => {
      response.statusCode = 503;
    });
    const answer = await browser.send('POST', '/session', { from: '/' });
    expect(answer.status).toBe(503);
    expect(answer.json).toMatchObject({ error: { code: 'sso_unavailable' } });
    expect(await signIn(browser)).toBe(`${ORIGIN}/`);
  });

  it('makes one address wait after many, and no other', async () => {
    const browser = open();
    const path = await approveAt(await start(browser));
    const begun = browser.cookie() ?? '';
    for (let i = 1; i < 40; i += 1) await start(browser);
    const blocked = await browser.send('POST', '/session', { from: '/' });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    browser.setCookie(begun);
    await refused(browser, path, 'too_many');
    const other = { 'x-forwarded-for': '198.51.100.7' };
    expect((await browser.send('POST', '/session', { from: '/' }, other)).status).toBe(200);
  });
});

describe('a session', () => {
  it('ends when signed out, on the server too', async () => {
    const browser = open();
    await signIn(browser);
    const old = browser.cookie() ?? '';
    await browser.send('DELETE', '/session');
    browser.setCookie(old);
    expect(await statusOf(browser)).toBe(401);
  });

  it('lasts the days that are set, however often it is used', async () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const browser = open({ now: () => now, sso: { ...sso.config, sessionDays: 7 } });
    await signIn(browser);
    now = new Date('2026-01-07T23:59:00Z');
    expect(await statusOf(browser)).toBe(200);
    now = new Date('2026-01-08T00:00:00Z');
    expect(await statusOf(browser)).toBe(401);
  });
});
