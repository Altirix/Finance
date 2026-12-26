import { describe, expect, it } from 'vitest';
import { findGap, givesFiles, type GapFacts } from '../src/index';

const facts = (more: Partial<GapFacts> = {}): GapFacts => ({
  institution: 'ajbell',
  held: new Map(),
  withoutCost: [],
  units: [],
  firstBuy: null,
  firstPaid: null,
  ...more,
});
const move = (instrumentId: string, date: string, quantity: string) => ({
  instrumentId,
  date,
  quantity,
});
const unitsOf = (held: GapFacts['held'], units: GapFacts['units']) =>
  findGap(facts({ held, units }))?.units ?? null;

it('knows whose files can be read', () => {
  expect(['ajbell', 'investengine', 'freetrade', 'kraken', 'toString'].map(givesFiles)).toEqual([
    true,
    true,
    true,
    false,
    false,
  ]);
});

describe('units', () => {
  it('are all there when the orders lead to what is held', () => {
    const units = [move('a', '2026-02-01', '-4'), move('a', '2026-01-05', '10')];
    expect(unitsOf(new Map([['a', '6']]), units)).toBeNull();
    // Bought and sold on one day, in whatever order they come.
    const day = [move('a', '2026-01-05', '-4'), move('a', '2026-01-05', '4')];
    expect(unitsOf(new Map(), day)).toBeNull();
  });

  it('are missing when more is held than was bought, and nothing says since when', () => {
    expect(unitsOf(new Map([['a', '10']]), [move('a', '2026-01-05', '7.5')])).toEqual([
      { instrumentId: 'a', side: 'buy', quantity: '2.5', before: null },
    ]);
    expect(unitsOf(new Map([['a', '10']]), [])).toEqual([
      { instrumentId: 'a', side: 'buy', quantity: '10', before: null },
    ]);
  });

  it('were there before the first day that more goes out than came in', () => {
    // A merger: 61 of one became 105 of another.
    const merger = [
      move('old', '2022-02-14', '-61'),
      move('new', '2022-02-14', '105'),
      move('old', '2021-06-01', '20'),
    ];
    expect(unitsOf(new Map([['new', '105']]), merger)).toEqual([
      { instrumentId: 'old', side: 'buy', quantity: '41', before: '2022-02-14' },
    ]);
  });

  it('name the first such day, and the most that was short', () => {
    const units = [
      move('a', '2026-01-05', '-1'),
      move('a', '2026-02-05', '-2'),
      move('a', '2026-03-05', '8'),
    ];
    expect(unitsOf(new Map([['a', '8']]), units)).toEqual([
      { instrumentId: 'a', side: 'buy', quantity: '3', before: '2026-01-05' },
    ]);
    expect(unitsOf(new Map([['a', '9']]), units)).toEqual([
      { instrumentId: 'a', side: 'buy', quantity: '4', before: null },
    ]);
  });

  it('went out with no order when less is held than was bought', () => {
    expect(unitsOf(new Map(), [move('a', '2026-01-05', '10')])).toEqual([
      { instrumentId: 'a', side: 'sell', quantity: '10', before: null },
    ]);
    const both = [move('a', '2026-01-05', '-5'), move('a', '2026-02-05', '15')];
    expect(unitsOf(new Map([['a', '10']]), both)).toEqual([
      { instrumentId: 'a', side: 'buy', quantity: '5', before: '2026-01-05' },
      { instrumentId: 'a', side: 'sell', quantity: '5', before: null },
    ]);
  });

  it("leave a provider's rounding alone", () => {
    const bought = [move('a', '2026-01-05', '1000')];
    expect(unitsOf(new Map([['a', '1001']]), bought)).toBeNull();
    expect(unitsOf(new Map([['a', '999']]), bought)).toBeNull();
    expect(unitsOf(new Map([['a', '1002']]), bought)).toHaveLength(1);
    expect(unitsOf(new Map([['a', '998']]), bought)).toHaveLength(1);
  });

  it('of an account kept from files are short only when too many were sold', () => {
    expect(unitsOf(null, [move('a', '2026-01-05', '10')])).toBeNull();
    expect(unitsOf(null, [move('a', '2026-01-05', '-2'), move('a', '2026-02-05', '5')])).toEqual([
      { instrumentId: 'a', side: 'buy', quantity: '2', before: '2026-01-05' },
    ]);
  });
});

describe('payments', () => {
  const paymentsOf = (firstBuy: string | null, firstPaid: string | null, institution = 'ajbell') =>
    findGap(facts({ institution, firstBuy, firstPaid }))?.payments ?? null;

  it('are missing when something was bought before the first one', () => {
    expect(paymentsOf('2026-01-05', null)).toEqual({ before: null });
    expect(paymentsOf('2026-01-05', '2026-01-13')).toEqual({ before: '2026-01-13' });
    expect(paymentsOf('2026-01-05', '2026-01-12')).toBeNull();
    expect(paymentsOf(null, null)).toBeNull();
  });

  it('are not asked for where the files have none', () => {
    expect(paymentsOf('2026-01-05', null, 'freetrade')).toEqual({ before: null });
    expect(paymentsOf('2026-01-05', null, 'investengine')).toBeNull();
  });
});

it('names a cost that nothing explains', () => {
  expect(findGap(facts({ withoutCost: ['a'] }))).toEqual({
    units: [],
    costs: ['a'],
    payments: null,
  });
});

it('asks for nothing where no file could fill it in', () => {
  const missing = { withoutCost: ['a'], held: new Map([['a', '1']]), firstBuy: '2026-01-05' };
  expect(findGap(facts({ ...missing, institution: 'trading212' }))).toBeNull();
  expect(findGap(facts(missing))).not.toBeNull();
});
