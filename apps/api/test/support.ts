import { PGlite } from '@electric-sql/pglite';
import type { ForecastInput, NewAccount } from '@finance/core';
import { sql } from 'drizzle-orm';
import { drizzle as onServer } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, expect } from 'vitest';
import { createApp } from '../src/app';
import { createSsoClient } from '../src/auth/sso-client';
import type { SsoConfig } from '../src/auth/sso-config';
import { createConnections, type Connections } from '../src/connections/service';
import { dbSchema, type Database } from '../src/db/client';
import { sessions } from '../src/db/schema/index';
import { migrateConnection } from '../src/db/migrate';
import { silentLog, type Log } from '../src/log';
import type { PriceSource } from '../src/prices/source';

export const ORIGIN = 'https://finance.example.org';

/** Settings that lead nowhere, for the tests that do not sign in through the provider. */
const NO_SSO: SsoConfig = {
  issuer: 'https://sso.example.org',
  clientId: 'finance',
  clientSecret: 'unused',
  name: 'Sample SSO',
  allowedGroups: ['finance_users@example.org'],
  sessionDays: 30,
};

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
    sql`truncate sessions, connections, accounts, instruments, prices, fx_rates, tax_years, benchmark_prices, benchmark_choice, saver_money, regular_savers, category_rules, fund_lists, stand_ins, account_fees, fund_charges, mix_target, goals cascade`,
  );
  return db;
}

interface BrowserOptions {
  now?: () => Date;
  connections?: Connections;
  prices?: PriceSource;
  fetch?: typeof fetch;
  sso?: SsoConfig;
  log?: Log;
}

/** The provider sends the browser back: the path under /v1 that it then opens. */
export async function approveAt(url: string): Promise<string> {
  const back = (await fetch(url, { redirect: 'manual' })).headers.get('location') ?? '';
  expect(back).toMatch(`${ORIGIN}/v1/session/callback?`);
  return back.slice(`${ORIGIN}/v1`.length);
}

const TODAY = () => new Date('2026-12-21T12:00:00Z');

/** A browser on the app: it keeps its cookies between requests. */
export function openBrowser(db: Database, options: BrowserOptions = {}) {
  const sso = options.sso ?? NO_SSO;
  const now = options.now ?? TODAY;
  const log = options.log ?? silentLog;
  const app = createApp({
    db,
    connections: options.connections ?? createConnections({ db, log, now, sealKey: null }),
    log,
    now,
    prices: options.prices ?? null,
    fetch: options.fetch ?? (() => Promise.reject(new Error('no network in tests'))),
    publicOrigin: ORIGIN,
    sso: { ...sso, client: createSsoClient(sso, ORIGIN) },
    trustedProxyHops: 1,
  });
  const jar = new Map<string, string>();
  const cookie = () =>
    jar.size === 0 ? null : [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  const keep = (text: string) => {
    const [pair = ''] = text.split(';');
    const at = pair.indexOf('=');
    if (text.includes('Max-Age=0')) jar.delete(pair.slice(0, at));
    else jar.set(pair.slice(0, at), pair.slice(at + 1));
  };
  const sendRaw = async (
    method: string,
    path: string,
    body: string | FormData | undefined,
    headers: Record<string, string>,
  ) => {
    const sent = cookie();
    const response = await app.request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        'x-forwarded-for': '192.0.2.1',
        ...(sent === null ? {} : { cookie: sent }),
        ...headers,
      },
      ...(body === undefined ? {} : { body }),
    });
    response.headers.getSetCookie().forEach(keep);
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
    cookie,
    setCookie: keep,
  };
}

/** A browser that is already signed in. */
export async function openSignedIn(db: Database, options: BrowserOptions = {}) {
  const browser = openBrowser(db, options);
  const now = (options.now ?? TODAY)().getTime();
  await db.insert(sessions).values({
    tokenHash: createHash('sha256').update('test-token').digest('hex'),
    createdAt: new Date(now),
    expiresAt: new Date(now + 30 * 86_400_000),
  });
  browser.setCookie('__Host-finance=test-token');
  return browser;
}

export const SAMPLE_ACCOUNT: NewAccount & Required<Pick<NewAccount, 'value'>> = {
  name: 'Sample ISA',
  institution: 'trading212',
  type: 'isa_stocks',
  currency: 'GBP',
  value: { date: '2026-12-01', amount: 100_000 },
};

export const SAMPLE_PLAN: ForecastInput = {
  bornOn: '1985-05-20',
  stopAge: 60,
  untilAge: 95,
  spending: 2_400_000,
  pensionMonthly: 60_000,
  otherMonthly: 45_000,
  statePension: 1_254_760,
  statePensionAge: 68,
  pensionAge: 57,
  growth: '4',
  swing: '15',
  countSavings: true,
  countCrypto: false,
  scottishTax: false,
};

/** A made-up export in test/fixtures. */
export const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
