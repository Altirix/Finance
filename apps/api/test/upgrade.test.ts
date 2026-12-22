import { PGlite } from '@electric-sql/pglite';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { applyMigrations, readMigrationFolder } from '../src/db/migrations/runner';

/*
 * The other tests migrate an empty database, where a migration that breaks on rows still works.
 * This one fills every table of the first release, then applies the rest, as a server does.
 */

const ACCOUNT = '00000000-0000-4000-8000-000000000001';
const FUND = '00000000-0000-4000-8000-000000000002';
const CONNECTION = '00000000-0000-4000-8000-000000000003';

/** One made-up row a table, in the columns of 0000_init. Never change these: add a test instead. */
const FIRST_RELEASE = {
  owner: `(password_hash, password_set_at) values ('none', '2026-01-01')`,
  sessions: `(token_hash, created_at, expires_at) values ('none', '2026-01-01', '2026-02-01')`,
  connections: `(id, connector, label) values ('${CONNECTION}', 'sample', 'Sample')`,
  accounts: `(id, name, institution, type, currency, connection_id, external_id)
    values ('${ACCOUNT}', 'Sample ISA', 'trading212', 'isa_stocks', 'GBP', '${CONNECTION}', 'a1')`,
  instruments: `(id, key, kind, name) values ('${FUND}', 'sample', 'etf', 'Example World ETF')`,
  holdings: `values ('${ACCOUNT}', '${FUND}', 1.5, 1000, 1100)`,
  holding_values: `values ('${ACCOUNT}', '${FUND}', '2026-01-05', 1.5, 1000, 1100)`,
  daily_values: `values ('${ACCOUNT}', '2026-01-05', 1200, 100, 'manual')`,
  orders: `(account_id, instrument_id, ref, side, executed_at, quantity, unit_price, price_currency, total_minor, source)
    values ('${ACCOUNT}', '${FUND}', 'o1', 'buy', '2026-01-05', 1.5, 6.66, 'GBP', 1000, 'file')`,
  cash_flows: `(account_id, ref, kind, date, amount_minor, source)
    values ('${ACCOUNT}', 'c1', 'contribution', '2026-01-04', 1100, 'manual')`,
  prices: `values ('${FUND}', '2026-01-05', 7.33, 'GBP')`,
  fx_rates: `values ('USD', '2026-01-05', 1.25)`,
};

it('upgrades a filled database of the first release and keeps what it holds', async () => {
  const files = readMigrationFolder(fileURLToPath(new URL('../drizzle', import.meta.url)));
  const db = new PGlite();
  await applyMigrations(db, files.slice(0, 1));

  const { rows: tables } = await db.query<{ name: string }>(
    `select table_name as name from information_schema.tables where table_schema = 'public'`,
  );
  expect(tables.map((t) => t.name).sort()).toEqual(Object.keys(FIRST_RELEASE).sort());
  for (const [table, row] of Object.entries(FIRST_RELEASE)) {
    await db.query(`insert into ${table} ${row}`);
  }

  await applyMigrations(db, files);

  const { rows } = await db.query(
    `select a.name, a.type, v.value_minor::int as value, f.amount_minor::int as paid,
            o.total_minor::int as bought, h.quantity::float as quantity
       from accounts a
       join daily_values v on v.account_id = a.id
       join cash_flows f on f.account_id = a.id
       join orders o on o.account_id = a.id
       join holdings h on h.account_id = a.id`,
  );
  expect(rows).toEqual([
    {
      name: 'Sample ISA',
      type: 'isa_stocks',
      value: 1200,
      paid: 1100,
      bought: 1000,
      quantity: 1.5,
    },
  ]);
});
