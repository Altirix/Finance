import { isRecord, type SignInProblem } from '@finance/core';
import * as oidc from 'openid-client';
import { safeErrorLabel } from '../security/safe-error';
import { SSO_CALLBACK_PATH, type SsoConfig } from './sso-config';

/*
 * OpenID Connect: the code flow with PKCE, state and nonce. `openid-client` checks the ID token.
 * Only its groups are read; no name, email or user id is kept.
 */

const PROVIDER_TIMEOUT_SECONDS = 10;

/** What this browser has to bring back from the provider. */
export interface SsoChecks {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export class SsoError extends Error {
  override name = 'SsoError';
  constructor(
    readonly problem: SignInProblem,
    /** For the log: no address, code or token. */
    readonly detail: string,
  ) {
    super(problem);
  }
}

export interface SsoClient {
  start(): Promise<{ url: string; checks: SsoChecks }>;
  /** Resolves when the person may come in; throws SsoError otherwise. */
  finish(search: string, checks: SsoChecks): Promise<void>;
}

/** The provider's own error word, such as `invalid_client`, or the kind of error. */
function detailOf(err: unknown): string {
  const word = isRecord(err) ? err.error : undefined;
  return typeof word === 'string' && /^[a-z_]{1,40}$/.test(word) ? word : safeErrorLabel(err);
}

/** Groups are compared exactly as the provider sends them (Kanidm: `name@domain`). */
function mayComeIn(allowed: readonly string[], claim: unknown): boolean {
  return Array.isArray(claim) && claim.some((g) => typeof g === 'string' && allowed.includes(g));
}

export function createSsoClient(config: SsoConfig, publicOrigin: string): SsoClient {
  const redirectUri = `${publicOrigin}${SSO_CALLBACK_PATH}`;
  let discovered: Promise<oidc.Configuration> | null = null;

  /** Read once. After a failure the next sign-in tries again, so no restart is needed. */
  async function provider(): Promise<oidc.Configuration> {
    discovered ??= oidc.discovery(
      new URL(config.issuer),
      config.clientId,
      undefined,
      // Not HTTP basic: it percent-encodes the secret, which Kanidm does not decode.
      oidc.ClientSecretPost(config.clientSecret),
      {
        timeout: PROVIDER_TIMEOUT_SECONDS,
        execute: [
          // Signatures are checked against the published keys, not trusted for coming over TLS.
          oidc.enableNonRepudiationChecks,
          // The settings allow http for this machine only.
          ...(config.issuer.startsWith('http:') ? [oidc.allowInsecureRequests] : []),
        ],
      },
    );
    try {
      return await discovered;
    } catch (err) {
      discovered = null;
      throw new SsoError('unavailable', detailOf(err));
    }
  }

  return {
    async start() {
      const at = await provider();
      const checks = {
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        codeVerifier: oidc.randomPKCECodeVerifier(),
      };
      const url = oidc.buildAuthorizationUrl(at, {
        redirect_uri: redirectUri,
        scope: 'openid groups',
        state: checks.state,
        nonce: checks.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(checks.codeVerifier),
        code_challenge_method: 'S256',
      });
      return { url: url.href, checks };
    },

    async finish(search, checks) {
      const at = await provider();
      let claims: oidc.IDToken | undefined;
      try {
        // On the public origin, never from the Host header.
        const tokens = await oidc.authorizationCodeGrant(at, new URL(search, redirectUri), {
          pkceCodeVerifier: checks.codeVerifier,
          expectedState: checks.state,
          expectedNonce: checks.nonce,
          idTokenExpected: true,
        });
        claims = tokens.claims();
      } catch (err) {
        const denied = err instanceof oidc.AuthorizationResponseError;
        const stopped = denied && err.error === 'access_denied';
        throw new SsoError(stopped ? 'cancelled' : 'failed', detailOf(err));
      }
      if (!mayComeIn(config.allowedGroups, claims?.groups)) {
        throw new SsoError('not_allowed', 'in none of SSO_ALLOWED_GROUPS');
      }
    },
  };
}
