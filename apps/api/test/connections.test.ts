import type { AccountDetail, ConnectionList } from '@finance/core';
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnections } from '../src/connections/service';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { accounts, cashFlows, connections, dailyValues } from '../src/db/schema/index';
import { silentLog } from '../src/log';
import { ConnectorError, type Connector, type HistoryPart } from '../src/providers/types';
import { openBrowser, openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const SECRET = 'made-up-secret-value';
const CREDENTIALS = { key: 'made-up-key', secret: SECRET };

let db: Database;
let clock: Date;
/** What the made-up provider does next. */
let provider: {
  externalId: string;
  value: number;
  problem: ConnectorError | null;
  history: (cursor: unknown) => HistoryPart | Promise<HistoryPart>;
  reads: number;
  /** It pauses between two requests. */
  pauses: boolean;
};

const connector: Connector = {
  id: 'trading212',
  name: 'Trading 212',
  usualType: 'isa_stocks',
  credentials: [
    { key: 'key', label: 'API key', secret: false },
    { key: 'secret', label: 'Secret key', secret: true },
  ],
  steps: [],
  readNow: async ({ credentials, now, wait }) => {
    provider.reads += 1;
    if (provider.pauses) await wait(1);
    if (provider.problem !== null) throw provider.problem;
    if (credentials.secret !== SECRET) throw new ConnectorError('key_refused', 'refused');
    const date = now.toISOString().slice(0, 10);
    return [
      {
        externalId: provider.externalId,
        name: 'Provider name',
        institution: 'trading212',
        data: { currency: 'GBP', values: [{ date, total: provider.value, cash: 0 }] },
      },
    ];
  },
  readHistory: async ({ cursor }) => provider.history(cursor),
};

/** One key, several accounts: what each read finds, and which of them fail. */
let brokers: { externalId: string; failed?: boolean }[];
const manyConnector: Connector = {
  id: 'snaptrade',
  name: 'Brokers',
  usualType: 'general',
  manyAccounts: true,
  credentials: connector.credentials,
  steps: [],
  readNow: ({ now }) =>
    Promise.resolve(
      brokers.map(({ externalId, failed }) => ({
        externalId,
        name: `AJ Bell ${externalId}`,
        institution: 'ajbell',
        type: externalId === 'lisa' ? ('isa_lifetime' as const) : undefined,
        ...(failed === true
          ? { data: { currency: 'GBP' }, problem: 'sign_in_again' as const }
          : {
              data: {
                currency: 'GBP',
                values: [{ date: now.toISOString().slice(0, 10), total: 100, cash: 0 }],
              },
            }),
      })),
    ),
};

/** Signs in at the provider's own site, and renews its token at each read. */
let bank: {
  problem: ConnectorError | null;
  hash: string;
  codes: string[];
  tokens: string[];
  /** What a read waits for before it renews the token. */
  gate: Promise<void> | null;
};
const ACCESS_MS = 90 * 86_400_000;
const bankConnector: Connector = {
  id: 'monzo',
  name: 'Sign-in bank',
  usualType: 'current',
  manyAccounts: true,
  credentials: [{ key: 'app', label: 'App', secret: false }],
  steps: [],
  signIn: {
    start: ({ credentials }, { state, returnUrl, choice }) =>
      Promise.resolve(
        choice === null && credentials.bank === undefined
          ? { choices: ['Bank A'] }
          : { url: `https://bank.example.org/?state=${state}&back=${returnUrl}` },
      ),
    finish: ({ credentials }, { code }) => {
      bank.codes.push(code);
      if (code === 'bad') return Promise.reject(new ConnectorError('key_refused', 'x'));
      return Promise.resolve({ ...credentials, bank: 'Bank A', token: '0' });
    },
    endsAt: () => new Date(clock.getTime() + ACCESS_MS),
  },
  readNow: async ({ credentials, keep, now }) => {
    bank.tokens.push(credentials.token ?? '');
    await bank.gate;
    await keep({ ...credentials, token: String(Number(credentials.token) + 1) });
    if (bank.problem !== null) throw bank.problem;
    const values = [{ date: now.toISOString().slice(0, 10), total: 700, cash: 700 }];
    const data = { currency: 'GBP', values };
    return [{ externalId: bank.hash, name: 'Everyday', institution: 'monzo', data }];
  },
};

const flow = (ref: string) => ({
  ref,
  kind: 'contribution' as const,
  date: '2026-12-01',
  amount: 100,
  instrument: null,
  note: null,
});
const part = (refs: string[], cursor: unknown, more: boolean): HistoryPart => ({
  accounts: [{ externalId: 'ext', data: { currency: 'GBP', cashFlows: refs.map(flow) } }],
  cursor,
  more,
});

function makeService(
  sealKey: Buffer | null = randomBytes(32),
  afterRead: () => Promise<void> = () => Promise.resolve(),
) {
  return createConnections({
    db,
    log: silentLog,
    now: () => clock,
    sealKey,
    afterRead,
    connectors: [connector, manyConnector, bankConnector],
    wait: (_ms, signal) =>
      signal.aborted ? Promise.reject(new Error('stopped')) : Promise.resolve(),
  });
}

async function signedIn(service = makeService()) {
  const browser = await openSignedIn(db, { now: () => clock, connections: service });
  const list = async () => (await browser.send('GET', '/connections')).json as ConnectionList;
  const connect = (more: object = {}) =>
    browser.send('POST', '/connections', {
      connector: 'trading212',
      name: 'My ISA',
      type: 'isa_stocks',
      credentials: CREDENTIALS,
      accountId: null,
      ...more,
    });
  return { ...browser, service, list, connect };
}

const errorCode = (answer: { json: unknown }) =>
  (answer.json as { error: { code: string } }).error.code;

beforeEach(async () => {
  db = await openTestDb();
  clock = new Date('2026-12-21T12:00:00Z');
  provider = {
    externalId: 'ext',
    value: 50_000,
    problem: null,
    history: () => part([], 'end', false),
    reads: 0,
    pauses: false,
  };
  brokers = [{ externalId: 'isa' }, { externalId: 'lisa' }];
  bank = { problem: null, hash: 'h1', codes: [], tokens: [], gate: null };
});
afterEach(() => vi.restoreAllMocks());

describe('connecting', () => {
  it('works out past values after the history, and a failure there is no problem', async () => {
    provider.history = () => part(['a'], 'end', false);
    const stored: number[] = [];
    const service = makeService(randomBytes(32), async () => {
      stored.push((await db.select().from(cashFlows)).length);
      throw new Error('no prices');
    });
    const { connect, list } = await signedIn(service);
    await connect();
    await service.idle();
    expect(stored).toEqual([1]);
    expect((await list()).connections).toMatchObject([{ problem: null, reading: false }]);
  });

  it('stores the account, reads its history part by part, and shows no key', async () => {
    provider.history = (cursor) =>
      cursor === null ? part(['a'], 'half', true) : part(['a', 'b'], 'end', false);
    const { service, connect, list, send } = await signedIn();
    const made = await connect();
    expect(made.status).toBe(201);
    await service.idle();

    const shown = await list();
    expect(shown).toMatchObject({
      ready: true,
      connections: [{ name: 'My ISA', problem: null, reading: false }],
    });
    expect(shown.connections[0]?.lastReadAt).toBe(clock.toISOString());
    expect(JSON.stringify(shown)).not.toContain('made-up');
    const [row] = await db.select().from(connections);
    expect(JSON.stringify(row)).not.toContain('made-up');
    expect(row?.cursor).toBe('end');

    const id = shown.connections[0]?.accounts[0]?.id ?? '';
    const detail = (await send('GET', `/accounts/${id}`)).json as AccountDetail;
    expect(detail.account).toMatchObject({ name: 'My ISA', latest: { amount: 50_000 } });
    expect(await db.select().from(cashFlows)).toHaveLength(2);
  });

  it('stores nothing when the key does not work, and says why', async () => {
    const { connect } = await signedIn();
    provider.problem = new ConnectorError('key_too_powerful', 'x');
    const answer = await connect();
    expect(answer.status).toBe(422);
    expect(errorCode(answer)).toBe('key_too_powerful');
    expect(await db.select().from(connections)).toEqual([]);
    expect(await db.select().from(accounts)).toEqual([]);
  });

  it('refuses wrong fields, and the same account twice', async () => {
    const { connect } = await signedIn();
    expect((await connect({ credentials: { key: 'x' } })).status).toBe(400);
    expect((await connect({ credentials: { ...CREDENTIALS, more: 'x' } })).status).toBe(400);
    expect((await connect({ connector: 'constructor' })).status).toBe(400);
    expect(provider.reads).toBe(0);
    expect((await connect()).status).toBe(201);
    expect(errorCode(await connect())).toBe('already_connected');
  });

  it('connects an account once when the form is sent twice', async () => {
    const { connect } = await signedIn();
    const answers = await Promise.all([connect(), connect()]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    expect(await db.select().from(connections)).toHaveLength(1);
    expect(await db.select().from(accounts)).toHaveLength(1);
  });

  it('says that the provider did not answer when the time is up', async () => {
    const { connect } = await signedIn();
    provider.pauses = true;
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    const answer = await connect();
    expect(answer.status).toBe(422);
    expect(errorCode(answer)).toBe('unreachable');
  });

  it('goes on in an account that was kept by hand', async () => {
    const id = await createAccount(db, SAMPLE_ACCOUNT);
    const other = await createAccount(db, { ...SAMPLE_ACCOUNT, institution: 'kraken' });
    const { connect, send } = await signedIn();
    expect(errorCode(await connect({ accountId: other }))).toBe('cannot_link');
    expect((await connect({ accountId: id })).status).toBe(201);
    const detail = (await send('GET', `/accounts/${id}`)).json as AccountDetail;
    expect(detail.account.name).toBe('Sample ISA');
    expect(detail.values.map((v) => v.source)).toEqual(['connection', 'manual']);
  });

  it('is off without the server key, and closed without a session', async () => {
    const off = await signedIn(makeService(null));
    expect((await off.list()).ready).toBe(false);
    expect(errorCode(await off.connect())).toBe('connections_off');
    expect((await openBrowser(db).send('GET', '/connections')).status).toBe(401);
  });
});

describe('the daily read', () => {
  it('runs once in each day, from half past eleven at night in London', async () => {
    const { service, connect } = await signedIn();
    await connect();
    await service.idle();
    const readsAt = async (time: string) => {
      clock = new Date(time);
      provider.reads = 0;
      await service.readDue();
      await service.idle();
      return provider.reads;
    };
    expect(await readsAt('2026-12-21T23:29:00Z')).toBe(0);
    expect(await readsAt('2026-12-21T23:31:00Z')).toBe(1);
    expect(await readsAt('2026-12-21T23:36:00Z')).toBe(0);
    expect(await readsAt('2026-12-22T20:00:00Z')).toBe(0);
    // Off for two nights: the first look catches up.
    expect(await readsAt('2026-12-24T09:00:00Z')).toBe(1);
  });

  it('keeps the values when the history fails, and tries again an hour later', async () => {
    const { service, connect, list } = await signedIn();
    await connect();
    await service.idle();
    provider.history = () => Promise.reject(new ConnectorError('unreachable', 'x'));
    provider.value = 60_000;
    clock = new Date('2026-12-22T23:35:00Z');
    await service.readDue();
    await service.idle();
    expect((await list()).connections[0]).toMatchObject({
      problem: 'unreachable',
      lastReadAt: clock.toISOString(),
    });

    provider.reads = 0;
    provider.history = () => part([], 'end', false);
    clock = new Date('2026-12-23T00:05:00Z');
    await service.readDue();
    expect(provider.reads).toBe(0);
    clock = new Date('2026-12-23T00:36:00Z');
    await service.readDue();
    await service.idle();
    expect(provider.reads).toBe(1);
    expect((await list()).connections[0]?.problem).toBeNull();
  });

  it('waits when the provider asks to, then goes on', async () => {
    let calls = 0;
    provider.history = () => {
      calls += 1;
      if (calls < 3) throw new ConnectorError('busy', 'x', 5);
      return part(['a'], 'end', false);
    };
    const { service, connect, list } = await signedIn();
    await connect();
    await service.idle();
    expect(calls).toBe(3);
    expect((await list()).connections[0]?.problem).toBeNull();
  });

  it('goes on after a restart with a history that was cut off', async () => {
    const key = randomBytes(32);
    const { service, connect } = await signedIn(makeService(key));
    let release = () => undefined as void;
    provider.history = (cursor) =>
      cursor === null
        ? part(['a'], 'half', true)
        : new Promise((resolve) => (release = () => resolve(part(['late'], 'end', false))));
    await connect();
    const cursor = async () => (await db.select().from(connections))[0]?.cursor;
    await expect.poll(cursor).toBe('half');
    const stopped = service.stop();
    release();
    await stopped;

    provider.history = (from) => part(['b'], `after ${String(from)}`, false);
    provider.reads = 0;
    const next = makeService(key);
    await next.readDue();
    await next.idle();
    expect(await cursor()).toBe('after half');
    expect(provider.reads).toBe(0);
    await next.readDue();
    await next.idle();
    expect(await cursor()).toBe('after half');
  });

  it('says so when the key of the server changed', async () => {
    const { service, connect } = await signedIn();
    await connect();
    await service.idle();
    clock = new Date('2026-12-22T23:35:00Z');
    const other = makeService();
    await other.readDue();
    await other.idle();
    expect((await other.list()).connections[0]?.problem).toBe('key_unreadable');
  });
});

describe('changing a connection', () => {
  async function connected() {
    const browser = await signedIn();
    const { id } = (await browser.connect()).json as { id: string };
    await browser.service.idle();
    return { ...browser, id };
  }

  it('takes a new key for the same account only', async () => {
    const { id, send, service } = await connected();
    const put = () => send('PUT', `/connections/${id}/credentials`, { credentials: CREDENTIALS });
    provider.externalId = 'someone-else';
    expect(errorCode(await put())).toBe('other_account');
    provider.externalId = 'ext';
    expect((await put()).status).toBe(204);
    await service.idle();
  });

  it('keeps the account after a disconnect, and finds it again', async () => {
    const { id, send, connect } = await connected();
    expect((await send('DELETE', `/connections/${id}`)).status).toBe(204);
    expect(await db.select().from(connections)).toEqual([]);
    expect(await db.select().from(accounts)).toHaveLength(1);
    expect((await connect()).status).toBe(201);
    expect(await db.select().from(accounts)).toHaveLength(1);
  });

  it('stops a read that runs when it is disconnected', async () => {
    const { id, send, service } = await connected();
    let release = () => undefined as void;
    provider.history = () =>
      new Promise((resolve) => (release = () => resolve(part(['late'], 'end', false))));
    expect((await send('POST', `/connections/${id}/read`)).status).toBe(202);
    await expect.poll(() => provider.reads).toBe(2);
    const gone = send('DELETE', `/connections/${id}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    expect((await gone).status).toBe(204);
    await service.idle();
    expect(await db.select().from(cashFlows)).toEqual([]);
  });

  it('forgets the key when its only account is deleted', async () => {
    const { send, id } = await connected();
    const [account] = await db.select().from(accounts).where(eq(accounts.connectionId, id));
    expect((await send('DELETE', `/accounts/${account?.id}`)).status).toBe(204);
    expect(await db.select().from(connections)).toEqual([]);
  });
});

describe('a key that reads several accounts', () => {
  async function connected() {
    const browser = await signedIn();
    const made = await browser.connect({ connector: 'snaptrade', name: 'My brokers' });
    expect(made.status).toBe(201);
    const { id } = made.json as { id: string };
    await browser.service.idle();
    const readNextDay = async () => {
      clock = new Date(clock.getTime() + 86_400_000);
      await browser.service.readDue();
      await browser.service.idle();
      return (await browser.list()).connections[0]?.problem;
    };
    const look = () => browser.send('POST', `/connections/${id}/accounts`);
    return { ...browser, id, look, readNextDay };
  }
  const stored = async () =>
    (await db.select().from(accounts)).map((a) => `${a.externalId}: ${a.name}, ${a.type}`).sort();

  it('names each account as the provider does, also a single one', async () => {
    await connected();
    expect(await stored()).toEqual([
      'isa: AJ Bell isa, isa_stocks',
      'lisa: AJ Bell lisa, isa_lifetime',
    ]);
  });

  it('adds accounts that come later, once', async () => {
    brokers = [{ externalId: 'isa' }];
    const { look, readNextDay, service } = await connected();
    expect(await stored()).toEqual(['isa: AJ Bell isa, isa_stocks']);
    brokers = [{ externalId: 'isa' }, { externalId: 'lisa' }];
    // The daily read does not: the person may have deleted it.
    expect(await readNextDay()).toBeNull();
    expect(await stored()).toHaveLength(1);
    expect((await look()).json).toEqual({ added: 1 });
    expect((await look()).json).toEqual({ added: 0 });
    await service.idle();
    expect(await stored()).toHaveLength(2);
  });

  it('reads the other accounts when one needs a new sign-in, once a day', async () => {
    const { readNextDay, service, list } = await connected();
    brokers = [{ externalId: 'isa' }, { externalId: 'lisa', failed: true }];
    expect(await readNextDay()).toBe('sign_in_again');
    const readAt = (await list()).connections[0]?.lastReadAt;
    expect(readAt).toBe(clock.toISOString());
    clock = new Date(clock.getTime() + 3_600_000);
    await service.readDue();
    await service.idle();
    expect((await list()).connections[0]?.lastReadAt).toBe(readAt);
    // Signed in again.
    brokers = [{ externalId: 'isa' }, { externalId: 'lisa' }];
    expect(await readNextDay()).toBeNull();
    // Removed at the provider.
    brokers = [{ externalId: 'isa' }];
    expect(await readNextDay()).toBe('sign_in_again');
  });

  it('still shows a broker that is signed out after a look for more accounts', async () => {
    const { look, list, service, readNextDay } = await connected();
    brokers = [{ externalId: 'isa', failed: true }, { externalId: 'lisa' }];
    expect(await readNextDay()).toBe('sign_in_again');
    expect(errorCode(await look())).toBe('sign_in_again');
    await service.idle();
    expect((await list()).connections[0]?.problem).toBe('sign_in_again');
    brokers = [{ externalId: 'isa' }, { externalId: 'lisa' }];
    expect((await look()).status).toBe(200);
    expect((await list()).connections[0]?.problem).toBeNull();
  });

  it('refuses to connect with nothing to read, or a broker that is signed out', async () => {
    const { connect } = await signedIn();
    brokers = [];
    expect(errorCode(await connect({ connector: 'snaptrade' }))).toBe('no_accounts');
    brokers = [{ externalId: 'isa', failed: true }];
    expect(errorCode(await connect({ connector: 'snaptrade' }))).toBe('sign_in_again');
    expect(await db.select().from(accounts)).toEqual([]);
  });

  it('goes on in the old account when files filled in more since, unless they are all it has', async () => {
    const { id, send, connect } = await connected();
    await send('DELETE', `/connections/${id}`);
    const [old] = await db.select().from(accounts).where(eq(accounts.externalId, 'isa'));
    await recordAccountData(
      db,
      { accountId: old?.id ?? '', provider: 'ajbell', source: 'file' },
      { currency: 'GBP', cashFlows: [flow('from-a-file')] },
    );
    const again = (await connect({ connector: 'snaptrade' })).json as { id: string };
    const names = async () => (await stored()).map((line) => line.split(':')[0]);
    expect(await names()).toEqual(['isa', 'lisa']);
    await send('DELETE', `/connections/${again.id}`);
    await db.delete(dailyValues);
    await db.delete(cashFlows).where(eq(cashFlows.source, 'connection'));
    expect((await connect({ connector: 'snaptrade' })).status).toBe(201);
    expect(await names()).toEqual(['isa', 'isa', 'lisa']);
  });

  it('looks for more only where a key can have more, and with a key that opens', async () => {
    const { send, connect, id } = await connected();
    const one = (await connect()).json as { id: string };
    expect((await send('POST', `/connections/${one.id}/accounts`)).status).toBe(404);
    await db.update(connections).set({ sealedCredentials: 'x' }).where(eq(connections.id, id));
    expect(errorCode(await send('POST', `/connections/${id}/accounts`))).toBe('key_unreadable');
  });
});

describe('a provider that is signed in to on its own site', () => {
  async function leaving() {
    const browser = await signedIn();
    const start = (choice: string | null, more: object = {}) =>
      browser.send('POST', '/connections/sign-in', {
        connector: 'monzo',
        name: 'My bank',
        type: 'current',
        credentials: { app: 'made-up-app' },
        choice,
        ...more,
      });
    const stateOf = (answer: { json: unknown }) =>
      new URL((answer.json as { url: string }).url).searchParams.get('state') ?? '';
    const back = (state: string, code = 'made-up-code') =>
      browser.send('POST', '/connections/signed-in', { state, code });
    return { ...browser, start, stateOf, back };
  }

  it('asks what to choose, sends the person there, and connects once they are back', async () => {
    const { start, stateOf, back, service, list } = await leaving();
    expect((await start(null)).json).toEqual({ choices: ['Bank A'] });
    const step = await start('Bank A');
    expect((step.json as { url: string }).url).toMatch(/\/more\/connections\/signed-in$/);
    const state = stateOf(step);
    expect((await back(state)).status).toBe(201);
    await service.idle();
    const [shown] = (await list()).connections;
    expect(shown).toMatchObject({ name: 'My bank', accounts: [{ name: 'Everyday' }] });
    expect(JSON.stringify(await list())).not.toContain('made-up');
    expect(errorCode(await back(state))).toBe('sign_in_expired');
  });

  it('connects once when the page is opened twice', async () => {
    const { start, stateOf, back } = await leaving();
    const state = stateOf(await start('Bank A'));
    const [one, two] = await Promise.all([back(state), back(state)]);
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(one.json).toEqual(two.json);
    expect(bank.codes).toEqual(['made-up-code']);
    expect(await db.select().from(connections)).toHaveLength(1);
  });

  it('looks for more accounts with the token that the stopped read has just renewed', async () => {
    const { start, stateOf, back, service, send } = await leaving();
    const { id } = (await back(stateOf(await start('Bank A')))).json as { id: string };
    await service.idle();
    let open = () => undefined as void;
    bank.gate = new Promise((resolve) => (open = resolve));
    await send('POST', `/connections/${id}/read`);
    await expect.poll(() => bank.tokens).toEqual(['0', '1']);
    const look = send('POST', `/connections/${id}/accounts`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    open();
    expect((await look).status).toBe(200);
    expect(bank.tokens).toEqual(['0', '1', '2']);
  });

  it('uses the code once while the bank waits for a yes in its app', async () => {
    const { start, stateOf, back } = await leaving();
    const state = stateOf(await start('Bank A'));
    bank.problem = new ConnectorError('not_approved', 'x');
    expect(errorCode(await back(state))).toBe('not_approved');
    expect(await db.select().from(connections)).toEqual([]);
    bank.problem = null;
    expect((await back(state)).status).toBe(201);
    expect(bank.codes).toEqual(['made-up-code']);
    // The second try goes on with the renewed token.
    expect(bank.tokens).toEqual(['0', '1']);
  });

  it('forgets a sign-in that failed, took too long or was never started', async () => {
    const { start, stateOf, back } = await leaving();
    const failed = stateOf(await start('Bank A'));
    expect(errorCode(await back(failed, 'bad'))).toBe('key_refused');
    expect(errorCode(await back(failed))).toBe('sign_in_expired');
    const late = stateOf(await start('Bank A'));
    clock = new Date(clock.getTime() + 31 * 60_000);
    expect(errorCode(await back(late))).toBe('sign_in_expired');
    expect(errorCode(await back('made-up-state'))).toBe('sign_in_expired');
    const first = stateOf(await start('Bank A'));
    for (let i = 0; i < 20; i += 1) await start('Bank A');
    expect(errorCode(await back(first))).toBe('sign_in_expired');
  });

  it('stores each renewed token, and signs in again at the same bank', async () => {
    const { start, stateOf, back, service, list, send } = await leaving();
    const made = await back(stateOf(await start('Bank A')));
    const { id } = made.json as { id: string };
    const readNextDay = async () => {
      clock = new Date(clock.getTime() + 86_400_000);
      await service.readDue();
      await service.idle();
    };
    const accessEnd = async () => (await db.select().from(connections))[0]?.accessEndsAt;
    const firstEnd = new Date(clock.getTime() + ACCESS_MS);
    await service.idle();
    await readNextDay();
    await readNextDay();
    expect(await accessEnd()).toEqual(firstEnd);
    expect(bank.tokens).toEqual(['0', '1', '2']);

    bank.problem = new ConnectorError('consent_ended', 'x');
    await readNextDay();
    expect((await list()).connections[0]?.problem).toBe('consent_ended');
    bank.problem = null;
    const again = () => send('POST', `/connections/${id}/sign-in`);
    bank.hash = 'someone-else';
    expect(errorCode(await back(stateOf(await again())))).toBe('other_account');
    bank.hash = 'h1';
    expect((await back(stateOf(await again()))).json).toEqual({ id });
    await service.idle();
    expect((await list()).connections).toMatchObject([{ id, problem: null }]);
    expect(await db.select().from(accounts)).toHaveLength(1);
    expect(await accessEnd()).toEqual(new Date(clock.getTime() + ACCESS_MS));
  });

  it('keeps the two ways to connect apart', async () => {
    const { start, connect, stateOf, back, send, service } = await leaving();
    expect((await start('x', { connector: 'none' })).status).toBe(400);
    const pasted = await start('x', { connector: 'trading212', credentials: CREDENTIALS });
    expect(pasted.status).toBe(400);
    const credentials = { app: 'made-up-app' };
    expect((await connect({ connector: 'monzo', credentials })).status).toBe(400);
    const made = await back(stateOf(await start('Bank A')));
    const { id } = made.json as { id: string };
    await service.idle();
    const put = await send('PUT', `/connections/${id}/credentials`, { credentials });
    expect(put.status).toBe(404);
    expect((await send('POST', `/connections/${randomUUID()}/sign-in`)).status).toBe(404);
  });
});
