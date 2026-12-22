import { Events, OAuth2Server, type MutableToken } from 'oauth2-mock-server';
import type { SsoConfig } from '../src/auth/sso-config';

/*
 * A made-up SSO provider on this computer, for `pnpm dev` and the tests. It signs in whoever asks,
 * so nothing on a server may point at it.
 */

export interface SampleSso {
  server: OAuth2Server;
  config: SsoConfig;
  /** The groups of whoever signs in next. */
  groups: string[];
}

export async function startSampleSso(): Promise<SampleSso> {
  const server = new OAuth2Server();
  await server.issuer.keys.generate('ES256');
  await server.start(0, '127.0.0.1');
  // By address, so to a browser on `localhost` it is another site, as a real one is.
  server.issuer.url = `http://127.0.0.1:${server.address().port}`;
  const config: SsoConfig = {
    issuer: server.issuer.url,
    clientId: 'finance',
    clientSecret: 'sample-secret',
    name: 'sample sign-in',
    allowedGroups: ['finance_users@example.org'],
    sessionDays: 30,
  };
  const sample: SampleSso = { server, config, groups: [...config.allowedGroups] };
  server.service.on(Events.BeforeTokenSigning, (token: MutableToken) => {
    token.payload['groups'] = sample.groups;
  });
  server.service.on(Events.BeforeResponse, (response, request) => {
    const [, basic = ''] = (request.headers.authorization ?? '').split(' ');
    // Form-encoded before base64 (RFC 6749, 2.3.1).
    const sent = decodeURIComponent(Buffer.from(basic, 'base64').toString());
    if (sent === `${config.clientId}:${config.clientSecret}`) return;
    response.statusCode = 401;
    response.body = { error: 'invalid_client' };
  });
  return sample;
}
