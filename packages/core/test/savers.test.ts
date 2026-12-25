import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  planSavers,
  savingsTaxRate,
  type RegularSaver,
  type SaverMoney,
} from '../src/index';

const TODAY = '2026-12-10';
const saver = (id: string, rate: string, max: number, more: Partial<RegularSaver> = {}) => ({
  id,
  name: id,
  rate,
  monthlyMax: max,
  monthlyMin: 0,
  withdrawals: true,
  termMonths: 12,
  opened: null,
  ...more,
});
const money = (more: Partial<SaverMoney> = {}): SaverMoney => ({
  available: 0,
  monthly: 0,
  easyRate: '4',
  easyTaxFree: false,
  taxBand: null,
  ...more,
});
const opened = (endsOn: string, balance = 0, paidMonth: string | null = null) => ({
  opened: { endsOn, balance, paidMonth },
});
const plan = (m: Partial<SaverMoney>, savers: RegularSaver[]) =>
  planSavers(money(m), savers, TODAY);
const paidTo = (p: ReturnType<typeof plan>, id: string) =>
  p.months.map((m) => m.payments.find((x) => x.id === id)?.amount ?? 0);

describe('the plan for regular savers', () => {
  it('drips a lump sum from easy access into a saver', () => {
    const p = plan({ available: 240_000 }, [saver('A', '8', 20_000)]);
    expect(paidTo(p, 'A')).toEqual(Array(12).fill(20_000));
    expect(p.months[0]).toMatchObject({ month: '2026-12', left: 220_000 });
    expect(p.months[11]).toMatchObject({ month: '2027-11', left: 0 });
    // 200 a month at 8% for 12, 11 ... 1 months.
    expect(p.savers).toEqual([
      { id: 'A', state: 'used', paidIn: 240_000, interest: 10_400, endMonth: '2027-12' },
    ]);
    // The part that waits earns 4%: 220 + 200 + ... + 20 pounds for a month each, times ten.
    expect(p.interest).toBe(10_400 + 4_400);
    expect(p.easyInterest).toBe(9_600);
    expect(p.taxable).toEqual({ savers: 10_400, easy: 4_400 });
    expect(p).toMatchObject({ roomNow: 0, short: false });
  });

  it('fills the best rate first and says how much more would fit', () => {
    const p = plan({ available: 25_000, monthly: 25_000 }, [
      saver('low', '3', 50_000),
      saver('mid', '6', 30_000),
      saver('top', '8', 20_000),
    ]);
    expect(p.months[0]?.payments).toEqual([
      { id: 'top', amount: 20_000 },
      { id: 'mid', amount: 5_000 },
    ]);
    expect(p.roomNow).toBe(25_000);
    expect(p.savers.map((s) => s.state)).toEqual(['low', 'used', 'used']);
  });

  it('pays a slightly lower rate now rather than wait for the better one', () => {
    // 600 pounds fill the 8% one for three months. At 7.9% for 12 months beats 8% for ten.
    const p = plan({ available: 60_000 }, [
      saver('top', '8', 20_000),
      saver('near', '7.9', 30_000),
    ]);
    expect(p.months[0]?.payments).toEqual([
      { id: 'top', amount: 20_000 },
      { id: 'near', amount: 30_000 },
    ]);
    expect(paidTo(p, 'top').slice(0, 3)).toEqual([20_000, 10_000, 0]);
  });

  it('uses the money of a saver that ends', () => {
    const p = plan({}, [
      saver('old', '5', 10_000, opened('2027-02-20', 50_000)),
      saver('new', '7', 20_000),
    ]);
    expect(paidTo(p, 'new')).toEqual([0, 0, 20_000, 20_000, 10_000, ...Array(7).fill(0)]);
    expect(p.savers[0]).toMatchObject({ state: 'unused', endMonth: '2027-02' });
  });

  it('leaves this month out when its payment is made, and skips one that has ended', () => {
    const p = plan({ available: 100_000 }, [
      saver('paid', '7', 10_000, opened('2027-04-01', 10_000, '2026-12')),
      saver('ended', '9', 10_000, opened(TODAY, 90_000)),
    ]);
    expect(paidTo(p, 'paid')).toEqual([0, 10_000, 10_000, 10_000, ...Array(8).fill(0)]);
    expect(p.savers[1]).toMatchObject({ state: 'ended', paidIn: 0 });
    // Pays out later this month: there from the next one on.
    const soon = plan({}, [saver('soon', '7', 10_000, opened('2026-12-20', 5_000))]);
    expect(soon.months.slice(0, 2).map((m) => m.left)).toEqual([0, 5_000]);
  });

  it('opens a saver that wants every month paid only when that is best', () => {
    const strict = saver('strict', '9', 30_000, { monthlyMin: 2_500 });
    const easy = saver('easy', '6', 30_000);
    // Not enough for twelve payments.
    expect(paidTo(plan({ available: 20_000 }, [strict, easy]), 'strict')).toEqual(
      Array(12).fill(0),
    );
    // Enough: the minimum is kept back for the later months.
    const enough = paidTo(plan({ available: 40_000 }, [strict, easy]), 'strict');
    expect(enough).toEqual([12_500, ...Array(11).fill(2_500)]);
  });

  it('keeps up the payments of an open one, also at a poor rate, or says they are too much', () => {
    const due = saver('due', '1', 30_000, { monthlyMin: 2_500, ...opened('2027-03-05') });
    expect(paidTo(plan({ available: 50_000 }, [due]), 'due').slice(0, 4)).toEqual([
      2_500, 2_500, 2_500, 0,
    ]);
    const p = plan({ available: 5_000 }, [due, saver('other', '6', 5_000)]);
    expect(p.short).toBe(true);
    expect(p.months[0]?.payments).toEqual([{ id: 'other', amount: 5_000 }]);
  });

  it('compares after tax, so a cash ISA can beat a higher rate', () => {
    const savers = [saver('A', '6', 20_000)];
    const isa = { available: 240_000, easyRate: '4.5', easyTaxFree: true };
    expect(plan(isa, savers).savers[0]?.state).toBe('used');
    const taxed = plan({ ...isa, taxBand: 'higher' }, savers);
    expect(taxed.savers[0]?.state).toBe('low');
    expect(taxed.interest).toBe(10_800);
    expect(taxed.taxable).toEqual({ savers: 0, easy: 0 });
    // 9,600 less 44%.
    expect(plan({ available: 240_000, taxBand: 'higher' }, []).interest).toBe(5_376);
  });

  it('knows the tax rates and the months', () => {
    expect(savingsTaxRate('basic', '2027-04-05')).toBe(2_000);
    expect(savingsTaxRate('basic', '2027-04-06')).toBe(2_400);
    expect(savingsTaxRate(null, '2027-04-06')).toBe(0);
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', 11)).toBe('2026-12');
  });
});

const anySaver = fc
  .record({
    rate: fc.integer({ min: 100, max: 900 }),
    monthlyMax: fc.integer({ min: 1, max: 500 }),
    min: fc.integer({ min: 0, max: 60 }),
    ends: fc.option(fc.integer({ min: 0, max: 14 })),
    balance: fc.nat(3_000),
    paid: fc.boolean(),
  })
  .map((s) =>
    saver('', (s.rate / 100).toFixed(2), s.monthlyMax, {
      monthlyMin: s.min > 30 ? Math.min(s.min, s.monthlyMax) : 0,
      ...(s.ends === null
        ? {}
        : opened(`${addMonths('2026-12', s.ends)}-28`, s.balance, s.paid ? '2026-12' : null)),
    }),
  );
const anySavers = fc
  .array(anySaver, { maxLength: 7 })
  .map((all) => all.map((s, i) => ({ ...s, id: String(i) })));

describe('every plan', () => {
  it('keeps to the limits, never spends money that is not there, and beats doing nothing', () => {
    fc.assert(
      fc.property(anySavers, fc.nat(5_000), fc.nat(800), (savers, available, monthly) => {
        const p = plan({ available, monthly }, savers);
        for (const { payments, left } of p.months) {
          expect(left).toBeGreaterThanOrEqual(0);
          for (const { id, amount } of payments) {
            expect(amount).toBeLessThanOrEqual(savers[Number(id)]?.monthlyMax ?? 0);
          }
        }
        for (const s of savers.filter((x) => x.monthlyMin > 0)) {
          const own = paidTo(p, s.id);
          const { paidIn, endMonth } = p.savers[Number(s.id)]!;
          if (paidIn === 0) continue;
          const first = s.opened?.paidMonth ? 1 : 0;
          const due = p.months.filter((m, i) => i >= first && m.month < endMonth).length;
          expect(own.filter((a) => a >= s.monthlyMin)).toHaveLength(due);
        }
        // Only a payment that is due at a poor rate can cost something.
        if (savers.every((s) => s.monthlyMin === 0)) {
          expect(p.interest).toBeGreaterThanOrEqual(p.easyInterest);
        }
      }),
    );
  });

  it('is the best there is, against every way to split small amounts', () => {
    const small = fc.record({
      rate: fc.integer({ min: 300, max: 900 }),
      monthlyMax: fc.integer({ min: 1, max: 2 }),
      monthlyMin: fc.integer({ min: 0, max: 1 }),
      termMonths: fc.integer({ min: 1, max: 4 }),
    });
    fc.assert(
      fc.property(
        fc.array(small, { minLength: 1, maxLength: 2 }),
        fc.integer({ min: 0, max: 5 }),
        fc.nat(1),
        (raw, available, monthly) => {
          const savers = raw.map(({ rate, ...s }, i) =>
            saver(String(i), (rate / 100).toFixed(2), s.monthlyMax, s),
          );
          const gainOf = (i: number, month: number) =>
            (raw[i]!.rate - 400) * (raw[i]!.termMonths - month);
          const p = plan({ available, monthly }, savers);
          const got = p.months.reduce(
            (sum, m, month) =>
              m.payments.reduce((s, x) => s + x.amount * gainOf(Number(x.id), month), sum),
            0,
          );
          expect(got).toBe(bruteForce(raw, available, monthly, gainOf));
        },
      ),
      { numRuns: 150 },
    );
  });
});

interface Small {
  monthlyMax: number;
  monthlyMin: number;
  termMonths: number;
}

/** Tries every whole amount in every month. */
function bruteForce(
  savers: readonly Small[],
  available: number,
  monthly: number,
  gainOf: (saver: number, month: number) => number,
): number {
  const slots = savers
    .flatMap((s, i) => Array.from({ length: s.termMonths }, (_, month) => ({ s, i, month })))
    .sort((a, b) => a.month - b.month);
  let best = 0;
  const amounts = savers.map((): number[] => []);
  const visit = (slot: number, month: number, cash: number, gain: number): void => {
    const next = slots[slot];
    if (next === undefined) {
      const whole = savers.every(
        (s, i) => amounts[i]!.every((a) => a === 0) || amounts[i]!.every((a) => a >= s.monthlyMin),
      );
      if (whole && gain > best) best = gain;
      return;
    }
    let there = cash;
    for (let m = month + 1; m <= next.month; m += 1) {
      there += monthly;
      savers.forEach((s, i) => {
        if (s.termMonths === m) there += amounts[i]!.reduce((sum, a) => sum + a, 0);
      });
    }
    for (let a = 0; a <= Math.min(next.s.monthlyMax, there); a += 1) {
      amounts[next.i]!.push(a);
      visit(slot + 1, next.month, there - a, gain + a * gainOf(next.i, next.month));
      amounts[next.i]!.pop();
    }
  };
  visit(0, 0, available, 0);
  return best;
}
