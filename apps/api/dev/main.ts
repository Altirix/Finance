import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { isRecord, londonDay } from '@finance/core';
import { drizzle } from 'drizzle-orm/pglite';
import { createApp } from '../src/app';
import { createSsoClient } from '../src/auth/sso-client';
import { startDailyUpdate } from '../src/connections/daily';
import { createConnections } from '../src/connections/service';
import { dbSchema, type Database } from '../src/db/client';
import { migrateConnection } from '../src/db/migrate';
import { fundJob } from '../src/funds/update';
import { makeLog } from '../src/log';
import { eodhd } from '../src/prices/eodhd';
import { priceJob } from '../src/prices/timer';
import { updatePast } from '../src/prices/update';
import { serveUntilStopped } from '../src/serve';
import { addSampleData } from './sample-data';
import { startSampleSso } from './sample-sso';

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

const isNew = !existsSync(`${FOLDER}/PG_VERSION`);
mkdirSync(FOLDER, { recursive: true });
const client = new PGlite(FOLDER);
await migrateConnection(client);
const db: Database = drizzle(client, { schema: dbSchema });
const now = () => new Date();
if (isNew) await addSampleData(db, londonDay(now()));

try {
  // `wx` makes the file only when there is none.
  writeFileSync(SEAL_KEY_FILE, randomBytes(32), { mode: 0o600, flag: 'wx' });
} catch (err) {
  if (!isRecord(err) || err.code !== 'EEXIST') throw err;
}
const log = makeLog('info');
const key = process.env.EODHD_API_KEY;
const prices = key ? eodhd(key) : null;
const connections = createConnections({
  db,
  log,
  now,
  sealKey: readFileSync(SEAL_KEY_FILE),
  afterRead: () => updatePast({ db, log, now, prices }),
});
const daily = startDailyUpdate({
  log,
  jobs: [connections.readDue, priceJob({ db, log, now, prices }), fundJob({ db, log, now, fetch })],
});
const sso = await startSampleSso();
const close = async () => {
  await sso.server.stop();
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
    fetch,
    publicOrigin: ORIGIN,
    sso: { ...sso.config, client: createSsoClient(sso.config, ORIGIN) },
    trustedProxyHops: 0,
  }),
  // This computer only: the sample sign-in lets everyone in.
  { host: '127.0.0.1', port: PORT, log, close },
);
