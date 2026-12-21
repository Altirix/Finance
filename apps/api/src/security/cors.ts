import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import { errorBody } from '../http/errors';

const OWN_SITE = new Set(['same-origin', 'none']);

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** `Sec-Fetch-Site`, or for older browsers an `Origin` that is not `publicOrigin`. */
function crossSite(c: Context, origin: string, publicOrigin: string): boolean {
  const site = c.req.header('sec-fetch-site');
  if (site !== undefined) return !OWN_SITE.has(site);
  return origin !== publicOrigin;
}

/**
 * Same origin only: no CORS header is ever sent, and a cross-site write that needs no
 * preflight gets 403 too.
 */
export function sameOriginOnly(publicOrigin: string): MiddlewareHandler {
  return createMiddleware(async (c, next) => {
    const origin = c.req.header('origin');
    const marked = origin !== undefined || c.req.header('sec-fetch-site') !== undefined;
    const preflight = origin !== undefined && c.req.method === 'OPTIONS';
    const changes = c.req.method !== 'OPTIONS' && !SAFE_METHODS.has(c.req.method);
    if (preflight || (changes && marked && crossSite(c, origin ?? '', publicOrigin))) {
      return c.json(errorBody('cross_origin', 'Cross-origin access is not allowed.'), 403);
    }
    await next();
    if (origin !== undefined) c.header('Vary', 'Origin', { append: true });
  });
}
