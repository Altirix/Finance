import {
  CONNECTION_PROBLEMS,
  INSTITUTIONS,
  ownEntry,
  type AccountType,
  type Connection,
  type ConnectionProblem,
} from '@finance/core';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { ProviderAccount } from '../providers/types';
import type { Database } from './client';
import { recordAccountData } from './record';
import { accounts, connections } from './schema/index';

export type StoredConnection = typeof connections.$inferSelect;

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
    problem: CONNECTION_PROBLEMS.find((p) => p === row.lastProblem) ?? null,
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
export async function isConnected(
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

/** True when the account can go on with this connection: same provider and currency, and free. */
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
    account.currency === read.data.currency
  );
}

/** Stores a new connection, its accounts and what they hold now: all of it or none. */
export async function createConnection(
  db: Database,
  input: {
    id: string;
    connector: string;
    name: string;
    type: AccountType;
    sealedCredentials: string;
    /** The account that the only one read goes on in. */
    accountId: string | null;
    readAt: Date;
    read: readonly ProviderAccount[];
  },
): Promise<void> {
  const { id, connector, name, type, sealedCredentials, readAt, read } = input;
  await db.transaction(async (tx) => {
    await tx
      .insert(connections)
      .values({ id, connector, label: name, sealedCredentials, lastSyncedAt: readAt });
    for (const account of read) {
      const link = { connectionId: id, externalId: account.externalId };
      let accountId = input.accountId;
      if (accountId === null) {
        // One that was disconnected before goes on where it stopped.
        const [before] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              isNull(accounts.connectionId),
              eq(accounts.externalId, account.externalId),
              eq(accounts.institution, account.institution),
              eq(accounts.currency, account.data.currency),
            ),
          )
          .limit(1);
        accountId = before?.id ?? null;
      }
      if (accountId !== null) {
        await tx.update(accounts).set(link).where(eq(accounts.id, accountId));
      } else {
        const only = read.length === 1;
        const usual = ownEntry<{ usualType: AccountType }>(INSTITUTIONS, account.institution);
        const [row] = await tx
          .insert(accounts)
          .values({
            ...link,
            name: only ? name : account.name,
            institution: account.institution,
            type: only ? type : (usual?.usualType ?? type),
            currency: account.data.currency,
          })
          .returning({ id: accounts.id });
        if (row === undefined) throw new Error('The insert returned no row');
        accountId = row.id;
      }
      await recordAccountData(
        tx,
        { accountId, provider: connector, source: 'connection' },
        account.data,
      );
    }
  });
}
