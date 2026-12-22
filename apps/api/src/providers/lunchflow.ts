import { z } from 'zod';
import {
  accountName,
  balanceData,
  bankAccountType,
  bankHistory,
  getWithToken,
  isInterest,
  madeRefs,
  namesOf,
} from './bank';
import { readAnswer } from './http';
import { Decimal, minorOf } from './numbers';
import type { Connector, HistoryContext, HistoryPart, ProviderAccount, ReadContext } from './types';

/*
 * Lunch Flow (https://www.lunchflow.app/docs/api/personal-api-overview) reads banks that have no
 * API for their customers, through open banking. The person signs in to the banks there. Its API
 * only reads.
 */

const API = 'https://lunchflow.app/api/v1';
const NAME = 'Lunch Flow';

const get = (context: ReadContext, path: string) =>
  getWithToken(context, NAME, `${API}${path}`, { 'x-api-key': context.credentials.token ?? '' });

const Id = z.union([z.string(), z.number()]).transform(String);

const Accounts = z.object({
  accounts: z.array(
    z.object({
      id: Id,
      name: z.string().nullish(),
      institution_name: z.string().nullish(),
      provider: z.string().nullish(),
      status: z.string().nullish(),
    }),
  ),
});

/** Brokers come through SnapTrade, which Finance reads itself: with holdings, not only a balance. */
const listAccounts = async (context: ReadContext) =>
  readAnswer(Accounts, await get(context, '/accounts'), 'accounts').accounts.filter(
    (a) => a.provider?.toLowerCase() !== 'snaptrade',
  );

/** Its documentation names only ACTIVE. A bank's consent ends after some months. */
const isSignedOut = (status: string | null | undefined) =>
  status != null && !/^active$/i.test(status);

const Balance = z.object({ balance: z.object({ amount: Decimal, currency: z.string() }) });

const pathOf = (id: string) => `/accounts/${encodeURIComponent(id)}`;

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const read: ProviderAccount[] = [];
  for (const { id, name, institution_name: bank, status } of await listAccounts(context)) {
    const facts = {
      externalId: id,
      name: accountName(bank?.trim() || 'Bank', name),
      institution: 'other',
      type: bankAccountType(name ?? ''),
    };
    if (isSignedOut(status)) {
      read.push({ ...facts, data: { currency: 'GBP' }, problem: 'sign_in_again' });
      continue;
    }
    const answer = await get(context, `${pathOf(id)}/balance`);
    const { amount, currency } = readAnswer(Balance, answer, 'balance').balance;
    read.push({ ...facts, data: balanceData(minorOf(amount, currency), currency, context.now) });
  }
  return read;
}

const Transactions = z.object({
  transactions: z.array(
    z.object({
      id: z.string().nullish(),
      amount: Decimal,
      currency: z.string(),
      date: z.iso.date(),
      merchant: z.string().nullish(),
      description: z.string().nullish(),
      isPending: z.boolean().nullish(),
    }),
  ),
});

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const listed = await listAccounts(context);
  return bankHistory(context, async ({ externalId, currency }, since) => {
    const account = listed.find((a) => a.id === externalId);
    if (account === undefined || isSignedOut(account.status)) return null;
    const from = since === null ? '' : `?from=${since.toISOString().slice(0, 10)}`;
    const answer = await get(context, `${pathOf(externalId)}/transactions${from}`);
    const made = madeRefs();
    return readAnswer(Transactions, answer, 'transactions').transactions.flatMap((t) => {
      if (t.isPending === true || t.currency !== currency) return [];
      // Its documentation shows money that goes out below zero, and does not say so.
      const amount = minorOf(t.amount, currency);
      const names = namesOf(t.merchant, t.description);
      return {
        ref: t.id ? `transaction:${t.id}` : made(t.date, amount, names.payee),
        date: t.date,
        amount,
        ...names,
        category: null,
        interest: isInterest([t.description, t.merchant]),
      };
    });
  });
}

export const lunchFlow: Connector = {
  id: 'lunchflow',
  name: 'Other banks (Lunch Flow)',
  usualType: 'current',
  manyAccounts: true,
  untested: true,
  credentials: [{ key: 'token', label: 'API key', secret: true }],
  steps: [
    'Look for your bank at lunchflow.app/coverage first. Lunch Flow is a paid service, with a free trial of a week.',
    'Make an account there and connect your current and savings accounts. You sign in to the bank itself, and Lunch Flow then sees your balances and payments. Finance never gets those sign-ins.',
    'Leave credit cards out: Lunch Flow does not say which accounts are cards, so what you owe could show as money you have.',
    'Leave out banks that you connect to Finance directly, or they count twice.',
    'Add an API destination and copy its key, which is shown once. The key can only read. Finance keeps each balance and your payments, for Spending and Bills.',
  ],
  readNow,
  readHistory,
};
