import { taxYearEnd, type AllowanceSummary } from './allowances';
import type { UpcomingBill } from './bills';
import type { ConnectionProblem } from './connections';
import { addDays } from './dates';
import type { RegularSaver } from './savers';

/*
 * What the person has to do something about soon. Each one goes away by itself once it is done or
 * its day has passed. docs/reminders.md explains the rules.
 */

/** How many days ahead each kind is shown. */
const ALLOWANCE_DAYS = 30;
const SAVER_DAYS = 30;
const SIGN_IN_DAYS = 14;
const BILL_DAYS_AHEAD = 14;

export type Reminder =
  /** A connection reads nothing until the person does something. */
  | { kind: 'connection_stopped'; connectionId: string; name: string }
  /** The sign-in at a bank ends on `date`. */
  | { kind: 'sign_in_ending'; connectionId: string; name: string; date: string }
  /** The account should hold `short` too little for the bill. */
  | {
      kind: 'bill_short';
      accountId: string;
      account: string;
      bill: string;
      short: number;
      currency: string;
      date: string;
    }
  | { kind: 'saver_ending'; saverId: string; name: string; date: string }
  /** Files could fill in what is not on record of the account. */
  | { kind: 'history_missing'; accountId: string; account: string }
  /** What is left is lost after `date`. */
  | { kind: 'isa_left' | 'lifetime_isa_left'; left: number; date: string };

export interface ReminderFacts {
  allowances: Pick<AllowanceSummary, 'year' | 'isa' | 'lifetime'>;
  savers: readonly Pick<RegularSaver, 'id' | 'name' | 'opened'>[];
  connections: readonly {
    id: string;
    name: string;
    problem: ConnectionProblem | null;
    /** The day the sign-in ends; null when the provider does not say. */
    accessEndsOn: string | null;
  }[];
  bills: {
    accounts: readonly {
      id: string;
      name: string;
      currency: string;
      upcoming: readonly UpcomingBill[];
    }[];
    bills: readonly { id: string; name: string }[];
  };
  /** The accounts with missing history that the person wants to hear of. */
  gaps: readonly { accountId: string; account: string }[];
}

/** These can pass without the person: the next read may well work. */
const PASSING: ReadonlySet<ConnectionProblem> = new Set(['busy', 'unreachable', 'unexpected']);

/** What to remind of today: first what has stopped, then by date, then what can wait. */
export function remindersOf(facts: ReminderFacts, today: string): Reminder[] {
  const dated = [
    ...signInsEnding(facts.connections, today),
    ...billsShort(facts.bills, today),
    ...saversEnding(facts.savers, today),
    ...allowancesLeft(facts.allowances, today),
  ].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));
  const stopped = facts.connections
    .filter(isStopped)
    .map(({ id, name }): Reminder => ({ kind: 'connection_stopped', connectionId: id, name }));
  const missing = facts.gaps.map((gap): Reminder => ({ kind: 'history_missing', ...gap }));
  return [...stopped, ...dated, ...missing];
}

const isStopped = ({ problem }: ReminderFacts['connections'][number]) =>
  problem !== null && !PASSING.has(problem);

function signInsEnding(connections: ReminderFacts['connections'], today: string) {
  return connections.flatMap((connection) => {
    const { id, name, accessEndsOn: date } = connection;
    if (date === null || date > addDays(today, SIGN_IN_DAYS) || isStopped(connection)) return [];
    return [{ kind: 'sign_in_ending' as const, connectionId: id, name, date }];
  });
}

/** One for each account: the first bill that it should not be able to pay. */
function billsShort({ accounts, bills }: ReminderFacts['bills'], today: string) {
  return accounts.flatMap(({ id, name, currency, upcoming }) => {
    const first = upcoming.find((u) => u.amount < 0 && u.after !== null && u.after < 0);
    if (first?.after == null || first.date > addDays(today, BILL_DAYS_AHEAD)) return [];
    const { billId, date, after } = first;
    const bill = bills.find((b) => b.id === billId)?.name ?? '';
    const short = -after;
    return [
      { kind: 'bill_short' as const, accountId: id, account: name, bill, short, currency, date },
    ];
  });
}

/** One that has ended stays until the person removes it or enters the new one. */
const saversEnding = (savers: ReminderFacts['savers'], today: string) =>
  savers.flatMap(({ id, name, opened }) =>
    opened === null || opened.endsOn > addDays(today, SAVER_DAYS)
      ? []
      : [{ kind: 'saver_ending' as const, saverId: id, name, date: opened.endsOn }],
  );

/** Only for the kinds of ISA that the person has. */
function allowancesLeft({ year, isa, lifetime }: ReminderFacts['allowances'], today: string) {
  const date = taxYearEnd(year);
  if (date > addDays(today, ALLOWANCE_DAYS)) return [];
  const of = (kind: 'isa_left' | 'lifetime_isa_left', left: number) =>
    left === 0 ? [] : [{ kind, left, date }];
  return [
    ...(isa.accounts.length === 0 ? [] : of('isa_left', isa.left)),
    ...of('lifetime_isa_left', lifetime?.left ?? 0),
  ];
}
