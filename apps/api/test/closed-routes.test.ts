import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { openBrowser, openTestDb } from './support';

/** The only routes that answer someone who is not signed in. */
const OPEN = [
  'DELETE /v1/session',
  'GET /v1/healthz',
  'GET /v1/session',
  'GET /v1/session/callback',
  'POST /v1/session',
] as const;

it('answers 401 without a session on every route but the open ones', async () => {
  const { app, send } = openBrowser(await openTestDb());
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
    const { status } = await send(
      method,
      path.replace(/^\/v1/, '').replace(/:[^/]+/g, () => randomUUID()),
    );
    if (status !== 401) answered.push(`${route}: ${status}`);
  }
  expect(answered).toEqual([]);
});
