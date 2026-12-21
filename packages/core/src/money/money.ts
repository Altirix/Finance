import { MAX_MINOR_AMOUNT } from './limits';
import { assertCurrencyCode, type CurrencyCode } from './currency';
import { MoneyError } from './errors';

/** An amount in integer minor units of one ISO 4217 currency. */
export interface Money {
  readonly amount: number;
  readonly currency: CurrencyCode;
}

/** Throws `MONEY_NOT_INTEGER` or `MONEY_OUT_OF_RANGE` if `amount` is not a valid minor-unit amount. */
export function assertAmount(amount: number): void {
  if (!Number.isSafeInteger(amount)) {
    throw new MoneyError('MONEY_NOT_INTEGER', `amount ${String(amount)} is not a safe integer`);
  }
  if (Math.abs(amount) > MAX_MINOR_AMOUNT) {
    throw new MoneyError(
      'MONEY_OUT_OF_RANGE',
      `amount ${String(amount)} exceeds ${MAX_MINOR_AMOUNT}`,
    );
  }
}

/** Throws a MoneyError if `value` is not a valid Money (amount and currency). */
export function assertMoney(value: Money): void {
  assertAmount(value.amount);
  assertCurrencyCode(value.currency);
}

/** Creates a validated, frozen Money. Negative zero becomes 0. */
export function money(amount: number, currency: string): Money {
  assertAmount(amount);
  assertCurrencyCode(currency);
  return Object.freeze({ amount: amount === 0 ? 0 : amount, currency });
}

/** Creates a Money from a bigint amount. Range is checked before conversion, so no precision is lost. */
export function moneyFromBigInt(amount: bigint, currency: string): Money {
  const max = BigInt(MAX_MINOR_AMOUNT);
  if (amount > max || amount < -max) {
    throw new MoneyError('MONEY_OUT_OF_RANGE', `amount ${amount} exceeds ${MAX_MINOR_AMOUNT}`);
  }
  return money(Number(amount), currency);
}

export function zero(currency: string): Money {
  return money(0, currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  assertMoney(a);
  assertMoney(b);
  if (a.currency !== b.currency) {
    throw new MoneyError('CURRENCY_MISMATCH', `${a.currency} and ${b.currency} differ`);
  }
}

/** Returns a + b. Throws `CURRENCY_MISMATCH` for different currencies. */
export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

/** Returns -a. */
export function negate(a: Money): Money {
  assertMoney(a);
  return money(0 - a.amount, a.currency);
}

/**
 * Returns the sum of `items` in `currency`. An empty list gives 0.
 * Every item must have `currency`. Intermediate sums use bigint; only the result is range-checked.
 */
export function sum(items: readonly Money[], currency: string): Money {
  assertCurrencyCode(currency);
  let total = 0n;
  for (const item of items) {
    assertMoney(item);
    if (item.currency !== currency) {
      throw new MoneyError('CURRENCY_MISMATCH', `${item.currency} in a ${currency} sum`);
    }
    total += BigInt(item.amount);
  }
  return moneyFromBigInt(total, currency);
}
