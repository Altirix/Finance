import { describe, expect, it } from 'vitest';
import {
  averageCost,
  gainsOfHolding,
  hmrcMatching,
  sumYears,
  type AccountOfHolding,
  type DatedOrder,
} from '../src/index';

const buy = (date: string, quantity: string, total: number): DatedOrder => ({
  side: 'buy',
  date,
  quantity,
  total,
});
const sell = (date: string, quantity: string, total: number): DatedOrder => ({
  ...buy(date, quantity, total),
  side: 'sell',
});
const gains = (orders: readonly DatedOrder[]) =>
  hmrcMatching(orders)?.sales.map((s) => s.proceeds - s.cost);

/** The example of docs/gains.md. Change both together. */
const EXAMPLE = [
  buy('2026-04-10', '100', 100_000),
  sell('2026-06-01', '40', 60_000),
  buy('2026-06-15', '10', 14_000),
];

describe('HMRC share matching', () => {
  it('matches the worked example', () => {
    expect(hmrcMatching(EXAMPLE)).toMatchObject({
      cost: 70_000,
      sales: [{ date: '2026-06-01', proceeds: 60_000, cost: 44_000 }],
    });
    expect(averageCost(EXAMPLE)).toMatchObject({ cost: 74_000, sales: [{ cost: 40_000 }] });
  });

  // HS284 (2026), example 3. HMRC rounds to pounds: gains of £329 and £300.
  it("matches HMRC's own example of a section 104 holding", () => {
    const orders = [
      buy('2017-04-10', '1000', 415_000),
      buy('2020-09-10', '500', 213_000),
      sell('2025-05-10', '700', 326_000),
      sell('2026-02-10', '400', 197_500),
    ];
    expect(gains(orders)).toEqual([32_933, 30_033]);
  });

  // HS284 (2026), example 2: 500 of the 4,000 sold are matched with the later purchase.
  it("matches HMRC's own example of the 30 day rule", () => {
    const found = hmrcMatching([
      buy('2020-01-01', '9500', 950_000),
      sell('2025-08-30', '4000', 600_000),
      buy('2025-09-11', '500', 85_000),
    ]);
    expect(found?.sales[0]?.cost).toBe(85_000 + 350_000);
    expect(found?.cost).toBe(600_000);
  });

  it('matches the same day before anything else, whatever the hour', () => {
    const orders = [
      buy('2026-01-01', '10', 1_000),
      sell('2026-05-01', '10', 3_000),
      sell('2026-05-10', '5', 1_500),
      buy('2026-05-10', '5', 1_400),
    ];
    // The purchase belongs to its own day's sale, not to the earlier one.
    expect(gains(orders)).toEqual([2_000, 100]);
  });

  it('gives a later purchase to the earliest sale, up to 30 days after it', () => {
    const orders = [
      buy('2026-01-01', '20', 2_000),
      sell('2026-05-01', '5', 1_000),
      sell('2026-05-02', '5', 1_000),
      buy('2026-05-31', '7', 1_400),
    ];
    expect(gains(orders)).toEqual([0, 1_000 - 400 - 300]);
    const late = [...orders.slice(0, 2), buy('2026-06-01', '5', 1_000)];
    expect(gains(late)).toEqual([500]);
  });

  it('loses no penny between the parts', () => {
    const orders = [
      buy('2026-01-01', '3', 1_000),
      sell('2026-02-01', '1', 500),
      sell('2026-03-15', '1', 500),
      sell('2026-06-01', '1', 500),
    ];
    const found = hmrcMatching(orders);
    expect(found).toMatchObject({ quantity: 0n, cost: 0 });
    expect(found?.sales.reduce((sum, s) => sum + s.cost, 0)).toBe(1_000);
  });

  it('does not know the cost of units that were never bought', () => {
    expect(hmrcMatching([buy('2026-01-01', '1', 5), sell('2026-01-02', '2', 5)])).toBeNull();
    expect(averageCost([sell('2026-01-02', '2', 5)])).toBeNull();
  });
});

describe('the gains of a holding', () => {
  const account = (change: Partial<AccountOfHolding>): AccountOfHolding => ({
    type: 'general',
    orders: [],
    held: null,
    dividends: [],
    ...change,
  });
  const held = (quantity: string, cost: number | null, value: number | null) => ({
    quantity,
    cost,
    value,
  });

  it('follows the matching outside an ISA, and the average cost inside', () => {
    const position = held('70', 74_000, 105_000);
    const taxed = gainsOfHolding([account({ orders: EXAMPLE, held: position })]);
    expect(taxed).toMatchObject({ unrealised: 35_000, matched: true });
    expect(taxed.years).toMatchObject([{ year: 2026, sheltered: false, realised: 16_000 }]);
    const isa = gainsOfHolding([account({ type: 'isa_stocks', orders: EXAMPLE, held: position })]);
    expect(isa).toMatchObject({ unrealised: 31_000, matched: false });
    expect(isa.years).toMatchObject([{ year: 2026, sheltered: true, realised: 20_000 }]);
    // Both ways the whole gain is the same: 105,000 + 60,000 - 114,000.
    for (const { unrealised, years } of [taxed, isa]) {
      expect((unrealised ?? 0) + sumYears(years).realised).toBe(51_000);
    }
  });

  it('pools taxable accounts together and keeps every ISA apart', () => {
    const one = [buy('2026-04-10', '10', 1_000)];
    const two = [buy('2026-04-11', '10', 3_000), sell('2026-07-01', '10', 4_000)];
    const accounts = (type: AccountOfHolding['type']) => [
      account({ type, orders: one, held: held('10', 1_000, 4_000) }),
      account({ type, orders: two }),
    ];
    expect(sumYears(gainsOfHolding(accounts('general')).years).realised).toBe(2_000);
    expect(sumYears(gainsOfHolding(accounts('isa_stocks')).years).realised).toBe(1_000);
  });

  it('counts no cost twice when two taxable accounts paid another price', () => {
    const cheap = [buy('2026-04-10', '10', 1_000), sell('2026-07-01', '5', 1_500)];
    const dear = [buy('2026-04-11', '10', 3_000)];
    const { unrealised, matched, years } = gainsOfHolding([
      account({ orders: cheap, held: held('5', 500, 1_500) }),
      account({ orders: dear, held: held('10', 3_000, 3_000) }),
    ]);
    // Together a unit cost 200 on average, so the 5 sold cost 1,000 and the 15 left 3,000.
    expect(sumYears(years).realised).toBe(500);
    expect(unrealised).toBe(1_500);
    expect(matched).toBe(true);
    // The whole gain: 4,500 + 1,500 - 4,000.
    expect((unrealised ?? 0) + sumYears(years).realised).toBe(2_000);
  });

  it('follows units that moved from one taxable account to another', () => {
    const { unrealised, years } = gainsOfHolding([
      account({ orders: [buy('2026-04-10', '10', 1_000)] }),
      account({ orders: [sell('2026-07-01', '4', 600)], held: held('6', 600, 900) }),
    ]);
    expect(sumYears(years).realised).toBe(200);
    expect(unrealised).toBe(300);
  });

  it('puts sales and dividends in their tax year', () => {
    const { years, unrealised } = gainsOfHolding([
      account({
        orders: [
          buy('2025-01-01', '10', 1_000),
          sell('2026-04-05', '5', 700),
          sell('2026-04-06', '5', 400),
        ],
        dividends: [{ date: '2026-04-05', amount: 30 }],
      }),
    ]);
    expect(unrealised).toBe(0);
    expect(years.map((y) => [y.year, y.realised, y.dividends])).toEqual([
      [2026, -100, 0],
      [2025, 200, 30],
    ]);
  });

  it('counts a sale as unknown when orders are missing', () => {
    const { years, unrealised } = gainsOfHolding([
      account({
        orders: [buy('2026-05-01', '10', 1_000), sell('2026-06-01', '5', 700)],
        held: held('6', null, 900),
      }),
    ]);
    expect(unrealised).toBeNull();
    expect(years).toMatchObject([{ realised: 0, proceeds: 700, unknownSales: 1 }]);
  });
});
