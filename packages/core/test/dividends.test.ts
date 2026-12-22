import { describe, expect, it } from 'vitest';
import { estimateTax, limitsOf, summarizeDividends, type AccountType } from '../src/index';

const account = (id: string, type: AccountType, currency = 'GBP') => ({
  id,
  name: id,
  type,
  currency,
});
const ACCOUNTS = [
  account('general', 'general'),
  account('isa', 'isa_stocks'),
  account('sipp', 'pension_personal'),
  account('dollars', 'general', 'USD'),
];
const dividend = (accountId: string, amount: number, date = '2026-10-01') => ({
  accountId,
  kind: 'dividend' as const,
  date,
  amount,
});

describe('taxable dividends', () => {
  it('leaves out ISAs, pensions, interest and other currencies', () => {
    const flows = [
      ...ACCOUNTS.map((a) => dividend(a.id, 1_000)),
      { ...dividend('general', 7_000), kind: 'interest' as const },
    ];
    expect(summarizeDividends(2026, ACCOUNTS, flows, null)).toEqual({
      total: 1_000,
      accounts: [{ id: 'general', name: 'general', type: 'general', amount: 1_000 }],
      notCounted: 1,
      allowance: { limit: 50_000, used: 1_000, left: 49_000 },
      tax: null,
    });
  });

  it('takes a dividend that was reversed off again', () => {
    const flows = [dividend('general', 900), dividend('general', -400)];
    expect(summarizeDividends(2026, ACCOUNTS, flows, null).total).toBe(500);
    const reversed = summarizeDividends(2026, ACCOUNTS, [dividend('general', -400)], 'basic');
    expect(reversed.allowance).toEqual({ limit: 50_000, used: 0, left: 50_000 });
  });

  it.each([
    [2017, 'basic', 500_000, 750],
    [2018, 'higher', 200_000, 3250],
    [2021, 'additional', 200_000, 3810],
    [2022, 'basic', 200_000, 875],
    [2023, 'higher', 100_000, 3375],
    [2025, 'additional', 50_000, 3935],
    [2026, 'basic', 50_000, 1075],
    [2026, 'higher', 50_000, 3575],
  ] as const)(
    'in %i taxes what is above the allowance at the %s rate',
    (year, band, limit, rate) => {
      const flows = [dividend('general', limit + 10_000, `${year}-05-01`)];
      const { allowance, tax } = summarizeDividends(year, ACCOUNTS, flows, band);
      expect(allowance).toEqual({ limit, used: limit + 10_000, left: 0 });
      expect(tax).toEqual({ amount: rate, parts: [{ rate, taxable: 10_000 }] });
    },
  );

  it('estimates no tax within the allowance', () => {
    const { tax } = summarizeDividends(2026, ACCOUNTS, [dividend('general', 50_000)], 'basic');
    expect(tax).toEqual({ amount: 0, parts: [] });
  });
});

it('rounds the tax once, over all its parts', () => {
  const parts = [
    { rate: 1800, taxable: 2 },
    { rate: 2400, taxable: 1 },
  ];
  expect(estimateTax(parts).amount).toBe(1);
});

it('knows the tax-free gains of every year', () => {
  const pounds = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map(
    (year) => limitsOf(year).limits.gains / 100,
  );
  expect(pounds).toEqual([
    11_300, 11_700, 12_000, 12_300, 12_300, 12_300, 6_000, 3_000, 3_000, 3_000,
  ]);
});
