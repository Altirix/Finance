import { z } from 'zod';
import {
  accountName,
  balanceData,
  bankAccountType,
  getWithToken,
  interest,
  interestHistory,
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

/** How banks write it: "INTEREST PAID", "GROSS INTEREST TO 31 MAR", "Credit interest". */
const INTEREST =
  /^((gross|net|credit|savings|monthly|annual|account) )?interest\b(?! (charge|free|rate))/i;

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const listed = await listAccounts(context);
  return interestHistory(context, async ({ externalId, currency }, since) => {
    const account = listed.find((a) => a.id === externalId);
    if (account === undefined || isSignedOut(account.status)) return null;
    const from = since === null ? '' : `?from=${since.toISOString().slice(0, 10)}`;
    const answer = await get(context, `${pathOf(externalId)}/transactions${from}`);
    return readAnswer(Transactions, answer, 'transactions').transactions.flatMap((t) => {
      const named = [t.description, t.merchant].some((text) => INTEREST.test(text?.trim() ?? ''));
      const amount = minorOf(t.amount, t.currency);
      if (!named || !t.id || t.isPending === true || t.currency !== currency) return [];
      // Below zero it is interest you were charged.
      return amount <= 0 ? [] : [interest(`transaction:${t.id}`, t.date, amount)];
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
    'Add an API destination and copy its key, which is shown once. The key can only read. Finance keeps each balance, and payments that your bank calls interest. It does not keep what you spend.',
  ],
  readNow,
  readHistory,
};
