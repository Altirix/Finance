import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import { addBill } from '../src/db/bills';
import type { Database } from '../src/db/client';
import { setAccountFee, setFundCharge } from '../src/db/fees';
import { setGoal } from '../src/db/goals';
import { setForecastPlan } from '../src/db/forecast';
import { setMixTarget } from '../src/db/mix';
import { recordAccountData } from '../src/db/record';
import { addSaver, setSaverMoney } from '../src/db/savers';
import { setRule } from '../src/db/spending';
import * as schema from '../src/db/schema/index';
import { amount, csvFile, quantity } from '../src/export/csv';
import type { ProviderInstrument } from '../src/providers/types';
import { openBrowser, openSignedIn, openTestDb, SAMPLE_ACCOUNT, SAMPLE_PLAN } from './support';

const FUND: ProviderInstrument = {
  kind: 'fund',
  name: '=Example, "Fund"',
  symbol: null,
  isin: 'GB00EXAMPL12',
  localId: 'fund-1',
};

/** Tables that hold nothing of the person's own that another program could use. */
const LEFT_OUT = [
  'sessions',
  'price_listings',
  'instrument_aliases',
  'benchmark_choice',
  'benchmark_prices',
  'fund_lists',
  'stand_ins',
];
const EXPORTED = [
  'connections',
  'accounts',
  'instruments',
  'holdings',
  'holding_values',
  'cash_balances',
  'daily_values',
  'orders',
  'share_moves',
  'cash_flows',
  'prices',
  'fx_rates',
  'tax_years',
  'regular_savers',
  'saver_money',
  'bank_payments',
  'category_rules',
  'bills',
  'forecast_plan',
  'mix_target',
  'account_fees',
  'fund_charges',
  'goals',
];

async function fill(db: Database): Promise<{ isa: string; saver: string }> {
  const isa = await createAccount(db, SAMPLE_ACCOUNT);
  const saver = await createAccount(db, { ...SAMPLE_ACCOUNT, name: 'Saver', type: 'isa_cash' });
  await recordAccountData(
    db,
    { accountId: isa, provider: 'sample', source: 'file' },
    {
      currency: 'GBP',
      values: [{ date: '2026-12-10', total: 150_000, cash: 5_000 }],
      holdings: {
        date: '2026-12-10',
        items: [{ instrument: FUND, quantity: '10.5', cost: null, value: 100_000 }],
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
      shareMoves: [
        { ref: 'move-1', instrument: FUND, kind: 'split', date: '2026-12-03', quantity: '-0.5' },
      ],
      cashFlows: [
        {
          ref: 'fee-1',
          kind: 'fee',
          date: '2026-12-09',
          amount: -120,
          instrument: null,
          note: 'Quarterly',
        },
      ],
      bankPayments: [
        {
          ref: 'paid-1',
          date: '2026-12-08',
          amount: -450,
          payee: 'Corner Cafe',
          detail: null,
          category: null,
        },
      ],
      cashBalances: [{ date: '2026-12-10', amount: 5_000 }],
    },
  );
  const [fund] = await db.select().from(schema.instruments);
  if (fund === undefined) throw new Error('No instrument');
  await db
    .insert(schema.prices)
    .values({ instrumentId: fund.id, date: '2026-12-10', price: '95.25', currency: 'GBP' });
  await db.insert(schema.fxRates).values({ currency: 'USD', date: '2026-12-10', perPound: '1.25' });
  await db.insert(schema.taxYears).values({
    year: 2026,
    pensionLimit: 'standard',
    pensionTotalMinor: 100,
    taxBand: 'basic',
    earlierLossesMinor: 250,
  });
  await setSaverMoney(db, {
    available: 50_000,
    monthly: 25_000,
    easyRate: '4.5',
    easyTaxFree: false,
    taxBand: null,
  });
  await addSaver(db, {
    name: 'Sample saver',
    rate: '6.25',
    monthlyMax: 20_000,
    monthlyMin: 0,
    withdrawals: true,
    termMonths: 12,
    opened: { endsOn: '2027-06-01', balance: 40_000, paidMonth: '2026-12' },
  });
  await setRule(db, { text: 'cafe', category: 'eating_out' });
  await addBill(db, {
    accountId: isa,
    name: 'Phone',
    amount: -1_200,
    every: 'month',
    startsOn: '2026-12-18',
    text: 'Sample Mobile',
  });
  await setForecastPlan(db, SAMPLE_PLAN);
  await setMixTarget(db, { shares: 80, bonds: 5, cash: 15, crypto: 0 });
  await setAccountFee(db, isa, { rate: '0.25', most: 4_200, fixed: 0 });
  await setFundCharge(db, fund.id, '0.055');
  await setGoal(db, isa, { name: 'Trip', target: 250_000, date: '2028-06-01', growth: '3.5' });
  const [connection] = await db
    .insert(schema.connections)
    .values({ connector: 'kraken', label: 'My Kraken', sealedCredentials: 'v1.sealed-key' })
    .returning();
  await db.update(schema.accounts).set({ connectionId: connection!.id });
  return { isa, saver };
}

async function download(db: Database) {
  const browser = await openSignedIn(db);
  const response = await browser.app.request('https://finance.example.org/v1/export', {
    headers: { cookie: browser.cookie() ?? '' },
  });
  const zip = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const files = Object.fromEntries(
    Object.entries(zip).map(([name, bytes]) => [name, strFromU8(bytes).split('\r\n')]),
  );
  return { response, files };
}

it('gives everything in CSV files, and no secret', async () => {
  const db = await openTestDb();
  const { isa, saver } = await fill(db);
  const browser = await openSignedIn(db);
  await browser.send('POST', '/transfers', {
    from: { accountId: isa, date: '2026-12-11' },
    to: { accountId: saver, date: '2026-12-12' },
    amount: 9_000,
    note: null,
    emptied: false,
  });
  await db.delete(schema.sessions);

  const { response, files } = await download(db);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/zip');
  expect(response.headers.get('content-disposition')).toContain('finance-2026-12-21.zip');
  const fund = `"'=Example, ""Fund""",,GB00EXAMPL12`;
  expect(files['accounts.csv']).toContain(
    `${isa},Sample ISA,Trading 212,Stocks and shares ISA,GBP,no,My Kraken`,
  );
  expect(files['values.csv']).toContain(`2026-12-10,${isa},Sample ISA,1500.00,50.00,GBP,file`);
  expect(files['holdings.csv']?.[1]).toBe(`${isa},Sample ISA,${fund},10.5,,1000.00,GBP`);
  expect(files['holding-history.csv']?.[1]).toBe(
    `2026-12-10,${isa},Sample ISA,${fund},10.5,,1000.00,GBP`,
  );
  expect(files['orders.csv']?.[1]).toBe(
    `2026-12-02T10:00:00.000Z,${isa},Sample ISA,buy,${fund},10.5,85.714285714285714285,GBP,900.00,0.00,GBP,order-1,file`,
  );
  expect(files['share-moves.csv']?.[1]).toBe(
    `2026-12-03,${isa},Sample ISA,split,${fund},-0.5,move-1,file`,
  );
  expect(files['payments.csv']?.[1]).toBe(
    `2026-12-09,${isa},Sample ISA,fee,-1.20,GBP,,,,Quarterly,fee-1,file`,
  );
  expect(files['payments.csv']?.[2]).toContain(
    `2026-12-11,${isa},Sample ISA,transfer out,-90.00,GBP,,${saver},Saver,`,
  );
  expect(files['cash.csv']?.[1]).toBe(`2026-12-10,${isa},Sample ISA,50.00,GBP`);
  expect(files['prices.csv']?.[1]).toBe(`2026-12-10,${fund},95.25,GBP`);
  expect(files['exchange-rates.csv']?.[1]).toBe('2026-12-10,USD,1.25');
  expect(files['tax-years.csv']?.[1]).toBe('2026-27,standard,,1.00,basic,2.50,GBP');

  expect(files['regular-savers.csv']?.[1]).toBe(
    'Sample saver,6.25,200.00,0.00,yes,12,2027-06-01,400.00,2026-12,GBP',
  );
  expect(files['forecast.csv']?.[1]).toBe(
    '1985-05-20,60,95,24000.00,600.00,450.00,12547.60,68,57,4,15,yes,no,no,GBP',
  );
  expect(files['goals.csv']?.[1]).toBe(`Trip,${isa},Sample ISA,2500.00,GBP,2028-06-01,3.5`);
  expect(files['target-mix.csv']?.[1]).toBe('80,5,15,0');
  expect(files['fees.csv']?.[1]).toBe(`${isa},Sample ISA,0.25,42.00,0.00,GBP`);
  expect(files['fund-charges.csv']?.[1]).toBe(`${fund},0.055`);
  expect(files['regular-saver-money.csv']?.[1]).toBe('500.00,250.00,4.5,no,,GBP');
  expect(files['spending.csv']?.[1]).toBe(
    `2026-12-08,${isa},Sample ISA,Corner Cafe,,Eating out,-4.50,GBP`,
  );
  expect(files['spending-rules.csv']?.[1]).toBe('cafe,Eating out');
  expect(files['bills.csv']?.[1]).toBe(
    `Phone,${isa},Sample ISA,-12.00,GBP,Every month,2026-12-18,Sample Mobile`,
  );

  const everything = JSON.stringify(files);
  expect(everything).not.toContain('sealed-key');
});

it('says in this test what happens to every table', () => {
  const tables = Object.values(schema as Record<string, unknown>)
    .filter((entry) => is(entry, PgTable))
    .map((table) => getTableName(table));
  // A new table: add it to export/export.ts, or to LEFT_OUT with a reason to leave it out.
  expect(tables.sort()).toEqual([...LEFT_OUT, ...EXPORTED].sort());
});

it('asks for a session', async () => {
  expect((await openBrowser(await openTestDb()).send('GET', '/export')).status).toBe(401);
});

it('writes unknown as empty, keeps a minus sign, and never writes a formula', () => {
  const cells = [amount(null, 'GBP'), amount(-5, 'GBP'), amount(12, 'JPY'), quantity(null), null];
  expect(csvFile(['A'], [cells, ['-1+1', '＝x', 'a;b', 'plain']])).toBe(
    `\uFEFFA\r\n,-0.05,12,,\r\n'-1+1,'＝x,"a;b",plain\r\n`,
  );
});
