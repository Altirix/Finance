import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { loadDatabaseConfig } from '../config';
import { createDbClient } from '../db/client';
import { runMigrations, startErrorLabel } from '../db/migrate';
import { makeLog } from '../log';
import { setPassword } from './owner';

/*
 * `pnpm --filter @finance/api set-password`, run on the server. There is no sign-up page, so the
 * first visitor of a new server can never claim it. The password is read from the terminal, not
 * from the command line, where other users and the shell history would see it.
 */

/** Reads one line for each prompt; typed text is not shown. */
async function askTwice(): Promise<[string, string]> {
  const terminal = process.stdin.isTTY === true;
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: silent, terminal });
  const answers = lines[Symbol.asyncIterator]();
  const ask = async (prompt: string) => {
    process.stdout.write(prompt);
    const answer = await answers.next();
    process.stdout.write('\n');
    return answer.done === true ? '' : answer.value;
  };
  try {
    return [await ask('New password (12 characters or more): '), await ask('Again: ')];
  } finally {
    lines.close();
  }
}

async function main(): Promise<void> {
  const { db, pool, close } = createDbClient(loadDatabaseConfig(process.env).databaseUrl);
  try {
    // So it also works before the first start of the server.
    await runMigrations(pool, makeLog('warn'));
    const [first, second] = await askTwice();
    if (first !== second) throw new RangeError('The two passwords differ. Nothing was changed.');
    await setPassword(db, first);
    console.log('The password is set. Every browser was signed out.');
  } finally {
    await close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof RangeError ? err.message : startErrorLabel(err));
  process.exit(1);
});
