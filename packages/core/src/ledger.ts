/*
 * The words of the ledger, shared by the database, the providers and the screens.
 */

export const INSTRUMENT_KINDS = ['share', 'etf', 'fund', 'bond', 'crypto', 'other'] as const;
export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number];

export const ORDER_SIDES = ['buy', 'sell'] as const;
export type OrderSide = (typeof ORDER_SIDES)[number];

/**
 * Why units came or went without money.
 *
 * - `split`: more or fewer units of the same holding.
 * - `swap`: one side of a change of one holding into another, as in a merger.
 */
export const SHARE_MOVE_KINDS = ['split', 'swap'] as const;
export type ShareMoveKind = (typeof SHARE_MOVE_KINDS)[number];

/**
 * Why money moved into or out of an account. The amount is signed: above zero is into the account.
 *
 * - `contribution` and `withdrawal`: your own money. A contribution counts against an allowance.
 * - `employer_contribution`, `tax_relief`, `government_bonus`: money added for you. It is paid in,
 *   not growth.
 * - `transfer_in` and `transfer_out`: a move between providers (one ISA or pension to another). Neither growth nor a new payment, and it uses no allowance.
 * - `dividend`, `interest`, `fee`, `tax`: part of the return.
 */
export const CASH_FLOW_KINDS = [
  'contribution',
  'withdrawal',
  'employer_contribution',
  'tax_relief',
  'government_bonus',
  'transfer_in',
  'transfer_out',
  'dividend',
  'interest',
  'fee',
  'tax',
] as const;
export type CashFlowKind = (typeof CASH_FLOW_KINDS)[number];

/** The kinds that are paid in or taken out, and not part of the return. */
export const PAYMENT_KINDS = [
  'contribution',
  'withdrawal',
  'employer_contribution',
  'tax_relief',
  'government_bonus',
  'transfer_in',
  'transfer_out',
] as const satisfies readonly CashFlowKind[];

/** What the person can record and correct: payments, and the interest that may be taxed. */
export const ENTRY_KINDS = [
  ...PAYMENT_KINDS,
  'interest',
] as const satisfies readonly CashFlowKind[];
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const isEntryKind = (kind: CashFlowKind): kind is EntryKind =>
  (ENTRY_KINDS as readonly CashFlowKind[]).includes(kind);

const PAID_IN: ReadonlySet<CashFlowKind> = new Set(PAYMENT_KINDS);

/** True for the kinds whose amount is below zero: money that leaves the account. */
export const isMoneyOut = (kind: EntryKind): boolean =>
  kind === 'withdrawal' || kind === 'transfer_out';

/** True for money put in or taken out, false for what the investments earned or cost. */
export const isExternalFlow = (kind: CashFlowKind): boolean => PAID_IN.has(kind);

/** Where a stored value or order came from. A typed-in value is never replaced by the others. */
export const DATA_SOURCES = ['manual', 'connection', 'file', 'prices'] as const;
export type DataSource = (typeof DATA_SOURCES)[number];
