import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';

/*
 * What a browser takes along to the provider and back, in a cookie of its own. It ties the answer
 * to the browser that asked, so nothing is stored for someone who has not signed in.
 */

const MINUTES = 10;

const Trip = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  /** The path to open afterwards. */
  from: z.string(),
});
type Trip = z.infer<typeof Trip>;

const cookieName = (secure: boolean) => (secure ? '__Host-finance-sign-in' : 'finance-sign-in');

export function keepTrip(c: Context, secure: boolean, trip: Trip): void {
  setCookie(c, cookieName(secure), Buffer.from(JSON.stringify(trip)).toString('base64url'), {
    path: '/',
    httpOnly: true,
    // Not Strict: the browser comes back from another site.
    sameSite: 'Lax',
    secure,
    maxAge: MINUTES * 60,
  });
}

/** Reads the cookie and removes it: each trip ends once. Null when there is none, or it ran out. */
export function endTrip(c: Context, secure: boolean): Trip | null {
  const text = getCookie(c, cookieName(secure));
  if (text === undefined) return null;
  deleteCookie(c, cookieName(secure), { path: '/', secure });
  try {
    return Trip.parse(JSON.parse(Buffer.from(text, 'base64url').toString()));
  } catch {
    return null;
  }
}
