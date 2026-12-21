import { londonInstant } from '@finance/core';
import { dateCell, positiveCell, poundsCell, refMaker } from './cells';
import {
  FileProblem,
  type FileContent,
  type FileReader,
  type ProviderCashFlow,
  type ProviderInstrument,
  type ProviderOrder,
} from './types';

/** "Example World ETF / ISIN IE00EXAMPL12" */
const SECURITY = /^(.+?) \/ ISIN ([A-Z]{2}[A-Z0-9]{9}\d)$/;

/**
 * InvestEngine's trading statement (Reports, Trading statement, CSV), one file for each portfolio.
 * It has no order ids and no cash: payments in and fees are in a separate cash statement.
 */
export const investEngineTrades: FileReader = {
  provider: 'investengine',
  kind: 'InvestEngine trading statement',
  columns: [
    'Security / ISIN',
    'Transaction Type',
    'Quantity',
    'Share Price',
    'Total Trade Value',
    'Trade Date/Time',
  ],
  read(rows): FileContent {
    const orders: ProviderOrder[] = [];
    const cashFlows: ProviderCashFlow[] = [];
    const skipped: FileContent['skipped'] = [];
    const refOf = refMaker();
    for (const row of rows) {
      const type = row.cell('Transaction Type').toLowerCase();
      if (type !== 'buy' && type !== 'sell' && type !== 'dividend') {
        skipped.push({
          line: row.line,
          text: `${row.cell('Transaction Type')} ${row.cell('Security / ISIN')}`.trim(),
        });
        continue;
      }
      const [, name, isin] = SECURITY.exec(row.cell('Security / ISIN')) ?? [];
      if (name === undefined || isin === undefined) {
        throw new FileProblem('Security / ISIN should end with an ISIN.', row.line);
      }
      const instrument: ProviderInstrument = {
        kind: 'etf',
        name,
        symbol: null,
        isin,
        localId: isin,
      };
      const { day, time } = dateCell(row, 'Trade Date/Time');
      const total = Math.abs(poundsCell(row, 'Total Trade Value'));
      if (type === 'dividend') {
        if (total === 0) continue;
        cashFlows.push({
          ref: refOf('dividend', isin, day, total),
          kind: 'dividend',
          date: day,
          amount: total,
          instrument,
          note: null,
        });
        continue;
      }
      const quantity = positiveCell(row, 'Quantity');
      const clock = time ?? '12:00:00';
      orders.push({
        ref: refOf(type, isin, day, clock, quantity, total),
        instrument,
        side: type,
        executedAt: londonInstant(day, clock),
        quantity,
        unitPrice: positiveCell(row, 'Share Price'),
        priceCurrency: 'GBP',
        total,
        fees: null,
      });
    }
    return { data: { currency: 'GBP', orders, cashFlows }, skipped };
  },
};
