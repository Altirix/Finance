import {
  accountGroupOf,
  HOME_CURRENCY,
  type Account,
  type MixAnswer,
  type MixPart,
  type MixTarget,
  type Sector,
} from '@finance/core';
import { desc } from 'drizzle-orm';
import { listAccounts } from './accounts';
import type { Database } from './client';
import { listPositions } from './holdings';
import { readOverlap } from './overlap';
import { dailyValues, mixTarget } from './schema/index';

/** What an account is as a whole. Null: its holdings, or the fund it is like, say so. */
function wholePart({ type }: Account, hasHoldings: boolean): MixPart | null {
  if (type === 'savings' || type === 'isa_cash') return 'cash';
  return accountGroupOf(type) === 'crypto' && !hasHoldings ? 'crypto' : null;
}

const sectorPart = (sector: Sector): MixPart =>
  sector === 'bonds' || sector === 'cash' ? sector : 'shares';

/** Everything in pounds that is invested or saved. Funds count as what is inside them. */
export async function readMix(db: Database): Promise<MixAnswer> {
  const amounts: MixAnswer['amounts'] = { shares: 0, bonds: 0, cash: 0, crypto: 0 };
  const inside = await readOverlap(db);
  for (const { sector, amount } of inside.sectors) amounts[sectorPart(sector)] += amount;

  const positions = (await listPositions(db)).filter((p) => p.currency === HOME_CURRENCY);
  for (const { kind, value } of positions) {
    if (kind === 'crypto') amounts.crypto += Math.max(0, value ?? 0);
  }

  const newest = await db
    .selectDistinctOn([dailyValues.accountId])
    .from(dailyValues)
    .orderBy(dailyValues.accountId, desc(dailyValues.date));
  const cashOf = new Map(newest.map((v) => [v.accountId, v.cashMinor]));
  const withHoldings = new Set(positions.map((p) => p.accountId));
  for (const account of await listAccounts(db)) {
    if (account.currency !== HOME_CURRENCY || account.latest === null) continue;
    const part = wholePart(account, withHoldings.has(account.id));
    if (part !== null) amounts[part] += Math.max(0, account.latest.amount);
    // The cash of an account without holdings is in its value, which the overlap has.
    else if (withHoldings.has(account.id)) {
      amounts.cash += Math.max(0, cashOf.get(account.id) ?? 0);
    }
  }

  const [target] = await db.select().from(mixTarget);
  return {
    amounts,
    unsorted: inside.parts.reduce((sum, p) => sum + (p.asOf === null ? p.value : 0), 0),
    target:
      target === undefined
        ? null
        : {
            shares: target.shares,
            bonds: target.bonds,
            cash: target.cash,
            crypto: target.crypto,
          },
  };
}

/** Null takes the target away. */
export async function setMixTarget(db: Database, target: MixTarget | null): Promise<void> {
  if (target === null) await db.delete(mixTarget);
  else {
    await db
      .insert(mixTarget)
      .values(target)
      .onConflictDoUpdate({ target: mixTarget.id, set: target });
  }
}
