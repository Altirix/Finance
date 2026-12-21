import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount, readAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { cashFlows, holdingValues, instruments, orders } from '../src/db/schema/index';
import type { AccountData, ProviderInstrument } from '../src/providers/types';
import { openTestDb, SAMPLE_ACCOUNT } from './support';

const FUND: ProviderInstrument = {
  kind: 'fund',
  name: 'Example Fund',
  symbol: null,
  isin: 'GB00EXAMPL12',
  localId: 'fund-1',
};
const COIN: ProviderInstrument = {
  kind: 'crypto',
  name: 'Bitcoin',
  symbol: 'BTC',
  isin: null,
  localId: 'XXBT',
};

const DATA: AccountData = {
  currency: 'GBP',
  values: [
    { date: '2026-12-01', total: 1, cash: 0 },
    { date: '2026-12-10', total: 150_000, cash: 5_000 },
  ],
  holdings: {
    date: '2026-12-10',
    items: [
      { instrument: FUND, quantity: '10.5', cost: 90_000, value: 100_000 },
      { instrument: COIN, quantity: '0.000000000000000001', cost: null, value: 45_000 },
    ],
  },
  orders: [
    {
      ref: 'order-1',
      instrument: FUND,
      side: 'buy',
      executedAt: new Date('2026-12-02T10:00:00Z'),
      quantity: '10.5',
      unitPrice: '85.714285714285714285',
      priceCurrency: 'GBP',
      total: 90_000,
      fees: 0,
    },
  ],
  cashFlows: [
    {
      ref: 'pay-1',
      kind: 'contribution',
      date: '2026-12-01',
      amount: 95_000,
      instrument: null,
      note: null,
    },
    {
      ref: 'div-1',
      kind: 'dividend',
      date: '2026-12-09',
      amount: 120,
      instrument: FUND,
      note: null,
    },
  ],
};

let db: Database;
let accountId: string;
beforeEach(async () => {
  db = await openTestDb();
  accountId = await createAccount(db, SAMPLE_ACCOUNT);
});

const record = (data: AccountData, provider = 'one') =>
  recordAccountData(db, { accountId, provider, source: 'file' }, data);

async function everything() {
  return {
    account: await readAccount(db, accountId),
    history: await db.select().from(holdingValues),
    orders: await db.select().from(orders),
    flows: await db.select().from(cashFlows),
    instruments: await db.select().from(instruments),
  };
}

describe('recordAccountData', () => {
  it('stores values, holdings, orders and cash flows', async () => {
    await record(DATA);
    const stored = await everything();
    expect(stored.account?.holdings).toMatchObject([
      { name: 'Example Fund', quantity: '10.5', cost: 90_000, value: 100_000 },
      { name: 'Bitcoin', quantity: '0.000000000000000001', cost: null, value: 45_000 },
    ]);
    expect(stored.orders).toMatchObject([{ ref: 'order-1', unitPrice: '85.714285714285714285' }]);
    expect(stored.flows).toHaveLength(2);
    expect(stored.history).toHaveLength(2);
  });

  it('changes nothing when the same data comes again', async () => {
    await record(DATA);
    const first = await everything();
    await record(DATA);
    expect(await everything()).toEqual(first);
  });

  it('keeps a value typed in by hand', async () => {
    await record(DATA);
    const values = (await readAccount(db, accountId))?.values;
    expect(values).toEqual([
      { date: '2026-12-10', amount: 150_000, source: 'file' },
      { date: '2026-12-01', amount: 100_000, source: 'manual' },
    ]);
  });

  it('keeps the newer holdings when an older day comes later', async () => {
    await record(DATA);
    await record({ currency: 'GBP', holdings: { date: '2026-12-05', items: [] } });
    expect((await readAccount(db, accountId))?.holdings).toHaveLength(2);
    await record({ currency: 'GBP', holdings: { date: '2026-12-11', items: [] } });
    expect((await readAccount(db, accountId))?.holdings).toEqual([]);
    expect(await db.select().from(holdingValues)).toHaveLength(2);
  });

  it('leaves the holdings alone when the source does not mention them', async () => {
    await record(DATA);
    await record({ currency: 'GBP', values: [{ date: '2026-12-12', total: 5, cash: null }] });
    expect((await readAccount(db, accountId))?.holdings).toHaveLength(2);
  });

  it('knows the same fund and coin at two providers', async () => {
    await record(DATA, 'one');
    await record(
      {
        currency: 'GBP',
        holdings: {
          date: '2026-12-12',
          items: [
            {
              instrument: { ...FUND, localId: 'other-id', name: 'Other name' },
              quantity: '1',
              cost: null,
              value: null,
            },
            {
              instrument: { ...COIN, localId: 'BTC', symbol: 'btc' },
              quantity: '1',
              cost: null,
              value: null,
            },
          ],
        },
      },
      'two',
    );
    expect(await db.select().from(instruments)).toHaveLength(2);
  });

  it('stores nothing when one part is wrong', async () => {
    const before = await everything();
    const order = DATA.orders?.[0];
    if (order === undefined) throw new Error('no order');
    await expect(record({ ...DATA, orders: [{ ...order, quantity: '-1' }] })).rejects.toThrow();
    await expect(record({ ...DATA, currency: 'USD' })).rejects.toThrow('The account is in GBP');
    const twice = { instrument: FUND, quantity: '1', cost: null, value: null };
    await expect(
      record({ ...DATA, holdings: { date: '2026-12-10', items: [twice, twice] } }),
    ).rejects.toThrow('twice');
    expect(await everything()).toEqual(before);
  });
});
