import type { z } from 'zod';
import { ConnectorError, type ReadContext } from './types';

const REQUEST_MS = 30_000;

export interface Answer {
  status: number;
  /** The JSON of the answer, or null when it is something else. */
  body: unknown;
  /** The answer as it came, for a provider that does not speak JSON. */
  text: string;
}

interface Request {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

/**
 * Sends one request. Throws `ConnectorError` for what means the same at every provider: no answer,
 * a failing server, too many requests, a blocked region. The caller reads the other statuses.
 */
export async function sendForText(
  context: Pick<ReadContext, 'fetch' | 'signal'>,
  provider: string,
  url: string,
  init: Request = {},
): Promise<{ status: number; text: string; headers: Headers }> {
  let response: Response;
  let text: string;
  try {
    response = await context.fetch(url, {
      ...init,
      // A redirect would carry the key to another address.
      redirect: 'error',
      signal: AbortSignal.any([context.signal, AbortSignal.timeout(REQUEST_MS)]),
    });
    text = await response.text();
  } catch {
    throw new ConnectorError('unreachable', `${provider} did not answer`);
  }
  const { status } = response;
  if (status === 429 || status === 418) {
    const seconds = Number(response.headers.get('retry-after'));
    throw new ConnectorError(
      'busy',
      `${provider} asks to slow down`,
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    );
  }
  if (status === 451) {
    throw new ConnectorError('region_blocked', `${provider} does not serve this region`);
  }
  if (status >= 500 || status === 408) {
    throw new ConnectorError('unreachable', `${provider} answered ${status}`);
  }
  return { status, text, headers: response.headers };
}

/** The same, for an answer in JSON. */
export async function send(...request: Parameters<typeof sendForText>): Promise<Answer> {
  const { status, text } = await sendForText(...request);
  try {
    return { status, body: JSON.parse(text) as unknown, text };
  } catch {
    return { status, body: null, text };
  }
}

/** The answer checked against `schema`. The error names fields, never what they held. */
export function readAnswer<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const fields = [...new Set(parsed.error.issues.map((i) => i.path.map(fieldName).join('.')))];
  throw new ConnectorError('unexpected', `${what}: cannot read ${fields.slice(0, 5).join(', ')}`);
}

/** Keys that are not plain field names (a coin, an id) say something about the account. */
const fieldName = (part: PropertyKey): string =>
  typeof part === 'string' && /^[a-z][A-Za-z_]*$/.test(part) ? part : '*';
