import { createApp } from './app';
import { createSsoClient } from './auth/sso-client';
import { loadConfig } from './config';
import { startDailyUpdate } from './connections/daily';
import { createConnections } from './connections/service';
import { createDbClient } from './db/client';
import { runMigrations, startErrorLabel } from './db/migrate';
import { fundJob } from './funds/update';
import { makeLog } from './log';
import { eodhd } from './prices/eodhd';
import { priceJob } from './prices/timer';
import { updatePast } from './prices/update';
import { serveUntilStopped } from './serve';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const log = makeLog(config.logLevel);
  const { db, pool, close } = createDbClient(config.databaseUrl);
  // Without a listener, a connection the database drops while idle would end the process.
  pool.on('error', () => log('warn', 'a database connection was lost'));
  await runMigrations(pool, log);
  if (config.credentialsKey === null) {
    log('warn', 'CREDENTIALS_KEY is not set, so no provider can be connected');
  }
  const now = () => new Date();
  const prices = config.eodhdKey === null ? null : eodhd(config.eodhdKey);
  const connections = createConnections({
    db,
    log,
    now,
    sealKey: config.credentialsKey,
    afterRead: () => updatePast({ db, log, now, prices }),
  });
  const daily = startDailyUpdate({
    log,
    jobs: [
      connections.readDue,
      priceJob({ db, log, now, prices }),
      fundJob({ db, log, now, fetch }),
    ],
  });
  const app = createApp({
    db,
    connections,
    log,
    now,
    prices,
    fetch,
    publicOrigin: config.publicOrigin,
    sso: { ...config.sso, client: createSsoClient(config.sso, config.publicOrigin) },
    trustedProxyHops: config.trustedProxyHops,
  });
  const closeAll = async () => {
    daily.stop();
    await connections.stop();
    await close();
  };
  serveUntilStopped(app, { host: config.host, port: config.port, log, close: closeAll });
}

main().catch((err: unknown) => {
  console.error(startErrorLabel(err));
  process.exit(1);
});
