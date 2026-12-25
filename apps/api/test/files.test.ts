import { describe, expect, it } from 'vitest';
import { ajBellCash, ajBellTransactions } from '../src/providers/ajbell';
import { readCsv } from '../src/providers/csv';
import { investEngineTrades } from '../src/providers/investengine';
import type { FileReader } from '../src/providers/types';
import { readImportFile } from '../src/imports/read-file';
import { fixture } from './support';

const bytes = (text: string) => new TextEncoder().encode(text);
const read = (reader: FileReader, text: string) => reader.read(readCsv(bytes(text)).rows);

describe('readCsv', () => {
  it('reads quotes, line breaks in a cell, blank lines and a byte order mark', () => {
    const { columns, rows } = readCsv(bytes('\uFEFFa,b\r\n\r\n"x, ""y""\nz", 2 \r\n3\r\n'));
    expect(columns).toEqual(['a', 'b']);
    expect(rows.map((r) => [r.line, r.cell('a'), r.cell('b')])).toEqual([
      [3, 'x, "y"\nz', '2'],
      [5, '3', ''],
    ]);
    expect(rows[0]?.cell('no such column')).toBe('');
  });

  it('reads the pound sign of an old Windows file', () => {
    const file = Uint8Array.from([...'a\n'].map((c) => c.charCodeAt(0)).concat(0xa3, 0x35));
    expect(readCsv(file).rows[0]?.cell('a')).toBe('£5');
  });

  it.each(['', 'a\n"x', 'a\n"x"y', 'a\nx"y"'])('refuses %j', (text) => {
    expect(() => readCsv(bytes(text))).toThrow();
  });
});

describe('InvestEngine', () => {
  it('reads orders, and keeps equal ones apart', () => {
    const { data, skipped } = read(investEngineTrades, fixture('investengine-trades.csv'));
    expect(skipped).toEqual([]);
    expect(data.orders).toHaveLength(5);
    expect(new Set(data.orders?.map((o) => o.ref)).size).toBe(5);
    expect(data.orders?.[0]).toMatchObject({
      side: 'buy',
      quantity: '10.5',
      unitPrice: '100',
      total: 105_000,
      instrument: { name: 'Example World ETF', isin: 'IE00EXAMPL12' },
      executedAt: new Date('2026-12-01T15:18:12Z'),
    });
  });

  it('says which line is wrong, and leaves out rows it does not know', () => {
    const header = fixture('investengine-trades.csv').split('\n')[0] ?? '';
    const row = (type: string, amount: string) =>
      `${header}\nA / ISIN IE00EXAMPL12,${type},1,£1,${amount},01/12/26 10:00:00,,`;
    expect(() => read(investEngineTrades, row('Buy', '$1'))).toThrow('amount in pounds');
    expect(read(investEngineTrades, row('Split', '£0')).skipped).toEqual([
      { line: 2, text: 'Split A / ISIN IE00EXAMPL12' },
    ]);
  });
});

describe('AJ Bell', () => {
  it('reads orders; a holding moved in brings its value along', () => {
    const { data } = read(ajBellTransactions, fixture('ajbell-transactions.csv'));
    expect(data.orders?.map((o) => [o.ref, o.side, o.total, o.unitPrice])).toEqual([
      ['SAMPLE04', 'sell', 6_000, '6'],
      ['SAMPLE03', 'buy', 15_000, '5'],
      ['SAMPLE02', 'buy', 22_271, '44.542'],
      ['SAMPLE01', 'buy', 40_000, '4'],
    ]);
    expect(data.cashFlows).toMatchObject([{ kind: 'transfer_in', amount: 40_000 }]);
  });

  it('tells a fund that pays its income out from an American company', () => {
    const header = fixture('ajbell-transactions.csv').split('\n')[0] ?? '';
    const names = [
      ['Example Inc', 'share'],
      ['Example Inc Class A', 'share'],
      ['Example Income I Inc', 'fund'],
      ['Example World Index £ Inc', 'fund'],
      ['Example Bond Fund Acc', 'fund'],
      ['Example World UCITS ETF GBP Inc', 'etf'],
    ];
    const columns = header.trim().split(',');
    const line = (name: string | undefined) => {
      const cells: Record<string, string> = {
        Date: '01/12/2026',
        Transaction: 'Purchase',
        Description: name ?? '',
        Quantity: '1',
        'Amount (GBP)': '10.00',
      };
      return columns.map((c) => cells[c.replaceAll('"', '')] ?? '-').join(',');
    };
    const { data } = read(ajBellTransactions, [header, ...names.map(([n]) => line(n))].join('\n'));
    expect(data.orders?.map((o) => [o.instrument.name, o.instrument.kind])).toEqual(names);
  });

  it('reads payments, charges and the balance at the end of each day', () => {
    const { data, skipped } = read(ajBellCash, fixture('ajbell-cash.csv'));
    expect(skipped).toEqual([]);
    expect(data.cashFlows?.map((f) => [f.date, f.kind, f.amount])).toEqual([
      ['2026-12-14', 'dividend', 212],
      ['2026-12-14', 'fee', -2],
      ['2026-12-11', 'fee', -355],
      ['2026-12-01', 'contribution', 50_000],
      ['2026-12-01', 'contribution', 50_000],
    ]);
    expect(new Set(data.cashFlows?.map((f) => f.ref)).size).toBe(5);
    const balances = new Map(data.cashBalances?.map((b) => [b.date, b.amount]));
    expect(balances.get('2026-12-01')).toBe(100_000);
    expect(balances.get('2026-12-14')).toBe(62_584);
  });

  it('gives the same refs and balances when the file starts with the oldest row', () => {
    const [header = '', ...rows] = fixture('ajbell-cash.csv').trim().split('\n');
    const newest = read(ajBellCash, [header, ...rows].join('\n')).data;
    const oldest = read(ajBellCash, [header, ...rows.reverse()].join('\n')).data;
    const sorted = (data: typeof newest) => ({
      refs: data.cashFlows?.map((f) => f.ref).sort(),
      balances: data.cashBalances?.map((b) => `${b.date} ${b.amount}`).sort(),
    });
    expect(sorted(oldest)).toEqual(sorted(newest));
  });

  it.each([
    ['Tax relief', 100, 'tax_relief'],
    ['Government bonus', 100, 'government_bonus'],
    ['Employer contribution', 100, 'employer_contribution'],
    ['Contribution', 100, 'contribution'],
    ['Transfer Value', 100, 'transfer_in'],
    ['Transfer out', -100, 'transfer_out'],
    ['Gross interest to 31/12/26', 1, 'interest'],
    ['Withdrawal', -100, 'withdrawal'],
  ])('knows %s', (text, amount, kind) => {
    const file =
      'Date,Description,Reference,Settlement date,Receipt (GBP),Payment (GBP),Balance (GBP)\n' +
      `01/12/2026,${text},-,-,${Math.max(amount, 0)},${Math.min(amount, 0)},0`;
    expect(read(ajBellCash, file).data.cashFlows).toMatchObject([{ kind, amount: amount * 100 }]);
  });

  it('leaves out a payment it does not know', () => {
    const file =
      'Date,Description,Reference,Settlement date,Receipt (GBP),Payment (GBP),Balance (GBP)\n' +
      '01/12/2026,Something new,-,-,1,0,1';
    expect(read(ajBellCash, file)).toMatchObject({
      data: { cashFlows: [] },
      skipped: [{ line: 2, text: 'Something new' }],
    });
  });
});

describe('readImportFile', () => {
  const file = { name: 'trades.csv', bytes: bytes(fixture('investengine-trades.csv')) };
  it('refuses a file of another provider, an unknown one and a spreadsheet', () => {
    expect(() => readImportFile(file, 'ajbell')).toThrow('the account is at AJ Bell');
    expect(() => readImportFile({ name: 'x.csv', bytes: bytes('a,b\n1,2') }, 'ajbell')).toThrow(
      'x.csv: The columns',
    );
    expect(() => readImportFile({ name: 'x.xlsx', bytes: bytes('PK..') }, 'ajbell')).toThrow(
      'Export it as CSV',
    );
  });
});
