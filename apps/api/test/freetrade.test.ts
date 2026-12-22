import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readImportFile } from '../src/imports/read-file';

const FILE = readFileSync(new URL('fixtures/freetrade-activity.csv', import.meta.url), 'utf8');
const read = (text: string, institution = 'freetrade') =>
  readImportFile({ name: 'feed.csv', bytes: new TextEncoder().encode(text) }, institution);
/** The header and one row, with some of its text replaced. */
function rowWith(row: string, from: string, to: string): string {
  const lines = FILE.split('\n');
  const line = lines.find((l) => l.includes(row)) ?? '';
  return `${lines[0]}\n${line.replace(from, to)}\n`;
}

describe('the Freetrade activity feed', () => {
  it('reads orders', () => {
    const { data, reader } = read(FILE);
    expect(reader.kind).toBe('Freetrade activity feed');
    expect(data.orders).toMatchObject([
      { ref: 'order|MADEUP0003', side: 'sell', quantity: '5', unitPrice: '10', total: 5000 },
      {
        ref: 'order|MADEUP0002',
        executedAt: new Date('2026-12-03T15:00:00.123Z'),
        instrument: { kind: 'share', name: 'Example Corp', symbol: 'EXMP', isin: 'US0000000002' },
        priceCurrency: 'GBP',
        total: 10_099,
        fees: 99,
      },
      { instrument: { kind: 'etf' }, side: 'buy', total: 10_050, fees: 50 },
      { ref: 'order|MADEUP0000', unitPrice: '4', total: 0, fees: 0 },
    ]);
  });

  it('reads payments, and the tax on a dividend apart', () => {
    const { data, skipped } = read(FILE);
    expect(data.cashFlows?.map((f) => [f.kind, f.date, f.amount])).toEqual([
      ['dividend', '2026-12-10', 800],
      ['tax', '2026-12-10', -120],
      ['interest', '2026-12-05', 123],
      ['withdrawal', '2026-12-01', -2000],
      ['contribution', '2026-12-01', 30_000],
    ]);
    expect(skipped).toEqual([{ line: 11, text: 'STOCK_SPLIT Example plc' }]);
  });

  it('reads a file with the older name of the total, and an order without an id', () => {
    const older = FILE.replace('Total Amount in Account Currency', 'Total Amount');
    expect(read(older).data).toEqual(read(FILE).data);
    const { data } = read(rowWith('MADEUP0001', 'MADEUP0001', ''));
    expect(data.orders?.[0]?.ref).toBe('order|2026-12-02T10:30:00.000Z|IE00EXAMPL12|10');
  });

  it.each([
    ['MADEUP0001', 'GBP', 'USD', 'accounts in pounds'],
    ['MADEUP0001', '2026-12-02T', '02/12/2026 ', 'Timestamp'],
    ['MADEUP0001', '100.50', '', 'Total Amount'],
    ['MADEUP0001', '100.50', 'lots', 'Total Amount'],
    ['MADEUP0001', 'EXWD,IE00EXAMPL12', ',', 'ISIN'],
  ])('refuses a row it cannot read: %s, %s to "%s"', (row, from, to, message) => {
    expect(() => read(rowWith(row, from, to))).toThrow(message);
  });

  it('is refused on an account at another provider', () => {
    expect(() => read(FILE, 'ajbell')).toThrow('the account is at AJ Bell');
  });
});
