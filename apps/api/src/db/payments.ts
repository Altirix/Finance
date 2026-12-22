import {
  canTransfer,
  isPaymentKind,
  PAYMENT_KINDS,
  type NewPayments,
  type NewTransfer,
  type Payment,
  type PaymentChange,
} from '@finance/core';
import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { randomUUID } from 'node:crypto';
import { lockAccounts, storeManualValues } from './accounts';
import type { Database } from './client';
import { accounts, cashFlows } from './schema/index';

/** Starts the `ref` of a payment made here, so it never meets a provider's own ids. */
const OWN_REF = 'manual:';
const ownRef = () => `${OWN_REF}${randomUUID()}`;

/** An account's payments and transfers, newest first; null when there is no such account. */
export async function listPayments(db: Database, accountId: string): Promise<Payment[] | null> {
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  if (account === undefined) return null;
  const other = alias(cashFlows, 'other');
  const rows = await db
    .select({ flow: cashFlows, otherId: accounts.id, otherName: accounts.name })
    .from(cashFlows)
    .leftJoin(other, eq(other.id, cashFlows.counterpartId))
    .leftJoin(accounts, eq(accounts.id, other.accountId))
    .where(and(eq(cashFlows.accountId, accountId), inArray(cashFlows.kind, [...PAYMENT_KINDS])))
    .orderBy(desc(cashFlows.date), desc(cashFlows.id));
  return rows.flatMap(({ flow, otherId, otherName }) =>
    isPaymentKind(flow.kind)
      ? {
          id: flow.id,
          kind: flow.kind,
          date: flow.date,
          amount: flow.amountMinor,
          note: flow.note,
          source: flow.source,
          removable: flow.ref.startsWith(OWN_REF),
          counterpart:
            otherId === null || otherName === null ? null : { accountId: otherId, name: otherName },
        }
      : [],
  );
}

/** False when there is no such account. */
export const addPayments = (
  db: Database,
  accountId: string,
  input: NewPayments,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    if ((await lockAccounts(tx, [accountId])).length === 0) return false;
    await tx.insert(cashFlows).values(
      input.payments.map((p) => ({
        accountId,
        ref: ownRef(),
        kind: p.kind,
        date: input.date,
        amountMinor: p.amount,
        source: 'manual' as const,
      })),
    );
    return true;
  });

/**
 * Corrects a payment. One that a provider gave counts as typed in from then on, so the next read
 * leaves it alone. The two sides of a transfer come apart when one becomes something else.
 */
export const changePayment = (
  db: Database,
  accountId: string,
  id: string,
  change: PaymentChange,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    const mine = and(
      eq(cashFlows.id, id),
      eq(cashFlows.accountId, accountId),
      inArray(cashFlows.kind, [...PAYMENT_KINDS]),
    );
    const [old] = await tx.select().from(cashFlows).where(mine).for('update');
    if (old === undefined) return false;
    const apart = old.kind !== change.kind;
    if (apart) {
      await tx
        .update(cashFlows)
        .set({ counterpartId: null })
        .where(eq(cashFlows.counterpartId, id));
    }
    await tx
      .update(cashFlows)
      .set({
        kind: change.kind,
        date: change.date,
        amountMinor: change.amount,
        source: 'manual',
        ...(apart ? { counterpartId: null } : {}),
      })
      .where(mine);
    return true;
  });

/** Removes a payment made here, and with a transfer its other side. */
export const deletePayment = (db: Database, accountId: string, id: string): Promise<boolean> =>
  db.transaction(async (tx) => {
    const own = like(cashFlows.ref, `${OWN_REF}%`);
    const [gone] = await tx
      .delete(cashFlows)
      .where(and(eq(cashFlows.id, id), eq(cashFlows.accountId, accountId), own))
      .returning({ counterpartId: cashFlows.counterpartId });
    if (gone === undefined) return false;
    if (gone.counterpartId !== null) {
      await tx.delete(cashFlows).where(and(eq(cashFlows.id, gone.counterpartId), own));
    }
    return true;
  });

export type TransferResult = 'done' | 'not_found' | 'mismatch';

/** Records a move between providers: one row for each side that is an account here. */
export const addTransfer = (db: Database, input: NewTransfer): Promise<TransferResult> =>
  db.transaction(async (tx) => {
    const { from, to } = input;
    const ids = [from, to].flatMap((side) => (side === null ? [] : [side.accountId]));
    const found = await lockAccounts(tx, ids);
    if (found.length !== ids.length) return 'not_found';
    const [one, two] = found;
    if (
      one !== undefined &&
      two !== undefined &&
      (one.currency !== two.currency || !canTransfer(one.type, two.type))
    ) {
      return 'mismatch';
    }

    const outId = from === null ? null : randomUUID();
    const inId = to === null ? null : randomUUID();
    const shared = { note: input.note, source: 'manual' as const };
    if (from !== null && outId !== null) {
      await tx.insert(cashFlows).values({
        ...shared,
        id: outId,
        accountId: from.accountId,
        ref: ownRef(),
        kind: 'transfer_out',
        date: from.date,
        amountMinor: -input.amount,
      });
      if (input.emptied) {
        await storeManualValues(tx, {
          date: from.date,
          values: [{ accountId: from.accountId, amount: 0 }],
        });
      }
    }
    if (to !== null && inId !== null) {
      await tx.insert(cashFlows).values({
        ...shared,
        id: inId,
        accountId: to.accountId,
        ref: ownRef(),
        kind: 'transfer_in',
        date: to.date,
        amountMinor: input.amount,
        counterpartId: outId,
      });
      if (outId !== null) {
        await tx.update(cashFlows).set({ counterpartId: inId }).where(eq(cashFlows.id, outId));
      }
    }
    return 'done';
  });
