import { isRecord } from '@finance/core';
import { isIP } from 'node:net';
import type { Context } from 'hono';

/** In memory, per process: a restart forgets the counts. Nothing is logged. */

export interface RateBudget {
  max: number;
  windowSeconds: number;
}

export interface WorkSlots {
  running: number;
  queued: number;
}

export interface TakeResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/** At the key cap full buckets go, then LRU. */
export function createRateLimiter(options: {
  budget: RateBudget;
  maxKeys: number;
  now?: () => number;
}) {
  const { budget, maxKeys } = options;
  const now = options.now ?? (() => Date.now());
  const capacity = budget.max;
  const perMs = budget.max / (budget.windowSeconds * 1000);
  const buckets = new Map<string, Bucket>();

  const refilled = (b: Bucket, t: number) =>
    Math.min(capacity, b.tokens + Math.max(0, t - b.at) * perMs);

  function sweep(t: number): void {
    for (const [k, b] of buckets) {
      if (refilled(b, t) >= capacity) buckets.delete(k);
    }
  }

  function read(key: string, t: number): number {
    const b = buckets.get(key);
    return b === undefined ? capacity : refilled(b, t);
  }

  function verdict(tokens: number, cost: number): TakeResult {
    if (tokens >= cost) return { allowed: true, retryAfterSeconds: 0 };
    const seconds = Math.ceil((Math.min(cost, capacity) - tokens) / perMs / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, seconds) };
  }

  return {
    take(key: string, cost = 1): TakeResult {
      const t = now();
      const tokens = read(key, t);
      const result = verdict(tokens, cost);
      if (!result.allowed) return result;
      buckets.delete(key); // re-insert so the Map order is least recently used first
      if (buckets.size >= maxKeys) {
        sweep(t);
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next();
          if (oldest.done === true) break;
          buckets.delete(oldest.value);
        }
      }
      buckets.set(key, { tokens: tokens - cost, at: t });
      return result;
    },
    reset(key: string): void {
      buckets.delete(key);
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

/** A /64 key would give a /56 line 256 budgets. */
function ipv6Prefix(ip: string): string {
  const [head = '', tail = ''] = ip.split('::');
  const a = head === '' ? [] : head.split(':');
  const b = tail === '' ? [] : tail.split(':');
  const missing = ip.includes('::') ? 8 - a.length - b.length : 0;
  const groups = [...a, ...Array<string>(Math.max(0, missing)).fill('0'), ...b];
  const [g1 = 0, g2 = 0, g3 = 0, g4 = 0] = groups.map((g) => Number.parseInt(g, 16) || 0);
  return `${[g1, g2, g3, g4 & 0xff00].map((g) => g.toString(16)).join(':')}::/56`;
}

export function normalizeIp(raw: string): string | null {
  const ip = raw.trim().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1] !== undefined && isIP(mapped[1]) === 4) return mapped[1];
  const kind = isIP(ip);
  if (kind === 4) return ip;
  if (kind === 6) return ipv6Prefix(ip.split('%')[0] ?? ip);
  return null;
}

/**
 * With N trusted hops the client is the Nth `X-Forwarded-For` entry from the right; with no socket,
 * one shared key.
 */
export function clientIpKey(c: Context, trustedProxyHops: number): string {
  if (trustedProxyHops > 0) {
    const entries = c.req.header('x-forwarded-for')?.split(',');
    const entry = entries === undefined ? undefined : entries[entries.length - trustedProxyHops];
    const ip = entry === undefined ? null : normalizeIp(entry);
    if (ip !== null) return ip;
  }
  const incoming = isRecord(c.env) ? c.env.incoming : undefined;
  const socket = isRecord(incoming) ? incoming.socket : undefined;
  const address = isRecord(socket) ? socket.remoteAddress : undefined;
  const ip = typeof address === 'string' ? normalizeIp(address) : null;
  return ip ?? 'unknown';
}

/** Slow work: `running` slots, then `queued` places; null when full. Release once. */
export function createWorkGate(slots: WorkSlots) {
  let active = 0;
  const queue: (() => void)[] = [];

  function next(): void {
    const start = queue.shift();
    if (start === undefined) active -= 1;
    else start(); // the freed slot passes straight to the next waiter
  }

  return {
    enter(): { ready: Promise<void>; release(): void } | null {
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        next();
      };
      if (active < slots.running) {
        active += 1;
        return { ready: Promise.resolve(), release };
      }
      if (queue.length >= slots.queued) return null;
      let start!: () => void;
      const ready = new Promise<void>((resolve) => {
        start = resolve;
      });
      queue.push(start);
      return {
        ready,
        release: () => {
          const at = queue.indexOf(start);
          if (at >= 0 && !released) {
            released = true;
            queue.splice(at, 1);
            return;
          }
          release();
        },
      };
    },
  };
}
