import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const GOOD = {
  DATABASE_URL: 'postgres://finance:s3cret-value@127.0.0.1/finance',
  PUBLIC_ORIGIN: 'https://finance.example.org',
};

describe('loadConfig', () => {
  it('listens on this machine only unless told otherwise', () => {
    expect(loadConfig(GOOD)).toMatchObject({ host: '127.0.0.1', port: 8788, trustedProxyHops: 1 });
  });

  it('lists every problem, without the values', () => {
    const load = () =>
      loadConfig({
        DATABASE_URL: 'postgres://finance:change-me-now@db/finance',
        PUBLIC_ORIGIN: 'http://finance.example.org',
        API_PORT: 'x',
      });
    expect(load).toThrow(/DATABASE_URL still[^]*API_PORT must[^]*PUBLIC_ORIGIN must/);
    expect(load).not.toThrow(/now@db/);
  });

  it('allows plain http for this machine only', () => {
    expect(loadConfig({ ...GOOD, PUBLIC_ORIGIN: 'http://localhost:5173' }).publicOrigin).toBe(
      'http://localhost:5173',
    );
  });
});
