import { describe, expect, it } from 'vitest';
import { remindersOf, summarizeAllowances, type ReminderFacts } from '../src/index';

const TODAY = '2027-03-10';
const isa = {
  id: 'isa',
  name: 'ISA',
  type: 'isa_stocks',
  currency: 'GBP',
  flexible: false,
} as const;
const lifetime = { ...isa, id: 'lisa', name: 'LISA', type: 'isa_lifetime' } as const;
type Accounts = Parameters<typeof summarizeAllowances>[1];
const allowances = (accounts: Accounts, paid = 0) =>
  summarizeAllowances(
    2026,
    accounts,
    accounts.map(({ id }) => ({
      accountId: id,
      kind: 'contribution',
      date: '2026-05-01',
      amount: paid,
      counterpartAccountId: null,
    })),
    new Map(),
  );
const facts = (more: Partial<ReminderFacts> = {}): ReminderFacts => ({
  allowances: allowances([]),
  savers: [],
  connections: [],
  bills: { accounts: [], bills: [] },
  gaps: [],
  ...more,
});
const kinds = (more: Partial<ReminderFacts>, today = TODAY) =>
  remindersOf(facts(more), today).map((r) => r.kind);

it('says nothing when nothing is due', () => {
  expect(remindersOf(facts(), TODAY)).toEqual([]);
});

describe('allowances', () => {
  it('start 30 days before the tax year ends', () => {
    const more = { allowances: allowances([isa], 1_500_000) };
    expect(kinds(more, '2027-03-05')).toEqual([]);
    expect(remindersOf(facts(more), '2027-03-06')).toEqual([
      { kind: 'isa_left', left: 500_000, date: '2027-04-05' },
    ]);
    expect(kinds(more, '2027-04-05')).toEqual(['isa_left']);
  });

  it('are only for the ISAs there are, with something left', () => {
    expect(kinds({ allowances: allowances([isa], 2_000_000) })).toEqual([]);
    expect(remindersOf(facts({ allowances: allowances([lifetime], 100_000) }), TODAY)).toEqual([
      { kind: 'isa_left', left: 1_900_000, date: '2027-04-05' },
      { kind: 'lifetime_isa_left', left: 300_000, date: '2027-04-05' },
    ]);
  });
});

it('names a saver from 30 days before its end, and after it', () => {
  const saver = (id: string, endsOn: string | null) => ({
    id,
    name: id,
    opened: endsOn === null ? null : { endsOn, balance: 0, paidMonth: null },
  });
  const savers = [
    saver('soon', '2027-04-09'),
    saver('later', '2027-04-10'),
    saver('new', null),
    saver('ended', '2027-01-01'),
  ];
  expect(remindersOf(facts({ savers }), TODAY)).toEqual([
    { kind: 'saver_ending', saverId: 'ended', name: 'ended', date: '2027-01-01' },
    { kind: 'saver_ending', saverId: 'soon', name: 'soon', date: '2027-04-09' },
  ]);
});

describe('connections', () => {
  type Facts = ReminderFacts['connections'][number];
  const connection = (more: Partial<Facts>): Facts => ({
    id: 'c',
    name: 'Bank',
    problem: null,
    accessEndsOn: null,
    ...more,
  });
  const of = (more: Partial<Facts>) =>
    remindersOf(facts({ connections: [connection(more)] }), TODAY);

  it('have to be signed in to again from 14 days before', () => {
    expect(of({ accessEndsOn: '2027-03-25' })).toEqual([]);
    expect(of({ accessEndsOn: '2027-03-24' })).toEqual([
      { kind: 'sign_in_ending', connectionId: 'c', name: 'Bank', date: '2027-03-24' },
    ]);
  });

  it('have stopped when only the person can help', () => {
    const stopped = [{ kind: 'connection_stopped', connectionId: 'c', name: 'Bank' }];
    expect(of({ problem: 'consent_ended', accessEndsOn: '2027-03-09' })).toEqual(stopped);
    expect(of({ problem: 'sign_in_again' })).toEqual(stopped);
    for (const problem of ['busy', 'unreachable', 'unexpected'] as const) {
      expect(of({ problem })).toEqual([]);
    }
    // One that did not answer today still has to be signed in to again.
    expect(of({ problem: 'busy', accessEndsOn: '2027-03-12' })).toHaveLength(1);
  });

  it('that stopped come first, then the rest by date', () => {
    const connections = [
      connection({ accessEndsOn: '2027-03-20' }),
      connection({ accessEndsOn: '2027-03-12' }),
      connection({ problem: 'key_refused' }),
    ];
    const found = remindersOf(facts({ connections }), TODAY);
    expect(found.map((r) => ('date' in r ? r.date : r.kind))).toEqual([
      'connection_stopped',
      '2027-03-12',
      '2027-03-20',
    ]);
  });
});

describe('bills', () => {
  type Upcoming = ReminderFacts['bills']['accounts'][number]['upcoming'][number];
  const due = (billId: string, date: string, amount: number, after: number | null): Upcoming => ({
    billId,
    date,
    amount,
    after,
  });
  const of = (...upcoming: Upcoming[]) =>
    remindersOf(
      facts({
        bills: {
          accounts: [{ id: 'a', name: 'Everyday', currency: 'GBP', upcoming }],
          bills: [
            { id: 'rent', name: 'Rent' },
            { id: 'gas', name: 'Gas' },
          ],
        },
      }),
      TODAY,
    );

  it('names the first one that the account cannot pay', () => {
    const enough = due('gas', '2027-03-11', -5_000, 0);
    const short = due('rent', '2027-03-24', -40_000, -40_000);
    expect(of(enough, short, due('gas', '2027-03-24', -5_000, -45_000))).toEqual([
      {
        kind: 'bill_short',
        accountId: 'a',
        account: 'Everyday',
        bill: 'Rent',
        short: 40_000,
        currency: 'GBP',
        date: '2027-03-24',
      },
    ]);
  });

  it('leaves out one that is far off, has no known balance, or brings money in', () => {
    expect(of(due('rent', '2027-03-25', -40_000, -1))).toEqual([]);
    expect(of(due('rent', '2027-03-11', -40_000, null))).toEqual([]);
    expect(of(due('rent', '2027-03-11', 1_000, -500))).toEqual([]);
  });
});

it('ends with the accounts that miss history, as that can wait', () => {
  const gaps = [{ accountId: 'a', account: 'ISA' }];
  const more = { gaps, allowances: allowances([isa], 1_500_000) };
  expect(kinds(more)).toEqual(['isa_left', 'history_missing']);
  expect(remindersOf(facts({ gaps }), TODAY)).toEqual([
    { kind: 'history_missing', accountId: 'a', account: 'ISA' },
  ]);
});
