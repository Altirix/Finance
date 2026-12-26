import type {
  AccountType,
  CashFlowKind,
  ConnectionProblem,
  InstrumentKind,
  InstitutionId,
  OrderSide,
  ShareMoveKind,
  SpendingCategory,
  SignInStep,
} from '@finance/core';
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
  /**
   * One side of a merger, which a file lists like a purchase or sale. Beside a connection it is
   * stored as units that moved, so it takes the cost along.
   */
  swap?: true;
}

/** Units that came or went without money: a share split, or one side of a merger. */
export interface ProviderShareMove {
  ref: string;
  instrument: ProviderInstrument;
  kind: ShareMoveKind;
  /** The London day. */
  date: string;
  /** Decimal text: above zero came in, below zero went out. */
  quantity: string;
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

/** Money that a bank account paid or got. */
export interface ProviderBankPayment {
  ref: string;
  /** The London day. */
  date: string;
  /** Minor units of the account's currency: above zero into the account, below zero out. */
  amount: number;
  /** Who was paid or who paid, as the bank names them. */
  payee: string;
  /** The rest of what the bank says, such as a reference. */
  detail: string | null;
  /** What the bank calls it; null when it does not say. */
  category: SpendingCategory | null;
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
  shareMoves?: ProviderShareMove[];
  cashFlows?: ProviderCashFlow[];
  /** Everything a bank account paid and got. Its interest is a cash flow as well. */
  bankPayments?: ProviderBankPayment[];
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
  /** When the provider tells. Left out, it is the usual one of the institution. */
  type?: AccountType | undefined;
  data: AccountData;
  /** This account could not be read, while others could. Its `data` is then empty. */
  problem?: ConnectionProblem;
}

/** A key or secret the person types in to connect. */
export interface CredentialField {
  key: string;
  label: string;
  /** Hidden while typed. */
  secret: boolean;
}

export interface ReadContext {
  credentials: Readonly<Record<string, string>>;
  now: Date;
  /** Stores renewed credentials at once, for a provider whose old ones stop working then. */
  keep: (credentials: Readonly<Record<string, string>>) => Promise<void>;
  /** Use this one, not the global: tests replace it. */
  fetch: typeof fetch;
  signal: AbortSignal;
  /** A pause between requests, to stay under the provider's limits. Rejects when stopped. */
  wait: (ms: number) => Promise<void>;
}

export interface HistoryContext extends ReadContext {
  /** What the last `readHistory` returned, or null on the first one. */
  cursor: unknown;
  /** The accounts of this connection. */
  accounts: readonly { externalId: string; currency: string }[];
}

export interface HistoryPart {
  accounts: { externalId: string; data: AccountData }[];
  /** Stored after the data, so a read that stops goes on from here. Never put a key in it. */
  cursor: unknown;
  /** True: call again for the next part. */
  more: boolean;
}

/**
 * A sign-in at the provider's own site, for one that gives no key to paste. The person types in the
 * `credentials` of an app that they registered there, goes to the provider, and comes back with a
 * code.
 */
export interface ProviderSignIn {
  /** The provider's page to go to, or what the person has to choose from first. */
  start(
    context: ReadContext,
    options: { state: string; returnUrl: string; choice: string | null },
  ): Promise<SignInStep>;
  /** Turns the code into everything that `readNow` needs: it is stored in place of what was typed. */
  finish(
    context: ReadContext,
    options: { code: string; returnUrl: string },
  ): Promise<Record<string, string>>;
  /** When the access ends, from what `finish` gave. Leave it out when the provider does not say. */
  endsAt?(credentials: Readonly<Record<string, string>>): Date;
}

/** Reads accounts over the internet with a view-only key. */
export interface Connector {
  id: string;
  name: string;
  usualType: AccountType;
  /** Who holds the accounts it reads. Leave it out when that is only the provider itself. */
  reads?: readonly InstitutionId[];
  /** One key reads several accounts, and more can come later. They keep the provider's names. */
  manyAccounts?: boolean;
  /** The person can have more accounts there, and each needs a connection with its own key. */
  keyPerAccount?: boolean;
  /** What is typed in is public, such as an address, so the form does not speak of a key. */
  keyless?: boolean;
  /** Not tried with a real account yet: the form says so. Take it off after the first good read. */
  untested?: boolean;
  credentials: readonly CredentialField[];
  signIn?: ProviderSignIn;
  /** How to make a view-only key, one step a line. The person reads them. */
  steps: readonly string[];
  /**
   * What every account holds and is worth now. It answers in seconds: the person waits for it when
   * they connect. Refuses a key that can do more than read, where the provider tells.
   * Throws `ConnectorError`.
   */
  readNow(context: ReadContext): Promise<ProviderAccount[]>;
  /** The next part of the orders and cash flows. It runs in the background and may be slow. */
  readHistory?(context: HistoryContext): Promise<HistoryPart>;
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

/** A read that failed. Its message is logged, so it never holds a key or an answer's content. */
export class ConnectorError extends Error {
  override name = 'ConnectorError';
  constructor(
    readonly problem: ConnectionProblem,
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
