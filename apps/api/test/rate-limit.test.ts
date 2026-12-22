import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  clientIpKey,
  createRateLimiter,
  createWorkGate,
  normalizeIp,
} from '../src/security/rate-limit';

describe('createRateLimiter', () => {
  it('refuses past the budget, says how long to wait, and refills with time', () => {
    let now = 0;
    const limiter = createRateLimiter({
      budget: { max: 2, windowSeconds: 60 },
      maxKeys: 10,
      now: () => now,
    });
    expect(limiter.take('a').allowed).toBe(true);
    expect(limiter.take('a').allowed).toBe(true);
    expect(limiter.take('a')).toEqual({ allowed: false, retryAfterSeconds: 30 });
    expect(limiter.take('b').allowed).toBe(true);
    now = 29_000;
    expect(limiter.take('a')).toEqual({ allowed: false, retryAfterSeconds: 1 });
    now = 30_000;
    expect(limiter.take('a').allowed).toBe(true);
  });

  it('forgets an address that is reset', () => {
    const limiter = createRateLimiter({
      budget: { max: 1, windowSeconds: 60 },
      maxKeys: 10,
      now: () => 0,
    });
    limiter.take('a');
    limiter.reset('a');
    expect(limiter.take('a').allowed).toBe(true);
  });

  it('drops the least recently used address when it is full', () => {
    const limiter = createRateLimiter({
      budget: { max: 2, windowSeconds: 60 },
      maxKeys: 2,
      now: () => 0,
    });
    for (const key of ['a', 'b', 'a', 'c']) limiter.take(key);
    expect(limiter.take('a').allowed).toBe(false);
    // `b` was dropped for `c`, so it starts again with a full budget.
    expect([limiter.take('b').allowed, limiter.take('b').allowed]).toEqual([true, true]);
  });
});

describe('normalizeIp', () => {
  it.each([
    ['192.0.2.1', '192.0.2.1'],
    [' [::ffff:192.0.2.1] ', '192.0.2.1'],
    ['2001:db8:1:2ff::1', '2001:db8:1:200::/56'],
    ['2001:db8:1:201:a:b:c:d', '2001:db8:1:200::/56'],
    ['fe80::1%eth0', 'fe80:0:0:0::/56'],
    ['::1', '0:0:0:0::/56'],
    ['not an address', null],
    ['', null],
  ])('reads %j as %j', (raw, key) => {
    expect(normalizeIp(raw)).toBe(key);
  });
});

describe('clientIpKey', () => {
  const keyOf = async (hops: number, forwarded: string | null, socket?: string) => {
    const app = new Hono().get('/', (c) => c.text(clientIpKey(c, hops)));
    const headers = forwarded === null ? undefined : { 'x-forwarded-for': forwarded };
    const env =
      socket === undefined ? undefined : { incoming: { socket: { remoteAddress: socket } } };
    return (await app.request('/', { headers }, env)).text();
  };

  it('believes only the entries that trusted proxies added', async () => {
    const forged = '203.0.113.9, 198.51.100.7, 192.0.2.1';
    expect(await keyOf(1, forged)).toBe('192.0.2.1');
    expect(await keyOf(2, forged)).toBe('198.51.100.7');
    expect(await keyOf(0, forged, '192.0.2.50')).toBe('192.0.2.50');
  });

  it('falls back to the socket, then to one shared key', async () => {
    expect(await keyOf(1, null, '192.0.2.50')).toBe('192.0.2.50');
    expect(await keyOf(1, 'rubbish')).toBe('unknown');
    expect(await keyOf(3, '192.0.2.1')).toBe('unknown');
  });
});

describe('createWorkGate', () => {
  it('runs one, queues one, refuses the next, and passes the slot on', async () => {
    const gate = createWorkGate({ running: 1, queued: 1 });
    const first = gate.enter();
    const second = gate.enter();
    expect(gate.enter()).toBeNull();
    let started = false;
    void second?.ready.then(() => (started = true));
    await Promise.resolve();
    expect(started).toBe(false);

    first?.release();
    first?.release();
    await second?.ready;
    // The second release did not free a slot that is in use.
    const third = gate.enter();
    expect(third).not.toBeNull();
    expect(gate.enter()).toBeNull();
    // One that gives up in the queue leaves its place to another.
    third?.release();
    expect(gate.enter()).not.toBeNull();
  });
});
