import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password';
import { readPasswordHash, setPassword } from '../src/auth/owner';
import type { Database } from '../src/db/client';
import { owner, sessions } from '../src/db/schema/index';
import { openBrowser, openTestDb } from './support';

const PASSWORD = 'correct horse battery';
let hash: string;
let db: Database;

beforeAll(async () => {
  hash = await hashPassword(PASSWORD);
});
beforeEach(async () => {
  db = await openTestDb();
  await db.insert(owner).values({ passwordHash: hash, passwordSetAt: new Date() });
});

describe('signing in', () => {
  it('opens a session with a cookie that scripts and other sites cannot use', async () => {
    const browser = openBrowser(db);
    expect((await browser.send('GET', '/session')).json).toEqual({ signedIn: false, ready: true });
    expect((await browser.send('GET', '/accounts')).status).toBe(401);

    const answer = await browser.send('POST', '/session', { password: PASSWORD });
    expect(answer.status).toBe(204);
    const cookie = answer.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^__Host-finance=/);
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) {
      expect(cookie).toContain(part);
    }
    expect((await browser.send('GET', '/session')).json).toEqual({ signedIn: true, ready: true });
    expect((await browser.send('GET', '/accounts')).status).toBe(200);
  });

  it('stores no token that could be used', async () => {
    const browser = openBrowser(db);
    await browser.send('POST', '/session', { password: PASSWORD });
    const [row] = await db.select().from(sessions);
    expect(browser.cookie()).not.toContain(row?.tokenHash);
  });

  it('refuses a wrong password, and makes an address wait after ten', async () => {
    const browser = openBrowser(db);
    // Not a real hash: it never matches, and costs no scrypt.
    await db.update(owner).set({ passwordHash: 'none' });
    for (let i = 0; i < 10; i += 1) {
      const answer = await browser.send('POST', '/session', { password: 'wrong' });
      expect(answer.json).toMatchObject({ error: { code: 'wrong_password' } });
    }
    const blocked = await browser.send('POST', '/session', { password: 'wrong' });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // Another address is not held up, so nobody can lock the owner out.
    const other = { 'x-forwarded-for': '198.51.100.7' };
    expect((await browser.send('POST', '/session', { password: 'x' }, other)).status).toBe(401);
  });

  it('says so while no password is set', async () => {
    await db.delete(owner);
    const browser = openBrowser(db);
    expect((await browser.send('GET', '/session')).json).toEqual({ signedIn: false, ready: false });
    expect((await browser.send('POST', '/session', { password: 'x' })).status).toBe(409);
  });

  it('refuses a request from another site', async () => {
    const browser = openBrowser(db);
    const answer = await browser.send(
      'POST',
      '/session',
      { password: PASSWORD },
      { origin: 'https://evil.example' },
    );
    expect(answer.status).toBe(403);
  });
});

describe('a session', () => {
  it('ends when signed out, on the server too', async () => {
    const browser = openBrowser(db);
    await browser.send('POST', '/session', { password: PASSWORD });
    const old = browser.cookie() ?? '';
    await browser.send('DELETE', '/session');
    browser.setCookie(old);
    expect((await browser.send('GET', '/accounts')).status).toBe(401);
  });

  it('lasts 30 days from the last visit', async () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const browser = openBrowser(db, { now: () => now });
    await browser.send('POST', '/session', { password: PASSWORD });
    now = new Date('2026-01-25T00:00:00Z');
    expect((await browser.send('GET', '/accounts')).status).toBe(200);
    now = new Date('2026-02-20T00:00:00Z');
    expect((await browser.send('GET', '/accounts')).status).toBe(200);
    now = new Date('2026-03-23T00:00:00Z');
    expect((await browser.send('GET', '/accounts')).status).toBe(401);
  });
});

describe('the password', () => {
  it('signs every browser out when it changes', async () => {
    const browser = openBrowser(db);
    await browser.send('POST', '/session', { password: PASSWORD });
    await setPassword(db, 'another long password');
    expect((await browser.send('GET', '/accounts')).status).toBe(401);
    const stored = (await readPasswordHash(db)) ?? '';
    expect(await verifyPassword('another long password', stored)).toBe(true);
    expect(await verifyPassword(PASSWORD, stored)).toBe(false);
  });

  it('must be long enough', async () => {
    await expect(setPassword(db, 'short')).rejects.toThrow(RangeError);
  });
});
