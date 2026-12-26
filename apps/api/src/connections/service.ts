import {
  londonDay,
  type ConnectionList,
  type ConnectionProblem,
  type NewConnection,
  type NewSignIn,
  type SignInReturn,
  type SignInStep,
} from '@finance/core';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Database } from '../db/client';
import {
  addAccounts,
  canLink,
  connectedAccounts,
  createConnection,
  deleteConnection,
  listConnections,
  readConnection,
  readConnections,
  updateConnection,
} from '../db/connections';
import { recordAccountData } from '../db/record';
import { notFound, Refusal } from '../http/errors';
import { dropDoubles } from '../imports/doubles';
import type { Log } from '../log';
import { CONNECTORS } from '../providers/registry';
import {
  ConnectorError,
  type Connector,
  type ProviderAccount,
  type ProviderSignIn,
  type ReadContext,
} from '../providers/types';
import { safeErrorLabel } from '../security/safe-error';
import { seal, unseal } from '../security/seal';

/*
 * Connecting to providers and reading them. One read of a connection runs at a time: first what the
 * accounts hold now, then the history, part by part. What is read is stored at once, so a read that
 * stops has lost nothing.
 */

/** The person waits for this one. */
const NOW_LIMIT_MS = 90_000;
/** A first read of a long history can take most of an hour under the providers' limits. */
const HISTORY_LIMIT_MS = 2 * 3_600_000;
const BUSY_RETRIES = 3;
const BUSY_PAUSE_MS = 60_000;

const MINUTE = 60_000;
/**
 * The day's read is at 23:30 in London: after the US markets close, and late enough that the value
 * of a day includes that day's payments.
 */
const BEFORE_MIDNIGHT_MS = 30 * MINUTE;
const RETRY_MS = 60 * MINUTE;
/** Problems that only the person can solve are tried again once a day. */
const RETRY_LATER_MS = 24 * 60 * MINUTE;
const LATER: ReadonlySet<ConnectionProblem> = new Set([
  'key_refused',
  'key_too_powerful',
  'key_lacks_access',
  'key_unreadable',
  'consent_ended',
  'not_approved',
  'no_accounts',
  'region_blocked',
]);

/** Changes at 23:30 in London: a connection last read in another period is due. */
const periodOf = (instant: Date) => londonDay(new Date(instant.getTime() + BEFORE_MIDNIGHT_MS));

const PROBLEM_TEXTS: Record<ConnectionProblem, string> = {
  key_refused: 'The provider did not accept the key.',
  key_too_powerful: 'The key can do more than read.',
  key_lacks_access: 'The key may not read everything that is needed.',
  key_unreadable: 'The stored key cannot be read.',
  sign_in_again: 'The provider is no longer signed in to a bank or broker.',
  consent_ended: 'The sign-in at the bank has ended.',
  not_approved: 'The person has not allowed the reading yet.',
  no_accounts: 'The key reads no accounts.',
  busy: 'The provider asks to wait.',
  unreachable: 'The provider did not answer.',
  region_blocked: 'The provider does not serve this region.',
  unexpected: 'The provider gave an answer that cannot be read.',
};

type Credentials = Readonly<Record<string, string>>;
/** Credentials that a read can renew: each request uses the newest. */
interface Keyring {
  credentials: Credentials;
  keep: (credentials: Credentials) => Promise<void>;
}

const accessEndOf = ({ signIn }: Connector, { credentials }: Keyring): Date | null =>
  signIn?.endsAt?.(credentials) ?? null;

const tooLong = () => new ConnectorError('unreachable', 'the read took too long');

/** A sign-in at a provider that the person has started and not finished. */
interface PendingSignIn {
  connector: Connector;
  /** Null: a new connection. Otherwise the one that is signed in again. */
  connectionId: string | null;
  name: string;
  type: NewSignIn['type'];
  keyring: Keyring;
  returnUrl: string;
  /** The one use of the code. A second try goes on from what it gave. */
  exchange: Promise<void> | null;
  /** The try that runs now. The same call made twice at once gets the same answer. */
  finishing: Promise<string> | null;
  endsAt: number;
}
const SIGN_IN_MS = 30 * MINUTE;
const MAX_PENDING = 20;

export interface ConnectionsOptions {
  db: Database;
  log: Log;
  now: () => Date;
  /** Null: nothing can be connected or read. */
  sealKey: Buffer | null;
  /** Runs after each read, before it counts as done, so what it adds is on screen with the read. */
  afterRead?: () => Promise<void>;
  /** Replaced in tests. */
  connectors?: readonly Connector[];
  fetch?: typeof fetch;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export type Connections = ReturnType<typeof createConnections>;

export function createConnections(options: ConnectionsOptions) {
  const { db, log, now, sealKey } = options;
  const connectors = options.connectors ?? CONNECTORS;
  const wait =
    options.wait ?? ((ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }));

  /** The reads under way, by connection. */
  const running = new Map<string, { stop: AbortController; done: Promise<void> }>();
  /** The connections that are being changed: no read of them starts until that is done. */
  const changing = new Map<string, Promise<unknown>>();
  /** By the `state` that comes back with the person. In memory: a restart means starting again. */
  const pending = new Map<string, PendingSignIn>();
  /** Not before this time again, after a problem. */
  const notBefore = new Map<string, number>();
  let stopped = false;
  /** Since the server started, `readDue` has gone on with the histories that a stop cut off. */
  let resumed = false;

  const connectorOf = (id: string) => connectors.find((c) => c.id === id);

  /** Holds credentials, and passes each renewal on to `store`. */
  function keyringOf(
    credentials: Credentials,
    store: (renewed: Credentials) => Promise<void> = () => Promise.resolve(),
  ): Keyring {
    const ring: Keyring = {
      credentials,
      keep: async (renewed) => {
        ring.credentials = renewed;
        await store(renewed);
      },
    };
    return ring;
  }

  /** The keyring of a stored connection, which stores what is renewed. Null: it does not open. */
  function storedKeyring(key: Buffer, id: string, sealed: string | null): Keyring | null {
    const opened = unseal(key, id, sealed ?? '');
    if (opened === null) return null;
    return keyringOf(JSON.parse(opened) as Credentials, (renewed) =>
      updateConnection(db, id, { sealedCredentials: seal(key, id, JSON.stringify(renewed)) }),
    );
  }

  /** A pause in a read. The end of its time is a problem with the provider, not with the app. */
  async function pause(ms: number, signal: AbortSignal): Promise<void> {
    try {
      await wait(ms, signal);
    } catch (err) {
      throw signal.aborted ? tooLong() : err;
    }
  }

  const contextOf = ({ credentials, keep }: Keyring, signal: AbortSignal): ReadContext => ({
    credentials,
    keep,
    now: now(),
    fetch: options.fetch ?? fetch,
    signal,
    wait: (ms) => pause(ms, signal),
  });

  function requireKey(): Buffer {
    if (sealKey !== null) return sealKey;
    throw new Refusal(409, 'connections_off', 'CREDENTIALS_KEY is not set on the server.');
  }

  /** The typed fields of this connector and no others. */
  function checkFields(connector: Connector, given: Credentials): Credentials {
    const keys = connector.credentials.map((field) => field.key);
    if (keys.length !== Object.keys(given).length || keys.some((k) => !Object.hasOwn(given, k))) {
      throw new Refusal(400, 'invalid_request', 'Check: credentials');
    }
    return given;
  }

  /** Reads with a key that was just typed in. A problem goes straight to the person. */
  const tryKey = (connector: Connector, keyring: Keyring) =>
    asking(connector, keyring, async (context) => {
      const accounts = await connector.readNow(context);
      if (accounts.length === 0) throw new ConnectorError('no_accounts', 'No accounts');
      const failed = accounts.find((a) => a.problem !== undefined);
      if (failed?.problem !== undefined) {
        throw new ConnectorError(failed.problem, 'an account cannot be read');
      }
      return { accounts, readAt: context.now };
    });

  /** Asks a provider while the person waits. */
  async function asking<T>(
    connector: Connector,
    keyring: Keyring,
    work: (context: ReadContext) => Promise<T>,
  ): Promise<T> {
    try {
      return await work(contextOf(keyring, AbortSignal.timeout(NOW_LIMIT_MS)));
    } catch (err) {
      if (!(err instanceof ConnectorError)) throw err;
      log('warn', `connecting ${connector.id}: ${err.message}`);
      throw new Refusal(422, err.problem, PROBLEM_TEXTS[err.problem]);
    }
  }

  async function stopRead(id: string): Promise<void> {
    const read = running.get(id);
    read?.stop.abort();
    await read?.done;
  }

  /**
   * Changes a connection while no read of it runs: a read could renew the credentials at the same
   * moment, or store the old ones over the new. A second change waits for the first.
   */
  async function whileIdle<T>(id: string, change: () => Promise<T>): Promise<T> {
    const before = changing.get(id);
    const mine = (async () => {
      await before?.catch(() => undefined);
      await stopRead(id);
      return change();
    })();
    changing.set(id, mine);
    try {
      return await mine;
    } finally {
      if (changing.get(id) === mine) changing.delete(id);
    }
  }

  /** Starts a read in the background, unless one runs or the connection is being changed. */
  function start(id: string, part: 'all' | 'history'): void {
    if (stopped || running.has(id) || changing.has(id)) return;
    const stop = new AbortController();
    const done = readAll(id, part, stop.signal).finally(() => running.delete(id));
    running.set(id, { stop, done });
  }

  /** Stores what was read. One that is not here (it was deleted) or was not read is left out. */
  async function store(
    connectionId: string,
    provider: string,
    read: readonly Pick<ProviderAccount, 'externalId' | 'data' | 'problem'>[],
  ): Promise<void> {
    const known = await connectedAccounts(db, connectionId);
    for (const { externalId, data, problem } of read) {
      const account = known.find((a) => a.externalId === externalId);
      if (account === undefined || problem !== undefined) continue;
      const accountId = account.id;
      await db.transaction(async (tx) => {
        await recordAccountData(tx, { accountId, provider, source: 'connection' }, data);
        // It may now give what files had filled in.
        await dropDoubles(tx, accountId);
      });
    }
  }

  /** What is wrong with a part of the accounts, after the others were read. */
  async function problemOf(
    id: string,
    read: readonly ProviderAccount[],
  ): Promise<ConnectionProblem | null> {
    const known = await connectedAccounts(db, id);
    const mine = known.map((a) => read.find((r) => r.externalId === a.externalId));
    // One that the provider no longer lists was removed there, and needs the same step.
    if (mine.includes(undefined)) return 'sign_in_again';
    return mine.find((a) => a?.problem !== undefined)?.problem ?? null;
  }

  /** Never throws: a problem is stored with the connection. */
  async function readAll(id: string, part: 'all' | 'history', stop: AbortSignal): Promise<void> {
    let name = 'a connection';
    try {
      const row = await readConnection(db, id);
      const connector = row === null ? undefined : connectorOf(row.connector);
      if (row === null || connector === undefined || sealKey === null) return;
      name = connector.id;
      const keyring = storedKeyring(sealKey, id, row.sealedCredentials);
      if (keyring === null) {
        throw new ConnectorError('key_unreadable', 'the stored key does not open');
      }
      let lastProblem: ConnectionProblem | null = null;
      if (part === 'all') {
        const limit = AbortSignal.any([stop, AbortSignal.timeout(NOW_LIMIT_MS)]);
        const context = contextOf(keyring, limit);
        const read = await connector.readNow(context);
        await store(id, connector.id, read);
        lastProblem = await problemOf(id, read);
        await updateConnection(db, id, { lastSyncedAt: context.now });
      }
      const limit = AbortSignal.any([stop, AbortSignal.timeout(HISTORY_LIMIT_MS)]);
      await readHistory(id, connector, keyring, row.cursor, limit);
      await options
        .afterRead?.()
        .catch((err: unknown) =>
          log('error', `past values were not worked out: ${safeErrorLabel(err)}`),
        );
      // The history alone says nothing about a problem that the accounts have.
      if (part === 'all') await updateConnection(db, id, { lastProblem });
      notBefore.delete(id);
    } catch (err) {
      // Stopped on purpose: the server closes, or the connection was changed or removed.
      if (stop.aborted) return;
      const problem = err instanceof ConnectorError ? err.problem : 'unexpected';
      const label = err instanceof ConnectorError ? err.message : safeErrorLabel(err);
      log('warn', `reading ${name}: ${label}`);
      notBefore.set(id, now().getTime() + (LATER.has(problem) ? RETRY_LATER_MS : RETRY_MS));
      await updateConnection(db, id, { lastProblem: problem }).catch((failure: unknown) =>
        log('error', `a problem was not stored: ${safeErrorLabel(failure)}`),
      );
    }
  }

  async function readHistory(
    id: string,
    connector: Connector,
    keyring: Keyring,
    from: unknown,
    signal: AbortSignal,
  ): Promise<void> {
    if (connector.readHistory === undefined) return;
    let cursor: unknown = from ?? null;
    let retries = 0;
    for (let more = true; more;) {
      if (signal.aborted) throw tooLong();
      const accounts = await connectedAccounts(db, id);
      try {
        const context = { ...contextOf(keyring, signal), cursor, accounts };
        const part = await connector.readHistory(context);
        if (signal.aborted) throw tooLong();
        await store(id, connector.id, part.accounts);
        await updateConnection(db, id, { cursor: part.cursor });
        ({ cursor, more } = part);
        retries = 0;
      } catch (err) {
        if (!(err instanceof ConnectorError) || err.problem !== 'busy') throw err;
        if (retries >= BUSY_RETRIES) throw err;
        retries += 1;
        await pause(Math.max((err.retryAfterSeconds ?? 0) * 1000, BUSY_PAUSE_MS), signal);
      }
    }
  }

  /** Stores a key that was tried, with the accounts it reads, then reads their history. */
  async function create(
    connector: Connector,
    keyring: Keyring,
    input: Pick<NewConnection, 'name' | 'type' | 'accountId'>,
  ): Promise<string> {
    const key = requireKey();
    const { accounts: read, readAt } = await tryKey(connector, keyring);
    if (input.accountId !== null) {
      const [only, ...others] = read;
      const fits = only !== undefined && others.length === 0;
      if (!fits || !(await canLink(db, input.accountId, only))) {
        throw new Refusal(409, 'cannot_link', 'That account cannot go on with this connection.');
      }
    }
    const id = randomUUID();
    const made = await createConnection(db, {
      id,
      connector: connector.id,
      name: input.name,
      type: input.type,
      accountId: input.accountId,
      manyAccounts: connector.manyAccounts === true,
      sealedCredentials: seal(key, id, JSON.stringify(keyring.credentials)),
      accessEndsAt: accessEndOf(connector, keyring),
      readAt,
      read,
    });
    if (!made) throw new Refusal(409, 'already_connected', 'This account is connected already.');
    start(id, 'history');
    return id;
  }

  /** Puts other credentials in place of the stored ones. They must open the same accounts. */
  async function replace(id: string, connector: Connector, keyring: Keyring): Promise<void> {
    const key = requireKey();
    const { accounts: read, readAt } = await tryKey(connector, keyring);
    const known = await connectedAccounts(db, id);
    if (known.some((a) => !read.some((r) => r.externalId === a.externalId))) {
      throw new Refusal(409, 'other_account', 'This key belongs to another account.');
    }
    await whileIdle(id, async () => {
      await store(id, connector.id, read);
      await updateConnection(db, id, {
        sealedCredentials: seal(key, id, JSON.stringify(keyring.credentials)),
        accessEndsAt: accessEndOf(connector, keyring),
        lastSyncedAt: readAt,
        lastProblem: null,
      });
    });
    notBefore.delete(id);
    start(id, 'history');
  }

  /** Asks the provider for its sign-in page, and remembers what to do when the person is back. */
  async function startSignIn(
    connector: Connector,
    wanted: Pick<PendingSignIn, 'connectionId' | 'name' | 'type'>,
    credentials: Credentials,
    options: { returnUrl: string; choice: string | null },
  ): Promise<SignInStep> {
    const { signIn } = connector;
    if (signIn === undefined) throw new Refusal(400, 'invalid_request', 'Check: connector');
    const keyring = keyringOf(credentials);
    const state = randomUUID();
    const step = await asking(connector, keyring, (context) =>
      signIn.start(context, { ...options, state }),
    );
    if ('choices' in step) return step;
    const at = now().getTime();
    for (const [old, { endsAt }] of pending) if (endsAt <= at) pending.delete(old);
    const [oldest] = pending.keys();
    if (pending.size >= MAX_PENDING && oldest !== undefined) pending.delete(oldest);
    const endsAt = at + SIGN_IN_MS;
    pending.set(state, {
      ...wanted,
      connector,
      keyring,
      returnUrl: options.returnUrl,
      exchange: null,
      finishing: null,
      endsAt,
    });
    return step;
  }

  /** Uses the code of a sign-in, then makes the connection or signs it in again. */
  async function finish(
    state: string,
    trip: PendingSignIn,
    signIn: ProviderSignIn,
    code: string,
  ): Promise<string> {
    const { connector, keyring, returnUrl, connectionId } = trip;
    trip.exchange ??= asking(connector, keyring, async (context) =>
      keyring.keep(await signIn.finish(context, { code, returnUrl })),
    );
    try {
      await trip.exchange;
    } catch (err) {
      // The code has been used.
      pending.delete(state);
      throw err;
    }
    const id = connectionId ?? (await create(connector, keyring, { ...trip, accountId: null }));
    if (connectionId !== null) await replace(connectionId, connector, keyring);
    pending.delete(state);
    return id;
  }

  /** The stored connection and its provider. */
  async function requireConnection(id: string) {
    const row = await readConnection(db, id);
    const connector = row === null ? undefined : connectorOf(row.connector);
    if (row === null || connector === undefined) throw notFound();
    return { row, connector };
  }

  function requireKeyring(id: string, sealed: string | null): Keyring {
    const keyring = storedKeyring(requireKey(), id, sealed);
    if (keyring === null) throw new Refusal(422, 'key_unreadable', PROBLEM_TEXTS.key_unreadable);
    return keyring;
  }

  return {
    list: async (): Promise<ConnectionList> => ({
      ready: sealKey !== null,
      connectors: connectors.map((c) => ({
        id: c.id,
        name: c.name,
        usualType: c.usualType,
        reads: [...(c.reads ?? [c.id])],
        manyAccounts: c.manyAccounts === true,
        keyPerAccount: c.keyPerAccount === true,
        keyless: c.keyless === true,
        untested: c.untested === true,
        signIn: c.signIn !== undefined,
        credentials: c.credentials.map((field) => ({ ...field })),
        steps: [...c.steps],
      })),
      connections: (await listConnections(db)).map((c) => ({ ...c, reading: running.has(c.id) })),
    }),

    /** Tries the key and stores it. For a provider that has a key to type in. */
    connect: async (input: NewConnection): Promise<string> => {
      requireKey();
      const connector = connectorOf(input.connector);
      if (connector === undefined || connector.signIn !== undefined) {
        throw new Refusal(400, 'invalid_request', 'Check: connector');
      }
      return create(connector, keyringOf(checkFields(connector, input.credentials)), input);
    },

    /** Puts a new key in place of the old one. */
    replaceKey: async (id: string, given: Credentials): Promise<void> => {
      requireKey();
      const { connector } = await requireConnection(id);
      if (connector.signIn !== undefined) throw notFound();
      await replace(id, connector, keyringOf(checkFields(connector, given)));
    },

    /** Starts a new connection with a sign-in at the provider. */
    signIn: async (input: NewSignIn, returnUrl: string): Promise<SignInStep> => {
      requireKey();
      const connector = connectorOf(input.connector);
      if (connector === undefined) throw new Refusal(400, 'invalid_request', 'Check: connector');
      const { name, type, choice } = input;
      const credentials = checkFields(connector, input.credentials);
      const wanted = { connectionId: null, name, type };
      return startSignIn(connector, wanted, credentials, { returnUrl, choice });
    },

    /** Signs a stored connection in again, with what it was signed in with before. */
    signInAgain: async (id: string, returnUrl: string): Promise<SignInStep> => {
      requireKey();
      const { row, connector } = await requireConnection(id);
      const { credentials } = requireKeyring(id, row.sealedCredentials);
      const wanted = { connectionId: id, name: row.label, type: connector.usualType };
      return startSignIn(connector, wanted, credentials, { returnUrl, choice: null });
    },

    /**
     * The person is back from the provider. Returns the connection's id. When the bank still waits
     * for a yes in its app, the same call can be made again.
     */
    finishSignIn: async ({ state, code }: SignInReturn): Promise<string> => {
      requireKey();
      const trip = pending.get(state);
      const { signIn } = trip?.connector ?? {};
      if (trip === undefined || signIn === undefined || trip.endsAt <= now().getTime()) {
        throw new Refusal(409, 'sign_in_expired', 'The sign-in took too long. Start again.');
      }
      trip.finishing ??= finish(state, trip, signIn, code).finally(() => {
        trip.finishing = null;
      });
      return trip.finishing;
    },

    /** Adds the accounts that the key reads and no connection has yet. Returns how many. */
    addNewAccounts: async (id: string): Promise<number> => {
      requireKey();
      const { connector } = await requireConnection(id);
      if (connector.manyAccounts !== true) throw notFound();
      try {
        return await whileIdle(id, async () => {
          // Read only now: the read that was stopped may have renewed the credentials.
          const { row } = await requireConnection(id);
          const keyring = requireKeyring(id, row.sealedCredentials);
          const { accounts: read } = await tryKey(connector, keyring);
          const added = await addAccounts(db, id, connector.id, read);
          await updateConnection(db, id, { lastProblem: await problemOf(id, read) });
          return added;
        });
      } finally {
        start(id, 'history');
      }
    },

    /** Reads a connection now, in the background. */
    readSoon: async (id: string): Promise<void> => {
      requireKey();
      if ((await readConnection(db, id)) === null) throw notFound();
      start(id, 'all');
    },

    /** Forgets the key. The accounts stay and are kept by hand from then on. */
    disconnect: async (id: string): Promise<void> => {
      if (!(await whileIdle(id, () => deleteConnection(db, id)))) throw notFound();
      notBefore.delete(id);
    },

    /** Starts a read of every connection that is due. Call it as often as you like. */
    readDue: async (): Promise<void> => {
      if (sealKey === null) return;
      const at = now();
      for (const { id, lastSyncedAt, lastProblem } of await readConnections(db)) {
        const due =
          // With this problem the other accounts were read, so the next day is soon enough.
          (lastProblem !== null && lastProblem !== 'sign_in_again') ||
          lastSyncedAt === null ||
          periodOf(lastSyncedAt) !== periodOf(at);
        if (due && (notBefore.get(id) ?? 0) <= at.getTime()) start(id, 'all');
        // A stop may have cut off its history, which would otherwise wait for the evening.
        else if (!resumed) start(id, 'history');
      }
      resumed = true;
    },

    /** True while a read of the connection runs. */
    isReading: (id: string): boolean => running.has(id),

    /** Resolves when no read runs. For tests. */
    idle: async (): Promise<void> => {
      await Promise.all([...running.values()].map((read) => read.done));
    },

    /** Ends every read. The next start goes on from what was stored. */
    stop: async (): Promise<void> => {
      stopped = true;
      await Promise.all([...running.keys()].map(stopRead));
    },
  };
}
