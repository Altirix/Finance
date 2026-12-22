import { OverlapAnswer, STAND_INS } from '@finance/core';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { fundLists } from '../src/db/schema/index';
import { countryOf } from '../src/funds/source';
import { fundJob } from '../src/funds/update';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

/* Made-up funds in the answers of the managers' sites, with the fields the readers use. */

const VANGUARD_FUND = 'IE00EXAMPLE1';
const INNER_FUND = 'GB00EXAMPLE2';
const ISHARES_FUND = 'IE00EXAMPLE3';
const SWAP_FUND = 'IE00EXAMPLE4';
const TOP_TEN_FUND = 'GB00EXAMPLE5';
const HIDDEN_SWAP = 'IE00EXAMPLE6';

const vLine = (issuerName: string | null, weight: number, type: string, more: object = {}) => ({
  issuerName,
  securityLongDescription: 'Pounds',
  isin: null,
  securityType: type,
  marketValuePercentage: weight,
  effectiveDate: '2026-11-30',
  bloombergIsoCountry: 'US',
  gicsSectorDescription: null,
  ...more,
});
const TECH = { gicsSectorDescription: 'Information Technology' };
const VANGUARD_PAGES: Record<string, object[][]> = {
  '1': [
    [vLine('Alpha Inc', 50, 'EQ.STOCK', { isin: 'US0000000001', ...TECH })],
    [
      vLine('Inner fund', 48, 'MF.MF', { isin: INNER_FUND }),
      vLine(null, 1, 'CRNY'),
      vLine('A future', 1, 'DE.IND', { bloombergIsoCountry: 'XE' }),
    ],
  ],
  '2': [[vLine('Treasury', 100, 'FI.US_GOV')]],
  '3': [[vLine('Alpha Inc', 100, 'EQ.STOCK', { isin: 'US0000000001', ...TECH })]],
};

const iLines = (rows: [string, string | null, number, string, string, string][]) => {
  const column = (i: number) => ({ value: rows.map((r) => r[i]) });
  return {
    asOfDate: { value: 20261218 },
    issueName: column(0),
    isin: column(1),
    holdingPercent: column(2),
    assetClass: column(3),
    countryOfRisk: column(4),
    sectorName: column(5),
  };
};
const ISHARES_LINES: Record<string, object> = {
  '30': iLines([
    ['ALPHA', 'US0000000001', 60, 'Equity', 'United States', 'Information Technology'],
    ['BETA', 'KR0000000002', 39, 'Equity', 'Korea (South)', 'Communication'],
    ['USD CASH', null, 1, 'Cash', 'United States', 'Cash and/or Derivatives'],
  ]),
  '60': iLines([
    ['SOME INDEX', null, 100, 'Equity', 'United States', 'Other'],
    ['ALPHA', 'US0000000001', 60, 'Equity', 'United States', 'Information Technology'],
  ]),
};

function sites() {
  const state = { down: false, asked: [] as string[] };
  const fetchIt = ((input: string, init?: RequestInit) => {
    const url = new URL(input);
    state.asked.push(url.pathname);
    if (state.down) return Promise.resolve(new Response('', { status: 503 }));
    if (url.pathname === '/uk-fund-directory/product') {
      return Promise.resolve(new Response('<script>{"portIds":"1,2,3"}</script>'));
    }
    if (url.pathname === '/gpx/graphql') {
      const { query, variables } = JSON.parse(init?.body as string) as {
        query: string;
        variables: { portIds: string[]; lastItemKey?: string | null };
      };
      if (query.includes('FundsQuery')) {
        const isins = [VANGUARD_FUND, INNER_FUND, STAND_INS.sp500.isin];
        const funds = isins.map((altIdValue, i) => ({
          portId: String(i + 1),
          profile: { identifiers: [{ altIdValue }] },
        }));
        return Promise.resolve(Response.json({ data: { funds } }));
      }
      const pages = VANGUARD_PAGES[variables.portIds[0] ?? ''] ?? [];
      const page = Number(variables.lastItemKey ?? 0);
      const lastItemKey = page + 1 < pages.length ? String(page + 1) : null;
      const holdings = { items: pages[page] ?? [], lastItemKey };
      return Promise.resolve(Response.json({ data: { borHoldings: [{ holdings }] } }));
    }
    if (url.pathname.endsWith('/product-screener/product-data')) {
      const fund = (portfolioId: number, isin: string, fundName: string) => ({
        [portfolioId]: { portfolioId, isin, fundName },
      });
      return Promise.resolve(
        Response.json({
          ...fund(30, ISHARES_FUND, 'iShares Example UCITS ETF'),
          ...fund(40, SWAP_FUND, 'iShares Example Swap UCITS ETF'),
          ...fund(50, TOP_TEN_FUND, 'BlackRock Example ETF Fund'),
          ...fund(60, HIDDEN_SWAP, 'iShares Other UCITS ETF'),
        }),
      );
    }
    const lines = ISHARES_LINES[url.searchParams.get('portfolioId') ?? ''];
    const containersByNameMap = lines === undefined ? {} : { all: { dataPointsByNameMap: lines } };
    return Promise.resolve(
      Response.json({ componentsByNameMap: { holdings: { containersByNameMap } } }),
    );
  }) as typeof fetch;
  return { state, fetchIt };
}

let db: Database;
let send: Awaited<ReturnType<typeof openSignedIn>>['send'];
beforeEach(async () => {
  db = await openTestDb();
  ({ send } = await openSignedIn(db));
});

async function hold(funds: Record<string, number>, name = 'Sample ISA'): Promise<string> {
  const id = await createAccount(db, { ...SAMPLE_ACCOUNT, name });
  const items = Object.entries(funds).map(([isin, value]) => ({
    instrument: { kind: 'etf' as const, name: `Fund ${isin}`, symbol: null, isin, localId: isin },
    quantity: '1',
    cost: null,
    value,
  }));
  const date = '2026-12-20';
  await recordAccountData(
    db,
    { accountId: id, provider: 'sample', source: 'file' },
    { currency: 'GBP', holdings: { date, items } },
  );
  return id;
}

/** The job on a day, with what the managers' sites were asked. */
function jobOn(day: string, down = false) {
  const { state, fetchIt } = sites();
  state.down = down;
  const logged: string[] = [];
  const run = fundJob({
    db,
    log: (_, message) => void logged.push(message),
    now: () => new Date(`${day}T12:00:00Z`),
    fetch: fetchIt,
  });
  return run().then(() => ({ asked: state.asked, logged }));
}
const read = async () => OverlapAnswer.parse((await send('GET', '/overlap')).json);

describe('overlap', () => {
  it('reads the lists of both managers, funds inside funds too', async () => {
    await hold({ [VANGUARD_FUND]: 100_000, [ISHARES_FUND]: 50_000 });
    expect((await read()).parts.map((p) => p.waiting)).toEqual([true, true]);
    await jobOn('2026-12-21');
    const answer = await read();
    expect(answer).toMatchObject({
      total: 150_000,
      known: 150_000,
      companies: [
        { name: 'Alpha Inc', country: 'US', amount: 80_000, parts: 2 },
        { name: 'BETA', country: 'KR', amount: 19_500, parts: 1 },
      ],
      sectors: [
        { sector: 'technology', amount: 80_000 },
        { sector: 'bonds', amount: 48_000 },
        { sector: 'communication', amount: 19_500 },
        { sector: 'cash', amount: 2_500 },
      ],
      pairs: [{ percent: 50 }],
    });
    expect(answer.parts.map((p) => [p.asOf, p.waiting])).toEqual([
      ['2026-11-30', false],
      ['2026-12-18', false],
    ]);
  });

  it('has no list of a swap fund, or of one that shows its largest holdings only', async () => {
    await hold({ [SWAP_FUND]: 1000, [TOP_TEN_FUND]: 900, [HIDDEN_SWAP]: 800, IE00EXAMPLE9: 700 });
    await jobOn('2026-12-21');
    const { known, parts } = await read();
    expect(known).toBe(0);
    expect(parts.map((p) => [p.asOf, p.waiting])).toEqual(Array(4).fill([null, false]));
  });

  it('asks again after a week, or the next day after a failure, and keeps the old list', async () => {
    await hold({ [INNER_FUND]: 1000 });
    expect((await jobOn('2026-12-01')).asked).not.toHaveLength(0);
    expect((await jobOn('2026-12-07')).asked).toHaveLength(0);
    const failed = await jobOn('2026-12-08', true);
    expect(failed.logged[0]).toContain('Vanguard answered 503');
    expect((await read()).known).toBe(1000);
    expect((await jobOn('2026-12-08')).asked).toHaveLength(0);
    expect((await jobOn('2026-12-09')).asked).not.toHaveLength(0);
  });

  it('looks for an unknown fund once a month', async () => {
    await hold({ IE00EXAMPLE9: 1000 });
    await jobOn('2026-11-01');
    expect((await jobOn('2026-11-30')).asked).toHaveLength(0);
    expect((await jobOn('2026-12-01')).asked).not.toHaveLength(0);
  });

  it('uses the list of another fund for a pension or a fund with none', async () => {
    await hold({ [SWAP_FUND]: 1000 });
    const pension = { ...SAMPLE_ACCOUNT, name: 'Pension', type: 'pension_workplace' as const };
    await createAccount(db, pension);
    await createAccount(db, { ...SAMPLE_ACCOUNT, name: 'Cash', type: 'isa_cash' });
    await createAccount(db, { ...SAMPLE_ACCOUNT, name: 'Dollars', currency: 'USD' });
    await createAccount(db, { ...SAMPLE_ACCOUNT, name: 'Coins', type: 'crypto' });
    const before = await read();
    expect(before.parts.map((p) => p.of)).toEqual(['account', 'holding']);
    for (const { of, id } of before.parts) {
      const change = { of, id, standIn: 'sp500' };
      expect((await send('PUT', '/overlap/stand-in', change)).status).toBe(204);
    }
    await jobOn('2026-12-21');
    expect(await read()).toMatchObject({ known: 101_000, pairs: [{ percent: 100 }] });
    for (const { of, id } of before.parts) {
      await send('PUT', '/overlap/stand-in', { of, id, standIn: null });
    }
    expect((await read()).known).toBe(0);
  });

  it('refuses a stand-in that is not on the list, or for something that is not there', async () => {
    const change = { of: 'account', id: crypto.randomUUID(), standIn: 'sp500' };
    expect((await send('PUT', '/overlap/stand-in', change)).status).toBe(404);
    expect((await send('PUT', '/overlap/stand-in', { ...change, standIn: 'gold' })).status).toBe(
      400,
    );
  });

  it('says when a site changed, and stores nothing', async () => {
    await hold({ [INNER_FUND]: 1000 });
    const logged: string[] = [];
    const run = fundJob({
      db,
      log: (_, message) => void logged.push(message),
      now: () => new Date('2026-12-21T12:00:00Z'),
      fetch: () => Promise.resolve(Response.json({ new: 'shape' })),
    });
    await run();
    expect(logged).toHaveLength(2);
    const [row] = await db.select().from(fundLists).where(eq(fundLists.isin, INNER_FUND));
    expect(row).toMatchObject({ lines: null, failed: true });
  });

  it.each([
    ['United Kingdom', 'GB'],
    ['Germany', 'DE'],
    ['Hong Kong', 'HK'],
    ['Taiwan', 'TW'],
    ['TW', 'TW'],
    ['XE', null],
    ['European Union', null],
    [null, null],
  ])('reads the country %s as %s', (word, code) => expect(countryOf(word)).toBe(code));
});
