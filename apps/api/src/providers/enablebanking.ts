import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import {
  accountName,
  balanceData,
  bankAccountType,
  bankHistory,
  isInterest,
  madeRefs,
  namesOf,
  type BankRow,
} from './bank';
import { categoryOfShop } from './bank-categories';
import { readAnswer, send } from './http';
import { Decimal, minorOf } from './numbers';
import {
  ConnectorError,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ReadContext,
} from './types';

/*
 * Enable Banking (https://enablebanking.com/docs/api/reference) reads some UK banks through open
 * banking. The person registers an app there and links their own accounts to it, then signs in at
 * the bank. One connection is one bank.
 */

const ORIGIN = 'https://api.enablebanking.com';
const NAME = 'Enable Banking';
const COUNTRY = 'GB';
const TOKEN_SECONDS = 3600;
/** The longest that most banks allow. */
const MAX_CONSENT_SECONDS = 180 * 86_400;

/** The key as it was in the file. A one-line field takes out its line ends, so they are put back. */
function readKey(text: string): KeyObject {
  const [, kind = '', body = ''] =
    /-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]+?)-----END/.exec(text) ?? [];
  const lines = body.replace(/\s/g, '').match(/.{1,64}/g) ?? [];
  try {
    return createPrivateKey(
      [`-----BEGIN ${kind}-----`, ...lines, `-----END ${kind}-----`, ''].join('\n'),
    );
  } catch {
    throw new ConnectorError('key_refused', 'The private key cannot be read');
  }
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function signedToken({ credentials, now }: ReadContext): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  const text = [
    part({ typ: 'JWT', alg: 'RS256', kid: credentials.appId }),
    part({
      iss: 'enablebanking.com',
      aud: 'api.enablebanking.com',
      iat: issuedAt,
      exp: issuedAt + TOKEN_SECONDS,
    }),
  ].join('.');
  const signature = sign('sha256', Buffer.from(text), readKey(credentials.privateKey ?? ''));
  return `${text}.${signature.toString('base64url')}`;
}

const Failure = z.object({ error: z.string() });
const ENDED: ReadonlySet<string> = new Set([
  'EXPIRED_SESSION',
  'REVOKED_SESSION',
  'CLOSED_SESSION',
  'SESSION_DOES_NOT_EXIST',
  'WRONG_SESSION_STATUS',
  'ACCOUNT_DOES_NOT_EXIST',
  'ASPSP_ACCOUNT_NOT_ACCESSIBLE',
  'ASPSP_PSU_ACTION_REQUIRED',
]);

async function ask(context: ReadContext, path: string, body?: object): Promise<unknown> {
  const headers = { authorization: `Bearer ${signedToken(context)}` };
  const init =
    body === undefined
      ? { headers }
      : {
          method: 'POST' as const,
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        };
  const { status, body: answer } = await send(context, NAME, `${ORIGIN}${path}`, init);
  if (status === 200) return answer;
  const failure = Failure.safeParse(answer);
  const error = failure.success ? failure.data.error : '';
  if (ENDED.has(error)) throw new ConnectorError('consent_ended', `${NAME}: the consent ended`);
  if (error === 'NO_ACCOUNTS_ADDED') {
    throw new ConnectorError('no_accounts', `${NAME}: no accounts are linked to the app`);
  }
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the key`);
  if (status === 403) throw new ConnectorError('key_lacks_access', `${NAME} refused the app`);
  throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
}

const Banks = z.object({
  aspsps: z.array(z.object({ name: z.string(), maximum_consent_validity: z.number().nullish() })),
});

const Money = z.object({ amount: Decimal, currency: z.string() });

const Session = z.object({
  session_id: z.string(),
  accounts: z.array(
    z.object({
      /** For this sign-in only. Left out when the account cannot be read. */
      uid: z.string().nullish(),
      /** The same after every sign-in. */
      identification_hash: z.string(),
      cash_account_type: z.string(),
      details: z.string().nullish(),
      product: z.string().nullish(),
    }),
  ),
  aspsp: z.object({ name: z.string() }),
  /** What the person agreed to, which can be shorter than what was asked for. */
  access: z.object({ valid_until: z.iso.datetime({ offset: true }) }),
});

/** What a sign-in gives is told once, so it is stored with the credentials. */
const Stored = z.array(
  z.object({ uid: z.string(), hash: z.string(), name: z.string(), savings: z.boolean() }),
);

function storedAccounts({ credentials }: ReadContext): z.infer<typeof Stored> {
  return Stored.parse(JSON.parse(credentials.accounts ?? '[]'));
}

/** What you owe on a card or a loan is not money you have. */
const LEFT_OUT: ReadonlySet<string> = new Set(['CARD', 'LOAN']);

async function finish(
  context: ReadContext,
  { code }: { code: string },
): Promise<Record<string, string>> {
  const session = readAnswer(Session, await ask(context, '/sessions', { code }), 'session');
  const accounts: z.infer<typeof Stored> = session.accounts.flatMap((a) =>
    a.uid == null || LEFT_OUT.has(a.cash_account_type)
      ? []
      : [
          {
            uid: a.uid,
            hash: a.identification_hash,
            name: a.details?.trim() || a.product?.trim() || 'account',
            savings: a.cash_account_type === 'SVGS',
          },
        ],
  );
  const { appId = '', privateKey = '' } = context.credentials;
  const bank = session.aspsp.name;
  return {
    appId,
    privateKey,
    bank,
    accounts: JSON.stringify(accounts),
    validUntil: session.access.valid_until,
  };
}

const Balances = z.object({
  balances: z.array(z.object({ balance_amount: Money, balance_type: z.string() })),
});
/** Booked before available: what is available can have an overdraft in it. */
const BEST_FIRST = ['ITBD', 'CLBD', 'XPCD', 'OPBD', 'PRCD', 'ITAV', 'CLAV', 'OPAV'];
const rankOf = (type: string) => {
  const rank = BEST_FIRST.indexOf(type);
  return rank === -1 ? BEST_FIRST.length : rank;
};

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const bank = context.credentials.bank ?? NAME;
  const read: ProviderAccount[] = [];
  for (const { uid, hash, name, savings } of storedAccounts(context)) {
    const answer = await ask(context, `/accounts/${encodeURIComponent(uid)}/balances`);
    const { balances } = readAnswer(Balances, answer, 'balances');
    const [best] = balances.toSorted((a, b) => rankOf(a.balance_type) - rankOf(b.balance_type));
    if (best === undefined) throw new ConnectorError('unexpected', `${NAME} gave no balance`);
    const { amount, currency } = best.balance_amount;
    const type = bankAccountType(name);
    read.push({
      externalId: hash,
      name: accountName(bank, name),
      institution: 'other',
      type: savings && type === 'current' ? 'savings' : type,
      data: balanceData(minorOf(amount, currency), currency, context.now),
    });
  }
  return read;
}

const Party = z.object({ name: z.string().nullish() }).nullish();
const Transactions = z.object({
  transactions: z.array(
    z.object({
      entry_reference: z.string().nullish(),
      transaction_amount: Money,
      credit_debit_indicator: z.string(),
      status: z.string(),
      booking_date: z.iso.date().nullish(),
      creditor: Party,
      debtor: Party,
      merchant_category_code: z.string().nullish(),
      remittance_information: z.array(z.string()).nullish(),
    }),
  ),
  continuation_key: z.string().nullish(),
});

function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const stored = storedAccounts(context);
  return bankHistory(context, async ({ externalId, currency }, since) => {
    const account = stored.find((a) => a.hash === externalId);
    if (account === undefined) return null;
    const range: Record<string, string> =
      since === null ? { strategy: 'longest' } : { date_from: since.toISOString().slice(0, 10) };
    const found: BankRow[] = [];
    const made = madeRefs();
    let next: string | null | undefined = null;
    do {
      const query: URLSearchParams = new URLSearchParams(
        next == null ? range : { ...range, continuation_key: next },
      );
      const path = `/accounts/${encodeURIComponent(account.uid)}/transactions?${query}`;
      const page = readAnswer(Transactions, await ask(context, path), 'transactions');
      for (const t of page.transactions) {
        const { amount, currency: paidIn } = t.transaction_amount;
        if (t.status !== 'BOOK' || t.booking_date == null || paidIn !== currency) continue;
        const incoming = t.credit_debit_indicator === 'CRDT';
        const size = minorOf(amount, currency);
        const signed = incoming ? size : -size;
        const words = t.remittance_information ?? [];
        const names = namesOf((incoming ? t.debtor : t.creditor)?.name, ...words);
        found.push({
          ref: t.entry_reference
            ? `entry:${t.entry_reference}`
            : made(t.booking_date, signed, names.payee),
          date: t.booking_date,
          amount: signed,
          ...names,
          category: categoryOfShop(t.merchant_category_code),
          interest: isInterest(words),
        });
      }
      next = page.continuation_key;
    } while (next);
    return found;
  });
}

export const enableBanking: Connector = {
  id: 'enablebanking',
  name: 'Barclays, HSBC, NatWest (Enable Banking)',
  usualType: 'current',
  manyAccounts: true,
  untested: true,
  credentials: [
    { key: 'appId', label: 'Application ID', secret: false },
    { key: 'privateKey', label: 'Private key', secret: true },
  ],
  signIn: {
    start: async (context, { state, returnUrl, choice }) => {
      const query = `country=${COUNTRY}&psu_type=personal&service=AIS`;
      const { aspsps } = readAnswer(Banks, await ask(context, `/aspsps?${query}`), 'banks');
      const wanted = choice ?? context.credentials.bank;
      const bank = aspsps.find((b) => b.name === wanted);
      if (bank === undefined) {
        const choices = aspsps.map((b) => b.name).toSorted((a, b) => a.localeCompare(b));
        if (choices.length === 0) throw new ConnectorError('no_accounts', `${NAME} has no banks`);
        return { choices };
      }
      const seconds = Math.min(
        bank.maximum_consent_validity ?? MAX_CONSENT_SECONDS,
        MAX_CONSENT_SECONDS,
      );
      const until = new Date(context.now.getTime() + seconds * 1000).toISOString();
      const answer = await ask(context, '/auth', {
        access: { valid_until: until, balances: true, transactions: true },
        aspsp: { name: bank.name, country: COUNTRY },
        psu_type: 'personal',
        redirect_url: returnUrl,
        state,
      });
      return readAnswer(z.object({ url: z.url({ protocol: /^https$/ }) }), answer, 'sign-in');
    },
    finish,
    endsAt: ({ validUntil = '' }) => new Date(validUntil),
  },
  steps: [
    'Make an account at enablebanking.com and open API applications. Look at enablebanking.com/open-banking-apis for your bank first.',
    'Add a production application, let the browser make its private key, and give it the redirect URL below. The key is saved as a file on your computer.',
    'Choose to activate it by linking accounts, and link each current and savings account that you want here. Only linked accounts can be read.',
    'Copy the application ID, and the whole text of the key file. Then press Continue, choose your bank and sign in there.',
    'One connection reads one bank: make another for each of the others. The bank asks you to sign in again after some months, at most 180 days.',
    'Finance keeps each balance and your payments, for Spending and Bills.',
  ],
  readNow,
  readHistory,
};
