import {
  londonDay,
  type ConnectionList,
  type ConnectionProblem,
  type NewConnection,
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
  isConnected,
  listConnections,
  readConnection,
  readConnections,
  updateConnection,
} from '../db/connections';
import { recordAccountData } from '../db/record';
import { notFound, Refusal } from '../http/errors';
import type { Log } from '../log';
import { CONNECTORS } from '../providers/registry';
import {
  ConnectorError,
  type Connector,
  type ProviderAccount,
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
  no_accounts: 'The key reads no accounts.',
  busy: 'The provider asks to wait.',
  unreachable: 'The provider did not answer.',
  region_blocked: 'The provider does not serve this region.',
  unexpected: 'The provider gave an answer that cannot be read.',
};

type Credentials = Readonly<Record<string, string>>;

export interface ConnectionsOptions {
  db: Database;
  log: Log;
  now: () => Date;
  /** Null: nothing can be connected or read. */
  sealKey: Buffer | null;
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
  /** Not before this time again, after a problem. */
  const notBefore = new Map<string, number>();
  let stopped = false;

  const connectorOf = (id: string) => connectors.find((c) => c.id === id);

  const contextOf = (credentials: Credentials, signal: AbortSignal): ReadContext => ({
    credentials,
    now: now(),
    fetch: options.fetch ?? fetch,
    signal,
    wait: (ms) => wait(ms, signal),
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
  async function tryKey(connector: Connector, credentials: Credentials) {
    try {
      const context = contextOf(credentials, AbortSignal.timeout(NOW_LIMIT_MS));
      const accounts = await connector.readNow(context);
      if (accounts.length === 0) throw new ConnectorError('no_accounts', 'No accounts');
      const failed = accounts.find((a) => a.problem !== undefined);
      if (failed?.problem !== undefined) {
        throw new ConnectorError(failed.problem, 'an account cannot be read');
      }
      return { accounts, readAt: context.now };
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

  /** Starts a read in the background, unless one runs. */
  function start(id: string, part: 'all' | 'history'): void {
    if (stopped || running.has(id)) return;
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
      await recordAccountData(db, { accountId: account.id, provider, source: 'connection' }, data);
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
      const opened = unseal(sealKey, id, row.sealedCredentials ?? '');
      if (opened === null) {
        throw new ConnectorError('key_unreadable', 'the stored key does not open');
      }
      const credentials = JSON.parse(opened) as Credentials;
      let lastProblem: ConnectionProblem | null = null;
      if (part === 'all') {
        const limit = AbortSignal.any([stop, AbortSignal.timeout(NOW_LIMIT_MS)]);
        const context = contextOf(credentials, limit);
        const read = await connector.readNow(context);
        await store(id, connector.id, read);
        lastProblem = await problemOf(id, read);
        await updateConnection(db, id, { lastSyncedAt: context.now });
      }
      const limit = AbortSignal.any([stop, AbortSignal.timeout(HISTORY_LIMIT_MS)]);
      await readHistory(id, connector, credentials, row.cursor, limit);
      await updateConnection(db, id, { lastProblem });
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
    credentials: Credentials,
    from: unknown,
    signal: AbortSignal,
  ): Promise<void> {
    if (connector.readHistory === undefined) return;
    let cursor: unknown = from ?? null;
    let retries = 0;
    for (let more = true; more;) {
      signal.throwIfAborted();
      const accounts = await connectedAccounts(db, id);
      try {
        const context = { ...contextOf(credentials, signal), cursor, accounts };
        const part = await connector.readHistory(context);
        signal.throwIfAborted();
        await store(id, connector.id, part.accounts);
        await updateConnection(db, id, { cursor: part.cursor });
        ({ cursor, more } = part);
        retries = 0;
      } catch (err) {
        if (!(err instanceof ConnectorError) || err.problem !== 'busy') throw err;
        if (retries >= BUSY_RETRIES) throw err;
        retries += 1;
        await wait(Math.max((err.retryAfterSeconds ?? 0) * 1000, BUSY_PAUSE_MS), signal);
      }
    }
  }

  return {
    list: async (): Promise<ConnectionList> => ({
      ready: sealKey !== null,
      connectors: connectors.map((c) => ({
        id: c.id,
        name: c.name,
        usualType: c.usualType,
        manyAccounts: c.manyAccounts === true,
        keyless: c.keyless === true,
        untested: c.untested === true,
        credentials: c.credentials.map((field) => ({ ...field })),
        steps: [...c.steps],
      })),
      connections: (await listConnections(db)).map((c) => ({ ...c, reading: running.has(c.id) })),
    }),

    /** Tries the key, stores it with the accounts it reads, then reads their history. */
    connect: async (input: NewConnection): Promise<string> => {
      const key = requireKey();
      const connector = connectorOf(input.connector);
      if (connector === undefined) throw new Refusal(400, 'invalid_request', 'Check: connector');
      const credentials = checkFields(connector, input.credentials);
      const { accounts: read, readAt } = await tryKey(connector, credentials);
      if (await isConnected(db, connector.id, read)) {
        throw new Refusal(409, 'already_connected', 'This account is connected already.');
      }
      if (input.accountId !== null) {
        const [only, ...others] = read;
        const fits = only !== undefined && others.length === 0;
        if (!fits || !(await canLink(db, input.accountId, only))) {
          throw new Refusal(409, 'cannot_link', 'That account cannot go on with this connection.');
        }
      }
      const id = randomUUID();
      await createConnection(db, {
        id,
        connector: connector.id,
        name: input.name,
        type: input.type,
        accountId: input.accountId,
        manyAccounts: connector.manyAccounts === true,
        sealedCredentials: seal(key, id, JSON.stringify(credentials)),
        readAt,
        read,
      });
      start(id, 'history');
      return id;
    },

    /** Puts a new key in place of the old one. It must open the same accounts. */
    replaceKey: async (id: string, given: Credentials): Promise<void> => {
      const key = requireKey();
      const row = await readConnection(db, id);
      const connector = row === null ? undefined : connectorOf(row.connector);
      if (connector === undefined) throw notFound();
      const credentials = checkFields(connector, given);
      const { accounts: read, readAt } = await tryKey(connector, credentials);
      const known = await connectedAccounts(db, id);
      if (known.some((a) => !read.some((r) => r.externalId === a.externalId))) {
        throw new Refusal(409, 'other_account', 'This key belongs to another account.');
      }
      await stopRead(id);
      await store(id, connector.id, read);
      await updateConnection(db, id, {
        sealedCredentials: seal(key, id, JSON.stringify(credentials)),
        lastSyncedAt: readAt,
        lastProblem: null,
      });
      notBefore.delete(id);
      start(id, 'history');
    },

    /** Adds the accounts that the key reads and no connection has yet. Returns how many. */
    addNewAccounts: async (id: string): Promise<number> => {
      const key = requireKey();
      const row = await readConnection(db, id);
      const connector = row === null ? undefined : connectorOf(row.connector);
      if (row === null || connector?.manyAccounts !== true) throw notFound();
      const opened = unseal(key, id, row.sealedCredentials ?? '');
      if (opened === null) {
        throw new Refusal(422, 'key_unreadable', PROBLEM_TEXTS.key_unreadable);
      }
      const { accounts: read } = await tryKey(connector, JSON.parse(opened) as Credentials);
      await stopRead(id);
      const added = await addAccounts(db, id, connector.id, read);
      start(id, 'history');
      return added;
    },

    /** Reads a connection now, in the background. */
    readSoon: async (id: string): Promise<void> => {
      requireKey();
      if ((await readConnection(db, id)) === null) throw notFound();
      start(id, 'all');
    },

    /** Forgets the key. The accounts stay and are kept by hand from then on. */
    disconnect: async (id: string): Promise<void> => {
      await stopRead(id);
      if (!(await deleteConnection(db, id))) throw notFound();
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
      }
    },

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
