import { londonDay, multiplyDecimals, type InstrumentKind } from '@finance/core';
import { positiveCell, refMaker } from './cells';
import type { CsvRow } from './csv';
import { decimalText, minorOf, POUNDS } from './numbers';
import {
  FileProblem,
  type FileContent,
  type FileReader,
  type ProviderCashFlow,
  type ProviderInstrument,
  type ProviderOrder,
} from './types';

/*
 * Freetrade's activity feed, one CSV for each account. Amounts are in the account's currency, and
 * times are in UTC. It gives no cash balance, so the account's value is its investments only.
 */

/** Documents, which move no money. */
const DOCUMENTS = new Set(['MONTHLY_STATEMENT', 'TAX_CERTIFICATE']);

/** An empty cell is zero. */
function amountCell(row: CsvRow, column: string): string {
  const text = row.cell(column);
  const amount = text === '' ? '0' : decimalText(text);
  if (amount === null) throw new FileProblem(`${column} should be an amount.`, row.line);
  return amount;
}

/** The column was renamed: older files have the short name. */
function totalOf(row: CsvRow): number {
  const [column = ''] = ['Total Amount in Account Currency', 'Total Amount'].filter(
    (name) => row.cell(name) !== '',
  );
  if (column === '') throw new FileProblem('Total Amount should be an amount.', row.line);
  return Math.abs(minorOf(amountCell(row, column)));
}

/** The tax held back from a dividend, in pence. It is given in the currency of the share. */
function taxOf(row: CsvRow): number {
  const amount = amountCell(row, 'Dividend Withheld Tax Amount');
  const rate = row.cell('Instrument Currency') === POUNDS ? '1' : amountCell(row, 'Base FX Rate');
  return Math.abs(minorOf(multiplyDecimals(amount, rate)));
}

function timeOf(row: CsvRow): Date {
  const text = row.cell('Timestamp');
  const at = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(text)
    ? new Date(text.endsWith('Z') ? text : `${text}Z`)
    : null;
  if (at === null || Number.isNaN(at.getTime())) {
    throw new FileProblem('Timestamp should be a time such as 2026-12-01T10:00:00Z.', row.line);
  }
  return at;
}

const kindOf = (name: string): InstrumentKind =>
  /\b(ETF|ETC|UCITS)\b/i.test(name) ? 'etf' : 'share';

function instrumentOf(row: CsvRow): ProviderInstrument {
  const isin = row.cell('ISIN');
  const symbol = row.cell('Ticker');
  const localId = isin || symbol;
  if (localId === '') throw new FileProblem('ISIN is empty.', row.line);
  const name = row.cell('Title') || symbol || isin;
  return { kind: kindOf(name), name, symbol: symbol || null, isin: isin || null, localId };
}

const MONEY = new Map([
  ['TOP_UP', { kind: 'contribution', sign: 1 }],
  ['WITHDRAWAL', { kind: 'withdrawal', sign: -1 }],
  ['INTEREST_FROM_CASH', { kind: 'interest', sign: 1 }],
] as const);

export const freetradeActivity: FileReader = {
  provider: 'freetrade',
  kind: 'Freetrade activity feed',
  columns: [
    'Title',
    'Type',
    'Timestamp',
    'Account Currency',
    'Buy / Sell',
    'ISIN',
    'Price per Share in Account Currency',
    'Quantity',
    'Order ID',
  ],
  read(rows): FileContent {
    const orders: ProviderOrder[] = [];
    const cashFlows: ProviderCashFlow[] = [];
    const skipped: FileContent['skipped'] = [];
    const refOf = refMaker();
    for (const row of rows) {
      const type = row.cell('Type');
      if (DOCUMENTS.has(type)) continue;
      const money = MONEY.get(type as 'TOP_UP');
      const isOrder = type === 'ORDER' || type === 'FREESHARE_ORDER';
      const side = row.cell('Buy / Sell').toLowerCase();
      if (
        (money === undefined && !isOrder && type !== 'DIVIDEND') ||
        (isOrder && side !== 'buy' && side !== 'sell')
      ) {
        skipped.push({ line: row.line, text: `${type} ${row.cell('Title')}`.trim() });
        continue;
      }
      if (row.cell('Account Currency') !== POUNDS) {
        throw new FileProblem('Only accounts in pounds can be imported.', row.line);
      }
      const at = timeOf(row);
      const date = londonDay(at);

      if (isOrder) {
        const free = type === 'FREESHARE_ORDER';
        const fees = ['Stamp Duty', 'FX Fee Amount'].map((c) => minorOf(amountCell(row, c)));
        const id = row.cell('Order ID');
        const quantity = positiveCell(row, 'Quantity');
        orders.push({
          ref: refOf('order', id || `${at.toISOString()}|${row.cell('ISIN')}|${quantity}`),
          instrument: instrumentOf(row),
          side: side === 'buy' ? 'buy' : 'sell',
          executedAt: at,
          quantity,
          unitPrice: amountCell(row, 'Price per Share in Account Currency'),
          priceCurrency: POUNDS,
          // A free share cost nothing.
          total: free ? 0 : totalOf(row),
          fees: free ? 0 : fees.reduce((sum, fee) => sum + fee, 0),
        });
        continue;
      }

      const total = totalOf(row);
      const ref = refOf(type.toLowerCase(), at.toISOString(), row.cell('ISIN'), total);
      if (money !== undefined) {
        if (total === 0) continue;
        const { kind, sign } = money;
        cashFlows.push({ ref, kind, date, amount: sign * total, instrument: null, note: null });
        continue;
      }
      // What arrived is after tax: the dividend and its tax are two payments.
      const instrument = instrumentOf(row);
      const tax = taxOf(row);
      const note = null;
      if (total + tax > 0) {
        cashFlows.push({ ref, kind: 'dividend', date, amount: total + tax, instrument, note });
      }
      if (tax > 0) {
        cashFlows.push({ ref: `${ref}|tax`, kind: 'tax', date, amount: -tax, instrument, note });
      }
    }
    return { data: { currency: POUNDS, orders, cashFlows }, skipped };
  },
};
