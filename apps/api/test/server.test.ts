import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { SignInStarted } from '@finance/core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startSampleSso } from '../dev/sample-sso';
import { approveAt, ORIGIN } from './support';

/*
 * The server as its own process, on a real Postgres. Without
 * FINANCE_TEST_POSTGRES_URL there is none to run it on, so CI's `postgres` job runs these.
 */

const SERVER_URL = process.env.FINANCE_TEST_POSTGRES_URL;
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

describe.skipIf(SERVER_URL === undefined)('the server', () => {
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

  it('starts, signs in through the provider, and stops when told to', async () => {
    const sso = await startSampleSso();
    const port = await freePort();
    const server = run('src/main.ts', {
      DATABASE_URL: databaseUrl,
      PUBLIC_ORIGIN: ORIGIN,
      API_PORT: String(port),
      SSO_ISSUER: sso.config.issuer,
      SSO_CLIENT_ID: sso.config.clientId,
      SSO_CLIENT_SECRET: sso.config.clientSecret,
      SSO_ALLOWED_GROUPS: sso.config.allowedGroups.join(','),
    });
    try {
      const at = `http://127.0.0.1:${port}/v1`;
      await expect
        .poll(() => fetch(`${at}/healthz`).then((r) => r.status, server.output), {
          timeout: 15_000,
        })
        .toBe(200);
      const start = await fetch(`${at}/session`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ from: '/' }),
      });
      const { url } = SignInStarted.parse(await start.json());
      const back = await fetch(`${at}${await approveAt(url)}`, {
        redirect: 'manual',
        headers: { cookie: start.headers.get('set-cookie')?.split(';')[0] ?? '' },
      });
      expect(back.headers.get('location')).toBe(`${ORIGIN}/`);
      expect(back.headers.get('set-cookie')).toContain('__Host-finance=');
    } finally {
      server.child.kill('SIGTERM');
      await sso.server.stop();
    }
    expect(await server.ended, server.output()).toBe(0);
    expect(server.output()).not.toContain(databaseUrl);
    expect(server.output()).not.toContain(sso.config.clientSecret);
  });

  it('refuses to start with settings it cannot use, and names each one', async () => {
    const { ended, output } = run('src/main.ts', { PUBLIC_ORIGIN: 'http://example.org' });
    expect(await ended).toBe(1);
    expect(output()).toContain('DATABASE_URL is required');
    expect(output()).toContain('PUBLIC_ORIGIN must be an https origin');
  });
});
