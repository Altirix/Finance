import { createHash, randomBytes } from 'node:crypto';
import { eq, lte } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Database } from '../db/client';
import { sessions } from '../db/schema/index';

const DAY_SECONDS = 86_400;

/** `__Host-` makes the browser refuse the cookie from any other host, or without https. */
const cookieName = (secure: boolean) => (secure ? '__Host-finance' : 'finance');

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Opens a session for this browser and drops the ones that have run out. A visit does not make it
 * longer: after `days` the provider is asked again, so someone removed there loses access.
 */
export async function openSession(
  db: Database,
  c: Context,
  options: { secure: boolean; now: Date; days: number },
): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const { now, secure, days } = options;
  await db.delete(sessions).where(lte(sessions.expiresAt, now));
  await db.insert(sessions).values({
    tokenHash: hashOf(token),
    createdAt: now,
    expiresAt: new Date(now.getTime() + days * DAY_SECONDS * 1000),
  });
  setCookie(c, cookieName(secure), token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
    secure,
    maxAge: days * DAY_SECONDS,
  });
}

/** True when this browser has a live session. */
export async function hasSession(
  db: Database,
  c: Context,
  options: { secure: boolean; now: Date },
): Promise<boolean> {
  const token = getCookie(c, cookieName(options.secure));
  if (token === undefined) return false;
  const [row] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, hashOf(token)));
  return row !== undefined && row.expiresAt > options.now;
}

export async function closeSession(db: Database, c: Context, secure: boolean): Promise<void> {
  const token = getCookie(c, cookieName(secure));
  if (token !== undefined) await db.delete(sessions).where(eq(sessions.tokenHash, hashOf(token)));
  deleteCookie(c, cookieName(secure), { path: '/', secure });
}
