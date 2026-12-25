import { isLoopbackHost, readInt, type Get } from '../env';

/** Under PUBLIC_ORIGIN; the provider must know this exact address. */
export const SSO_CALLBACK_PATH = '/v1/session/callback';

const MAX_NAME_LENGTH = 40;
/** Short, as nothing tells Finance that the session at the provider ended. */
const DEFAULT_SESSION_DAYS = 1;
const MAX_SESSION_DAYS = 365;

/** The OpenID Connect provider that signs the person in. It is the only way in. */
export interface SsoConfig {
  issuer: string;
  clientId: string;
  /** Never log it. */
  clientSecret: string;
  /** On the button: "Continue with <name>". */
  name: string;
  /** Never empty: other people may have an account at the provider. */
  allowedGroups: string[];
  sessionDays: number;
}

function issuerAllowed(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const url = new URL(raw);
  if (url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') {
    return false;
  }
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
}

export function readSsoConfig(get: Get, issues: string[]): SsoConfig {
  const required = (key: string) => {
    const value = get(key);
    if (value === undefined) issues.push(`${key} is required`);
    return value ?? '';
  };
  const issuer = required('SSO_ISSUER');
  if (issuer !== '' && !issuerAllowed(issuer)) {
    issues.push('SSO_ISSUER must be an https URL with no query, such as https://sso.example.org');
  }
  const name = get('SSO_NAME') ?? 'SSO';
  if (name.length > MAX_NAME_LENGTH) {
    issues.push(`SSO_NAME must be at most ${MAX_NAME_LENGTH} characters`);
  }
  const allowedGroups = (get('SSO_ALLOWED_GROUPS') ?? '')
    .split(',')
    .map((group) => group.trim())
    .filter((group) => group !== '');
  if (allowedGroups.length === 0) {
    issues.push('SSO_ALLOWED_GROUPS is required: the groups at the provider that may sign in');
  }
  return {
    // Kept as written: the provider must name exactly this issuer.
    issuer,
    clientId: required('SSO_CLIENT_ID'),
    clientSecret: required('SSO_CLIENT_SECRET'),
    name,
    allowedGroups,
    sessionDays:
      readInt(get, issues, 'SSO_SESSION_DAYS', DEFAULT_SESSION_DAYS, 1, MAX_SESSION_DAYS) ?? 0,
  };
}
