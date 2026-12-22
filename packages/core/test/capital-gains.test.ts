import { describe, expect, it } from 'vitest';
import {
  summarizeCapitalGains,
  taxableSales,
  type AccountOfHolding,
  type SalesOfHolding,
  type TaxBand,
} from '../src/index';

const holding = (
  sales: [date: string, gain: number, proceeds?: number][],
  unknown: SalesOfHolding['unknown'] = [],
  name = 'Example World ETF',
): SalesOfHolding => ({
  instrumentId: name,
  name,
  instrumentKind: 'etf',
  sales: sales.map(([date, gain, proceeds = 2_000_000]) => ({
    date,
    quantity: '1',
    proceeds,
    cost: proceeds - gain,
  })),
  unknown,
});
const report = (
  year: number,
  holdings: SalesOfHolding[],
  options: { given?: [number, number][]; band?: TaxBand } = {},
) => summarizeCapitalGains(year, holdings, new Map(options.given), options.band ?? null);

describe('the capital gains report', () => {
  it('adds up one tax year, the newest sale first', () => {
    const found = report(2026, [
      holding([
        ['2026-04-05', 900],
        ['2026-04-06', 500_000],
      ]),
      holding([['2026-05-01', -40_000]], [], 'Example Energy ETF'),
      holding([['2027-04-06', 700]]),
    ]);
    expect(found.sales.map((s) => [s.name, s.date])).toEqual([
      ['Example Energy ETF', '2026-05-01'],
      ['Example World ETF', '2026-04-06'],
    ]);
    expect(found).toMatchObject({
      proceeds: 4_000_000,
      costs: 3_540_000,
      gains: 500_000,
      losses: 40_000,
      exempt: { limit: 300_000, used: 460_000, left: 0 },
      taxable: 160_000,
      carriedForward: 0,
      tax: null,
    });
  });

  // CG21520, example 3 (Mr D, 2018-19).
  it("matches HMRC's own example of losses brought forward", () => {
    const sales = holding([
      ['2018-06-01', 1_630_000],
      ['2018-07-01', -350_000],
    ]);
    expect(report(2018, [sales], { given: [[2018, 1_050_000]] })).toMatchObject({
      taxable: 0,
      earlier: { losses: 1_050_000, given: true, used: 110_000 },
      carriedForward: 940_000,
    });
  });

  it('carries a loss on until gains above the tax-free amount use it', () => {
    const sales = holding([
      ['2023-06-01', -500_000],
      ['2024-06-01', 200_000],
      ['2025-06-01', 450_000],
      ['2026-06-01', 1_000_000],
    ]);
    // The loss of 2023-24 leaves its tax-free amount unused, and 2024-25 needs none of the loss.
    expect(report(2023, [sales])).toMatchObject({
      carriedForward: 500_000,
      exempt: { used: 0, left: 600_000 },
    });
    expect(report(2024, [sales])).toMatchObject({ taxable: 0, carriedForward: 500_000 });
    expect(report(2025, [sales])).toMatchObject({
      taxable: 0,
      earlier: { losses: 500_000, given: false, used: 150_000 },
      carriedForward: 350_000,
    });
    expect(report(2026, [sales])).toMatchObject({ taxable: 350_000, carriedForward: 0 });
    // What the person gives for a year counts for that year and those after it.
    expect(report(2026, [sales], { given: [[2025, 0]] }).taxable).toBe(700_000);
    expect(report(2026, [sales], { given: [[2026, 0]] }).earlier.given).toBe(true);
  });

  it.each([
    ['basic', 1800],
    ['higher', 2400],
    ['additional', 2400],
  ] as const)('estimates the tax at the %s rate', (band, rate) => {
    const { tax } = report(2026, [holding([['2026-06-01', 310_000]])], { band });
    expect(tax).toEqual({ amount: rate, parts: [{ rate, taxable: 10_000 }] });
  });

  it('takes relief off the higher rates of late 2024 first', () => {
    const sales = (before: number, after: number) => [
      holding([
        ['2024-10-29', before],
        ['2024-10-30', after],
        ['2024-12-01', -100_000],
      ]),
    ];
    expect(report(2024, sales(500_000, 1_000_000), { band: 'higher' }).tax?.parts).toEqual([
      { rate: 2400, taxable: 600_000 },
      { rate: 2000, taxable: 500_000 },
    ]);
    expect(report(2024, sales(500_000, 200_000), { band: 'basic' }).tax).toEqual({
      amount: 30_000,
      parts: [{ rate: 1000, taxable: 300_000 }],
    });
  });

  it('says when HMRC wants a report', () => {
    const sale = (year: number, gain: number, proceeds: number) =>
      report(year, [holding([[`${year}-06-01`, gain, proceeds]])]).mustReport;
    expect(sale(2026, 300_000, 5_000_000)).toBeNull();
    expect(sale(2026, 300_001, 400_000)).toBe('gains');
    expect(sale(2026, 0, 5_000_001)).toBe('proceeds');
    expect(sale(2023, 0, 5_000_000)).toBeNull();
    // Until 2022-23 the limit was four times the tax-free amount.
    expect(sale(2022, 0, 4_920_000)).toBeNull();
    expect(sale(2022, 0, 4_920_001)).toBe('proceeds');
  });

  it('keeps sales of unknown cost apart, but counts them for the reporting limit', () => {
    const unknown = (date: string, total: number) => ({
      side: 'sell' as const,
      date,
      quantity: '2',
      total,
    });
    const found = report(2026, [
      holding([], [unknown('2026-06-01', 5_000_001), unknown('2026-07-01', 7)]),
      holding([], [unknown('2025-06-01', 5)]),
    ]);
    expect(found).toMatchObject({ sales: [], proceeds: 0, taxable: 0, mustReport: 'proceeds' });
    expect(found.unknownSales.map((s) => [s.date, s.proceeds])).toEqual([
      ['2026-07-01', 7],
      ['2026-06-01', 5_000_001],
    ]);
  });
});

describe('the sales that can be taxed', () => {
  const order = (side: 'buy' | 'sell', date: string, quantity: string, total: number) => ({
    side,
    date,
    quantity,
    total,
  });
  const account = (change: Partial<AccountOfHolding>): AccountOfHolding => ({
    type: 'general',
    orders: [],
    held: null,
    dividends: [],
    ...change,
  });

  it('takes the sales of a day as one, over all accounts but ISAs and pensions', () => {
    const bought = order('buy', '2026-05-01', '10', 1_000);
    const sold = order('sell', '2026-06-01', '4.5', 600);
    const found = taxableSales([
      account({ orders: [bought, sold] }),
      account({ type: 'crypto', orders: [{ ...sold, quantity: '5.5' }] }),
      account({ type: 'isa_stocks', orders: [bought, sold] }),
    ]);
    expect(found).toEqual({
      sales: [{ date: '2026-06-01', quantity: '10', proceeds: 1_200, cost: 1_000 }],
      unknown: [],
    });
  });

  it('gives no cost when orders are missing', () => {
    const sold = order('sell', '2026-06-01', '4', 600);
    const orders = [order('buy', '2026-05-01', '10', 1_000), sold];
    const held = { quantity: '7', cost: null, value: null };
    expect(taxableSales([account({ orders, held })])).toEqual({ sales: [], unknown: [sold] });
  });
});
