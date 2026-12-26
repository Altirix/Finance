import { HOME_CURRENCY, IsoDay, londonDay, MAX_IMPORT_BYTES } from '@finance/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { hasSession } from './auth/sessions';
import type { SsoClient } from './auth/sso-client';
import type { SsoConfig } from './auth/sso-config';
import type { Connections } from './connections/service';
import type { Database } from './db/client';
import { readTotalGrowth } from './db/growth';
import { exportZip } from './export/export';
import { errorBody, Refusal } from './http/errors';
import { readGains } from './db/holdings';
import { readQuery } from './http/request';
import type { Log } from './log';
import type { PriceSource } from './prices/source';
import { accountRoutes } from './routes/accounts';
import { allowanceRoutes } from './routes/allowances';
import { benchmarkRoutes } from './routes/benchmark';
import { billRoutes } from './routes/bills';
import { connectionRoutes } from './routes/connections';
import { feeRoutes } from './routes/fees';
import { goalRoutes } from './routes/goals';
import { forecastRoutes } from './routes/forecast';
import { holdingRoutes } from './routes/holdings';
import { importRoutes } from './routes/imports';
import { mixRoutes } from './routes/mix';
import { overlapRoutes } from './routes/overlap';
import { readReminders } from './db/reminders';
import { paidRoutes, paymentRoutes, transferRoutes } from './routes/payments';
import { saverRoutes } from './routes/savers';
import { sessionRoutes } from './routes/session';
import { spendingRoutes } from './routes/spending';
import { sameOriginOnly } from './security/cors';
import { safeErrorLabel } from './security/safe-error';

export interface AppDeps {
  db: Database;
  connections: Connections;
  log: Log;
  now: () => Date;
  /** Daily prices for holdings from files. Null: the server has no key for them. */
  prices: PriceSource | null;
  /** For exchange rates. Tests replace it. */
  fetch: typeof fetch;
  publicOrigin: string;
  /** The app is on https, so its cookie is sent on https only. */
  secure: boolean;
  /** The only way in. */
  sso: Pick<SsoConfig, 'name' | 'sessionDays'> & { client: SsoClient };
  trustedProxyHops: number;
}

const MAX_BODY_BYTES = 64 * 1024;
/** The form around the files adds a little. */
const MAX_UPLOAD_BYTES = MAX_IMPORT_BYTES + MAX_BODY_BYTES;
const UPLOAD_PATH = /^\/v1\/accounts\/[^/]+\/import$/;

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
  const small = bodyLimit({ maxSize: MAX_BODY_BYTES });
  // Files are the only large bodies, and only a signed-in browser gets to send one (below).
  app.use('*', (c, next) => (UPLOAD_PATH.test(c.req.path) ? next() : small(c, next)));

  app.get('/v1/healthz', (c) => c.json({ ok: true }));
  app.route('/v1/session', sessionRoutes(deps));

  // Everything mounted below needs a session, so a new route is closed unless it is put above.
  app.use('*', async (c, next) => {
    if (!(await hasSession(deps.db, c, { secure: deps.secure, now: deps.now() }))) {
      throw new Refusal(401, 'signed_out', 'Sign in first.');
    }
    await next();
  });
  app.use('/v1/accounts/:id/import', bodyLimit({ maxSize: MAX_UPLOAD_BYTES }));
  app.route('/v1/accounts', accountRoutes(deps));
  app.route('/v1/connections', connectionRoutes(deps));
  app.route('/v1/holdings', holdingRoutes(deps));
  app.get('/v1/gains', async (c) => c.json(await readGains(deps.db, HOME_CURRENCY)));
  app.get('/v1/growth', async (c) =>
    c.json(await readTotalGrowth(deps.db, readQuery(c, 'from', IsoDay))),
  );
  app.route('/v1/benchmark', benchmarkRoutes(deps));
  app.route('/v1/overlap', overlapRoutes(deps));
  app.route('/v1/mix', mixRoutes(deps));
  app.route('/v1/accounts/:id/payments', paymentRoutes(deps));
  app.route('/v1/transfers', transferRoutes(deps));
  app.route('/v1/paid', paidRoutes(deps));
  app.route('/v1/allowances', allowanceRoutes(deps));
  app.route('/v1/savers', saverRoutes(deps));
  app.route('/v1/spending', spendingRoutes(deps));
  app.route('/v1/bills', billRoutes(deps));
  app.get('/v1/reminders', async (c) =>
    c.json(await readReminders(deps.db, londonDay(deps.now()), deps.connections.isReading)),
  );
  app.route('/v1/forecast', forecastRoutes(deps));
  app.route('/v1/fees', feeRoutes(deps));
  app.route('/v1/goals', goalRoutes(deps));
  app.get('/v1/export', async (c) =>
    c.body(await exportZip(deps.db), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="finance-${londonDay(deps.now())}.zip"`,
    }),
  );
  app.route('/v1', importRoutes(deps));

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
