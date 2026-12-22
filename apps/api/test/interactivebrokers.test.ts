import { describe, expect, it } from 'vitest';
import { interactiveBrokers } from '../src/providers/interactivebrokers';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const HOST = 'ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';
const credentials = { queryId: '123', token: 'made-up-token' };
const accounts = [{ externalId: 'U0000001', currency: 'GBP' }];

const element = (name: string, fields: Record<string, string>) =>
  `<${name} ${Object.entries(fields)
    .map(([key, value]) => `${key}="${value}"`)
    .join(' ')} />`;
const share = {
  assetCategory: 'STK',
  subCategory: 'COMMON',
  symbol: 'MADE',
  description: 'MADE-UP &amp; CO',
  conid: '1001',
  isin: 'GB00B0000009',
  currency: 'GBP',
  fxRateToBase: '1',
};
const position = (more: Record<string, string> = {}) =>
  element('OpenPosition', {
    ...share,
    position: '10',
    positionValue: '1200',
    costBasisMoney: '1000.50',
    levelOfDetail: 'SUMMARY',
    ...more,
  });
const trade = (more: Record<string, string> = {}) =>
  element('Trade', {
    ...share,
    transactionID: '501',
    dateTime: '20260701;153000',
    tradeDate: '20260701',
    quantity: '10',
    tradePrice: '100',
    proceeds: '-1000',
    netCash: '-1003.50',
    ibCommission: '-3',
    ibCommissionCurrency: 'GBP',
    taxes: '-0.5',
    levelOfDetail: 'EXECUTION',
    ...more,
  });
const payment = (id: string, type: string, amount: string, more: Record<string, string> = {}) =>
  element('CashTransaction', {
    currency: 'GBP',
    fxRateToBase: '1',
    transactionID: id,
    type,
    amount,
    dateTime: '2026-07-01',
    levelOfDetail: 'DETAIL',
    ...more,
  });
const day = (reportDate: string, total: string, cash = '100') =>
  element('EquitySummaryByReportDateInBase', { reportDate, total, cash });

interface Parts {
  id?: string;
  toDate?: string;
  about?: string;
  days?: string;
  positions?: string;
  trades?: string;
  payments?: string;
}
function statement(parts: Parts = {}): string {
  const about =
    parts.about ??
    element('AccountInformation', { currency: 'GBP', dateOpened: '20200101', acctAlias: '' });
  return `<FlexStatement accountId="${parts.id ?? 'U0000001'}" fromDate="20251222" toDate="${
    parts.toDate ?? '20261218'
  }">${about}
    ${parts.days ?? `<EquitySummaryInBase>${day('20261218', '1300')}</EquitySummaryInBase>`}
    ${parts.positions ?? `<OpenPositions>${position()}</OpenPositions>`}
    <Trades>${parts.trades ?? ''}</Trades>
    <CashTransactions>${parts.payments ?? ''}</CashTransactions></FlexStatement>`;
}
const report = (...statements: string[]) =>
  `<FlexQueryResponse queryName="q" type="AF"><FlexStatements count="${statements.length}">${statements.join(
    '',
  )}</FlexStatements></FlexQueryResponse>`;
const status = (fields: string) =>
  `<FlexStatementResponse timestamp="made up">${fields}</FlexStatementResponse>`;
const error = (code: string) =>
  status(`<Status>Fail</Status><ErrorCode>${code}</ErrorCode><ErrorMessage>x</ErrorMessage>`);

/** `answers` are given in turn; the last one again after that. */
function broker(answers: string[], request?: (asked: Asked) => string) {
  let at = 0;
  return fakeInternet({
    [`${HOST}/SendRequest`]: (asked) =>
      new Response(
        request?.(asked) ??
          status(
            '<Status>Success</Status><ReferenceCode>77</ReferenceCode><Url>https://elsewhere.example</Url>',
          ),
      ),
    [`${HOST}/GetStatement`]: () => {
      const answer = answers[Math.min(at, answers.length - 1)];
      at += 1;
      return new Response(answer);
    },
  });
}
const readNow = (answers: string[], request?: (asked: Asked) => string) =>
  interactiveBrokers.readNow(contextWith(broker(answers, request).fetch, { credentials }));

describe('Interactive Brokers now', () => {
  it('asks for the report, waits until it is made, and reads it', async () => {
    const { fetch, asked } = broker([error('1019'), report(statement())]);
    const waits: number[] = [];
    const wait = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    const read = await interactiveBrokers.readNow(contextWith(fetch, { credentials, wait }));
    expect(asked.map((a) => [a.path, a.query.get('q')])).toEqual([
      [`${HOST}/SendRequest`, '123'],
      [`${HOST}/GetStatement`, '77'],
      [`${HOST}/GetStatement`, '77'],
    ]);
    expect(waits).toEqual([2000, 7000]);
    expect(read).toEqual([
      {
        externalId: 'U0000001',
        name: 'Interactive Brokers U0000001',
        institution: 'interactivebrokers',
        data: {
          currency: 'GBP',
          values: [{ date: '2026-12-18', total: 130_000, cash: 10_000 }],
          orders: [],
          cashFlows: [],
          holdings: {
            date: '2026-12-18',
            items: [
              {
                instrument: {
                  kind: 'share',
                  name: 'MADE-UP & CO',
                  symbol: 'MADE',
                  isin: 'GB00B0000009',
                  localId: '1001',
                },
                quantity: '10',
                cost: 100_050,
                value: 120_000,
              },
            ],
          },
        },
      },
    ]);
  });

  it('turns other currencies into that of the account, and leaves out what it does not keep', async () => {
    const positions = [
      position({ levelOfDetail: 'LOT' }),
      position({ currency: 'USD', fxRateToBase: '0.8', subCategory: 'ETF' }),
      position({ conid: '2', isin: '', assetCategory: 'CRYPTO', symbol: 'BTC.USD' }),
      position({ conid: '3', assetCategory: 'OPT' }),
      position({ conid: '4', position: '-5' }),
    ].join('');
    const [read] = await readNow([
      report(statement({ positions: `<OpenPositions>${positions}</OpenPositions>` })),
    ]);
    expect(read?.data.holdings?.items).toMatchObject([
      { instrument: { kind: 'etf' }, quantity: '10', cost: null, value: 96_000 },
      { instrument: { kind: 'crypto', symbol: 'BTC', isin: null }, cost: 100_050 },
    ]);
  });

  it('reads several accounts, each from its last statement', async () => {
    const read = await readNow([
      report(
        statement({ positions: '<OpenPositions />' }),
        statement({ toDate: '20261217' }),
        statement({
          id: 'U0000002',
          about: element('AccountInformation', { currency: 'USD', acctAlias: 'Second' }),
        }),
      ),
    ]);
    expect(read.map((a) => [a.name, a.data.currency, a.data.holdings?.items.length])).toEqual([
      ['Interactive Brokers U0000001', 'GBP', 0],
      ['Interactive Brokers Second', 'USD', 1],
    ]);
  });

  it.each([{ days: ' ' }, { positions: ' ' }, { about: ' ' }])(
    'says so when the query lacks a section: %o',
    async (parts) => {
      await expect(readNow([report(statement(parts))])).rejects.toMatchObject({
        problem: 'key_lacks_access',
      });
    },
  );

  it.each([
    ['1012', 'key_refused'],
    ['1015', 'key_refused'],
    ['1014', 'key_lacks_access'],
    ['1018', 'busy'],
    ['1020', 'unexpected'],
  ])('names what error %s means, at both steps', async (code, problem) => {
    await expect(readNow([], () => error(code))).rejects.toMatchObject({ problem });
    await expect(readNow([error(code)])).rejects.toMatchObject({ problem });
  });

  it('has no accounts without a report, and does not take another page for one', async () => {
    expect(await readNow([error('1003')])).toEqual([]);
    expect(await readNow([], () => error('1003'))).toEqual([]);
    for (const page of ['<html><body>Down</body></html>', '<a', '{}']) {
      await expect(readNow([page])).rejects.toMatchObject({ problem: 'unexpected' });
    }
    const { fetch } = fakeInternet({
      [`${HOST}/SendRequest`]: () => new Response('', { status: 404 }),
    });
    await expect(
      interactiveBrokers.readNow(contextWith(fetch, { credentials })),
    ).rejects.toMatchObject({ problem: 'unexpected' });
  });
});

describe('Interactive Brokers orders and payments', () => {
  const read = async (parts: Parts) => (await readNow([report(statement(parts))]))[0]?.data;

  it('reads trades, on the clock of New York', async () => {
    const data = await read({
      trades: [
        trade(),
        trade({ levelOfDetail: 'CLOSED_LOT' }),
        trade({ assetCategory: 'CASH', transactionID: '502' }),
        trade({ transactionID: '503', dateTime: '', quantity: '0' }),
        trade({
          transactionID: '504',
          dateTime: '2026-12-01, 09:30:00',
          quantity: '-4',
          netCash: '399',
          currency: 'USD',
          fxRateToBase: '0.8',
          ibCommissionCurrency: 'EUR',
        }),
        trade({
          transactionID: '505',
          dateTime: '',
          assetCategory: 'BOND',
          tradePrice: '98',
          proceeds: '-980',
          quantity: '1000',
        }),
      ].join(''),
    });
    expect(data?.orders).toMatchObject([
      {
        ref: 'trade:501',
        side: 'buy',
        executedAt: new Date('2026-07-01T19:30:00Z'),
        quantity: '10',
        unitPrice: '100',
        total: 100_350,
        fees: 350,
      },
      {
        ref: 'trade:504',
        side: 'sell',
        executedAt: new Date('2026-12-01T14:30:00Z'),
        quantity: '4',
        priceCurrency: 'USD',
        total: 31_920,
        fees: null,
      },
      {
        instrument: { kind: 'bond' },
        unitPrice: '0.98',
        executedAt: new Date('2026-07-01T11:00:00Z'),
      },
    ]);
  });

  it('reads payments', async () => {
    const data = await read({
      payments: [
        payment('1', 'Deposits/Withdrawals', '500'),
        payment('2', 'Deposits & Withdrawals'.replace('&', '&amp;'), '-50'),
        payment('3', 'Dividends', '10', { ...share, currency: 'USD', fxRateToBase: '0.8' }),
        payment('4', 'Withholding Tax', '-1.5'),
        payment('5', 'Broker Interest Received', '2'),
        payment('6', 'Other Fees', '-3'),
        payment('7', 'Something New', '9'),
        payment('8', 'Dividends', '0'),
        payment('', 'Dividends', '10', { levelOfDetail: 'SUMMARY' }),
      ].join(''),
    });
    expect(data?.cashFlows?.map((f) => [f.ref, f.kind, f.date, f.amount])).toEqual([
      ['cash:1', 'contribution', '2026-07-01', 50_000],
      ['cash:2', 'withdrawal', '2026-07-01', -5000],
      ['cash:3', 'dividend', '2026-07-01', 800],
      ['cash:4', 'tax', '2026-07-01', -150],
      ['cash:5', 'interest', '2026-07-01', 200],
      ['cash:6', 'fee', '2026-07-01', -300],
    ]);
    expect(data?.cashFlows?.[2]?.instrument?.localId).toBe('1001');
  });

  it('refuses a date in another format, without repeating it', async () => {
    const bad = read({ trades: trade({ dateTime: '01/07/2026' }) });
    await expect(bad).rejects.toMatchObject({ problem: 'unexpected' });
    await expect(bad).rejects.not.toThrow('01/07/2026');
  });
});

describe('Interactive Brokers history', () => {
  const askedDays = (asked: Asked[]) =>
    asked
      .filter((a) => a.path.endsWith('SendRequest'))
      .map((a) => [a.query.get('fd'), a.query.get('td')]);

  it('goes back a year at a time until the account was opened, once', async () => {
    const about = element('AccountInformation', { currency: 'GBP', dateOpened: '20250601' });
    const { fetch, asked } = broker([report(statement({ about, trades: trade() }))]);
    const context = contextWith(fetch, { credentials, accounts });
    const { orders, cursor } = await readAllHistory(interactiveBrokers, context);
    expect(askedDays(asked)).toEqual([
      ['20251221', '20261220'],
      ['20241221', '20251220'],
    ]);
    expect(orders).toHaveLength(2);

    await readAllHistory(interactiveBrokers, { ...context, cursor });
    expect(askedDays(asked)).toHaveLength(2);
    const another = [...accounts, { externalId: 'U0000002', currency: 'GBP' }];
    await readAllHistory(interactiveBrokers, { ...context, cursor, accounts: another });
    expect(askedDays(asked)).toHaveLength(4);
  });

  it('stops at a year with nothing in it, or without a report', async () => {
    const about = element('AccountInformation', { currency: 'GBP' });
    const nothing = statement({
      about,
      days: `<EquitySummaryInBase>${day('20241218', '0')}</EquitySummaryInBase>`,
    });
    for (const last of [report(nothing), error('1003')]) {
      const { fetch, asked } = broker([report(statement({ about, trades: trade() })), last]);
      await readAllHistory(interactiveBrokers, contextWith(fetch, { credentials, accounts }));
      expect(askedDays(asked)).toHaveLength(2);
    }
  });

  it('leaves out an account that is not kept here', async () => {
    const { fetch } = broker([report(statement({ id: 'U0000009', trades: trade() }))]);
    const { orders } = await readAllHistory(
      interactiveBrokers,
      contextWith(fetch, { credentials, accounts }),
    );
    expect(orders).toEqual([]);
  });
});
