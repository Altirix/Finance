import { PGlite } from '@electric-sql/pglite';
import type { NewAccount } from '@finance/core';
import { sql } from 'drizzle-orm';
import { drizzle as onServer } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll } from 'vitest';
import { createApp } from '../src/app';
import { createConnections, type Connections } from '../src/connections/service';
import { dbSchema, type Database } from '../src/db/client';
import { sessions } from '../src/db/schema/index';
import { migrateConnection } from '../src/db/migrate';
import { silentLog } from '../src/log';
import type { PriceSource } from '../src/prices/source';

const ORIGIN = 'https://finance.example.org';

/** Set in CI's `postgres` job: the tests then run on a real server instead of PGlite. */
const SERVER_URL = process.env.FINANCE_TEST_POSTGRES_URL;

let shared: Promise<Database> | undefined;

let dropServerDb = () => Promise.resolve();
afterAll(() => dropServerDb());

/** A new database on the server, dropped after the test file. */
async function createServerDb(serverUrl: string): Promise<pg.Pool> {
  const name = `finance_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: serverUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.href });
  dropServerDb = async () => {
    await pool.end();
    await admin.query(`drop database ${name}`);
    await admin.end();
  };
  return pool;
}

async function migrated(): Promise<Database> {
  if (SERVER_URL !== undefined) {
    const pool = await createServerDb(SERVER_URL);
    const connection = await pool.connect();
    await migrateConnection(connection);
    connection.release();
    return onServer(pool, { schema: dbSchema });
  }
  const client = new PGlite();
  await migrateConnection(client);
  return drizzle(client, { schema: dbSchema });
}

/** The test file's own in-memory Postgres, migrated, with every table empty. */
export async function openTestDb(): Promise<Database> {
  shared ??= migrated();
  const db = await shared;
  await db.execute(
    sql`truncate owner, sessions, connections, accounts, instruments, prices, fx_rates, tax_years, benchmark_prices, benchmark_choice cascade`,
  );
  return db;
}

/** A browser on the app: it keeps its cookie between requests. */
export function openBrowser(
  db: Database,
  options: { now?: () => Date; connections?: Connections; prices?: PriceSource } = {},
) {
  const now = options.now ?? (() => new Date('2026-12-21T12:00:00Z'));
  const app = createApp({
    db,
    connections:
      options.connections ?? createConnections({ db, log: silentLog, now, sealKey: null }),
    log: silentLog,
    now,
    prices: options.prices ?? null,
    publicOrigin: ORIGIN,
    trustedProxyHops: 1,
  });
  let cookie: string | null = null;
  const sendRaw = async (
    method: string,
    path: string,
    body: string | FormData | undefined,
    headers: Record<string, string>,
  ) => {
    const response = await app.request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        'x-forwarded-for': '192.0.2.1',
        ...(cookie === null ? {} : { cookie }),
        ...headers,
      },
      ...(body === undefined ? {} : { body }),
    });
    const set = response.headers.get('set-cookie');
    if (set !== null) cookie = set.includes('Max-Age=0') ? null : (set.split(';')[0] ?? null);
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      json: text === '' ? null : (JSON.parse(text) as unknown),
    };
  };
  const send = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    sendRaw(method, path, body === undefined ? undefined : JSON.stringify(body), {
      'content-type': 'application/json',
      ...headers,
    });
  const upload = (path: string, files: Readonly<Record<string, string>>) => {
    const form = new FormData();
    for (const [name, text] of Object.entries(files)) form.append('file', new File([text], name));
    return sendRaw('POST', path, form, {});
  };
  return {
    app,
    send,
    upload,
    cookie: () => cookie,
    setCookie: (value: string) => (cookie = value),
  };
}

/** A browser that is already signed in. */
export async function openSignedIn(db: Database) {
  const browser = openBrowser(db);
  await db.insert(sessions).values({
    tokenHash: createHash('sha256').update('test-token').digest('hex'),
    createdAt: new Date('2026-12-21T00:00:00Z'),
    expiresAt: new Date('2027-01-20T00:00:00Z'),
  });
  browser.setCookie('__Host-finance=test-token');
  return browser;
}

export const SAMPLE_ACCOUNT: NewAccount = {
  name: 'Sample ISA',
  institution: 'trading212',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: '2026-12-01', amount: 100_000 },
};

/** A made-up export in test/fixtures. */
export const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
