import type { CashFlowKind, InstitutionId, InstrumentKind, OrderSide } from '@finance/core';
import type { CsvRow } from './csv';

/*
 * How a provider plugs in. A provider turns what a service or a file says into `AccountData`;
 * src/db/record.ts stores it. A provider never touches the database, so adding one is a file in
 * this folder and a line in registry.ts. docs/adding-a-provider.md has the steps.
 */

export interface ProviderInstrument {
  kind: InstrumentKind;
  name: string;
  symbol: string | null;
  /** The best identity: the same fund at two providers is then one instrument. */
  isin: string | null;
  /** The provider's own id, used when there is no ISIN. */
  localId: string;
}

export interface ProviderHolding {
  instrument: ProviderInstrument;
  /** Decimal text, above zero. */
  quantity: string;
  /** Minor units of the account's currency. Null: the provider does not say, never a guess. */
  cost: number | null;
  value: number | null;
}

export interface ProviderOrder {
  /** The provider's id of the order, the same from its API and its file. */
  ref: string;
  instrument: ProviderInstrument;
  side: OrderSide;
  executedAt: Date;
  quantity: string;
  /** In major units: a price in pence (GBX) is divided by 100 and `priceCurrency` is GBP. */
  unitPrice: string;
  priceCurrency: string;
  /** Minor units of the account's currency, fees included, never below zero. */
  total: number;
  fees: number | null;
}

export interface ProviderCashFlow {
  ref: string;
  kind: CashFlowKind;
  /** The London day. */
  date: string;
  /** Minor units of the account's currency: above zero into the account, below zero out. */
  amount: number;
  instrument: ProviderInstrument | null;
  note: string | null;
}

/** What one read or one file says about one account. Leave out what it does not cover. */
export interface AccountData {
  /** Must be the account's own currency. */
  currency: string;
  /** The account's value, cash included, on one or more days. */
  values?: { date: string; total: number; cash: number | null }[];
  /**
   * Everything held on a day. An empty list means nothing is held; left out means the source does
   * not say, and the stored holdings stay.
   */
  holdings?: { date: string; items: ProviderHolding[] };
  orders?: ProviderOrder[];
  cashFlows?: ProviderCashFlow[];
  /** The cash at the end of a day, where the source gives it apart from the account's value. */
  cashBalances?: { date: string; amount: number }[];
}

/** An account a connection can see. */
export interface ProviderAccount {
  /** The provider's id of the account; it never changes. */
  externalId: string;
  name: string;
  /** An id of INSTITUTIONS in @finance/core. */
  institution: string;
  data: AccountData;
}

/** A key or secret the person types in to connect. */
export interface CredentialField {
  key: string;
  label: string;
  /** Hidden while typed. */
  secret: boolean;
}

export interface FetchContext {
  credentials: Readonly<Record<string, string>>;
  /** What the last good read returned, or null on the first one. */
  cursor: unknown;
  now: Date;
  /** Use this one, not the global: tests replace it. */
  fetch: typeof fetch;
  signal: AbortSignal;
}

/** Reads accounts over the internet with a read-only key. */
export interface Connector {
  id: string;
  name: string;
  credentials: readonly CredentialField[];
  /** Everything new since `cursor`. Throws `ConnectorError`. */
  read(context: FetchContext): Promise<{ accounts: ProviderAccount[]; cursor: unknown }>;
}

/** What a file says about an account, and the rows whose kind the reader does not know. */
export interface FileContent {
  data: AccountData;
  skipped: { line: number; text: string }[];
}

/** Reads one kind of CSV file the person exported. */
export interface FileReader {
  /** What `localId` of an instrument belongs to: files of one provider share it. */
  provider: InstitutionId;
  /** Such as "AJ Bell transaction history". */
  kind: string;
  /** The columns that tell this file from others. */
  columns: readonly string[];
  /** Throws `FileProblem` when a row cannot be read. */
  read(rows: readonly CsvRow[]): FileContent;
}

export const CONNECTOR_PROBLEMS = ['key_refused', 'busy', 'unreachable', 'unexpected'] as const;
export type ConnectorProblem = (typeof CONNECTOR_PROBLEMS)[number];

/** A read that failed. Its message is logged, so it never holds a key or an answer's content. */
export class ConnectorError extends Error {
  override name = 'ConnectorError';
  constructor(
    readonly problem: ConnectorProblem,
    message: string,
    /** For `busy`: how long the provider asks to wait. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** A file that cannot be read. The person sees the message; `line` counts from 1. */
export class FileProblem extends Error {
  override name = 'FileProblem';
  constructor(
    message: string,
    readonly line?: number,
  ) {
    super(message);
  }
}
