import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import * as schema from './schema/index';

export const dbSchema = schema;

/** node-postgres on a server, PGlite in tests and local development: both extend `PgDatabase`. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** The pool and Drizzle on it. Call `close()` on shutdown. */
export function createDbClient(databaseUrl: string): {
  db: Database;
  pool: pg.Pool;
  close: () => Promise<void>;
} {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}
