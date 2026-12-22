import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * The two commands of a server, each as its own process, on a real Postgres. Without
 * FINANCE_TEST_POSTGRES_URL there is none to run them on, so CI's `postgres` job runs these.
 */

const SERVER_URL = process.env.FINANCE_TEST_POSTGRES_URL;
const PASSWORD = 'correct horse battery';
const API = fileURLToPath(new URL('..', import.meta.url));

function run(script: string, env: Record<string, string>) {
  const child = spawn(process.execPath, ['--import', 'tsx', script], {
    cwd: API,
    env: { PATH: process.env.PATH, ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const ended = once(child, 'exit').then(([code]) => code as number | null);
  return { child, ended, output: () => output };
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  await once(probe, 'close');
  if (address === null || typeof address === 'string') throw new Error('No port');
  return address.port;
}

describe.skipIf(SERVER_URL === undefined)('the server commands', () => {
  const name = `finance_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: SERVER_URL });
  let databaseUrl = '';

  beforeAll(async () => {
    await admin.connect();
    await admin.query(`create database ${name}`);
    const url = new URL(SERVER_URL ?? '');
    url.pathname = `/${name}`;
    databaseUrl = url.href;
  });
  afterAll(async () => {
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.end();
  });

  it('sets a password, starts, signs in with it, and stops when told to', async () => {
    const setPassword = run('src/auth/set-password.ts', { DATABASE_URL: databaseUrl });
    setPassword.child.stdin.end(`${PASSWORD}\n${PASSWORD}\n`);
    expect(await setPassword.ended, setPassword.output()).toBe(0);
    expect(setPassword.output()).not.toContain(PASSWORD);

    const origin = 'https://finance.example.org';
    const port = await freePort();
    const server = run('src/main.ts', {
      DATABASE_URL: databaseUrl,
      PUBLIC_ORIGIN: origin,
      API_PORT: String(port),
    });
    try {
      const at = `http://127.0.0.1:${port}/v1`;
      await expect
        .poll(() => fetch(`${at}/healthz`).then((r) => r.status, server.output), {
          timeout: 15_000,
        })
        .toBe(200);
      const answer = await fetch(`${at}/session`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ password: PASSWORD }),
      });
      expect(answer.status).toBe(204);
    } finally {
      server.child.kill('SIGTERM');
    }
    expect(await server.ended, server.output()).toBe(0);
    expect(server.output()).not.toContain(databaseUrl);
  });

  it('changes nothing when the two passwords differ', async () => {
    const { child, ended, output } = run('src/auth/set-password.ts', { DATABASE_URL: databaseUrl });
    child.stdin.end(`${PASSWORD}\nanother password\n`);
    expect(await ended).toBe(1);
    expect(output()).toContain('The two passwords differ');
  });

  it('refuses to start with settings it cannot use, and names each one', async () => {
    const { ended, output } = run('src/main.ts', { PUBLIC_ORIGIN: 'http://example.org' });
    expect(await ended).toBe(1);
    expect(output()).toContain('DATABASE_URL is required');
    expect(output()).toContain('PUBLIC_ORIGIN must be an https origin');
  });
});
