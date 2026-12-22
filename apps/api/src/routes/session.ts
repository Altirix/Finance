import {
  SIGN_IN_PROBLEM_PARAM,
  SignInStart,
  type SessionState,
  type SignInProblem,
  type SignInStarted,
} from '@finance/core';
import { Hono, type Context } from 'hono';
import { closeSession, hasSession, openSession } from '../auth/sessions';
import { endTrip, keepTrip } from '../auth/sign-in-cookie';
import { SsoError } from '../auth/sso-client';
import type { AppDeps } from '../app';
import { Refusal } from '../http/errors';
import { readBody } from '../http/request';
import { clientIpKey, createRateLimiter } from '../security/rate-limit';

/** Steps of a sign-in from one address before it has to wait: each can make a call to the provider. */
const STEPS = { max: 40, windowSeconds: 900 };

/** The only routes that answer without a session. */
export function sessionRoutes(deps: AppDeps) {
  const { db, log, now, publicOrigin, secure, sso, trustedProxyHops } = deps;
  const steps = createRateLimiter({
    budget: STEPS,
    maxKeys: 10_000,
    now: () => now().getTime(),
  });

  /** An address in this app, whatever `from` says. */
  function backTo(from: string, problem: SignInProblem | null): string {
    const wanted = URL.canParse(from, publicOrigin) ? new URL(from, publicOrigin) : null;
    const url = wanted?.origin === publicOrigin ? wanted : new URL(publicOrigin);
    if (problem !== null) url.searchParams.set(SIGN_IN_PROBLEM_PARAM, problem);
    return url.href;
  }

  /** What went wrong with the answer the browser brought, or null: it may come in. */
  async function finish(
    c: Context,
    trip: ReturnType<typeof endTrip>,
  ): Promise<SignInProblem | null> {
    if (trip === null) return 'expired';
    if (!steps.take(clientIpKey(c, trustedProxyHops)).allowed) return 'too_many';
    try {
      await sso.client.finish(new URL(c.req.url).search, trip);
      return null;
    } catch (err) {
      if (!(err instanceof SsoError)) throw err;
      log('warn', `sign-in ${err.problem}: ${err.detail}`);
      return err.problem;
    }
  }

  return (
    new Hono()
      .get('/', async (c) => {
        const state: SessionState = {
          signedIn: await hasSession(db, c, { secure, now: now() }),
          provider: sso.name,
        };
        return c.json(state);
      })
      .post('/', async (c) => {
        const { from } = await readBody(c, SignInStart);
        const step = steps.take(clientIpKey(c, trustedProxyHops));
        if (!step.allowed) {
          const text = 'Too many attempts. Wait, then try again.';
          throw new Refusal(429, 'too_many_attempts', text, step.retryAfterSeconds);
        }
        try {
          const { url, checks } = await sso.client.start();
          keepTrip(c, secure, { ...checks, from });
          return c.json({ url } satisfies SignInStarted);
        } catch (err) {
          if (!(err instanceof SsoError)) throw err;
          log('warn', `sign-in ${err.problem}: ${err.detail}`);
          throw new Refusal(503, 'sso_unavailable', 'The sign-in provider cannot be reached.');
        }
      })
      // Where the provider sends the browser: always an answer to look at, never JSON.
      .get('/callback', async (c) => {
        const trip = endTrip(c, secure);
        const problem = await finish(c, trip);
        if (problem === null)
          await openSession(db, c, { secure, now: now(), days: sso.sessionDays });
        return c.redirect(backTo(trip?.from ?? '/', problem), 303);
      })
      .delete('/', async (c) => {
        await closeSession(db, c, secure);
        return c.body(null, 204);
      })
  );
}
