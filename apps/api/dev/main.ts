import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { isRecord, londonDay } from '@finance/core';
import { drizzle } from 'drizzle-orm/pglite';
import { createApp } from '../src/app';
import { readPasswordHash, setPassword } from '../src/auth/owner';
import { startDailyUpdate } from '../src/connections/daily';
import { createConnections } from '../src/connections/service';
import { dbSchema, type Database } from '../src/db/client';
import { migrateConnection } from '../src/db/migrate';
import { makeLog } from '../src/log';
import { eodhd } from '../src/prices/eodhd';
import { priceJob } from '../src/prices/timer';
import { serveUntilStopped } from '../src/serve';
import { addSampleData } from './sample-data';

/*
 * The API for local development (`pnpm dev`): Postgres in this process (PGlite), kept in
 * apps/api/.data, with sample accounts. No database to install. Delete .data to start again.
 * The browser tests (tests/e2e) set the FINANCE_DEV_ variables, to start one of their own.
 */

const FOLDER =
  process.env.FINANCE_DEV_FOLDER ?? fileURLToPath(new URL('../.data/dev', import.meta.url));
/** Made on the first start. The keys you connect with here are encrypted with it. */
const SEAL_KEY_FILE = `${FOLDER}/../credentials-key`;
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

try {
  // `wx` makes the file only when there is none.
  writeFileSync(SEAL_KEY_FILE, randomBytes(32), { mode: 0o600, flag: 'wx' });
} catch (err) {
  if (!isRecord(err) || err.code !== 'EEXIST') throw err;
}
const log = makeLog('info');
const connections = createConnections({ db, log, now, sealKey: readFileSync(SEAL_KEY_FILE) });
const key = process.env.EODHD_API_KEY;
const prices = key ? eodhd(key) : null;
const daily = startDailyUpdate({
  log,
  jobs: [connections.readDue, priceJob({ db, log, now, prices })],
});
const close = async () => {
  daily.stop();
  await connections.stop();
  await client.close();
};
serveUntilStopped(
  createApp({
    db,
    connections,
    log,
    now,
    prices,
    publicOrigin: ORIGIN,
    trustedProxyHops: 0,
  }),
  // This computer only: the password above is public.
  { host: '127.0.0.1', port: PORT, log, close },
);
