import { londonDay } from '@finance/core';
import type { Context } from 'hono';
import type { z } from 'zod';
import { Refusal } from './errors';

/** The JSON body checked against `schema`. The refusal names the fields, never what was sent. */
export async function readBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new Refusal(400, 'invalid_request', 'The body must be JSON.');
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || 'body'))];
  throw new Refusal(400, 'invalid_request', `Check: ${fields.join(', ')}`);
}

/** A path parameter checked against `schema`; a wrong one is a 404, as no such thing exists. */
export function readParam<T>(c: Context, name: string, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(c.req.param(name));
  if (!parsed.success) throw new Refusal(404, 'not_found', 'There is nothing here.');
  return parsed.data;
}

export function refuseFuture(date: string, now: Date): void {
  if (date > londonDay(now)) {
    throw new Refusal(422, 'date_in_future', 'The date is in the future.');
  }
}
