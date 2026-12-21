import { createApp } from './app';
import { readPasswordHash } from './auth/owner';
import { loadConfig } from './config';
import { createDbClient } from './db/client';
import { runMigrations, startErrorLabel } from './db/migrate';
import { makeLog } from './log';
import { eodhd } from './prices/eodhd';
import { startPriceTimer } from './prices/timer';
import { serveUntilStopped } from './serve';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const log = makeLog(config.logLevel);
  const { db, pool, close } = createDbClient(config.databaseUrl);
  // Without a listener, a connection the database drops while idle would end the process.
  pool.on('error', () => log('warn', 'a database connection was lost'));
  await runMigrations(pool, log);
  if ((await readPasswordHash(db)) === null) {
    log('warn', 'no password is set, so nobody can sign in: run the set-password command');
  }
  const now = () => new Date();
  const prices = config.eodhdKey === null ? null : eodhd(config.eodhdKey);
  const app = createApp({
    db,
    log,
    now,
    prices,
    publicOrigin: config.publicOrigin,
    trustedProxyHops: config.trustedProxyHops,
  });
  startPriceTimer({ db, log, now, prices });
  serveUntilStopped(app, { host: config.host, port: config.port, log, close });
}

main().catch((err: unknown) => {
  console.error(startErrorLabel(err));
  process.exit(1);
});
