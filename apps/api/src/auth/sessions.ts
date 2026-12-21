import { createHash, randomBytes } from 'node:crypto';
import { eq, lte } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Database } from '../db/client';
import { sessions } from '../db/schema/index';

/** Signed out after this long without a visit. */
const IDLE_DAYS = 30;
const DAY_MS = 86_400_000;
const IDLE_MS = IDLE_DAYS * DAY_MS;

/** `__Host-` makes the browser refuse the cookie from any other host, or without https. */
const cookieName = (secure: boolean) => (secure ? '__Host-finance' : 'finance');

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

function writeCookie(c: Context, secure: boolean, token: string): void {
  setCookie(c, cookieName(secure), token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure,
    maxAge: IDLE_MS / 1000,
  });
}

/** Opens a session for this browser and drops the ones that have run out. */
export async function openSession(
  db: Database,
  c: Context,
  options: { secure: boolean; now: Date },
): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const { now } = options;
  await db.delete(sessions).where(lte(sessions.expiresAt, now));
  await db.insert(sessions).values({
    tokenHash: hashOf(token),
    createdAt: now,
    expiresAt: new Date(now.getTime() + IDLE_MS),
  });
  writeCookie(c, options.secure, token);
}

/** True when this browser has a live session. A visit extends it, at most once a day. */
export async function hasSession(
  db: Database,
  c: Context,
  options: { secure: boolean; now: Date },
): Promise<boolean> {
  const token = getCookie(c, cookieName(options.secure));
  if (token === undefined) return false;
  const mine = eq(sessions.tokenHash, hashOf(token));
  const [row] = await db.select().from(sessions).where(mine);
  const now = options.now.getTime();
  if (row === undefined || row.expiresAt.getTime() <= now) return false;
  if (row.expiresAt.getTime() < now + IDLE_MS - DAY_MS) {
    await db
      .update(sessions)
      .set({ expiresAt: new Date(now + IDLE_MS) })
      .where(mine);
    writeCookie(c, options.secure, token);
  }
  return true;
}

export async function closeSession(db: Database, c: Context, secure: boolean): Promise<void> {
  const token = getCookie(c, cookieName(secure));
  if (token !== undefined) await db.delete(sessions).where(eq(sessions.tokenHash, hashOf(token)));
  deleteCookie(c, cookieName(secure), { path: '/', secure });
}
