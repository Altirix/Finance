import { describe, expect, it } from 'vitest';
import {
  averageCost,
  costFromOrders,
  gainsOfHolding,
  hmrcMatching,
  taxableSales,
  withShareMoves,
  type DatedOrder,
  type OrderOfInstrument,
  type ShareMove,
} from '../src/index';

const order = (
  instrumentId: string,
  side: 'buy' | 'sell',
  date: string,
  quantity: string,
  total: number,
): OrderOfInstrument => ({ instrumentId, side, date, quantity, total });
const swap = (instrumentId: string, date: string, quantity: string): ShareMove => ({
  instrumentId,
  date,
  quantity,
  kind: 'swap',
});
const split = (date: string, quantity: string): ShareMove => ({
  instrumentId: 'old',
  date,
  quantity,
  kind: 'split',
});
const costOf = (ledger: Map<string, DatedOrder[]>, instrument: string, held: string) =>
  costFromOrders(ledger.get(instrument) ?? [], held);

/** The example of docs/gains.md. */
const BOUGHT = [
  order('old', 'buy', '2026-01-05', '10', 50_000),
  order('new', 'buy', '2026-01-06', '3', 10_000),
];
const MERGER = [swap('old', '2026-02-14', '-10'), swap('new', '2026-02-16', '17')];

describe('a merger', () => {
  it('takes the cost along to the new holding, and sells nothing', () => {
    const ledger = withShareMoves(BOUGHT, MERGER);
    expect(costOf(ledger, 'new', '20')).toBe(60_000);
    expect(averageCost(ledger.get('old') ?? [])).toEqual({ quantity: 0n, cost: 0, sales: [] });
    expect(hmrcMatching(ledger.get('old') ?? [])).toEqual({ quantity: 0n, cost: 0, sales: [] });
    expect(hmrcMatching(ledger.get('new') ?? [])).toMatchObject({ cost: 60_000, sales: [] });
    // The other order of the two sides is the same merger.
    expect(withShareMoves(BOUGHT, [...MERGER].reverse())).toEqual(ledger);
  });

  it('goes on with later orders', () => {
    const ledger = withShareMoves(
      [...BOUGHT, order('new', 'sell', '2026-03-02', '10', 45_000)],
      MERGER,
    );
    expect(costOf(ledger, 'new', '10')).toBe(30_000);
    const account = {
      orders: ledger.get('new') ?? [],
      held: { quantity: '10', cost: null, value: 50_000 },
      dividends: [],
    };
    for (const type of ['isa_lifetime', 'general'] as const) {
      expect(gainsOfHolding([{ ...account, type }]).years).toMatchObject([
        { realised: 15_000, proceeds: 45_000, unknownSales: 0 },
      ]);
    }
  });

  it('is found when only a part goes, in several rows', () => {
    const ledger = withShareMoves(BOUGHT, [
      swap('old', '2026-02-14', '-3'),
      swap('old', '2026-02-14', '-1'),
      swap('new', '2026-02-14', '6'),
      swap('new', '2026-02-15', '1'),
    ]);
    expect(costOf(ledger, 'old', '6')).toBe(30_000);
    expect(costOf(ledger, 'new', '10')).toBe(30_000);
  });

  it('can follow another one', () => {
    const ledger = withShareMoves(BOUGHT, [
      ...MERGER,
      swap('new', '2026-06-01', '-20'),
      swap('third', '2026-06-01', '5'),
    ]);
    expect(costOf(ledger, 'third', '5')).toBe(60_000);
  });

  it.each([
    ['one side is missing', [swap('new', '2026-02-16', '17')]],
    ['the sides are too far apart', [MERGER[0]!, swap('new', '2026-03-01', '17')]],
    ['two holdings came', [...MERGER, swap('third', '2026-02-16', '1')]],
    ['two holdings went', [...MERGER, swap('third', '2026-02-16', '-1')]],
    ['a further move is near one side', [...MERGER, swap('third', '2026-03-01', '4')]],
    ['more went than was held', [swap('old', '2026-02-14', '-11'), MERGER[1]!]],
    ['it was never bought', [swap('gone', '2026-02-14', '-10'), MERGER[1]!]],
  ])('leaves the cost unknown when %s', (_, moves) => {
    expect(costOf(withShareMoves(BOUGHT, moves), 'new', '20')).toBeNull();
  });

  it('is no sale of unknown cost', () => {
    const { sales, unknown } = taxableSales([
      {
        type: 'general',
        orders: withShareMoves(BOUGHT, MERGER).get('old') ?? [],
        held: { quantity: '1', cost: null, value: null },
        dividends: [],
      },
    ]);
    expect([sales, unknown]).toEqual([[], []]);
  });
});

describe('a split', () => {
  it('changes the units and not the cost', () => {
    expect(costOf(withShareMoves(BOUGHT, [split('2026-02-01', '30')]), 'old', '40')).toBe(50_000);
    expect(costOf(withShareMoves(BOUGHT, [split('2026-02-01', '-8')]), 'old', '2')).toBe(50_000);
  });

  it('can come as units out and units in of the same holding', () => {
    const both = [swap('old', '2026-02-01', '-10'), swap('old', '2026-02-01', '40')];
    expect(costOf(withShareMoves(BOUGHT, both), 'old', '40')).toBe(50_000);
    const same = [swap('old', '2026-02-01', '-10'), swap('old', '2026-02-01', '10')];
    expect(withShareMoves(BOUGHT, same).get('old')).toHaveLength(1);
  });

  it('comes before the orders of its day', () => {
    const ledger = withShareMoves(
      [...BOUGHT, order('old', 'sell', '2026-02-01', '20', 40_000)],
      [split('2026-02-01', '30')],
    );
    expect(costOf(ledger, 'old', '20')).toBe(25_000);
    expect(hmrcMatching(ledger.get('old') ?? [])).toMatchObject({
      cost: 25_000,
      sales: [{ cost: 25_000 }],
    });
  });

  it('is not guessed at between a sale and the purchase that HMRC matches it with', () => {
    const orders = [
      ...BOUGHT,
      order('old', 'sell', '2026-01-20', '5', 30_000),
      order('old', 'buy', '2026-02-10', '5', 9_000),
    ];
    const cost = (date: string) =>
      hmrcMatching(withShareMoves(orders, [split(date, '1')]).get('old') ?? [])?.cost;
    expect(cost('2026-02-01')).toBeUndefined();
    expect(cost('2026-02-11')).toBe(50_000);
    expect(cost('2026-01-15')).toBe(50_000);
  });
});

it('refuses units or a cost that the holding does not have', () => {
  const [bought] = BOUGHT as [OrderOfInstrument];
  const out = (quantity: string, total: number): DatedOrder => ({
    moved: true,
    side: 'sell',
    date: '2026-02-01',
    quantity,
    total,
  });
  for (const wrong of [out('11', 0), out('5', 50_001), out('10', 49_999)]) {
    expect(averageCost([bought, wrong])).toBeNull();
    expect(hmrcMatching([bought, wrong])).toBeNull();
  }
});
