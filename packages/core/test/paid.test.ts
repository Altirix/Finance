import { describe, expect, it } from 'vitest';
import { addedFor, paidHistory, type AccountType, type PaidFlow, type PaymentKind } from '../src';

const TODAY = '2026-12-21';
const account = (id: string, type: AccountType, currency = 'GBP') => ({
  id,
  name: id,
  type,
  currency,
});
const flow = (
  accountId: string,
  kind: PaymentKind,
  date: string,
  amount: number,
  counterpartAccountId: string | null = null,
): PaidFlow => ({ accountId, kind, date, amount, counterpartAccountId });

const ACCOUNTS = [
  account('isa', 'isa_stocks'),
  account('pension', 'pension_workplace'),
  account('old', 'pension_workplace'),
  account('fund', 'general'),
  account('bank', 'current'),
  account('dollars', 'general', 'USD'),
];
const history = (...flows: PaidFlow[]) => paidHistory(ACCOUNTS, flows, TODAY);
const yearsOf = (h: ReturnType<typeof history>, id: string) =>
  h.accounts.find((a) => a.id === id)?.years;

describe('paidHistory', () => {
  it('splits years on 6 April and keeps a year without payments', () => {
    const { total } = history(
      flow('isa', 'contribution', '2025-04-05', 100),
      flow('isa', 'contribution', '2026-04-05', 20),
      flow('isa', 'contribution', '2026-04-06', 3),
    );
    expect(total.map((y) => [y.year, y.own])).toEqual([
      [2026, 3],
      [2025, 20],
      [2024, 100],
    ]);
    expect(history(flow('isa', 'contribution', '2024-05-01', 1)).total).toHaveLength(3);
    expect(history().total).toEqual([]);
  });

  it('keeps your money, what was added for you and money out apart', () => {
    const [year] = history(
      flow('pension', 'contribution', TODAY, 80),
      flow('pension', 'employer_contribution', TODAY, 100),
      flow('pension', 'tax_relief', TODAY, 20),
      flow('isa', 'government_bonus', TODAY, 5),
      flow('isa', 'withdrawal', TODAY, -30),
    ).total;
    expect(year).toMatchObject({ own: 80, employer: 100, relief: 20, bonus: 5, out: 30 });
    expect(year && addedFor(year)).toBe(125);
  });

  it('shows a transfer on each account, and in the total only when it crosses the edge', () => {
    const h = history(
      flow('old', 'transfer_out', TODAY, -500, 'pension'),
      flow('pension', 'transfer_in', TODAY, 500, 'old'),
      flow('isa', 'transfer_in', TODAY, 70),
    );
    expect(yearsOf(h, 'old')?.[0]).toMatchObject({ transferOut: 500, out: 0 });
    expect(yearsOf(h, 'pension')?.[0]).toMatchObject({ transferIn: 500, own: 0 });
    expect(h.total[0]).toMatchObject({ transferIn: 70, transferOut: 0, own: 0, out: 0 });
  });

  it('counts a move from or to a bank account as paid in or taken out', () => {
    const h = history(
      flow('bank', 'transfer_out', TODAY, -40, 'fund'),
      flow('fund', 'transfer_in', TODAY, 40, 'bank'),
      flow('fund', 'transfer_out', TODAY, -15, 'bank'),
      flow('bank', 'transfer_in', TODAY, 15, 'fund'),
    );
    expect(h.total[0]).toMatchObject({ own: 40, out: 15, transferIn: 0, transferOut: 0 });
    expect(yearsOf(h, 'bank')?.[0]).toMatchObject({ transferOut: 40, transferIn: 15, own: 0 });
  });

  it('leaves bank accounts and other currencies out of the total', () => {
    const h = history(
      flow('bank', 'contribution', TODAY, 9),
      flow('dollars', 'contribution', TODAY, 9),
    );
    expect(h.total).toEqual([]);
    expect(yearsOf(h, 'dollars')?.[0]?.own).toBe(9);
  });
});
