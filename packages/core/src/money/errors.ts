/**
 * Error codes for money operations.
 */
export type MoneyErrorCode =
  | 'MONEY_NOT_INTEGER'
  | 'MONEY_OUT_OF_RANGE'
  | 'CURRENCY_UNKNOWN'
  | 'CURRENCY_MISMATCH'
  | 'MONEY_TOO_PRECISE'
  | 'MONEY_PARSE_INVALID';

/** Base of the core errors: the message starts with the stable machine-readable `code`. */
export class CodedError<C extends string> extends Error {
  constructor(
    readonly code: C,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

/** Error thrown by money functions. Read `code` for a stable machine-readable reason. */
export class MoneyError extends CodedError<MoneyErrorCode> {
  override name = 'MoneyError';
}
