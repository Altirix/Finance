import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * scrypt, slow on purpose. The stored form `scrypt$<log2 N>$<r>$<p>$<salt>$<hash>` keeps the cost
 * with the hash, so it can be raised later.
 */

/** log2 of the scrypt cost N. 2^17 with r = 8 uses 128 MiB and a few hundred ms of one core. */
const LOG2_N = 17;
const BLOCK_SIZE = 8;
const PARALLEL = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const PREFIX = 'scrypt';

/** Highest cost a stored hash may ask for, so a bad row cannot make the API allocate gigabytes. */
const MAX_LOG2_N = 20;
const MAX_BLOCK_SIZE = 16;
const MAX_PARALLEL = 4;

function derive(
  password: string,
  salt: Buffer,
  log2n: number,
  r: number,
  p: number,
): Promise<Buffer> {
  const N = 2 ** log2n;
  // scrypt needs about 128 * N * r bytes. Allow twice that.
  const options: ScryptOptions = { N, r, p, maxmem: 256 * N * r };
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, options, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Runs on the libuv thread pool, not the event loop. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, LOG2_N, BLOCK_SIZE, PARALLEL);
  return [
    PREFIX,
    String(LOG2_N),
    String(BLOCK_SIZE),
    String(PARALLEL),
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

interface ParsedHash {
  log2n: number;
  r: number;
  p: number;
  salt: Buffer;
  key: Buffer;
}

function intIn(raw: string | undefined, min: number, max: number): number | null {
  if (raw === undefined || !/^\d{1,2}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

function parse(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;
  const log2n = intIn(parts[1], 10, MAX_LOG2_N);
  const r = intIn(parts[2], 1, MAX_BLOCK_SIZE);
  const p = intIn(parts[3], 1, MAX_PARALLEL);
  const salt = Buffer.from(parts[4] ?? '', 'base64url');
  const key = Buffer.from(parts[5] ?? '', 'base64url');
  if (log2n === null || r === null || p === null) return null;
  if (salt.length < SALT_BYTES || key.length !== KEY_BYTES) return null;
  return { log2n, r, p, salt, key };
}

/** Constant-time; an unknown stored form never matches. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (parsed === null) return false;
  const key = await derive(password, parsed.salt, parsed.log2n, parsed.r, parsed.p);
  return key.length === parsed.key.length && timingSafeEqual(key, parsed.key);
}
