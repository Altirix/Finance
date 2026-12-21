/** Readers add to `issues` and never throw, so one start lists every problem. */

export type Env = Record<string, string | undefined>;
/** Trimmed; an empty value reads as unset. */
export type Get = (key: string) => string | undefined;

/** How an example file writes a password that has to be replaced. */
const PLACEHOLDER_PASSWORD_PREFIX = 'change-me';

export function envReader(env: Env): Get {
  return (key) => {
    const v = env[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
}

function parseInteger(raw: string, min: number, max: number): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

export function readInt(
  get: Get,
  issues: string[],
  key: string,
  fallback: number,
  min: number,
  max: number,
): number | undefined {
  const n = parseInteger(get(key) ?? String(fallback), min, max);
  if (n === undefined) issues.push(`${key} must be an integer from ${min} to ${max}`);
  return n;
}

export function readChoice<T extends string>(
  get: Get,
  issues: string[],
  key: string,
  choices: readonly T[],
  fallback: T,
): T | undefined {
  const value = (get(key) ?? fallback).toLowerCase();
  const found = choices.find((c) => c === value);
  if (found === undefined) issues.push(`${key} must be one of: ${choices.join(', ')}`);
  return found;
}

function hasProtocol(raw: string, protocols: readonly string[]): boolean {
  try {
    return protocols.includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

export function isLoopbackHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

export function readDatabaseUrl(get: Get, issues: string[]): string | undefined {
  const databaseUrl = get('DATABASE_URL');
  if (databaseUrl === undefined) issues.push('DATABASE_URL is required');
  else if (!hasProtocol(databaseUrl, ['postgres:', 'postgresql:'])) {
    issues.push('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }
  return databaseUrl;
}

export function urlPassword(raw: string): string | null {
  try {
    const p = new URL(raw).password;
    return p === '' ? null : decodeURIComponent(p);
  } catch {
    return null;
  }
}

/** No problem text holds a value. */
export function checkPlaceholders(
  issues: string[],
  secrets: readonly (readonly [string, string | null | undefined])[],
): void {
  for (const [name, value] of secrets) {
    if (value?.toLowerCase().startsWith(PLACEHOLDER_PASSWORD_PREFIX) === true) {
      issues.push(
        `${name} still holds a placeholder password. Set a real one, for example from: openssl rand -base64 24`,
      );
    }
  }
}
