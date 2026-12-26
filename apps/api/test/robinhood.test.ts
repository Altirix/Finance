import { AccountDetail, ImportReport } from '@finance/core';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import { recordAccountData } from '../src/db/record';
import { readImportFile } from '../src/imports/read-file';
import { poundRates } from '../src/prices/ecb';
import type { ProviderInstrument } from '../src/providers/types';
import { ORIGIN, openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const FILE = readFileSync(new URL('fixtures/robinhood-activity.csv', import.meta.url), 'utf8');
const HEADER = FILE.split('\n')[0] ?? '';
const read = (text: string) =>
  readImportFile({ name: 'report.csv', bytes: new TextEncoder().encode(text) }, 'robinhood');

describe('the Robinhood activity report', () => {
  it('reads orders in dollars, by ticker', () => {
    const { data, reader } = read(FILE);
    expect(reader.kind).toBe('Robinhood account activity report');
    expect(data.currency).toBe('USD');
    expect(data.orders).toMatchObject([
      { side: 'sell', quantity: '5', unitPrice: '120', total: 60_000 },
      {
        side: 'buy',
        instrument: { name: 'Example Graphics', symbol: 'EXMP', localId: 'EXMP', isin: null },
        executedAt: new Date('2024-03-04T12:00:00Z'),
        quantity: '10',
        unitPrice: '1000',
        priceCurrency: 'USD',
        total: 1_000_000,
      },
      { side: 'buy', instrument: { name: 'Example Chips' }, quantity: '61', total: 457_500 },
    ]);
  });

  it('reads splits and both sides of a merger', () => {
    expect(
      read(FILE).data.shareMoves?.map((m) => [m.kind, m.instrument.symbol, m.date, m.quantity]),
    ).toEqual([
      ['split', 'EXMP', '2024-06-10', '90'],
      ['swap', 'DVCS', '2022-02-14', '105'],
      ['swap', 'CHIP', '2022-02-14', '-61'],
    ]);
  });

  it('reads payments, and names what it leaves out', () => {
    const { data, skipped } = read(FILE);
    expect(data.cashFlows?.map((f) => [f.kind, f.date, f.amount])).toEqual([
      ['dividend', '2024-06-07', 800],
      ['tax', '2024-06-07', -120],
      ['contribution', '2024-03-01', 1_050_000],
      ['withdrawal', '2020-06-02', -2_500],
    ]);
    expect(skipped.map((s) => s.text)).toEqual([
      'REC Example Reward',
      'BTO CHIP 1/17/2025 Call $140.00',
    ]);
  });

  it.each([
    ['"13/1/2024","","","EXMP","","Buy","1","","($1.00)"', 'Activity Date'],
    ['"1/3/2024","","","EXMP","","Buy","1","","lots"', 'Amount'],
    ['"1/3/2024","","","EXMP","","Buy","some","","($1.00)"', 'Quantity'],
  ])('refuses a row it cannot read: %s', (row, message) => {
    expect(() => read(`${HEADER}\n${row}`)).toThrow(message);
  });
});

const RATES = [
  'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE',
  ...['2020-06-01', '2022-02-14', '2024-03-01', '2024-03-04', '2024-06-07', '2024-06-12'].flatMap(
    (day) => [`x,D,GBP,EUR,SP00,A,${day},0.8`, `x,D,USD,EUR,SP00,A,${day},1.0`],
  ),
  'x,D,USD,EUR,SP00,A,2024-06-13,',
].join('\n');
const answers = (text: string, status = 200) => {
  const asked: string[] = [];
  const fetchIt = (url: unknown) => {
    asked.push(String(url));
    return Promise.resolve(new Response(text, { status }));
  };
  return { asked, fetch: fetchIt as typeof fetch };
};

describe('the rates of the European Central Bank', () => {
  it('go through the euro, and a weekend has the rate before it', async () => {
    const { asked, fetch } = answers(RATES);
    const rateOn = await poundRates(fetch, 'USD', '2024-06-07', '2024-06-12');
    expect(asked).toEqual([
      'https://data-api.ecb.europa.eu/service/data/EXR/D.USD+GBP.EUR.SP00.A?startPeriod=2024-05-31&endPeriod=2024-06-12&detail=dataonly&format=csvdata',
    ]);
    expect(rateOn('2024-06-09')).toBe('0.8');
    expect(rateOn('2023-01-01')).toBeNull();
  });

  it.each([
    ['', 200],
    ['no', 404],
  ])('that cannot be read are refused: "%s", %s', async (text, status) => {
    const { fetch } = answers(text, status);
    await expect(poundRates(fetch, 'USD', '2024-06-07', '2024-06-12')).rejects.toThrow(
      'The European Central Bank',
    );
  });
});

const share = (symbol: string, name: string): ProviderInstrument => ({
  kind: 'share',
  name,
  symbol,
  isin: null,
  localId: `id-of-${symbol}`,
});

async function openAccount(fetchIt?: typeof fetch) {
  const db = await openTestDb();
  const accountId = await createAccount(db, {
    ...SAMPLE_ACCOUNT,
    institution: 'robinhood',
    value: undefined,
  });
  const browser = await openSignedIn(db, fetchIt === undefined ? {} : { fetch: fetchIt });
  const send = async (text = FILE) => {
    const form = new FormData();
    form.append('file', new File([text], 'report.csv'));
    const response = await browser.app.request(`${ORIGIN}/v1/accounts/${accountId}/import`, {
      method: 'POST',
      body: form,
      headers: { origin: ORIGIN, cookie: browser.cookie() ?? '' },
    });
    return { status: response.status, json: (await response.json()) as unknown };
  };
  const detail = async () =>
    AccountDetail.parse((await browser.send('GET', `/accounts/${accountId}`)).json);
  return { db, accountId, send, detail };
}

describe('a Robinhood account', () => {
  it('gets the costs that its connection does not know, in pounds', async () => {
    const { db, accountId, send, detail } = await openAccount(answers(RATES).fetch);
    // The connection has the split and the sale, but not what came before.
    await recordAccountData(
      db,
      { accountId, provider: 'snaptrade', source: 'connection' },
      {
        currency: 'GBP',
        holdings: {
          date: '2026-12-21',
          items: [
            { instrument: share('EXMP', 'GRAPHICS CO'), quantity: '95', cost: null, value: 900 },
            { instrument: share('DVCS', 'DEVICES CO'), quantity: '105', cost: null, value: 800 },
          ],
        },
        shareMoves: [
          {
            ref: 'c-split',
            instrument: share('EXMP', 'GRAPHICS CO'),
            kind: 'split',
            date: '2024-06-10',
            quantity: '90',
          },
        ],
        orders: [
          {
            ref: 'c-sale',
            instrument: share('EXMP', 'GRAPHICS CO'),
            side: 'sell',
            executedAt: new Date('2024-06-12T15:00:00Z'),
            quantity: '5',
            unitPrice: '120',
            priceCurrency: 'USD',
            total: 47_900,
            fees: null,
          },
        ],
      },
    );
    expect((await detail()).gap?.costs).toEqual(['DEVICES CO', 'GRAPHICS CO']);

    const { status, json } = await send();
    expect(status).toBe(200);
    const report = ImportReport.parse(json);
    expect(report).toMatchObject({ orders: { added: 4, known: 2 }, gap: null });
    const { holdings, gap } = await detail();
    expect(gap).toBeNull();
    // $10,000 at 0.8, less the 5 of 100 that were sold. $4,575 at 0.8 went along in the merger.
    expect(holdings.map((h) => [h.name, h.cost])).toEqual([
      ['GRAPHICS CO', 760_000],
      ['DEVICES CO', 366_000],
    ]);
  });

  it('is refused files while there are no rates', async () => {
    const { send } = await openAccount();
    expect(await send()).toMatchObject({
      status: 503,
      json: { error: { code: 'prices_unavailable' } },
    });
  });

  it('is refused a file from before the rates begin', async () => {
    const { send } = await openAccount(answers(RATES).fetch);
    const old = `${HEADER}\n"1/4/1998","","","EXMP","","Buy","1","","($1.00)"`;
    const { status, json } = await send(old);
    expect(status).toBe(422);
    expect(JSON.stringify(json)).toContain('no exchange rate for 1998-01-04');
  });

  it('has to be connected first', async () => {
    const { status, json } = await (await openAccount(answers(RATES).fetch)).send();
    expect(status).toBe(422);
    expect(JSON.stringify(json)).toContain('Connect Robinhood first.');
  });
});
