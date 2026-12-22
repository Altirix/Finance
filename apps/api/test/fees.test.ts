import type { FeesAnswer } from '@finance/core';
import { expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import { recordAccountData } from '../src/db/record';
import type { ProviderInstrument } from '../src/providers/types';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const FUND: ProviderInstrument = {
  kind: 'fund',
  name: 'Example Fund',
  symbol: null,
  isin: null,
  localId: 'fund-1',
};
const NOBODY = '00000000-0000-4000-8000-000000000009';

async function open() {
  const db = await openTestDb();
  const id = await createAccount(db, SAMPLE_ACCOUNT);
  const order = (ref: string, day: string, fees: number | null) => ({
    ref,
    instrument: FUND,
    side: 'buy' as const,
    executedAt: new Date(day),
    quantity: '1',
    unitPrice: '10',
    priceCurrency: 'GBP',
    total: 1_000,
    fees,
  });
  const fee = (ref: string, date: string, amount: number) => ({
    ref,
    kind: 'fee' as const,
    date,
    amount,
    instrument: null,
    note: null,
  });
  await recordAccountData(
    db,
    { accountId: id, provider: 'sample', source: 'file' },
    {
      currency: 'GBP',
      holdings: {
        date: '2026-12-10',
        items: [{ instrument: FUND, quantity: '4', cost: null, value: 4_000 }],
      },
      orders: [
        // Half past midnight in London on 22 December, so inside the last 12 months.
        order('late', '2025-12-21T12:00:00Z', 900),
        order('in', '2025-12-22T00:30:00Z', 150),
        order('unknown', '2026-05-01T10:00:00Z', null),
      ],
      cashFlows: [
        fee('old', '2025-12-21', -700),
        fee('new', '2025-12-22', -350),
        fee('refund', '2026-06-01', 50),
      ],
    },
  );
  const { send } = await openSignedIn(db);
  const read = async () => ((await send('GET', '/fees')).json as FeesAnswer).accounts[0]!;
  return { id, send, read };
}

it('gives what was charged in the last 12 months', async () => {
  const { id, read } = await open();
  expect(await read()).toMatchObject({
    id,
    institution: 'trading212',
    fee: null,
    charged: 300,
    dealing: 150,
    holdings: [{ name: 'Example Fund', kind: 'fund', value: 4_000, charge: null }],
  });
});

it('keeps a fee and a charge, changes them and takes them back', async () => {
  const { id, send, read } = await open();
  const fund = (await read()).holdings[0]!.instrumentId;
  for (const [fee, charge] of [
    [{ rate: '0.25', most: 4_200, fixed: 0 }, '0.055'],
    [{ rate: '0', most: null, fixed: 5_988 }, '0.2'],
    [null, null],
  ] as const) {
    expect((await send('PUT', `/fees/accounts/${id}`, { fee })).status).toBe(204);
    expect((await send('PUT', `/fees/funds/${fund}`, { charge })).status).toBe(204);
    const now = await read();
    expect(now.fee).toEqual(fee);
    expect(now.holdings[0]?.charge).toBe(charge);
  }
});

it('refuses what cannot be right', async () => {
  const { id, send } = await open();
  const fee = { rate: '0.25', most: null, fixed: 0 };
  for (const wrong of [
    { rate: '-1' },
    { rate: '100' },
    { rate: '0.0001' },
    { most: -1 },
    { fixed: -1 },
  ]) {
    const sent = { fee: { ...fee, ...wrong } };
    expect((await send('PUT', `/fees/accounts/${id}`, sent)).status).toBe(400);
  }
  expect((await send('PUT', `/fees/accounts/${NOBODY}`, { fee })).status).toBe(404);
  expect((await send('PUT', `/fees/funds/${NOBODY}`, { charge: '0.1' })).status).toBe(404);
});
