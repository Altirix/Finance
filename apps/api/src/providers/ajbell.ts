import {
  londonInstant,
  unitPriceOf,
  type CashFlowKind,
  type InstrumentKind,
  type OrderSide,
} from '@finance/core';
import { dateCell, positiveCell, poundsCell, refMaker } from './cells';
import type { CsvRow } from './csv';
import type {
  FileContent,
  FileReader,
  ProviderCashFlow,
  ProviderInstrument,
  ProviderOrder,
} from './types';

/*
 * AJ Bell's two exports. The transaction history has what was bought and sold; the cash statement
 * has payments in, dividends, charges and the cash balance. Neither gives an ISIN or a ticker.
 */

/** "Example Income I Inc" pays its income out. "Example Inc" is an American company. */
const INCOME_UNITS = /(\b([A-Z]\d?|GBP|Dist|Gross|Net|Equity|Income|Bond)|£) Inc$/;

function kindOf(name: string): InstrumentKind {
  if (/\b(ETF|ETC|UCITS)\b/i.test(name)) return 'etf';
  if (/\b(Fund|Acc|OEIC)\b/i.test(name) || INCOME_UNITS.test(name)) return 'fund';
  return 'share';
}

function instrumentOf(cell: string): ProviderInstrument {
  const name = cell.replace(/\s+/g, ' ');
  return { kind: kindOf(name), name, symbol: null, isin: null, localId: name.toUpperCase() };
}

interface Move {
  pattern: RegExp;
  side: OrderSide;
  /** Investments that came or went without cash: the same amount is a transfer, so cash stays. */
  transfer?: 'transfer_in' | 'transfer_out';
  swap?: true;
}

const MOVES: readonly Move[] = [
  { pattern: /^(purchase|buy)\b/i, side: 'buy' },
  { pattern: /^(sale|sell)\b/i, side: 'sell' },
  { pattern: /^transfer in\b/i, side: 'buy', transfer: 'transfer_in' },
  { pattern: /^transfer out\b/i, side: 'sell', transfer: 'transfer_out' },
  // A company or fund changed: the old holding goes out and the new one comes in.
  { pattern: /^receipt of stock\b/i, side: 'buy', swap: true },
  { pattern: /^removal of stock\b/i, side: 'sell', swap: true },
];

/** The provider's reference, or "" for the "-" it writes when there is none. */
const referenceOf = (row: CsvRow) => row.cell('Reference').replace(/^-$/, '');

export const ajBellTransactions: FileReader = {
  provider: 'ajbell',
  kind: 'AJ Bell transaction history',
  columns: ['Date', 'Transaction', 'Description', 'Quantity', 'Amount (GBP)', 'Reference'],
  read(rows): FileContent {
    const orders: ProviderOrder[] = [];
    const cashFlows: ProviderCashFlow[] = [];
    const skipped: FileContent['skipped'] = [];
    const refOf = refMaker();
    for (const row of rows) {
      const type = row.cell('Transaction');
      const name = row.cell('Description');
      const move = MOVES.find((m) => m.pattern.test(type));
      if (move === undefined) {
        skipped.push({ line: row.line, text: `${type} ${name}`.trim() });
        continue;
      }
      const { day } = dateCell(row, 'Date');
      const quantity = positiveCell(row, 'Quantity');
      const total = Math.abs(poundsCell(row, 'Amount (GBP)'));
      const reference = referenceOf(row);
      const ref =
        reference === '' ? refOf(move.side, day, name, quantity, total) : refOf(reference);
      const instrument = instrumentOf(name);
      orders.push({
        ref,
        instrument,
        side: move.side,
        // The file gives the day only.
        executedAt: londonInstant(day, '12:00:00'),
        quantity,
        unitPrice: unitPriceOf({ amount: total, currency: 'GBP' }, quantity),
        priceCurrency: 'GBP',
        total,
        fees: null,
        ...(move.swap && { swap: true }),
      });
      if (move.transfer !== undefined && total > 0) {
        cashFlows.push({
          ref: `${ref}|transfer`,
          kind: move.transfer,
          date: day,
          amount: move.side === 'buy' ? total : -total,
          instrument,
          note: null,
        });
      }
    }
    return { data: { currency: 'GBP', orders, cashFlows }, skipped };
  },
};

/** The first pattern that fits names the kind; `sign` keeps a refund from being read as a payment. */
const FLOWS: readonly { pattern: RegExp; kind: CashFlowKind; sign?: 1 | -1 }[] = [
  { pattern: /\btax (relief|reclaim)\b/i, kind: 'tax_relief', sign: 1 },
  { pattern: /\b(government|LISA|lifetime ISA) bonus\b/i, kind: 'government_bonus' },
  { pattern: /\bemployer\b.*\bcontribution\b/i, kind: 'employer_contribution', sign: 1 },
  { pattern: /^div(idend)?\b/i, kind: 'dividend' },
  { pattern: /\binterest\b/i, kind: 'interest' },
  { pattern: /\b(withholding tax|stamp duty)\b/i, kind: 'tax' },
  { pattern: /\b(charges?|fees?|commission)\b/i, kind: 'fee' },
  { pattern: /\btransfer\b/i, kind: 'transfer_in', sign: 1 },
  { pattern: /\btransfer\b/i, kind: 'transfer_out', sign: -1 },
  { pattern: /\b(subscription|contribution)\b/i, kind: 'contribution', sign: 1 },
  { pattern: /\bwithdrawal\b/i, kind: 'withdrawal', sign: -1 },
];

/** Already in the transaction history. */
const TRADE = /^(purchase|sale)\b/i;

export const ajBellCash: FileReader = {
  provider: 'ajbell',
  kind: 'AJ Bell cash statement',
  columns: ['Date', 'Description', 'Reference', 'Receipt (GBP)', 'Payment (GBP)', 'Balance (GBP)'],
  read(rows): FileContent {
    const cashFlows: ProviderCashFlow[] = [];
    const skipped: FileContent['skipped'] = [];
    const refOf = refMaker();
    const lines = rows.map((row) => ({
      day: dateCell(row, 'Date').day,
      // A payment has a minus sign in some exports and none in others.
      amount:
        Math.abs(poundsCell(row, 'Receipt (GBP)')) - Math.abs(poundsCell(row, 'Payment (GBP)')),
      balance: poundsCell(row, 'Balance (GBP)'),
    }));
    rows.forEach((row, i) => {
      const { day, amount } = lines[i] as (typeof lines)[number];
      const text = row.cell('Description').replace(/\s+/g, ' ');
      if (amount === 0 || TRADE.test(text)) return;
      const flow = FLOWS.find(
        (f) => f.pattern.test(text) && (f.sign === undefined || f.sign === Math.sign(amount)),
      );
      if (flow === undefined) {
        skipped.push({ line: row.line, text });
        return;
      }
      cashFlows.push({
        ref: refOf('cash', day, referenceOf(row), text, amount),
        kind: flow.kind,
        date: day,
        amount,
        instrument: null,
        note: text,
      });
    });
    return {
      data: { currency: 'GBP', cashFlows, cashBalances: endOfDay(lines) },
      skipped,
    };
  },
};

/** The last balance of each day. The running balance tells which end of the file is the newest. */
function endOfDay(lines: readonly { day: string; amount: number; balance: number }[]) {
  let newestFirst = 0;
  let oldestFirst = 0;
  for (let i = 1; i < lines.length; i += 1) {
    const above = lines[i - 1] as (typeof lines)[number];
    const below = lines[i] as (typeof lines)[number];
    if (above.balance === below.balance + above.amount) newestFirst += 1;
    if (below.balance === above.balance + below.amount) oldestFirst += 1;
  }
  const inOrder = oldestFirst > newestFirst ? lines : [...lines].reverse();
  const last = new Map(inOrder.map((l) => [l.day, l.balance]));
  return [...last].map(([date, amount]) => ({ date, amount }));
}
