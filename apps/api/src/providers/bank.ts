import { londonDay, MAX_ACCOUNT_NAME, type AccountType } from '@finance/core';
import { z } from 'zod';
import { send } from './http';
import {
  ConnectorError,
  type AccountData,
  type HistoryContext,
  type HistoryPart,
  type ProviderCashFlow,
  type ReadContext,
} from './types';

/*
 * What the banks have in common. A bank account has a balance and, for the savings allowance, its
 * interest. Spending is never stored: nothing in the app uses it.
 */

/** Reads one address of a bank's API with the token that the person made there. */
export async function getWithToken(
  context: ReadContext,
  provider: string,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  const { status, body } = await send(context, provider, url, { headers });
  if (status === 401) throw new ConnectorError('key_refused', `${provider} refused the token`);
  if (status === 403) {
    throw new ConnectorError('key_lacks_access', `The ${provider} token lacks a permission`);
  }
  if (status !== 200) throw new ConnectorError('unexpected', `${provider} answered ${status}`);
  return body;
}

export const bearer = (context: ReadContext): Record<string, string> => ({
  authorization: `Bearer ${context.credentials.token ?? ''}`,
});

/** All of a bank balance is cash. */
export function balanceData(total: number, currency: string, now: Date): AccountData {
  return { currency, values: [{ date: londonDay(now), total, cash: total }] };
}

/** "Everyday" becomes "Starling Everyday"; a name that has the bank in it stays. */
export function accountName(bank: string, name: string | null | undefined): string {
  const own = name?.trim() || 'account';
  const full = own.toLowerCase().includes(bank.toLowerCase()) ? own : `${bank} ${own}`;
  return full.slice(0, MAX_ACCOUNT_NAME);
}

/** The first that fits a bank's words for an account. The person can change the type later. */
export function bankAccountType(words: string): AccountType {
  if (/\bisa\b/i.test(words)) return 'isa_cash';
  return /saver|saving|deposit|\bbond\b/i.test(words) ? 'savings' : 'current';
}

/** How banks write it: "INTEREST PAID", "GROSS INTEREST TO 31 MAR", "Credit interest". */
const INTEREST =
  /^((gross|net|credit|savings|monthly|annual|account) )?interest\b(?! (charge|free|rate))/i;
export const isInterest = (words: readonly (string | null | undefined)[]): boolean =>
  words.some((text) => INTEREST.test(text?.trim() ?? ''));

/** Looks this far back again: banks add some payments days late. */
const OVERLAP_MS = 30 * 86_400_000;

const Cursor = z.object({
  /** When each account was last read to its end. */
  readTo: z.record(z.string(), z.number()),
  /** The accounts that a read under way still has to do. */
  left: z.array(z.string()).nullable(),
});

/**
 * One account in each part. `read` gets the time to start from, or null for everything there is,
 * and returns null for an account that cannot be read now.
 */
export async function interestHistory(
  context: HistoryContext,
  read: (
    account: HistoryContext['accounts'][number],
    since: Date | null,
  ) => Promise<ProviderCashFlow[] | null>,
): Promise<HistoryPart> {
  const stored = Cursor.safeParse(context.cursor);
  const { readTo, left } = stored.success ? stored.data : { readTo: {}, left: null };
  const [id, ...rest] = left ?? context.accounts.map((a) => a.externalId);
  const account = context.accounts.find((a) => a.externalId === id);
  const last = id === undefined ? undefined : readTo[id];
  const since = last === undefined ? null : new Date(last - OVERLAP_MS);
  const cashFlows = account === undefined ? null : await read(account, since);
  const done = { left: rest.length === 0 ? null : rest };
  if (account === undefined || cashFlows === null) {
    return { accounts: [], cursor: { readTo, ...done }, more: rest.length > 0 };
  }
  const { externalId, currency } = account;
  return {
    accounts: [{ externalId, data: { currency, cashFlows } }],
    cursor: { readTo: { ...readTo, [externalId]: context.now.getTime() }, ...done },
    more: rest.length > 0,
  };
}

export const interest = (ref: string, date: string, amount: number): ProviderCashFlow => ({
  ref,
  kind: 'interest',
  date,
  amount,
  instrument: null,
  note: null,
});
