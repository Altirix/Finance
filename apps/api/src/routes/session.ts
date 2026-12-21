import { SignIn, type SessionState } from '@finance/core';
import { Hono } from 'hono';
import { readPasswordHash } from '../auth/owner';
import { verifyPassword } from '../auth/password';
import { closeSession, hasSession, openSession } from '../auth/sessions';
import type { AppDeps } from '../app';
import { Refusal } from '../http/errors';
import { readBody } from '../http/request';
import { clientIpKey, createRateLimiter, createWorkGate } from '../security/rate-limit';

/** Wrong passwords from one address before it has to wait. */
const ATTEMPTS = { max: 10, windowSeconds: 900 };
/** Password checks at once: each takes 128 MiB. */
const CHECKS = { running: 1, queued: 8 };

/** The only routes that answer without a session. */
export function sessionRoutes(deps: AppDeps) {
  const { db, now, secure, trustedProxyHops } = deps;
  const attempts = createRateLimiter({
    budget: ATTEMPTS,
    maxKeys: 10_000,
    now: () => now().getTime(),
  });
  const gate = createWorkGate(CHECKS);
  const tooMany = (seconds: number) =>
    new Refusal(429, 'too_many_attempts', 'Too many attempts. Wait, then try again.', seconds);

  async function check(password: string, stored: string): Promise<boolean> {
    const turn = gate.enter();
    if (turn === null) throw tooMany(5);
    try {
      await turn.ready;
      return await verifyPassword(password, stored);
    } finally {
      turn.release();
    }
  }

  return new Hono()
    .get('/', async (c) => {
      const state: SessionState = {
        signedIn: await hasSession(db, c, { secure, now: now() }),
        ready: (await readPasswordHash(db)) !== null,
      };
      return c.json(state);
    })
    .post('/', async (c) => {
      const { password } = await readBody(c, SignIn);
      const stored = await readPasswordHash(db);
      if (stored === null) {
        throw new Refusal(409, 'not_ready', 'No password is set on the server yet.');
      }
      const address = clientIpKey(c, trustedProxyHops);
      // Taken before the check, so attempts sent side by side count too.
      const attempt = attempts.take(address);
      if (!attempt.allowed) throw tooMany(attempt.retryAfterSeconds);
      if (!(await check(password, stored))) {
        throw new Refusal(401, 'wrong_password', 'That is not the password.');
      }
      attempts.reset(address);
      await openSession(db, c, { secure, now: now() });
      return c.body(null, 204);
    })
    .delete('/', async (c) => {
      await closeSession(db, c, secure);
      return c.body(null, 204);
    });
}
