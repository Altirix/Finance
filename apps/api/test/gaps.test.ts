import {
  AccountDetail,
  givesFiles,
  ImportReport,
  INSTITUTION_IDS,
  ReminderList,
  type ImportName,
} from '@finance/core';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import {
  accounts,
  cashFlows,
  connections,
  instruments,
  orders,
  shareMoves,
} from '../src/db/schema/index';
import { createConnections } from '../src/connections/service';
import { dropDoubles } from '../src/imports/doubles';
import { guessName, isSameName } from '../src/imports/names';
import { silentLog } from '../src/log';
import { historyRead } from '../src/providers/account-history';
import { FILE_READERS } from '../src/providers/registry';
import type { AccountData, ProviderInstrument, ProviderOrder } from '../src/providers/types';
import { ORIGIN, openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOW = new Date('2026-12-21T12:00:00Z');
const TODAY = '2026-12-21';

const share = (localId: string, name: string): ProviderInstrument => ({
  kind: 'share',
  name,
  symbol: localId,
  isin: null,
  localId,
});
const DEVICES = share('DVCS', 'Example Devices, Inc.');
const CHIPS = share('CHIP', 'Example Chips Inc.');
const FUND = share('FUND', 'Example Core S&P 500 UCITS ETF');

const order = (
  ref: string,
  instrument: ProviderInstrument,
  day: string,
  quantity: string,
  total: number,
): ProviderOrder => ({
  ref: `transaction:${ref}`,
  instrument,
  side: 'buy',
  executedAt: new Date(`${day}T15:00:00Z`),
  quantity,
  unitPrice: '1',
  priceCurrency: 'GBP',
  total,
  fees: null,
});
const swap = (ref: string, instrument: ProviderInstrument, quantity: string) => ({
  ref: `transaction:${ref}`,
  instrument,
  kind: 'swap' as const,
  date: '2022-02-14',
  quantity,
});
const paid = (ref: string, date: string, amount: number) => ({
  ref: `transaction:${ref}`,
  kind: 'contribution' as const,
  date,
  amount,
  instrument: null,
  note: null,
});

/** The broker's list starts in 2022, after the chips were bought that became devices. */
const READ: AccountData = {
  currency: 'GBP',
  values: [{ date: TODAY, total: 500_000, cash: 1_000 }],
  holdings: {
    date: TODAY,
    items: [
      { instrument: DEVICES, quantity: '105', cost: null, value: 400_000 },
      { instrument: FUND, quantity: '20', cost: null, value: 99_000 },
    ],
  },
  shareMoves: [swap('out', CHIPS, '-61'), swap('in', DEVICES, '105')],
  orders: [order('f1', FUND, '2023-03-06', '20', 60_000)],
  cashFlows: [paid('p1', '2023-03-01', 61_000)],
};

const TRADES = [
  'Date,Transaction,Description,Quantity,Amount (GBP),Reference',
  // The same purchase as the broker's, with another fee and the day it settled.
  '08/03/2023,Purchase,EXAMPLE CORE S&P 500 UCITS ETF USD ACC,20,602.5,S4',
  '16/02/2022,Receipt of stock,EXAMPLE DEVICES INC COM USD0.01,105,0,S3',
  '16/02/2022,Removal of stock,EXAMPLE CHIPS INC COM STK USD0.01,61,0,S2',
  '01/06/2020,Purchase,EXAMPLE CHIPS INC COM STK USD0.01,61,4500,S1',
].join('\n');
const CASH = [
  'Date,Description,Reference,Settlement date,Receipt (GBP),Payment (GBP),Balance (GBP)',
  '02/03/2023,Subscription,-,-,610,0,710',
  '01/06/2020,Purchase 61 EXAMPLE CHIPS,-,-,0,-4500,100',
  '28/05/2020,Subscription,-,-,4600,0,4600',
].join('\n');

let db: Database;
let accountId: string;
let browser: Awaited<ReturnType<typeof openSignedIn>>;
const record = (data: AccountData) =>
  recordAccountData(db, { accountId, provider: 'snaptrade', source: 'connection' }, data);
const detail = async () =>
  AccountDetail.parse((await browser.send('GET', `/accounts/${accountId}`)).json);
const reminders = async () =>
  ReminderList.parse((await browser.send('GET', '/reminders')).json).reminders;

async function send(files: Record<string, string>, names?: ImportName[], preview = false) {
  const form = new FormData();
  for (const [name, text] of Object.entries(files)) form.append('file', new File([text], name));
  if (names !== undefined) form.append('names', JSON.stringify(names));
  const response = await browser.app.request(
    `${ORIGIN}/v1/accounts/${accountId}/import${preview ? '?preview=1' : ''}`,
    { method: 'POST', body: form, headers: { origin: ORIGIN, cookie: browser.cookie() ?? '' } },
  );
  return { status: response.status, json: (await response.json()) as unknown };
}
const importIt = async (...args: Parameters<typeof send>) => {
  const { status, json } = await send(...args);
  expect(status).toBe(200);
  return ImportReport.parse(json);
};
const stored = async () => ({
  orders: await db.select().from(orders).orderBy(orders.ref),
  moves: await db.select().from(shareMoves).orderBy(shareMoves.ref),
  flows: await db.select().from(cashFlows).orderBy(cashFlows.ref),
  names: (await db.select().from(instruments).orderBy(instruments.name)).map((i) => i.name),
});

beforeEach(async () => {
  db = await openTestDb();
  accountId = await createAccount(db, {
    ...SAMPLE_ACCOUNT,
    institution: 'ajbell',
    value: undefined,
  });
  browser = await openSignedIn(db, { now: () => NOW });
});

describe('missing history', () => {
  it('is what a connection cannot explain, and files fill it in', async () => {
    await record(READ);
    expect((await detail()).gap).toEqual({
      units: [{ name: 'Example Chips Inc.', side: 'buy', quantity: '61', before: '2022-02-14' }],
      costs: ['Example Devices, Inc.'],
      payments: null,
      dismissed: false,
    });
    expect(await reminders()).toContainEqual({
      kind: 'history_missing',
      accountId,
      account: 'Sample ISA',
    });

    const files = { 'trades.csv': TRADES, 'cash.csv': CASH };
    const before = await stored();
    const preview = await importIt(files, undefined, true);
    expect(await stored()).toEqual(before);
    expect(preview).toMatchObject({
      orders: { added: 1, known: 3 },
      cashFlows: { added: 1, known: 1, typed: 0 },
      gap: null,
    });
    const nameOf = (id: string | null) =>
      preview.known.find((k) => k.instrumentId === id)?.name ?? null;
    expect(preview.names.map((n) => [n.name, nameOf(n.into)])).toEqual([
      ['EXAMPLE CHIPS INC COM STK USD0.01', 'Example Chips Inc.'],
      ['EXAMPLE CORE S&P 500 UCITS ETF USD ACC', 'Example Core S&P 500 UCITS ETF'],
      ['EXAMPLE DEVICES INC COM USD0.01', 'Example Devices, Inc.'],
    ]);

    expect(await importIt(files, preview.names)).toEqual(preview);
    const { gap, holdings } = await detail();
    expect(gap).toBeNull();
    expect(await reminders()).toEqual([]);
    // What the chips cost went along into the devices, and nothing is there twice.
    expect(holdings).toMatchObject([
      { name: 'Example Devices, Inc.', quantity: '105', cost: 450_000, value: 400_000 },
      { name: 'Example Core S&P 500 UCITS ETF', quantity: '20', cost: 60_000 },
    ]);
    const after = await stored();
    expect(after.orders.map((o) => o.source).sort()).toEqual(['connection', 'file']);
    expect(after.moves).toHaveLength(2);
    expect(after.flows.map((f) => f.amountMinor).sort()).toEqual([460_000, 61_000]);
    expect(after.names).toHaveLength(3);

    const again = await importIt(files);
    expect(again).toMatchObject({
      orders: { added: 0, known: 4 },
      cashFlows: { added: 0, known: 2 },
      names: [],
    });
    expect(await stored()).toEqual(after);
  });

  it('is filled in when the connection does not name what went out in a merger', async () => {
    await record({ ...READ, shareMoves: [swap('in', DEVICES, '105')] });
    expect((await detail()).gap).toMatchObject({ units: [], costs: ['Example Devices, Inc.'] });
    const report = await importIt({ 'trades.csv': TRADES });
    expect(report).toMatchObject({ orders: { added: 2, known: 2 }, gap: { units: [], costs: [] } });
    expect(report.names).toContainEqual({ name: 'EXAMPLE CHIPS INC COM STK USD0.01', into: null });
    // Bought in 2020, and the first payment is from 2023.
    expect((await detail()).gap?.payments).toEqual({ before: '2023-03-01' });
    expect((await detail()).holdings[0]?.cost).toBe(450_000);
  });

  it('gives way to what the connection finds later', async () => {
    await record(READ);
    await importIt({ 'trades.csv': TRADES, 'cash.csv': CASH });
    await record({
      currency: 'GBP',
      orders: [order('c1', CHIPS, '2020-06-01', '61', 449_000)],
      cashFlows: [paid('p0', '2020-05-28', 460_000)],
    });
    await dropDoubles(db, accountId);
    const { orders: made, flows } = await stored();
    expect(made.map((o) => o.ref)).toEqual(['transaction:c1', 'transaction:f1']);
    expect(flows.map((f) => f.ref)).toEqual(['transaction:p0', 'transaction:p1']);
  });

  it('keeps a holding that was moved in with the payment that stands for it', async () => {
    await record({ ...READ, shareMoves: [], holdings: undefined });
    const file = [
      'Date,Transaction,Description,Quantity,Amount (GBP),Reference',
      '08/03/2023,Transfer In,Example Core S&P 500 UCITS ETF,20,600,T2',
      '10/05/2024,Transfer In,Example Core S&P 500 UCITS ETF,7,300,T1',
    ].join('\n');
    await importIt({ 'moved.csv': file });
    const { orders: made, flows } = await stored();
    expect(made.map((o) => o.quantity.slice(0, 2)).sort()).toEqual(['20', '7.']);
    expect(flows.map((f) => [f.kind, f.amountMinor])).toEqual([
      ['transfer_in', 30_000],
      ['contribution', 61_000],
    ]);
  });

  it('takes the word of the person for what a name stands for', async () => {
    await record(READ);
    const names = [{ name: 'EXAMPLE CHIPS INC COM STK USD0.01', into: null }];
    const report = await importIt({ 'trades.csv': TRADES }, names);
    expect(report.names).toContainEqual(names[0]);
    expect((await stored()).names).toHaveLength(4);
    // An id from elsewhere joins nothing.
    const other = [{ name: 'EXAMPLE CHIPS INC COM STK USD0.01', into: crypto.randomUUID() }];
    expect((await importIt({ 'trades.csv': TRADES }, other)).names).toEqual(names);
    expect((await send({ 'trades.csv': TRADES }, [{ name: 'x' } as ImportName])).status).toBe(400);
  });

  it('can be put aside until something else is missing', async () => {
    const dismiss = () => browser.send('POST', `/accounts/${accountId}/gap/dismiss`);
    expect((await dismiss()).status).toBe(404);
    await record(READ);
    expect((await dismiss()).status).toBe(204);
    expect((await detail()).gap?.dismissed).toBe(true);
    expect(await reminders()).toEqual([]);
    await record({ currency: 'GBP', shareMoves: [swap('more', CHIPS, '-2')] });
    expect((await detail()).gap?.dismissed).toBe(false);
  });

  it('is not named while the connection still reads its history', async () => {
    const [connection] = await db
      .insert(connections)
      .values({ connector: 'snaptrade', label: 'SnapTrade' })
      .returning();
    const id = connection?.id ?? '';
    await db.update(accounts).set({ connectionId: id, externalId: 'a1' });
    await record(READ);
    expect((await detail()).gap).toBeNull();
    const cursor = { readTo: { a1: 1 }, left: null, version: 1 };
    await db.update(connections).set({ cursor }).where(eq(connections.id, id));
    expect((await detail()).gap).not.toBeNull();

    const reading = {
      ...createConnections({ db, log: silentLog, now: () => NOW, sealKey: null }),
      isReading: () => true,
    };
    browser = await openSignedInAgain({ now: () => NOW, connections: reading });
    expect((await detail()).gap).toBeNull();
  });

  it('is also what an account kept from files lacks', async () => {
    const sold = [
      'Date,Transaction,Description,Quantity,Amount (GBP),Reference',
      '01/12/2026,Sale,Example Mining PLC,10,60,X1',
    ].join('\n');
    const report = await importIt({ 'sold.csv': sold });
    expect(report.incomplete).toEqual(['Example Mining PLC']);
    expect(report.gap?.units).toEqual([
      { name: 'Example Mining PLC', side: 'buy', quantity: '10', before: '2026-12-01' },
    ]);
  });

  it('is not worked out from orders alone once a connection is gone', async () => {
    await record(READ);
    await importIt({ 'trades.csv': TRADES, 'cash.csv': CASH });
    await browser.send('GET', '/growth');
    const { account, holdings } = await detail();
    expect(account.latest).toMatchObject({ amount: 500_000, source: 'connection' });
    expect(holdings).toHaveLength(2);
  });
});

/** The session of the first browser is still there. */
async function openSignedInAgain(options: Parameters<typeof openSignedIn>[1]) {
  await db.execute('truncate sessions');
  return openSignedIn(db, options);
}

it('asks for files of every provider that has a file reader, and of no other', () => {
  const readable = new Set<string>(FILE_READERS.map((r) => r.provider));
  expect(INSTITUTION_IDS.filter(givesFiles).sort()).toEqual([...readable].sort());
});

it('tells when a history was read to its end', () => {
  expect(historyRead(null, 'a')).toBe(false);
  expect(historyRead({ readTo: {}, left: ['a'] }, 'a')).toBe(false);
  expect(historyRead({ readTo: { a: 5 }, left: null }, 'a')).toBe(true);
  expect(historyRead({ readTo: {}, left: null }, null)).toBe(true);
  // A provider with a cursor of its own kind.
  expect(historyRead({ page: 3 }, 'a')).toBe(true);
});

describe('names', () => {
  it.each([
    ['EXAMPLE DEVICES INC COM USD0.01', 'Example Devices, Inc.', true],
    ['EXAMPLE DEVICES INC COM USD0.01', 'Example Devices Holdings', true],
    ['ISHARES CORE S&P 500', 'iShares Core MSCI World UCITS ETF', false],
    ['The PLC', 'Example Devices', false],
  ])('%s and %s: %s', (a, b, same) => {
    expect(isSameName(a, b)).toBe(same);
  });

  const known = [
    { instrumentId: 'dist', name: 'Example World ETF Dist' },
    { instrumentId: 'acc', name: 'Example World ETF Acc' },
  ];
  const bought = (instrumentId: string, total: number, date = '2026-01-05') => ({
    instrumentId,
    side: 'buy',
    quantity: '3',
    total,
    date,
  });

  it('go to no holding when two fit', () => {
    expect(guessName('EXAMPLE WORLD', [], known, [])).toBeNull();
    expect(guessName('EXAMPLE WORLD ACC', [], known, [])).toBe('acc');
  });

  it('go to the holding with the same order first', () => {
    const mine = [bought('file', 1_000)];
    const theirs = [
      bought('dist', 1_050),
      bought('acc', 1_100),
      bought('acc', 1_000, '2026-02-05'),
    ];
    expect(guessName('EXAMPLE WORLD', mine, known, theirs)).toBe('dist');
  });
});
