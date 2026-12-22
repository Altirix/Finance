import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  add,
  currencyExponent,
  decimalToScaled,
  formatMoney,
  MAX_MINOR_AMOUNT,
  money,
  negate,
  normalizeDecimal,
  parseMoney,
  sharesOf,
  sum,
  valueOf,
} from '../src/index';
import { divRound, type RoundingMode } from '../src/money/rounding';

/* Rules that hold for every amount, tried on random ones. A failure prints the smallest case. */

const HALF = Math.floor(MAX_MINOR_AMOUNT / 2);
const amount = fc.integer({ min: -HALF, max: HALF });
const currency = fc.constantFrom('GBP', 'USD', 'JPY', 'KWD');

/** Decimal text as a provider writes it: up to 18 places, maybe with zeros at the end. */
const decimal = (maxWhole: number) =>
  fc
    .tuple(fc.boolean(), fc.nat(maxWhole), fc.stringMatching(/^\d{0,18}$/))
    .map(
      ([negative, whole, places]) =>
        `${negative ? '-' : ''}${whole}${places === '' ? '' : `.${places}`}`,
    );

describe('money, for any amount', () => {
  it('reads back what it wrote', () => {
    fc.assert(
      fc.property(amount, currency, (n, code) => {
        expect(parseMoney(formatMoney(money(n, code)), code)).toEqual(money(n, code));
      }),
    );
  });

  it('adds up the same in any order, and an amount and its opposite are nothing', () => {
    fc.assert(
      fc.property(amount, amount, currency, (a, b, code) => {
        const [x, y] = [money(a, code), money(b, code)];
        expect(add(x, y)).toEqual(add(y, x));
        expect(sum([x, y], code)).toEqual(add(x, y));
        expect(add(x, negate(x)).amount).toBe(0);
      }),
    );
  });
});

describe('decimals, for any text', () => {
  it('keeps the value, and writes one text for it', () => {
    fc.assert(
      fc.property(decimal(1_000_000_000), (text) => {
        const once = normalizeDecimal(text);
        expect(decimalToScaled(once)).toBe(decimalToScaled(text));
        expect(normalizeDecimal(once)).toBe(once);
      }),
    );
  });

  it('values a holding to within half a minor unit of the exact product', () => {
    fc.assert(
      fc.property(decimal(10_000), decimal(10_000), currency, (quantity, price, code) => {
        const unit = 10n ** BigInt(currencyExponent(code));
        const exact = decimalToScaled(quantity) * decimalToScaled(price) * unit;
        const rounded = BigInt(valueOf(quantity, price, code).amount) * 10n ** 36n;
        const off = exact > rounded ? exact - rounded : rounded - exact;
        expect(off * 2n <= 10n ** 36n).toBe(true);
      }),
    );
  });
});

describe('divRound', () => {
  it.each<[RoundingMode, number[]]>([
    //                     7/2 -7/2 5/2 -5/2 7/3 -7/3 8/3 -8/3
    ['floor', [3, -4, 2, -3, 2, -3, 2, -3]],
    ['ceil', [4, -3, 3, -2, 3, -2, 3, -2]],
    ['trunc', [3, -3, 2, -2, 2, -2, 2, -2]],
    ['halfAwayFromZero', [4, -4, 3, -3, 2, -2, 3, -3]],
    ['halfEven', [4, -4, 2, -2, 2, -2, 3, -3]],
  ])('rounds %s', (mode, expected) => {
    const cases = [
      [7n, 2n],
      [5n, 2n],
      [7n, 3n],
      [8n, 3n],
    ] as const;
    const got = cases.flatMap(([n, d]) => [divRound(n, d, mode), divRound(-n, d, mode)]);
    expect(got.map(Number)).toEqual(expected);
    // A divisor below zero is the same division.
    expect(cases.map(([n, d]) => divRound(-n, -d, mode))).toEqual(
      cases.map(([n, d]) => divRound(n, d, mode)),
    );
  });

  it('is exact when nothing is left over, and refuses to divide by nothing', () => {
    expect(divRound(-6n, 3n, 'floor')).toBe(-2n);
    expect(() => divRound(1n, 0n, 'trunc')).toThrow('denominator is 0');
  });
});

describe('sharesOf, for any amounts', () => {
  it('adds up to 100, each within one of its exact share', () => {
    fc.assert(
      fc.property(fc.array(amount, { maxLength: 30 }), (amounts) => {
        const shares = sharesOf(amounts);
        const whole = amounts.reduce((total, n) => total + Math.max(0, n), 0);
        const given = shares.filter((share) => share !== null);
        expect(given.reduce((total, share) => total + share, 0)).toBe(whole === 0 ? 0 : 100);
        shares.forEach((share, i) => {
          const n = amounts[i] ?? 0;
          if (share === null) expect(n).toBeLessThanOrEqual(0);
          else expect(Math.abs(share - (n / whole) * 100)).toBeLessThan(1);
        });
      }),
    );
  });
});
