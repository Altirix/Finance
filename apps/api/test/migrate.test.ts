import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { migrateConnection } from '../src/db/migrate';
import { MigrationStateError } from '../src/db/migrations/runner';

it('migrates an empty database once, and changes nothing the second time', async () => {
  const db = new PGlite();
  const first = await migrateConnection(db);
  expect(first.pending.length).toBeGreaterThan(0);
  const again = await migrateConnection(db);
  expect(again).toMatchObject({ applied: first.pending, pending: [] });
});

it('refuses a database that another release migrated', async () => {
  const db = new PGlite();
  await migrateConnection(db);
  await db.query(`insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 1)`);
  await expect(migrateConnection(db)).rejects.toBeInstanceOf(MigrationStateError);
});
