import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createApp } from '../src/app';
import { silentLog } from '../src/log';
import { openTestDb } from './support';

const ORIGIN = 'https://finance.example.org';
/** The only routes that answer someone who is not signed in. */
const OPEN = [
  'DELETE /v1/session',
  'GET /v1/healthz',
  'GET /v1/session',
  'POST /v1/session',
] as const;

it('answers 401 without a session on every route but the open ones', async () => {
  const app = createApp({
    db: await openTestDb(),
    log: silentLog,
    now: () => new Date('2026-12-21T12:00:00Z'),
    publicOrigin: ORIGIN,
    trustedProxyHops: 0,
  });
  // `ALL` is middleware. The list comes from the app itself, so a new route is in it at once.
  const routes = new Set(
    app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`),
  );
  for (const open of OPEN) expect(routes).toContain(open);
  const closed = [...routes].filter((route) => !OPEN.some((open) => open === route));
  expect(closed.length).toBeGreaterThan(0);

  const answered: string[] = [];
  for (const route of closed) {
    const [method = '', path = ''] = route.split(' ');
    const url = ORIGIN + path.replace(/:[^/]+/g, () => randomUUID());
    const response = await app.request(url, { method, headers: { origin: ORIGIN } });
    if (response.status !== 401) answered.push(`${route}: ${response.status}`);
  }
  expect(answered).toEqual([]);
});
