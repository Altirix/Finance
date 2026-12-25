import { londonDay } from '@finance/core';
import { z } from 'zod';
import { balanceData, bankHistory, getWithToken, isInterest, namesOf, type BankRow } from './bank';
import { categoryOfWord } from './bank-categories';
import { readAnswer, send } from './http';
import {
  ConnectorError,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ReadContext,
} from './types';

/*
 * Monzo's API for its own customers (https://docs.monzo.com). The person registers an app of their
 * own there and signs in to it. Access cannot be limited to reading, so this file only ever sends
 * GET, besides the sign-in.
 */

const ORIGIN = 'https://api.monzo.com';
const NAME = 'Monzo';
/** Renews a token that would run out during a read. */
const MARGIN_MS = 5 * 60_000;

const Token = z.object({
  access_token: z.string(),
  /** Only an app that was registered as confidential gets one. */
  refresh_token: z.string().nullish(),
  expires_in: z.number(),
});

/** Asks for a token. `refused` is what it means when Monzo says no. */
async function askToken(
  context: ReadContext,
  grant: Record<string, string>,
  refused: 'key_refused' | 'consent_ended',
): Promise<Record<string, string>> {
  const { clientId = '', clientSecret = '' } = context.credentials;
  const app = { client_id: clientId, client_secret: clientSecret };
  // Not stopped with the read: Monzo ends the old token at once, so the answer must not get lost.
  const net = { fetch: context.fetch, signal: new AbortController().signal };
  const { status, body } = await send(net, NAME, `${ORIGIN}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...app, ...grant }).toString(),
  });
  if (status !== 200) throw new ConnectorError(refused, `${NAME} gave no token: ${status}`);
  const token = readAnswer(Token, body, 'token');
  if (!token.refresh_token) {
    throw new ConnectorError('key_lacks_access', `The ${NAME} app is not confidential`);
  }
  return {
    clientId,
    clientSecret,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: String(context.now.getTime() + token.expires_in * 1000),
  };
}

/** A token that works now. Renewing one ends the old one, so the new one is stored first. */
async function accessToken(context: ReadContext): Promise<string> {
  const { accessToken = '', refreshToken = '', expiresAt } = context.credentials;
  if (Number(expiresAt) - MARGIN_MS > context.now.getTime()) return accessToken;
  const grant = { grant_type: 'refresh_token', refresh_token: refreshToken };
  const renewed = await askToken(context, grant, 'consent_ended');
  await context.keep(renewed);
  return renewed.accessToken ?? '';
}

async function get(context: ReadContext, token: string, path: string): Promise<unknown> {
  try {
    const headers = { authorization: `Bearer ${token}` };
    return await getWithToken(context, NAME, `${ORIGIN}${path}`, headers);
  } catch (err) {
    if (!(err instanceof ConnectorError)) throw err;
    if (err.problem === 'key_refused') throw new ConnectorError('consent_ended', err.message);
    // Until the person says yes in the Monzo app, and after some months, a token reads nothing.
    if (err.problem === 'key_lacks_access') throw new ConnectorError('not_approved', err.message);
    throw err;
  }
}

/** The accounts with money in them. Loans and Flex are other types. */
const TYPES = [
  { type: 'uk_retail', name: NAME },
  { type: 'uk_retail_joint', name: `${NAME} joint` },
] as const;

const Accounts = z.object({
  accounts: z.array(
    z.object({
      id: z.string(),
      closed: z.boolean().nullish(),
      created: z.iso.datetime({ offset: true }),
    }),
  ),
});
/** In minor units. `total_balance` has the pots in it. */
const Balance = z.object({ total_balance: z.int(), currency: z.string() });

async function listAccounts(context: ReadContext, token: string) {
  const open = [];
  for (const { type, name } of TYPES) {
    const listed = await get(context, token, `/accounts?account_type=${type}`);
    for (const { closed, ...account } of readAnswer(Accounts, listed, 'accounts').accounts) {
      if (closed !== true) open.push({ ...account, name });
    }
  }
  return open;
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const token = await accessToken(context);
  const read: ProviderAccount[] = [];
  for (const { id, name } of await listAccounts(context, token)) {
    const answer = await get(context, token, `/balance?${new URLSearchParams({ account_id: id })}`);
    const { total_balance: total, currency } = readAnswer(Balance, answer, 'balance');
    const data = balanceData(total, currency, context.now);
    read.push({ externalId: id, name, institution: 'monzo', type: 'current', data });
  }
  return read;
}

const Transactions = z.object({
  transactions: z.array(
    z.object({
      id: z.string(),
      /** In minor units, below zero for money that goes out. */
      amount: z.int(),
      currency: z.string(),
      created: z.iso.datetime({ offset: true }),
      /** Empty until the payment is final. */
      settled: z.string().nullish(),
      description: z.string().nullish(),
      category: z.string().nullish(),
      scheme: z.string().nullish(),
      decline_reason: z.string().nullish(),
      merchant: z.object({ name: z.string().nullish() }).nullish(),
      counterparty: z.object({ name: z.string().nullish() }).nullish(),
    }),
  ),
});
type Transaction = z.infer<typeof Transactions>['transactions'][number];

const DAY_MS = 86_400_000;
/** Monzo refuses to give more than about a year at once. */
const WINDOW_MS = 360 * DAY_MS;
/** The most that it gives once five minutes have passed since the sign-in. */
const LATER_MS = 89 * DAY_MS;
const PAGE = 100;

async function readTransactions(
  context: ReadContext,
  token: string,
  id: string,
  start: number,
): Promise<Transaction[]> {
  const found: Transaction[] = [];
  const end = context.now.getTime();
  for (let from = start; from < end; from += WINDOW_MS) {
    const before = new Date(Math.min(from + WINDOW_MS, end)).toISOString();
    let since: string | undefined = new Date(from).toISOString();
    while (since !== undefined) {
      const query = new URLSearchParams({
        account_id: id,
        'expand[]': 'merchant',
        limit: String(PAGE),
        since,
        before,
      });
      const answer = await get(context, token, `/transactions?${query}`);
      const { transactions } = readAnswer(Transactions, answer, 'transactions');
      found.push(...transactions);
      since = transactions.length < PAGE ? undefined : transactions.at(-1)?.id;
    }
  }
  return found;
}

function toRow(t: Transaction): BankRow {
  return {
    ref: `transaction:${t.id}`,
    date: londonDay(new Date(t.created)),
    amount: t.amount,
    ...namesOf(t.merchant?.name, t.counterparty?.name, t.description),
    category: categoryOfWord(t.category, t.amount),
    interest: isInterest([t.description]),
  };
}

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const token = await accessToken(context);
  const listed = await listAccounts(context, token);
  return bankHistory(context, async ({ externalId, currency }, since) => {
    const account = listed.find((a) => a.id === externalId);
    if (account === undefined) return null;
    const read = (start: number) => readTransactions(context, token, externalId, start);
    const recent = context.now.getTime() - LATER_MS;
    const start = since?.getTime() ?? Date.parse(account.created);
    const transactions = await read(start).catch((err: unknown) => {
      // Too long after the sign-in for all of it: the last months are better than nothing.
      const late = err instanceof ConnectorError && err.problem === 'not_approved';
      if (!late || start >= recent) throw err;
      return read(recent);
    });
    // A move into a pot stays in the account: its balance has the pots in it.
    return transactions
      .filter((t) => !t.decline_reason && t.settled && t.scheme !== 'uk_retail_pot')
      .filter((t) => t.currency === currency)
      .map(toRow);
  });
}

export const monzo: Connector = {
  id: 'monzo',
  name: NAME,
  usualType: 'current',
  manyAccounts: true,
  untested: true,
  credentials: [
    { key: 'clientId', label: 'Client ID', secret: false },
    { key: 'clientSecret', label: 'Client secret', secret: true },
  ],
  signIn: {
    start: (context, { state, returnUrl }) => {
      const query = new URLSearchParams({
        client_id: context.credentials.clientId ?? '',
        redirect_uri: returnUrl,
        response_type: 'code',
        state,
      });
      return Promise.resolve({ url: `https://auth.monzo.com/?${query}` });
    },
    finish: (context, { code, returnUrl }) => {
      const grant = {
        grant_type: 'authorization_code',
        redirect_uri: returnUrl,
        code,
      };
      return askToken(context, grant, 'key_refused');
    },
  },
  steps: [
    'Sign in at developers.monzo.com with your Monzo email, open Clients and make a new OAuth client.',
    'Copy the redirect URL below into it, and choose Confidential.',
    'Copy the client ID and the client secret, then press Continue and sign in at Monzo.',
    'Allow the access in the Monzo app when it asks. Monzo cannot limit an app to reading, but Finance only reads.',
    'Finance keeps your balance, with your pots in it, and your payments, for Spending and Bills. Allow the access within five minutes: Monzo gives only the last 90 days after that.',
  ],
  readNow,
  readHistory,
};
