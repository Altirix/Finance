import { isRecord } from '@finance/core';

/** The five-character code Postgres gives an error, looked for in its causes too. */
function sqlState(err: unknown): string | null {
  for (let at = err, depth = 0; isRecord(at) && depth < 5; at = at.cause, depth += 1) {
    if (typeof at.code === 'string' && /^[0-9A-Z]{5}$/.test(at.code)) return at.code;
  }
  return null;
}

/** Class name and SQLSTATE only: a message can hold SQL parameters, so amounts and account names. */
export function safeErrorLabel(err: unknown): string {
  const name = err instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(err.name) ? err.name : 'Error';
  const code = sqlState(err);
  return code === null ? name : `${name} ${code}`;
}
