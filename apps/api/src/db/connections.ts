import {
  CONNECTION_PROBLEMS,
  INSTITUTIONS,
  ownEntry,
  type AccountType,
  type Connection,
  type ConnectionProblem,
} from '@finance/core';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { ProviderAccount } from '../providers/types';
import type { Database, Transaction } from './client';
import { isFromFiles, recordAccountData } from './record';
import { accounts, connections } from './schema/index';

export type StoredConnection = typeof connections.$inferSelect;

/** What is wrong with it; null after a good read. */
export const problemOf = ({ lastProblem }: StoredConnection): ConnectionProblem | null =>
  CONNECTION_PROBLEMS.find((p) => p === lastProblem) ?? null;

export async function listConnections(db: Database): Promise<Omit<Connection, 'reading'>[]> {
  const rows = await db
    .select()
    .from(connections)
    .orderBy(asc(connections.createdAt), asc(connections.id));
  const members = await db
    .select({ id: accounts.id, name: accounts.name, connectionId: accounts.connectionId })
    .from(accounts)
    .where(isNotNull(accounts.connectionId))
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  return rows.map((row) => ({
    id: row.id,
    connector: row.connector,
    name: row.label,
    accounts: members
      .filter((a) => a.connectionId === row.id)
      .map(({ id, name }) => ({ id, name })),
    lastReadAt: row.lastSyncedAt?.toISOString() ?? null,
    problem: problemOf(row),
  }));
}

export const readConnections = (db: Database): Promise<StoredConnection[]> =>
  db.select().from(connections);

export async function readConnection(db: Database, id: string): Promise<StoredConnection | null> {
  const [row] = await db.select().from(connections).where(eq(connections.id, id));
  return row ?? null;
}

export async function updateConnection(
  db: Database,
  id: string,
  change: {
    sealedCredentials?: string;
    cursor?: unknown;
    lastSyncedAt?: Date;
    lastProblem?: ConnectionProblem | null;
    accessEndsAt?: Date | null;
  },
): Promise<void> {
  await db.update(connections).set(change).where(eq(connections.id, id));
}

/** False when there is no such connection. Its accounts stay, with everything read so far. */
export async function deleteConnection(db: Database, id: string): Promise<boolean> {
  const rows = await db
    .delete(connections)
    .where(eq(connections.id, id))
    .returning({ id: connections.id });
  return rows.length > 0;
}

export interface ConnectedAccount {
  id: string;
  externalId: string;
  currency: string;
}

export async function connectedAccounts(
  db: Database,
  connectionId: string,
): Promise<ConnectedAccount[]> {
  const rows = await db
    .select({ id: accounts.id, externalId: accounts.externalId, currency: accounts.currency })
    .from(accounts)
    .where(eq(accounts.connectionId, connectionId));
  return rows.flatMap(({ externalId, ...row }) =>
    externalId === null ? [] : [{ ...row, externalId }],
  );
}

/** True when another connection already reads one of these accounts. */
async function isConnected(
  db: Database,
  connector: string,
  read: readonly ProviderAccount[],
): Promise<boolean> {
  const rows = await db
    .select({ externalId: accounts.externalId })
    .from(accounts)
    .innerJoin(connections, eq(connections.id, accounts.connectionId))
    .where(eq(connections.connector, connector));
  return rows.some((row) => read.some((a) => a.externalId === row.externalId));
}

/** True when the account can go on with this connection: same provider and currency, free, and not kept from files. */
export async function canLink(
  db: Database,
  accountId: string,
  read: ProviderAccount,
): Promise<boolean> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId));
  return (
    account !== undefined &&
    account.connectionId === null &&
    account.institution === read.institution &&
    account.currency === read.data.currency &&
    !(await isFromFiles(db, accountId))
  );
}

/** Two that connect the same account at once wait for each other. Above the migrations' lock. */
const CONNECT_LOCK_KEY = 7_350_002;
const lockConnecting = (tx: Transaction) =>
  tx.execute(sql`select pg_advisory_xact_lock(${CONNECT_LOCK_KEY})`);

/**
 * Stores a new connection, its accounts and what they hold now: all of it or none. False, and
 * nothing stored, when another connection already reads one of the accounts.
 */
export async function createConnection(
  db: Database,
  input: {
    id: string;
    connector: string;
    name: string;
    type: AccountType;
    sealedCredentials: string;
    accessEndsAt: Date | null;
    /** The account that the only one read goes on in. */
    accountId: string | null;
    /** The accounts keep the provider's names, even when there is one. */
    manyAccounts: boolean;
    readAt: Date;
    read: readonly ProviderAccount[];
  },
): Promise<boolean> {
  const { id, connector, name, type, sealedCredentials, accessEndsAt, readAt, read } = input;
  const [only] = read.length === 1 && !input.manyAccounts ? read : [];
  return db.transaction(async (tx) => {
    await lockConnecting(tx);
    if (await isConnected(tx, connector, read)) return false;
    await tx.insert(connections).values({
      id,
      connector,
      label: name,
      sealedCredentials,
      accessEndsAt,
      lastSyncedAt: readAt,
    });
    if (only !== undefined) {
      await connectAccount(tx, id, connector, { ...only, name, type }, input.accountId);
      return true;
    }
    for (const account of read) await connectAccount(tx, id, connector, account);
    return true;
  });
}

/** Adds the accounts that no connection of this provider has yet. Returns how many. */
export async function addAccounts(
  db: Database,
  connectionId: string,
  connector: string,
  read: readonly ProviderAccount[],
): Promise<number> {
  return db.transaction(async (tx) => {
    await lockConnecting(tx);
    let added = 0;
    for (const account of read) {
      if (await isConnected(tx, connector, [account])) continue;
      await connectAccount(tx, connectionId, connector, account);
      added += 1;
    }
    return added;
  });
}

/** Links an account to its connection and stores what it holds. `known` is one that is here. */
async function connectAccount(
  tx: Transaction,
  connectionId: string,
  connector: string,
  read: ProviderAccount,
  known: string | null = null,
): Promise<void> {
  const { externalId, institution, name, data } = read;
  const link = { connectionId, externalId };
  let accountId = known;
  if (accountId === null) {
    // One that was disconnected before goes on where it stopped.
    const [before] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          isNull(accounts.connectionId),
          eq(accounts.externalId, externalId),
          eq(accounts.institution, institution),
          eq(accounts.currency, data.currency),
        ),
      )
      .limit(1);
    // Unless all it has is from files: they give the same orders other refs and names.
    const free = before !== undefined && !(await isFromFiles(tx, before.id));
    accountId = free ? before.id : null;
  }
  if (accountId !== null) {
    await tx.update(accounts).set(link).where(eq(accounts.id, accountId));
  } else {
    const usual = ownEntry<{ usualType: AccountType }>(INSTITUTIONS, institution)?.usualType;
    const type = read.type ?? usual ?? 'general';
    const [row] = await tx
      .insert(accounts)
      .values({ ...link, name, institution, type, currency: data.currency })
      .returning({ id: accounts.id });
    if (row === undefined) throw new Error('The insert returned no row');
    accountId = row.id;
  }
  await recordAccountData(tx, { accountId, provider: connector, source: 'connection' }, data);
}
