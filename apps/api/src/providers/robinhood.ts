import { isIsoDay, londonInstant, unitPriceOf, type CashFlowKind } from '@finance/core';
import { positiveCell, refMaker } from './cells';
import type { CsvRow } from './csv';
import { absolute, decimalText, isNegative, minorOf } from './numbers';
import {
  FileProblem,
  type FileContent,
  type FileReader,
  type ProviderCashFlow,
  type ProviderInstrument,
  type ProviderOrder,
  type ProviderShareMove,
} from './types';

/*
 * Robinhood's account activity report, in dollars and with days in the American order. Robinhood
 * does not describe it: the codes follow what several open-source importers read from real reports.
 */

const DOLLARS = 'USD';

const MONEY: ReadonlyMap<string, CashFlowKind> = new Map([
  ['CDIV', 'dividend'],
  ['MDIV', 'dividend'],
  ['INT', 'interest'],
  ['DTAX', 'tax'],
  ['GOLD', 'fee'],
  ['DFEE', 'fee'],
  ['AFEE', 'fee'],
]);
/** Units that came or went without money. A reverse split and a merger list both sides. */
const MOVES: ReadonlyMap<string, ProviderShareMove['kind']> = new Map([
  ['SPL', 'split'],
  ['SPR', 'swap'],
  ['MRGS', 'swap'],
  ['SXCH', 'swap'],
  ['CONV', 'swap'],
]);

/** "6/3/2024", the month first. */
function dayOf(row: CsvRow): string {
  const text = row.cell('Activity Date');
  const [, month = '', date = '', year = ''] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text) ?? [];
  const day = `${year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`;
  if (!isIsoDay(day)) {
    throw new FileProblem('Activity Date should be a date such as 12/31/2026.', row.line);
  }
  return day;
}

/** Cents: "$1,234.50", or "($1,234.50)" for money that went out. Null when the cell is empty. */
function amountOf(row: CsvRow): number | null {
  const text = row.cell('Amount');
  if (text === '') return null;
  const bare = text.replace(/[$,]/g, '').replace(/^\((.*)\)$/, '-$1');
  const amount = decimalText(bare);
  if (amount === null) throw new FileProblem('Amount should be an amount.', row.line);
  return minorOf(amount, DOLLARS);
}

/** An "S" after the number marks units that went out. */
function unitsOf(row: CsvRow): string {
  const text = row.cell('Quantity');
  const quantity = positiveCell(
    { ...row, cell: () => absolute(text).replace(/S$/, '') },
    'Quantity',
  );
  return text.endsWith('S') || isNegative(text) ? `-${quantity}` : quantity;
}

/** The company, which stands above its CUSIP. Other descriptions say what happened. */
const companyOf = (row: CsvRow) => /^(.+?)\s*CUSIP:/.exec(row.cell('Description'))?.[1];

function namesBySymbol(rows: readonly CsvRow[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of rows) {
    const name = companyOf(row);
    const symbol = row.cell('Instrument');
    if (name !== undefined && !names.has(symbol)) names.set(symbol, name);
  }
  return names;
}

export const robinhoodActivity: FileReader = {
  provider: 'robinhood',
  kind: 'Robinhood account activity report',
  columns: ['Activity Date', 'Instrument', 'Description', 'Trans Code', 'Quantity', 'Amount'],
  read(rows): FileContent {
    const orders: ProviderOrder[] = [];
    const shareMoves: ProviderShareMove[] = [];
    const cashFlows: ProviderCashFlow[] = [];
    const skipped: FileContent['skipped'] = [];
    const refOf = refMaker();
    const names = namesBySymbol(rows);
    const instrumentOf = (row: CsvRow): ProviderInstrument | null => {
      const symbol = row.cell('Instrument');
      const name = names.get(symbol) ?? symbol;
      const kind = /\bETF\b/i.test(name) ? 'etf' : 'share';
      return symbol === '' ? null : { kind, name, symbol, isin: null, localId: symbol };
    };
    for (const row of rows) {
      const code = row.cell('Trans Code');
      // The last row is a note.
      if (code === '' && row.cell('Activity Date') === '') continue;
      const date = dayOf(row);
      const amount = amountOf(row);
      const instrument = instrumentOf(row);
      const ref = () =>
        refOf(code, date, row.cell('Instrument'), row.cell('Quantity'), row.cell('Amount'));

      const move = MOVES.get(code);
      if (move !== undefined && instrument !== null) {
        shareMoves.push({ ref: ref(), instrument, kind: move, date, quantity: unitsOf(row) });
        continue;
      }
      if ((code === 'Buy' || code === 'Sell') && instrument !== null && amount !== null) {
        const quantity = absolute(unitsOf(row));
        const total = Math.abs(amount);
        orders.push({
          ref: ref(),
          instrument,
          side: code === 'Buy' ? 'buy' : 'sell',
          // The file gives the day only.
          executedAt: londonInstant(date, '12:00:00'),
          quantity,
          unitPrice: unitPriceOf({ amount: total, currency: DOLLARS }, quantity),
          priceCurrency: DOLLARS,
          total,
          fees: null,
        });
        continue;
      }
      const paid = amount !== null && amount < 0 ? 'withdrawal' : 'contribution';
      const kind = code === 'ACH' ? paid : MONEY.get(code);
      if (kind !== undefined && amount !== null) {
        if (amount !== 0) {
          cashFlows.push({ ref: ref(), kind, date, amount, instrument, note: null });
        }
        continue;
      }
      const [text = ''] = row.cell('Description').split('\n');
      skipped.push({ line: row.line, text: `${code} ${text}`.trim() });
    }
    return { data: { currency: DOLLARS, orders, shareMoves, cashFlows }, skipped };
  },
};
