import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { readSealKey, seal, unseal } from '../src/security/seal';

const KEY = randomBytes(32);

describe('seal', () => {
  it('opens with the same key for the same row only', () => {
    const sealed = seal(KEY, 'row-1', 'made-up secret');
    expect(sealed).not.toContain('made-up');
    expect(unseal(KEY, 'row-1', sealed)).toBe('made-up secret');
    expect(unseal(KEY, 'row-2', sealed)).toBeNull();
    expect(unseal(randomBytes(32), 'row-1', sealed)).toBeNull();
  });

  it('never gives the same text twice, and refuses a changed one', () => {
    const sealed = seal(KEY, 'row', 'x');
    expect(seal(KEY, 'row', 'x')).not.toBe(sealed);
    const [version, iv, tag] = sealed.split('.');
    expect(unseal(KEY, 'row', [version, iv, tag, 'AAAA'].join('.'))).toBeNull();
    expect(unseal(KEY, 'row', '')).toBeNull();
  });

  it('takes a key of 32 bytes only', () => {
    expect(readSealKey(KEY.toString('base64'))).toEqual(KEY);
    expect(readSealKey(randomBytes(16).toString('base64'))).toBeNull();
    const env = {
      DATABASE_URL: 'postgres://finance:s3cret-value@127.0.0.1/finance',
      PUBLIC_ORIGIN: 'https://finance.example.org',
    };
    expect(loadConfig(env).credentialsKey).toBeNull();
    expect(() => loadConfig({ ...env, CREDENTIALS_KEY: 'too-short' })).toThrow(/CREDENTIALS_KEY/);
  });
});
