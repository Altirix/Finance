import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { londonDay } from '@finance/core';
import { drizzle } from 'drizzle-orm/pglite';
import { createApp } from '../src/app';
import { readPasswordHash, setPassword } from '../src/auth/owner';
import { dbSchema, type Database } from '../src/db/client';
import { migrateConnection } from '../src/db/migrate';
import { makeLog } from '../src/log';
import { serveUntilStopped } from '../src/serve';
import { addSampleData } from './sample-data';

/*
 * The API for local development (`pnpm dev`): Postgres in this process (PGlite), kept in
 * apps/api/.data, with sample accounts. No database to install. Delete .data to start again.
 * The browser tests (tests/e2e) set the FINANCE_DEV_ variables, to start one of their own.
 */

const FOLDER =
  process.env.FINANCE_DEV_FOLDER ?? fileURLToPath(new URL('../.data/dev', import.meta.url));
const PORT = Number(process.env.FINANCE_DEV_PORT ?? 8788);
const ORIGIN = process.env.FINANCE_DEV_ORIGIN ?? 'http://localhost:5173';
const SAMPLE_PASSWORD = 'sample-password';

mkdirSync(FOLDER, { recursive: true });
const client = new PGlite(FOLDER);
await migrateConnection(client);
const db: Database = drizzle(client, { schema: dbSchema });
const now = () => new Date();
if ((await readPasswordHash(db)) === null) {
  await addSampleData(db, londonDay(now()));
  await setPassword(db, SAMPLE_PASSWORD);
}
console.log(`Sign in with: ${SAMPLE_PASSWORD}`);

const log = makeLog('info');
serveUntilStopped(
  createApp({ db, log, now, publicOrigin: ORIGIN, trustedProxyHops: 0 }),
  // This computer only: the password above is public.
  { host: '127.0.0.1', port: PORT, log, close: () => client.close() },
);
