import { londonDay } from '@finance/core';
import { z } from 'zod';
import {
  accountName,
  balanceData,
  bankAccountType,
  bearer,
  getWithToken,
  interest,
  interestHistory,
} from './bank';
import { readAnswer, send } from './http';
import {
  ConnectorError,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ReadContext,
} from './types';

/*
 * Starling's API for its own customers (https://developer.starlingbank.com/docs). A personal access
 * token has only the permissions that were ticked, and Starling says which.
 */

const ORIGIN = 'https://api.starlingbank.com';
const NAME = 'Starling';
/** Starling gives the payments of one year at most. */
const WINDOW_MS = 365 * 86_400_000;
/** A personal token may ask 5 times a second and 1000 times a day. */
const PAUSE_MS = 500;

const get = (context: ReadContext, path: string) =>
  getWithToken(context, NAME, `${ORIGIN}${path}`, bearer(context));

const Identity = z.object({ scopes: z.array(z.string()) });

/** Every permission that only reads ends in ":read". */
async function refusePowerful(context: ReadContext): Promise<void> {
  const url = `${ORIGIN}/api/v2/identity/token`;
  const { status, body } = await send(context, NAME, url, { headers: bearer(context) });
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the token`);
  if (status !== 200)
    throw new ConnectorError('unexpected', `${NAME} did not say what a token may`);
  const { scopes } = readAnswer(Identity, body, 'token');
  if (scopes.some((scope) => !scope.endsWith(':read'))) {
    throw new ConnectorError('key_too_powerful', `The ${NAME} token can do more than read`);
  }
}

const Accounts = z.object({
  accounts: z.array(
    z.object({
      accountUid: z.string(),
      accountType: z.string().nullish(),
      defaultCategory: z.string(),
      currency: z.string(),
      createdAt: z.iso.datetime({ offset: true }),
      name: z.string().nullish(),
    }),
  ),
});

/** A loan is not money you have, so it is left out. */
const listAccounts = async (context: ReadContext) =>
  readAnswer(Accounts, await get(context, '/api/v2/accounts'), 'accounts').accounts.filter(
    (a) => a.accountType !== 'LOAN',
  );

const Money = z.object({ currency: z.string(), minorUnits: z.int() });
/** With what is in Spaces, and less the payments that are still pending. */
const Balance = z.object({ totalEffectiveBalance: Money });

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  await refusePowerful(context);
  const read: ProviderAccount[] = [];
  for (const { accountUid, accountType, currency, name } of await listAccounts(context)) {
    const path = `/api/v2/accounts/${encodeURIComponent(accountUid)}/balance`;
    const balance = readAnswer(Balance, await get(context, path), 'balance');
    read.push({
      externalId: accountUid,
      name: accountName(NAME, name),
      institution: 'starling',
      type: bankAccountType(`${(accountType ?? '').replaceAll('_', ' ')} ${name ?? ''}`),
      data: balanceData(balance.totalEffectiveBalance.minorUnits, currency, context.now),
    });
  }
  return read;
}

const Feed = z.object({
  feedItems: z.array(
    z.object({
      feedItemUid: z.string(),
      amount: Money,
      direction: z.string(),
      source: z.string(),
      status: z.string(),
      transactionTime: z.iso.datetime({ offset: true }),
      settlementTime: z.iso.datetime({ offset: true }).nullish(),
    }),
  ),
});

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const listed = await listAccounts(context);
  return interestHistory(context, async ({ externalId, currency }, since) => {
    const account = listed.find((a) => a.accountUid === externalId);
    if (account === undefined) return null;
    const found: ProviderCashFlow[] = [];
    const end = context.now.getTime();
    for (let from = since?.getTime() ?? Date.parse(account.createdAt); from < end;) {
      const to = Math.min(from + WINDOW_MS, end);
      const query = new URLSearchParams({
        minTransactionTimestamp: new Date(from).toISOString(),
        maxTransactionTimestamp: new Date(to).toISOString(),
      });
      const path = [externalId, 'category', account.defaultCategory].map(encodeURIComponent);
      const answer = await get(
        context,
        `/api/v2/feed/account/${path.join('/')}/transactions-between?${query}`,
      );
      for (const item of readAnswer(Feed, answer, 'payments').feedItems) {
        const { amount, direction, source, status } = item;
        if (source !== 'INTEREST_PAYMENT' || direction !== 'IN' || status !== 'SETTLED') continue;
        if (amount.currency !== currency || amount.minorUnits === 0) continue;
        const date = londonDay(new Date(item.settlementTime ?? item.transactionTime));
        found.push(interest(`feed:${item.feedItemUid}`, date, amount.minorUnits));
      }
      from = to;
      await context.wait(PAUSE_MS);
    }
    return found;
  });
}

export const starling: Connector = {
  id: 'starling',
  name: NAME,
  usualType: 'current',
  manyAccounts: true,
  untested: true,
  credentials: [{ key: 'token', label: 'Access token', secret: true }],
  steps: [
    'Sign in at developer.starlingbank.com and link your Starling account.',
    'Open Personal Access and create a token.',
    'Tick only account:read, balance:read and transaction:read. Finance refuses a token that can do more than read.',
    'Copy the token. Finance keeps each balance, with your Spaces in it, and the interest you were paid. It does not keep what you spend.',
  ],
  readNow,
  readHistory,
};
