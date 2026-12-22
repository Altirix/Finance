import type { AccountType, MixAnswer } from '@finance/core';
import { expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { fundLists } from '../src/db/schema/index';
import type { ProviderInstrument } from '../src/providers/types';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOTHING = { shares: 0, bonds: 0, cash: 0, crypto: 0 };
const TODAY = '2026-12-10';

const instrument = (
  kind: ProviderInstrument['kind'],
  name: string,
  isin: string | null = null,
): ProviderInstrument => ({ kind, name, symbol: null, isin, localId: name });

const add = (db: Database, name: string, type: AccountType, amount: number, currency = 'GBP') =>
  createAccount(db, {
    ...SAMPLE_ACCOUNT,
    name,
    type,
    currency,
    value: { date: '2026-12-01', amount },
  });

async function open() {
  const db = await openTestDb();
  const { send } = await openSignedIn(db);
  return { db, send, read: async () => (await send('GET', '/mix')).json as MixAnswer };
}

it('sorts everything that is invested or saved', async () => {
  const { db, read } = await open();
  const isa = await add(db, 'ISA', 'isa_stocks', 1);
  await add(db, 'Pension', 'pension_workplace', 70_000);
  await add(db, 'Savings', 'savings', 20_000);
  await add(db, 'Cash ISA', 'isa_cash', 5_000);
  await add(db, 'Coins typed in', 'crypto', 900);
  // None of these counts.
  await add(db, 'Everyday', 'current', 11_111);
  await add(db, 'Home', 'home', 22_222);
  await add(db, 'Mortgage', 'mortgage', -33_333);
  await add(db, 'Dollars', 'savings', 44_444, 'USD');

  const line = { name: '', isin: null, country: null, sector: null };
  await db.insert(fundLists).values({
    isin: 'IE00EXAMPL16',
    asOf: '2026-11-30',
    checkedOn: TODAY,
    failed: false,
    lines: [
      { ...line, kind: 'share', name: 'Alpha', weight: '60' },
      { ...line, kind: 'bond', weight: '30' },
      { ...line, kind: 'cash', weight: '10' },
    ],
  });
  const held = (what: ProviderInstrument, value: number | null) => ({
    instrument: what,
    quantity: '1',
    cost: null,
    value,
  });
  await recordAccountData(
    db,
    { accountId: isa, provider: 'sample', source: 'file' },
    {
      currency: 'GBP',
      values: [{ date: TODAY, total: 17_000, cash: 700 }],
      holdings: {
        date: TODAY,
        items: [
          held(instrument('etf', 'Mixed ETF', 'IE00EXAMPL16'), 10_000),
          held(instrument('share', 'Beta'), 2_000),
          held(instrument('fund', 'Unknown fund'), 3_000),
          held(instrument('crypto', 'Coin'), 1_300),
          held(instrument('crypto', 'Coin without a price'), null),
        ],
      },
    },
  );
  expect(await read()).toEqual({
    amounts: {
      shares: 6_000 + 2_000,
      bonds: 3_000,
      cash: 1_000 + 700 + 20_000 + 5_000,
      crypto: 1_300 + 900,
    },
    // The pension and the fund that no list is known for.
    unsorted: 73_000,
    target: null,
  });
});

it('keeps one target, changes it and takes it away', async () => {
  const { send, read } = await open();
  for (const target of [
    { ...NOTHING, shares: 80, cash: 20 },
    { shares: 60, bonds: 30, cash: 5, crypto: 5 },
    null,
  ]) {
    expect((await send('PUT', '/mix/target', { target })).status).toBe(204);
    expect(await read()).toEqual({ amounts: NOTHING, unsorted: 0, target });
  }
});

it('refuses a target that is not 100% together', async () => {
  const { send } = await open();
  for (const wrong of [{ shares: 80 }, { shares: 120, cash: -20 }, { shares: 99.5, cash: 0.5 }]) {
    const target = { ...NOTHING, ...wrong };
    expect((await send('PUT', '/mix/target', { target })).status).toBe(400);
  }
});
