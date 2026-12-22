import {
  MAX_SAVERS,
  normalizeDecimal,
  type SaverInput,
  type SaverMoneyInput,
  type SaversAnswer,
} from '@finance/core';
import { asc, eq } from 'drizzle-orm';
import type { Database } from './client';
import { regularSavers, saverMoney } from './schema/index';

export async function readSavers(db: Database): Promise<SaversAnswer> {
  const [money] = await db.select().from(saverMoney);
  const rows = await db
    .select()
    .from(regularSavers)
    .orderBy(asc(regularSavers.createdAt), asc(regularSavers.id));
  return {
    money:
      money === undefined
        ? null
        : {
            available: money.availableMinor,
            monthly: money.monthlyMinor,
            easyRate: normalizeDecimal(money.easyRate),
            easyTaxFree: money.easyTaxFree,
            taxBand: money.taxBand,
          },
    savers: rows.map((row) => ({
      id: row.id,
      name: row.name,
      rate: normalizeDecimal(row.rate),
      monthlyMax: row.monthlyMaxMinor,
      monthlyMin: row.monthlyMinMinor,
      withdrawals: row.withdrawals,
      termMonths: row.termMonths,
      opened:
        row.endsOn === null || row.balanceMinor === null
          ? null
          : { endsOn: row.endsOn, balance: row.balanceMinor, paidMonth: row.paidMonth },
    })),
  };
}

export async function setSaverMoney(db: Database, input: SaverMoneyInput): Promise<void> {
  const row = {
    availableMinor: input.available,
    monthlyMinor: input.monthly,
    easyRate: input.easyRate,
    easyTaxFree: input.easyTaxFree,
    taxBand: input.taxBand,
  };
  await db.insert(saverMoney).values(row).onConflictDoUpdate({ target: saverMoney.id, set: row });
}

const toRow = (input: SaverInput) => ({
  name: input.name,
  rate: input.rate,
  monthlyMaxMinor: input.monthlyMax,
  monthlyMinMinor: input.monthlyMin,
  withdrawals: input.withdrawals,
  termMonths: input.termMonths,
  endsOn: input.opened?.endsOn ?? null,
  balanceMinor: input.opened?.balance ?? null,
  paidMonth: input.opened?.paidMonth ?? null,
});

/** The new saver's id, or null when there are as many as the plan can take. */
export async function addSaver(db: Database, input: SaverInput): Promise<string | null> {
  if ((await db.$count(regularSavers)) >= MAX_SAVERS) return null;
  const [made] = await db
    .insert(regularSavers)
    .values(toRow(input))
    .returning({ id: regularSavers.id });
  return made?.id ?? null;
}

/** False: there is no such saver. The same for `deleteSaver`. */
export async function changeSaver(db: Database, id: string, input: SaverInput): Promise<boolean> {
  const changed = await db
    .update(regularSavers)
    .set(toRow(input))
    .where(eq(regularSavers.id, id))
    .returning({ id: regularSavers.id });
  return changed.length > 0;
}

export async function deleteSaver(db: Database, id: string): Promise<boolean> {
  const gone = await db
    .delete(regularSavers)
    .where(eq(regularSavers.id, id))
    .returning({ id: regularSavers.id });
  return gone.length > 0;
}
