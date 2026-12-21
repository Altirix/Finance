import { fileURLToPath, pathToFileURL } from 'node:url';
import type pg from 'pg';
import { ConfigError, loadDatabaseConfig } from '../config';
import { makeLog, type Log } from '../log';
import { safeErrorLabel } from '../security/safe-error';
import { createDbClient } from './client';
import {
  applyMigrations,
  MigrationFolderError,
  MigrationStateError,
  readMigrationFolder,
  type MigrationReport,
  type SqlConnection,
} from './migrations/runner';

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Safe to repeat and to run from several processes at once. */
export async function migrateConnection(conn: SqlConnection): Promise<MigrationReport> {
  return applyMigrations(conn, readMigrationFolder(MIGRATIONS_FOLDER));
}

export async function runMigrations(pool: pg.Pool, log: Log): Promise<void> {
  const client = await pool.connect();
  try {
    const report = await migrateConnection(client);
    const applied = report.pending.length === 0 ? 'none' : report.pending.join(', ');
    log('info', `migrations: ${report.applied.length} were present, applied: ${applied}`);
    for (const warning of report.warnings) log('warn', warning);
  } finally {
    client.release();
  }
}

/** Safe log text: a migration error's own message (tags and counts), else `safeErrorLabel`. */
export function startErrorLabel(err: unknown): string {
  const ours =
    err instanceof MigrationStateError ||
    err instanceof MigrationFolderError ||
    err instanceof ConfigError;
  return ours ? err.message : safeErrorLabel(err);
}

async function main(): Promise<void> {
  const { pool, close } = createDbClient(loadDatabaseConfig(process.env).databaseUrl);
  try {
    await runMigrations(pool, makeLog('info'));
  } finally {
    await close();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(startErrorLabel(err));
    process.exit(1);
  });
}
