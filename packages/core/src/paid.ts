import { accountGroupOf, holdsMoney, type AccountType } from './accounts';
import { ALLOWANCE_CURRENCY, taxYearOf } from './allowances';
import type { PAYMENT_KINDS } from './ledger';

/*
 * What was put into accounts and taken out of them, per tax year. Amounts are minor units.
 * docs/money-in-and-out.md explains what counts as what.
 */

/** The kinds that are paid in, taken out or moved, and not earned. */
type PaidKind = (typeof PAYMENT_KINDS)[number];

export interface PaidYear {
  /** The tax year, by the calendar year it starts in. */
  year: number;
  /** Your own money put in. */
  own: number;
  employer: number;
  relief: number;
  bonus: number;
  /** Money taken out, above zero. */
  out: number;
  /** Moves between providers, both above zero. They are neither paid in nor taken out. */
  transferIn: number;
  transferOut: number;
}

export interface PaidAccount {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
}

export interface PaidFlow {
  accountId: string;
  kind: PaidKind;
  date: string;
  /** Above zero into the account, below zero out of it. */
  amount: number;
  /** The account at the other side of a transfer, when it is one of the accounts here. */
  counterpartAccountId: string | null;
}

/** Newest year first, from the first year with a payment to this one. Empty without payments. */
export interface PaidHistory {
  /** The accounts of `isInPaidTotal` together. */
  total: PaidYear[];
  accounts: (PaidAccount & { years: PaidYear[] })[];
}

const isBank = (type: AccountType) => accountGroupOf(type) === 'cash';

/**
 * Bank and savings accounts are left out of the total: wages and spending are not money put into
 * investments, and a payment from a bank to an ISA would count twice.
 */
export const isInPaidTotal = ({ type, currency }: Pick<PaidAccount, 'type' | 'currency'>) =>
  !isBank(type) && currency === ALLOWANCE_CURRENCY;

/** What was added for you: by an employer, as tax relief and as the Lifetime ISA bonus. */
export const addedFor = (y: PaidYear): number => y.employer + y.relief + y.bonus;

const emptyYear = (year: number): PaidYear => ({
  year,
  own: 0,
  employer: 0,
  relief: 0,
  bonus: 0,
  out: 0,
  transferIn: 0,
  transferOut: 0,
});

function addTo(sum: PaidYear, kind: PaidKind, amount: number): void {
  switch (kind) {
    case 'contribution':
      sum.own += amount;
      break;
    case 'employer_contribution':
      sum.employer += amount;
      break;
    case 'tax_relief':
      sum.relief += amount;
      break;
    case 'government_bonus':
      sum.bonus += amount;
      break;
    case 'withdrawal':
      sum.out -= amount;
      break;
    case 'transfer_in':
      sum.transferIn += amount;
      break;
    case 'transfer_out':
      sum.transferOut -= amount;
      break;
  }
}

function yearsOf(flows: readonly PaidFlow[], thisYear: number): PaidYear[] {
  if (flows.length === 0) return [];
  const first = flows.reduce((min, f) => Math.min(min, taxYearOf(f.date)), thisYear);
  const years = new Map<number, PaidYear>();
  for (let year = thisYear; year >= first; year--) years.set(year, emptyYear(year));
  for (const { date, kind, amount } of flows) {
    const sum = years.get(taxYearOf(date));
    if (sum !== undefined) addTo(sum, kind, amount);
  }
  return [...years.values()];
}

/** A home or a debt takes no payments, so it is not in the answer. */
export function paidHistory(
  all: readonly PaidAccount[],
  flows: readonly PaidFlow[],
  today: string,
): PaidHistory {
  const accounts = all.filter((a) => holdsMoney(a.type));
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const typeOf = (id: string | null) => (id === null ? undefined : byId.get(id)?.type);

  // A transfer between a bank account and an investment account is money put in or taken out.
  const read = flows.map((flow): PaidFlow => {
    const [mine, other] = [typeOf(flow.accountId), typeOf(flow.counterpartAccountId)];
    if (mine === undefined || other === undefined || isBank(mine) || !isBank(other)) return flow;
    if (flow.kind === 'transfer_in') return { ...flow, kind: 'contribution' };
    return flow.kind === 'transfer_out' ? { ...flow, kind: 'withdrawal' } : flow;
  });

  const counted = new Set(accounts.filter(isInPaidTotal).map((a) => a.id));
  const thisYear = taxYearOf(today);
  return {
    total: yearsOf(
      read.filter(
        (f) =>
          counted.has(f.accountId) &&
          // A move between two counted accounts changes nothing in the total.
          !(
            (f.kind === 'transfer_in' || f.kind === 'transfer_out') &&
            f.counterpartAccountId !== null &&
            counted.has(f.counterpartAccountId)
          ),
      ),
      thisYear,
    ),
    accounts: accounts.map(({ id, name, type, currency }) => ({
      id,
      name,
      type,
      currency,
      years: yearsOf(
        read.filter((f) => f.accountId === id),
        thisYear,
      ),
    })),
  };
}
