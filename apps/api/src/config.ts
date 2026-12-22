import { readSsoConfig, type SsoConfig } from './auth/sso-config';
import {
  checkPlaceholders,
  envReader,
  isLoopbackHost,
  readChoice,
  readDatabaseUrl,
  readInt,
  urlPassword,
  type Env,
  type Get,
} from './env';
import { readSealKey } from './security/seal';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export class ConfigError extends Error {
  override name = 'ConfigError';
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
  }
}

function databaseUrlOf(get: Get, issues: string[]): string {
  const url = readDatabaseUrl(get, issues) ?? '';
  checkPlaceholders(issues, [['DATABASE_URL', urlPassword(url)]]);
  return url;
}

/** For the command line tools, which need the database and nothing else. */
export function loadDatabaseConfig(env: Env): { databaseUrl: string } {
  const issues: string[] = [];
  const databaseUrl = databaseUrlOf(envReader(env), issues);
  if (issues.length > 0) throw new ConfigError(issues);
  return { databaseUrl };
}

/** An https origin with no path; http only for this machine. */
function readOrigin(get: Get, issues: string[]): string {
  const raw = get('PUBLIC_ORIGIN') ?? '';
  const url = URL.canParse(raw) ? new URL(raw) : null;
  const secure =
    url?.protocol === 'https:' || (url?.protocol === 'http:' && isLoopbackHost(url.hostname));
  if (url === null || !secure || url.origin !== raw.replace(/\/$/, '')) {
    issues.push('PUBLIC_ORIGIN must be an https origin with no path, such as https://example.org');
    return '';
  }
  return url.origin;
}

/** Null while it is not set: the app then runs without connections. */
function readCredentialsKey(get: Get, issues: string[]): Buffer | null {
  const text = get('CREDENTIALS_KEY');
  if (text === undefined) return null;
  const key = readSealKey(text);
  if (key === null) {
    issues.push('CREDENTIALS_KEY must be 32 bytes in base64, from: openssl rand -base64 32');
  }
  return key;
}

export interface ApiConfig {
  databaseUrl: string;
  host: string;
  port: number;
  logLevel: LogLevel;
  /** Where the browser opens the app. */
  publicOrigin: string;
  /** For daily prices of holdings that come from files; null: none are fetched. */
  eodhdKey: string | null;
  /** Reverse proxies in front that each add their peer to X-Forwarded-For; 0: direct. */
  trustedProxyHops: number;
  /** Encrypts the keys of connections before they are stored. */
  credentialsKey: Buffer | null;
  /** Who signs the person in. */
  sso: SsoConfig;
}

/** Reads and checks the settings. Throws ConfigError that lists every problem. */
export function loadConfig(env: Env): ApiConfig {
  const issues: string[] = [];
  const get = envReader(env);
  const config = {
    databaseUrl: databaseUrlOf(get, issues),
    host: get('API_HOST') ?? '127.0.0.1',
    port: readInt(get, issues, 'API_PORT', 8788, 1, 65535) ?? 0,
    logLevel: readChoice(get, issues, 'LOG_LEVEL', LOG_LEVELS, 'info') ?? 'info',
    publicOrigin: readOrigin(get, issues),
    eodhdKey: get('EODHD_API_KEY') ?? null,
    trustedProxyHops: readInt(get, issues, 'TRUSTED_PROXY_HOPS', 1, 0, 5) ?? 0,
    credentialsKey: readCredentialsKey(get, issues),
    sso: readSsoConfig(get, issues),
  };
  if (issues.length > 0) throw new ConfigError(issues);
  return config;
}
