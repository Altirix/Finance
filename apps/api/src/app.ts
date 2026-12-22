import { HOME_CURRENCY, IsoDay } from '@finance/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { hasSession } from './auth/sessions';
import type { Connections } from './connections/service';
import type { Database } from './db/client';
import { readTotalGrowth } from './db/growth';
import { errorBody, Refusal } from './http/errors';
import { readGains } from './db/holdings';
import { readQuery } from './http/request';
import type { Log } from './log';
import { accountRoutes } from './routes/accounts';
import { connectionRoutes } from './routes/connections';
import { holdingRoutes } from './routes/holdings';
import { allowanceRoutes } from './routes/allowances';
import { paymentRoutes, transferRoutes } from './routes/payments';
import { sessionRoutes } from './routes/session';
import { sameOriginOnly } from './security/cors';
import { safeErrorLabel } from './security/safe-error';

export interface AppDeps {
  db: Database;
  connections: Connections;
  log: Log;
  now: () => Date;
  publicOrigin: string;
  /** The app is on https, so its cookie is sent on https only. */
  secure: boolean;
  trustedProxyHops: number;
}

const MAX_BODY_BYTES = 64 * 1024;

export function createApp(options: Omit<AppDeps, 'secure'>): Hono {
  const deps: AppDeps = { ...options, secure: options.publicOrigin.startsWith('https:') };
  const app = new Hono();

  app.use('*', sameOriginOnly(deps.publicOrigin));
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
  });
  app.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES }));

  app.get('/v1/healthz', (c) => c.json({ ok: true }));
  app.route('/v1/session', sessionRoutes(deps));

  // Everything mounted below needs a session, so a new route is closed unless it is put above.
  app.use('*', async (c, next) => {
    if (!(await hasSession(deps.db, c, { secure: deps.secure, now: deps.now() }))) {
      throw new Refusal(401, 'signed_out', 'Sign in first.');
    }
    await next();
  });
  app.route('/v1/accounts', accountRoutes(deps));
  app.route('/v1/connections', connectionRoutes(deps));
  app.route('/v1/holdings', holdingRoutes(deps));
  app.get('/v1/gains', async (c) => c.json(await readGains(deps.db, HOME_CURRENCY)));
  app.get('/v1/growth', async (c) =>
    c.json(await readTotalGrowth(deps.db, readQuery(c, 'from', IsoDay))),
  );
  app.route('/v1/accounts/:id/payments', paymentRoutes(deps));
  app.route('/v1/transfers', transferRoutes(deps));
  app.route('/v1/allowances', allowanceRoutes(deps));

  app.notFound((c) => c.json(errorBody('not_found', 'There is nothing here.'), 404));
  app.onError((err, c) => {
    if (err instanceof Refusal) {
      if (err.retryAfterSeconds !== undefined) {
        c.header('Retry-After', String(err.retryAfterSeconds));
      }
      return c.json(errorBody(err.code, err.message), err.status);
    }
    if (err instanceof HTTPException && err.status < 500) {
      return c.json(errorBody('http_error', 'The request was refused.'), err.status);
    }
    deps.log('error', `unhandled error: ${safeErrorLabel(err)}`);
    return c.json(errorBody('internal_error', 'Something went wrong on the server.'), 500);
  });
  return app;
}
