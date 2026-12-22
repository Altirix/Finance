import { describe, expect, it } from 'vitest';
import {
  addDays,
  BILL_PERIODS,
  billPeriodLabel,
  dueDays,
  findRegular,
  lastPaid,
  nextDue,
  upcomingBills,
  type BankPayment,
  type Bill,
} from '../src/index';

const TODAY = '2026-12-10';
const bill = (more: Partial<Bill> = {}): Bill => ({
  id: 'rent',
  accountId: 'everyday',
  name: 'Rent',
  amount: -40_000,
  every: 'month',
  startsOn: '2026-01-11',
  text: 'Sample Lettings',
  ...more,
});
let made = 0;
const paid = (date: string, amount: number, more: Partial<BankPayment> = {}): BankPayment => ({
  id: `p${(made += 1)}`,
  accountId: 'everyday',
  date,
  amount,
  payee: 'SAMPLE LETTINGS LTD',
  detail: null,
  chosen: null,
  bankCategory: null,
  ...more,
});

describe('the days a bill is due', () => {
  it('counts from its first day, and keeps the 31st', () => {
    expect(dueDays(bill({ startsOn: '2026-01-31' }), '2026-02-01', '2026-04-30')).toEqual([
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
    expect(dueDays(bill({ startsOn: '2026-01-31' }), '2025-12-01', '2026-01-31')).toEqual([
      '2026-01-31',
    ]);
  });

  it.each([
    ['week', '2026-01-08'],
    ['two_weeks', '2026-01-15'],
    ['four_weeks', '2026-01-29'],
    ['month', '2026-02-01'],
    ['quarter', '2026-04-01'],
    ['half_year', '2026-07-01'],
    ['year', '2027-01-01'],
  ] as const)('comes back every %s', (every, second) => {
    expect(nextDue({ startsOn: '2026-01-01', every }, '2026-01-02')).toBe(second);
    expect(billPeriodLabel(every)).toMatch(/^Every /);
  });

  it('is due today, or on a first day that is still to come', () => {
    expect(nextDue(bill({ startsOn: TODAY }), TODAY)).toBe(TODAY);
    expect(nextDue(bill({ startsOn: '2029-01-01' }), TODAY)).toBe('2029-01-01');
    expect(BILL_PERIODS).toHaveLength(7);
  });
});

describe('what is still to come', () => {
  const upcoming = (bills: Bill[], payments: BankPayment[], balanceOn: string | null = TODAY) =>
    upcomingBills(
      bills,
      payments,
      balanceOn === null ? null : { date: balanceOn, amount: 50_000 },
      TODAY,
    ).map((u) => [u.billId, u.date, u.after]);

  it('takes each bill off the balance, as the documentation says', () => {
    const bills = [
      bill(),
      bill({ id: 'energy', amount: -15_000, startsOn: '2026-12-13' }),
      bill({ id: 'wages', amount: 100_000, startsOn: '2026-12-17' }),
    ];
    expect(upcoming(bills, [])).toEqual([
      ['rent', '2026-12-11', 10_000],
      ['energy', '2026-12-13', -5_000],
      ['wages', '2026-12-17', 95_000],
    ]);
    expect(upcoming(bills, [], null)[0]).toEqual(['rent', '2026-12-11', null]);
  });

  it('looks 31 days ahead, today included, and takes money out before it comes in', () => {
    const bills = [
      bill({ id: 'in', amount: 10, startsOn: '2027-01-09' }),
      bill({ id: 'out', startsOn: '2027-01-09' }),
      bill({ id: 'after', startsOn: '2027-01-10' }),
    ];
    expect(upcoming(bills, []).map(([id]) => id)).toEqual(['out', 'in']);
  });

  it('counts what was due after the day of the balance, a month at most', () => {
    const due = (balanceOn: string) =>
      upcoming([bill({ startsOn: '2026-01-05' })], [], balanceOn).map(([, date]) => date);
    expect(due('2026-12-04')).toEqual(['2026-12-05', '2027-01-05']);
    expect(due('2026-12-05')).toEqual(['2027-01-05']);
    expect(due('2026-06-01')).toEqual(['2026-12-05', '2027-01-05']);
  });

  describe('in an account that is read', () => {
    const other = paid('2026-12-09', -100, { payee: 'A shop' });
    const rent = bill({ startsOn: '2026-01-05' });
    const dates = (payments: BankPayment[], bills = [rent]) =>
      upcoming(bills, [other, ...payments]).map(([id, date]) => `${id} ${date}`);

    it('waits for the payment, early or late', () => {
      expect(dates([])).toEqual(['rent 2026-12-05', 'rent 2027-01-05']);
      for (const day of ['2026-11-28', '2026-12-05', '2026-12-10']) {
        expect(dates([paid(day, -41_000)])).toEqual(['rent 2027-01-05']);
      }
      expect(dates([paid('2026-11-27', -40_000)])).toHaveLength(2);
      expect(dates([paid('2026-12-05', 40_000)])).toHaveLength(2);
      expect(dates([paid('2026-12-05', -40_000, { payee: 'Another' })])).toHaveLength(2);
    });

    it('gives up on one that is more than a week late', () => {
      expect(dates([], [bill({ startsOn: '2026-01-02' })])).toEqual(['rent 2027-01-02']);
      expect(dates([], [bill({ startsOn: '2026-01-03' })])).toHaveLength(2);
    });

    it('settles one bill with one payment, the closest in amount', () => {
      const two = [rent, bill({ id: 'garage', amount: -5_000, startsOn: '2026-01-05' })];
      expect(dates([paid('2026-12-05', -5_000), paid('2026-12-05', -40_000)], two)).toEqual([
        'rent 2027-01-05',
        'garage 2027-01-05',
      ]);
    });

    it('is not fooled by a weekly bill of the week before', () => {
      const weekly = [bill({ every: 'week', startsOn: '2026-11-02' })];
      const seen = ['2026-11-23', '2026-11-30'].map((day) => paid(day, -40_000));
      expect(dates(seen, weekly)[0]).toBe('rent 2026-12-07');
      expect(dates([...seen, paid('2026-12-08', -40_000)], weekly)[0]).toBe('rent 2026-12-14');
    });
  });

  it('does not wait for payments that are no longer read', () => {
    const old = paid(addDays(TODAY, -15), -100, { payee: 'A shop' });
    expect(upcoming([bill({ startsOn: '2026-01-05' })], [old])).toHaveLength(1);
  });
});

it('finds the newest payment of a bill in its own account', () => {
  const payments = [
    paid('2026-10-05', -1),
    paid('2026-11-05', -2),
    paid('2026-12-05', -3, { accountId: 'other' }),
    paid('2026-12-06', 4),
  ];
  expect(lastPaid(bill(), payments)?.amount).toBe(-2);
  expect(lastPaid(bill({ text: 'nobody' }), payments)).toBeNull();
});

describe('regular payments', () => {
  const found = (dates: string[], amounts: number[] = [-1_000], bills: Bill[] = []) =>
    findRegular(
      dates.map((date, i) => paid(date, amounts[i % amounts.length] ?? 0)),
      bills,
      TODAY,
    );

  it('are found once a month, on the usual day', () => {
    // The 5th was a weekend in September.
    expect(found(['2026-09-07', '2026-10-05', '2026-11-05', '2026-12-07'])[0]).toEqual({
      accountId: 'everyday',
      name: 'SAMPLE LETTINGS LTD',
      amount: -1_000,
      every: 'month',
      startsOn: '2027-01-05',
      text: 'SAMPLE LETTINGS LTD',
    });
  });

  it.each([
    ['week', ['2026-11-19', '2026-11-26', '2026-12-03', '2026-12-10'], '2026-12-17'],
    ['two_weeks', ['2026-10-29', '2026-11-12', '2026-11-26', '2026-12-10'], '2026-12-24'],
    ['four_weeks', ['2026-09-17', '2026-10-15', '2026-11-12', '2026-12-10'], '2027-01-07'],
    ['quarter', ['2026-06-01', '2026-09-01', '2026-12-01'], '2027-03-01'],
    ['half_year', ['2025-12-01', '2026-06-01', '2026-12-01'], '2027-06-01'],
    ['year', ['2025-12-01', '2026-12-01'], '2027-12-01'],
  ] as const)('are found every %s', (every, dates, startsOn) => {
    expect(found([...dates])).toMatchObject([{ every, startsOn }]);
  });

  it('may change a little in amount, but not when they come weekly', () => {
    const months = ['2026-10-05', '2026-11-05', '2026-12-05'];
    expect(found(months, [-1_000, -1_400, -1_000])).toHaveLength(1);
    expect(found(months, [-1_000, -1_401, -1_000])).toHaveLength(0);
    const weeks = ['2026-11-19', '2026-11-26', '2026-12-03', '2026-12-10'];
    expect(found(weeks, [-1_000, -1_001])).toHaveLength(0);
  });

  it('leaves out what is too new, irregular, over, or a bill already', () => {
    expect(found(['2026-11-05', '2026-12-05'])).toEqual([]);
    expect(found(['2026-09-20', '2026-11-05', '2026-12-05'])).toEqual([]);
    expect(found(['2026-07-05', '2026-08-05', '2026-09-05'])).toEqual([]);
    const months = ['2026-10-05', '2026-11-05', '2026-12-05'];
    expect(found(months, [-1_000], [bill()])).toEqual([]);
    expect(found(months, [-1_000], [bill({ accountId: 'other' })])).toHaveLength(1);
  });

  it('shows the largest first', () => {
    const months = ['2026-10-05', '2026-11-05', '2026-12-05'];
    const all = [-500, 9_000].flatMap((amount) =>
      months.map((date) => paid(date, amount, { payee: `Payee ${amount}` })),
    );
    expect(findRegular(all, [], TODAY).map((b) => b.amount)).toEqual([9_000, -500]);
  });
});
