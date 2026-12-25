import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { enableBanking } from '../src/providers/enablebanking';
import { monzo } from '../src/providers/monzo';
import type { HistoryContext } from '../src/providers/types';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

type Routes = Parameters<typeof fakeInternet>[0];
const TODAY = '2026-12-21';
const NOW = Date.parse('2026-12-21T12:00:00Z');
const returnUrl = 'https://finance.example.org/more/connections/signed-in';
const status = (code: number, body: object = {}) => Response.json(body, { status: code });

/** A context whose renewed credentials are kept in `kept`. */
function withKeep(fetch: typeof globalThis.fetch, credentials: Record<string, string>) {
  const kept: Readonly<Record<string, string>>[] = [];
  const keep: HistoryContext['keep'] = (renewed) => {
    kept.push(renewed);
    return Promise.resolve();
  };
  return { kept, context: contextWith(fetch, { credentials, keep }) };
}

describe('Monzo', () => {
  const app = { clientId: 'made-up-client', clientSecret: 'made-up-secret' };
  const signedIn = {
    ...app,
    accessToken: 'old-token',
    refreshToken: 'old-refresh',
    expiresAt: String(NOW + 3_600_000),
  };
  const token = { access_token: 'new-token', refresh_token: 'new-refresh', expires_in: 21_600 };
  const routes = (more: Routes = {}): Routes => ({
    'api.monzo.com/oauth2/token': () => token,
    'api.monzo.com/accounts': ({ query }: Asked) => ({
      accounts:
        query.get('account_type') === 'uk_retail'
          ? [
              { id: 'acc_1', created: '2025-09-01T09:00:00Z' },
              { id: 'acc_old', closed: true, created: '2020-01-01T09:00:00Z' },
            ]
          : [{ id: 'acc_2', closed: false, created: '2026-12-01T09:00:00Z' }],
    }),
    'api.monzo.com/balance': ({ query }: Asked) => ({
      balance: 1,
      total_balance: query.get('account_id') === 'acc_1' ? 12_345 : -50,
      currency: 'GBP',
    }),
    ...more,
  });

  it('sends the person to Monzo, and turns the code into tokens', async () => {
    const { fetch, asked } = fakeInternet(routes());
    const context = contextWith(fetch, { credentials: app });
    const step = await monzo.signIn?.start(context, { state: 'st', returnUrl, choice: null });
    const url = new URL((step as { url: string }).url);
    expect(url.origin).toBe('https://auth.monzo.com');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'made-up-client',
      redirect_uri: returnUrl,
      response_type: 'code',
      state: 'st',
    });

    expect(await monzo.signIn?.finish(context, { code: 'made-up-code', returnUrl })).toEqual({
      ...app,
      accessToken: 'new-token',
      refreshToken: 'new-refresh',
      expiresAt: String(NOW + 21_600_000),
    });
    expect(Object.fromEntries(asked[0]?.body ?? [])).toMatchObject({
      grant_type: 'authorization_code',
      code: 'made-up-code',
      redirect_uri: returnUrl,
    });
  });

  it('refuses an app that gets no refresh token, and a wrong secret', async () => {
    const finish = (reply: () => unknown) =>
      monzo.signIn?.finish(
        contextWith(fakeInternet({ 'api.monzo.com/oauth2/token': reply }).fetch, {
          credentials: app,
        }),
        { code: 'c', returnUrl },
      );
    await expect(finish(() => ({ ...token, refresh_token: undefined }))).rejects.toMatchObject({
      problem: 'key_lacks_access',
    });
    await expect(finish(() => status(401))).rejects.toMatchObject({ problem: 'key_refused' });
  });

  it('reads what is in each open account, pots included', async () => {
    const { fetch, asked } = fakeInternet(routes());
    const { context, kept } = withKeep(fetch, signedIn);
    expect(await monzo.readNow(context)).toEqual([
      {
        externalId: 'acc_1',
        name: 'Monzo',
        institution: 'monzo',
        type: 'current',
        data: { currency: 'GBP', values: [{ date: TODAY, total: 12_345, cash: 12_345 }] },
      },
      {
        externalId: 'acc_2',
        name: 'Monzo joint',
        institution: 'monzo',
        type: 'current',
        data: { currency: 'GBP', values: [{ date: TODAY, total: -50, cash: -50 }] },
      },
    ]);
    expect(kept).toEqual([]);
    expect(asked.every((a) => a.method === 'GET')).toBe(true);
    expect(asked[0]?.headers.get('authorization')).toBe('Bearer old-token');
  });

  it('renews a token that runs out, and keeps the new one before it reads', async () => {
    const { fetch, asked } = fakeInternet(routes());
    const { context, kept } = withKeep(fetch, { ...signedIn, expiresAt: String(NOW + 60_000) });
    await monzo.readNow(context);
    expect(kept).toMatchObject([{ accessToken: 'new-token', refreshToken: 'new-refresh' }]);
    expect(asked[0]?.body.get('refresh_token')).toBe('old-refresh');
    expect(asked[1]?.headers.get('authorization')).toBe('Bearer new-token');
  });

  it('keeps a renewed token when the read is stopped meanwhile', async () => {
    const { fetch } = fakeInternet(routes());
    const stoppable: typeof fetch = (url, init) =>
      init?.signal?.aborted === true ? Promise.reject(new Error('stopped')) : fetch(url, init);
    const { context, kept } = withKeep(stoppable, { ...signedIn, expiresAt: '0' });
    const stopped = monzo.readNow({ ...context, signal: AbortSignal.abort() });
    await expect(stopped).rejects.toMatchObject({ problem: 'unreachable' });
    expect(kept).toMatchObject([{ refreshToken: 'new-refresh' }]);
  });

  it.each([
    ['api.monzo.com/accounts', 403, 'not_approved'],
    ['api.monzo.com/accounts', 401, 'consent_ended'],
    ['api.monzo.com/accounts', 404, 'unexpected'],
    ['api.monzo.com/oauth2/token', 400, 'consent_ended'],
  ])('says what to do when %s answers %i', async (path, code, problem) => {
    const { fetch } = fakeInternet(routes({ [path]: () => status(code) }));
    const expiresAt = path.endsWith('token') ? '0' : signedIn.expiresAt;
    const { context } = withKeep(fetch, { ...signedIn, expiresAt });
    await expect(monzo.readNow(context)).rejects.toMatchObject({ problem });
  });

  describe('payments', () => {
    const TRANSACTIONS = 'api.monzo.com/transactions';
    const payment = (id: string, more: object = {}) => ({
      id,
      amount: -450,
      currency: 'GBP',
      created: '2026-12-01T23:30:00Z',
      settled: '2026-12-02T08:00:00Z',
      description: 'CORNER CAFE LONDON',
      category: 'eating_out',
      merchant: { name: 'Corner Cafe' },
      ...more,
    });
    const read = async (answer: (asked: Asked) => unknown, ids = ['acc_1']) => {
      const { fetch, asked } = fakeInternet(routes({ [TRANSACTIONS]: answer }));
      const { context } = withKeep(fetch, signedIn);
      const accounts = ids.map((externalId) => ({ externalId, currency: 'GBP' }));
      const { bankPayments, cashFlows } = await readAllHistory(monzo, { ...context, accounts });
      const asks = asked.filter((a) => a.path === TRANSACTIONS).map((a) => a.query);
      return { bankPayments, cashFlows, asks };
    };

    it('are read a year at a time and a page at a time', async () => {
      const full = Array.from({ length: 100 }, (_, i) => payment(`t${i}`));
      const { bankPayments, cashFlows, asks } = await read(({ query }) => ({
        transactions:
          query.get('since') === '2025-09-01T09:00:00.000Z'
            ? full
            : query.get('since') === 't99'
              ? []
              : [
                  payment('interest', {
                    amount: 12,
                    description: 'Interest',
                    merchant: null,
                    category: 'general',
                  }),
                  payment('person', {
                    description: 'dinner',
                    merchant: null,
                    counterparty: { name: 'A Friend' },
                  }),
                  payment('declined', { decline_reason: 'INSUFFICIENT_FUNDS' }),
                  payment('pending', { settled: '' }),
                  payment('pot', { scheme: 'uk_retail_pot' }),
                  payment('euros', { currency: 'EUR' }),
                ],
      }));
      expect(asks.map((q) => q.get('since'))).toEqual([
        '2025-09-01T09:00:00.000Z',
        't99',
        '2026-08-27T09:00:00.000Z',
      ]);
      expect(asks[0]?.get('before')).toBe('2026-08-27T09:00:00.000Z');
      expect(bankPayments).toHaveLength(102);
      expect(bankPayments[0]).toEqual({
        ref: 'transaction:t0',
        date: '2026-12-01',
        amount: -450,
        payee: 'Corner Cafe',
        detail: 'CORNER CAFE LONDON',
        category: 'eating_out',
      });
      expect(bankPayments[101]).toMatchObject({ payee: 'A Friend', detail: 'dinner' });
      expect(cashFlows).toMatchObject([{ ref: 'transaction:interest', amount: 12 }]);
    });

    it('go back three months once Monzo gives no more', async () => {
      const { bankPayments, asks } = await read(
        ({ query }) =>
          query.get('since')?.startsWith('2025') ? status(403) : { transactions: [payment('t1')] },
        ['acc_1', 'gone'],
      );
      expect(bankPayments).toHaveLength(1);
      expect(asks[1]?.get('since')).toBe('2026-09-23T12:00:00.000Z');
      // A new account has nothing older to leave out.
      await expect(read(() => status(403), ['acc_2'])).rejects.toMatchObject({
        problem: 'not_approved',
      });
      await expect(read(() => status(400))).rejects.toMatchObject({ problem: 'unexpected' });
    });
  });
});

describe('Enable Banking', () => {
  const HOST = 'api.enablebanking.com';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // As a one-line field gives it.
  const pasted = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '');
  const app = { appId: 'made-up-app', privateKey: pasted };
  const accounts = [
    { uid: 'u1', hash: 'h1', name: 'Everyday', savings: false },
    { uid: 'u2', hash: 'h2', name: 'Reserve', savings: true },
  ];
  const signedIn = { ...app, bank: 'Made-up Bank', accounts: JSON.stringify(accounts) };
  const money = (amount: string, currency = 'GBP') => ({ amount, currency });
  const banks = {
    aspsps: [
      { name: 'Other Bank' },
      { name: 'Made-up Bank', maximum_consent_validity: 90 * 86_400 },
    ],
  };

  it('asks which bank, then sends the person there', async () => {
    const bodies: unknown[] = [];
    const { fetch, asked } = fakeInternet({
      [`${HOST}/aspsps`]: () => banks,
      [`${HOST}/auth`]: () => ({ url: 'https://auth.example.org/start' }),
    });
    const spy: typeof fetch = (input, init) => {
      if (typeof init?.body === 'string') bodies.push(JSON.parse(init.body));
      return fetch(input, init);
    };
    const start = (choice: string | null, credentials: Record<string, string> = app) =>
      enableBanking.signIn?.start(contextWith(spy, { credentials }), {
        state: 'st',
        returnUrl,
        choice,
      });
    expect(await start(null)).toEqual({ choices: ['Made-up Bank', 'Other Bank'] });
    expect(asked[0]?.query.get('country')).toBe('GB');
    expect(await start('Made-up Bank')).toEqual({ url: 'https://auth.example.org/start' });
    expect(bodies[0]).toEqual({
      access: { valid_until: '2027-03-21T12:00:00.000Z', balances: true, transactions: true },
      aspsp: { name: 'Made-up Bank', country: 'GB' },
      psu_type: 'personal',
      redirect_url: returnUrl,
      state: 'st',
    });
    // Signing in again goes to the same bank.
    expect(await start(null, signedIn)).toHaveProperty('url');

    const [head, body, signature] = (asked[0]?.headers.get('authorization') ?? '')
      .replace('Bearer ', '')
      .split('.');
    const read = (text = '') => JSON.parse(Buffer.from(text, 'base64url').toString()) as unknown;
    expect(read(head)).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'made-up-app' });
    expect(read(body)).toMatchObject({ iss: 'enablebanking.com', aud: 'api.enablebanking.com' });
    const signed = Buffer.from(`${head}.${body}`);
    const proof = Buffer.from(signature ?? '', 'base64url');
    expect(verify('sha256', signed, publicKey, proof)).toBe(true);
  });

  it('keeps the accounts of a sign-in, without cards, loans and closed ones', async () => {
    const account = (uid: string | null, type: string, more: object = {}) => ({
      uid,
      identification_hash: `hash-${uid}`,
      cash_account_type: type,
      name: 'A PERSON',
      ...more,
    });
    const { fetch } = fakeInternet({
      [`${HOST}/sessions`]: () => ({
        session_id: 's',
        access: { valid_until: '2027-03-21T12:00:00+00:00' },
        aspsp: { name: 'Made-up Bank' },
        accounts: [
          account('a', 'CACC', { details: 'Everyday' }),
          account('b', 'SVGS', { product: 'Reserve' }),
          account('c', 'CARD'),
          account('d', 'LOAN'),
          account(null, 'CACC'),
          account('e', 'CACC'),
        ],
      }),
    });
    const context = contextWith(fetch, { credentials: app });
    const stored = await enableBanking.signIn?.finish(context, { code: 'c', returnUrl });
    expect(stored).toMatchObject({ ...app, bank: 'Made-up Bank' });
    expect(enableBanking.signIn?.endsAt?.(stored ?? {})).toEqual(new Date('2027-03-21T12:00:00Z'));
    expect(JSON.parse(stored?.accounts ?? '')).toEqual([
      { uid: 'a', hash: 'hash-a', name: 'Everyday', savings: false },
      { uid: 'b', hash: 'hash-b', name: 'Reserve', savings: true },
      // The holder's own name is not stored.
      { uid: 'e', hash: 'hash-e', name: 'account', savings: false },
    ]);
  });

  it('reads the booked balance, which has no overdraft in it', async () => {
    const { fetch } = fakeInternet({
      [`${HOST}/accounts/u1/balances`]: () => ({
        balances: [
          { balance_type: 'ITAV', balance_amount: money('600.00') },
          { balance_type: 'ITBD', balance_amount: money('100.25') },
        ],
      }),
      [`${HOST}/accounts/u2/balances`]: () => ({
        balances: [{ balance_type: 'NEW', balance_amount: money('5') }],
      }),
    });
    expect(
      await enableBanking.readNow(contextWith(fetch, { credentials: signedIn })),
    ).toMatchObject([
      {
        externalId: 'h1',
        name: 'Made-up Bank Everyday',
        institution: 'other',
        type: 'current',
        data: { currency: 'GBP', values: [{ date: TODAY, total: 10_025, cash: 10_025 }] },
      },
      { externalId: 'h2', type: 'savings' },
    ]);
  });

  it.each([
    [401, { error: 'EXPIRED_SESSION' }, 'consent_ended'],
    [403, { error: 'NO_ACCOUNTS_ADDED' }, 'no_accounts'],
    [401, { error: 'UNAUTHORIZED_ACCESS' }, 'key_refused'],
    [403, {}, 'key_lacks_access'],
    [400, { error: 'ASPSP_ERROR' }, 'unexpected'],
    [200, { balances: [] }, 'unexpected'],
  ])('says what is wrong after %i %j', async (code, body, problem) => {
    const { fetch } = fakeInternet({ [`${HOST}/accounts/u1/balances`]: () => status(code, body) });
    await expect(
      enableBanking.readNow(contextWith(fetch, { credentials: signedIn })),
    ).rejects.toMatchObject({ problem });
  });

  it('refuses text that is no private key', async () => {
    const context = contextWith(fakeInternet({}).fetch, {
      credentials: { ...signedIn, privateKey: 'made up' },
    });
    await expect(enableBanking.readNow(context)).rejects.toMatchObject({ problem: 'key_refused' });
  });

  it('reads payments and interest from every page', async () => {
    const item = (ref: string | null, more: object = {}) => ({
      entry_reference: ref,
      transaction_amount: money('1.50'),
      credit_debit_indicator: 'CRDT',
      status: 'BOOK',
      booking_date: '2026-12-01',
      remittance_information: ['GROSS INTEREST'],
      ...more,
    });
    const { fetch, asked } = fakeInternet({
      [`${HOST}/accounts/u1/transactions`]: ({ query }: Asked) =>
        query.has('continuation_key')
          ? { transactions: [item('t2')], continuation_key: null }
          : {
              transactions: [
                item('t1'),
                item('out', { credit_debit_indicator: 'DBIT' }),
                item('pending', { status: 'PDNG' }),
                item('euros', { transaction_amount: money('1', 'EUR') }),
                item('shop', {
                  credit_debit_indicator: 'DBIT',
                  remittance_information: ['CARD 1'],
                  creditor: { name: 'A Shop' },
                  merchant_category_code: '5411',
                }),
                item('silent', { remittance_information: null }),
                item('undated', { booking_date: null }),
                item('zero', { transaction_amount: money('0') }),
                item(null),
              ],
              continuation_key: 'next',
            },
    });
    const context = contextWith(fetch, {
      credentials: signedIn,
      accounts: ['h1', 'gone'].map((externalId) => ({ externalId, currency: 'GBP' })),
    });
    const { cashFlows, bankPayments, cursor } = await readAllHistory(enableBanking, context);
    expect(cashFlows).toMatchObject([
      { ref: 'entry:t1', kind: 'interest', date: '2026-12-01', amount: 150 },
      { ref: 'made:2026-12-01:150:GROSS INTEREST:1' },
      { ref: 'entry:t2' },
    ]);
    expect(bankPayments.map((p) => [p.ref, p.payee, p.amount])).toEqual([
      ['entry:t1', 'GROSS INTEREST', 150],
      ['entry:out', 'GROSS INTEREST', -150],
      ['entry:shop', 'A Shop', -150],
      ['entry:silent', 'No name', 150],
      ['made:2026-12-01:150:GROSS INTEREST:1', 'GROSS INTEREST', 150],
      ['entry:t2', 'GROSS INTEREST', 150],
    ]);
    expect(bankPayments[2]).toMatchObject({ detail: 'CARD 1', category: 'groceries' });
    expect(asked[0]?.query.get('strategy')).toBe('longest');
    await readAllHistory(enableBanking, { ...context, cursor });
    expect(asked[2]?.query.get('date_from')).toBe('2026-11-21');
  });
});
