import { describe, expect, it } from 'vitest';
import { summarizeTaxReturn, type DividendFlow, type SaleInYear } from '../src/index';

const ACCOUNTS = [
  { id: 'general', name: 'Fund account', type: 'general' as const, currency: 'GBP' },
  { id: 'isa', name: 'Stocks ISA', type: 'isa_stocks' as const, currency: 'GBP' },
  { id: 'dollars', name: 'Dollar account', type: 'general' as const, currency: 'USD' },
];
const paid = (
  amount: number,
  payer: DividendFlow['payer'],
  change: Partial<DividendFlow> = {},
): DividendFlow => ({
  accountId: 'general',
  kind: 'dividend',
  date: '2025-07-01',
  amount,
  payer,
  ...change,
});
const from = (kind: 'share' | 'fund' | 'etf' | 'bond', isin: string | null, name = 'Example') => ({
  kind,
  isin,
  name,
});
const sale = (
  instrumentKind: SaleInYear['instrumentKind'],
  proceeds: number,
  cost: number,
): SaleInYear => ({
  instrumentId: 'one',
  name: 'Example',
  instrumentKind,
  date: '2025-07-01',
  quantity: '1',
  proceeds,
  cost,
});
const dividends = (...flows: DividendFlow[]) =>
  summarizeTaxReturn(2025, ACCOUNTS, flows, []).dividends;
const gains = (year: number, ...sales: SaleInYear[]) =>
  summarizeTaxReturn(year, ACCOUNTS, [], sales).gains;

describe('dividends on a tax return', () => {
  it('go by the country and kind of what paid them', () => {
    expect(
      dividends(
        paid(1, null),
        paid(2, from('share', null, 'No code')),
        paid(4, from('bond', 'GB0000000001', 'Example Bond')),
        paid(8, from('etf', 'IE0000000001', 'Example World ETF')),
        paid(16, from('share', 'US0000000001', 'Example Inc')),
        paid(32, from('fund', 'GB0000000002', 'Example Fund')),
        paid(64, from('etf', 'GB0000000003', 'Example UK ETF')),
        paid(128, from('share', 'GB0000000004', 'Example Bank')),
      ),
    ).toEqual([
      { place: 'company', amount: 128, payers: ['Example Bank'] },
      { place: 'fund', amount: 96, payers: ['Example Fund', 'Example UK ETF'] },
      { place: 'foreign', amount: 24, payers: ['Example World ETF', 'Example Inc'] },
      { place: 'unknown', amount: 7, payers: ['No code', 'Example Bond'] },
    ]);
  });

  it('name each payer once and take off what was reversed', () => {
    const bank = from('share', 'GB0000000004');
    expect(dividends(paid(500, bank), paid(-200, bank))).toEqual([
      { place: 'company', amount: 300, payers: ['Example'] },
    ]);
  });

  it('leave out ISAs, other currencies, other years and other payments', () => {
    const bank = from('share', 'GB0000000004');
    expect(
      dividends(
        paid(1, bank, { accountId: 'isa' }),
        paid(1, bank, { accountId: 'dollars' }),
        paid(1, bank, { date: '2025-04-05' }),
        paid(1, bank, { date: '2026-04-06' }),
        paid(1, bank, { kind: 'interest' }),
      ),
    ).toEqual([]);
  });
});

describe('sales on a tax return', () => {
  it('have gains and losses added up apart, with crypto in its own part', () => {
    expect(
      gains(2025, sale('crypto', 50, 80), sale('etf', 900, 400), sale('share', 100, 140)),
    ).toEqual([
      { place: 'listed', disposals: 2, proceeds: 1000, costs: 540, gains: 500, losses: 40 },
      { place: 'crypto', disposals: 1, proceeds: 50, costs: 80, gains: 0, losses: 30 },
    ]);
  });

  it('had no part for crypto before 2024-25', () => {
    expect(gains(2023, sale('crypto', 2, 1))[0]?.place).toBe('other');
    expect(gains(2024, sale('crypto', 2, 1))[0]?.place).toBe('crypto');
  });
});
