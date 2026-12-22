import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const GOOD = {
  DATABASE_URL: 'postgres://finance:s3cret-value@127.0.0.1/finance',
  PUBLIC_ORIGIN: 'https://finance.example.org',
  SSO_ISSUER: 'https://sso.example.org/oauth2/openid/finance',
  SSO_CLIENT_ID: 'finance',
  SSO_CLIENT_SECRET: 'made-up-secret',
  SSO_ALLOWED_GROUPS: 'finance_users@example.org, family@example.org',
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
    const at = (issuer: string) => () => loadConfig({ ...GOOD, SSO_ISSUER: issuer });
    expect(at('http://127.0.0.1:9000')).not.toThrow();
    for (const issuer of ['http://sso.example.org', 'https://sso.example.org/?a=b', 'sso']) {
      expect(at(issuer)).toThrow(/SSO_ISSUER must be an https URL/);
    }
  });

  it('runs without a key for connections, and refuses a bad one', () => {
    expect(loadConfig(GOOD).credentialsKey).toBeNull();
    expect(() => loadConfig({ ...GOOD, CREDENTIALS_KEY: 'too-short' })).toThrow(/CREDENTIALS_KEY/);
  });

  it('reads who may sign in', () => {
    expect(loadConfig(GOOD).sso).toEqual({
      issuer: GOOD.SSO_ISSUER,
      clientId: 'finance',
      clientSecret: 'made-up-secret',
      name: 'SSO',
      allowedGroups: ['finance_users@example.org', 'family@example.org'],
      sessionDays: 30,
    });
  });

  it('does not start without a provider, or open to everyone at it', () => {
    const { DATABASE_URL, PUBLIC_ORIGIN } = GOOD;
    expect(() => loadConfig({ DATABASE_URL, PUBLIC_ORIGIN })).toThrow(
      /SSO_ISSUER is required[^]*SSO_ALLOWED_GROUPS is required[^]*SSO_CLIENT_ID is[^]*SSO_CLIENT_SECRET is/,
    );
    const odd = { SSO_ALLOWED_GROUPS: ' , ', SSO_NAME: 'x'.repeat(41), SSO_SESSION_DAYS: '0' };
    expect(() => loadConfig({ ...GOOD, ...odd })).toThrow(
      /SSO_NAME must[^]*SSO_ALLOWED_GROUPS is required[^]*SSO_SESSION_DAYS must/,
    );
  });
});
