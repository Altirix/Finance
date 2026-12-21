import {
  isPaymentKind,
  paidHistory,
  PAYMENT_KINDS,
  type PaidHistory,
  type PaymentKind,
} from '@finance/core';
import { asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from './client';
import { accounts, cashFlows } from './schema/index';

/** What was put in and taken out in each tax year, from every payment that is stored. */
export async function readPaidHistory(db: Database, today: string): Promise<PaidHistory> {
  const other = alias(cashFlows, 'other');
  const accountRows = await db
    .select()
    .from(accounts)
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  const rows = await db
    .select({
      accountId: cashFlows.accountId,
      kind: cashFlows.kind,
      date: cashFlows.date,
      amount: cashFlows.amountMinor,
      counterpartAccountId: other.accountId,
    })
    .from(cashFlows)
    .leftJoin(other, eq(other.id, cashFlows.counterpartId))
    .where(inArray(cashFlows.kind, [...PAYMENT_KINDS]));
  const flows = rows.filter((r): r is typeof r & { kind: PaymentKind } => isPaymentKind(r.kind));
  return paidHistory(accountRows, flows, today);
}
