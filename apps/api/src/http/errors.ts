import type { ErrorCode } from '@finance/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export function errorBody(code: ErrorCode, message: string) {
  return { error: { code, message } };
}

/** Throw it anywhere in a route: the answer is its code and fixed text. */
export class Refusal extends Error {
  override name = 'Refusal';
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export const notFound = () => new Refusal(404, 'not_found', 'There is nothing here.');
