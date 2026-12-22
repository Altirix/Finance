import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { Hono } from 'hono';
import { createApp } from '../src/app';
import { openSession } from '../src/auth/sessions';
import { createSsoClient } from '../src/auth/sso-client';
import { createConnections } from '../src/connections/service';
import { dbSchema, type Database } from '../src/db/client';
import { migrateConnection } from '../src/db/migrate';
import { makeLog } from '../src/log';
import { addSampleData } from './sample-data';

/*
 * `pnpm design:fixture`: what the API answers for the sample accounts on one fixed day, kept in
 * docs/design/fixture.json. The design boards and the app's pictures show these same numbers.
 */

const DAY = '2026-12-15';
const ORIGIN = 'http://design.example.org';
const SSO = {
  issuer: 'https://sso.example.org',
  clientId: 'finance',
  clientSecret: 'unused',
  name: 'Kanidm',
  allowedGroups: ['finance_users@example.org'],
  sessionDays: 30,
};
/** Every answer a screen reads. `:account` and `:holding` stand for each one there is. */
const PATHS = [
  '/session',
  '/accounts',
  '/growth',
  '/holdings',
  '/gains',
  '/paid',
  '/allowances',
  '/connections',
  '/accounts/:account',
  '/accounts/:account/growth',
  '/accounts/:account/payments',
  '/holdings/:holding',
];

const client = new PGlite();
await migrateConnection(client);
const db: Database = drizzle(client, { schema: dbSchema });
await addSampleData(db, DAY);
const day = `${DAY}T12:00:00Z`;
const now = () => new Date(day);
const log = makeLog('error');
const connections = createConnections({ db, log, now, sealKey: randomBytes(32) });
const app = createApp({
  db,
  connections,
  log,
  now,
  prices: null,
  publicOrigin: ORIGIN,
  sso: { ...SSO, client: createSsoClient(SSO, ORIGIN) },
  trustedProxyHops: 0,
});

// A session without the provider: no screen of the fixture is about signing in.
const signIn = new Hono().get('/', async (c) => {
  await openSession(db, c, { secure: false, now: now(), days: 1 });
  return c.body(null, 204);
});
const cookie = (await signIn.request('/')).headers.get('set-cookie')?.split(';')[0];

/** Made-up ids that stay the same, so recording again changes only what really changed. */
const ids = new Map<string, string>();
const steady = (text: string) =>
  text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
    const known =
      ids.get(id) ?? `00000000-0000-4000-8000-${String(ids.size + 1).padStart(12, '0')}`;
    ids.set(id, known);
    return known;
  });

async function get(path: string): Promise<string> {
  const response = await app.request(`/v1${path}`, { headers: { cookie: cookie ?? '' } });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.text();
}

const { accounts } = JSON.parse(await get('/accounts')) as { accounts: { id: string }[] };
const { positions } = JSON.parse(await get('/holdings')) as {
  positions: { instrumentId: string }[];
};
const each = {
  ':account': accounts.map((a) => a.id),
  ':holding': [...new Set(positions.map((p) => p.instrumentId))],
};
const answers: Record<string, unknown> = {};
for (const pattern of PATHS) {
  const key = Object.keys(each).find((k): k is keyof typeof each => pattern.includes(k));
  const paths = key === undefined ? [pattern] : each[key].map((id) => pattern.replace(key, id));
  for (const path of paths) answers[steady(path)] = JSON.parse(steady(await get(path)));
}
await connections.stop();
await client.close();

const out = fileURLToPath(new URL('../../../docs/design/fixture.json', import.meta.url));
writeFileSync(out, `${JSON.stringify({ now: day, answers }, null, 1)}\n`);
