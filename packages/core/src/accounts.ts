import { ownEntry } from './lookup';

/** What an account is for tax and grouping. Stored as text: rename the label, never the key. */
export const ACCOUNT_TYPES = [
  'isa_stocks',
  'isa_cash',
  'isa_lifetime',
  'pension_workplace',
  'pension_personal',
  'general',
  'crypto',
  'savings',
  'current',
  'home',
  'other_owned',
  'mortgage',
  'loan',
  'student_loan',
  'credit_card',
  'other_debt',
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** The sections of the accounts screen, in the order shown. */
export const ACCOUNT_GROUPS = [
  'isas',
  'pensions',
  'investments',
  'crypto',
  'cash',
  'property',
  'debts',
] as const;
export type AccountGroup = (typeof ACCOUNT_GROUPS)[number];

const TYPE_FACTS: Record<AccountType, { label: string; group: AccountGroup }> = {
  isa_stocks: { label: 'Stocks and shares ISA', group: 'isas' },
  isa_cash: { label: 'Cash ISA', group: 'isas' },
  isa_lifetime: { label: 'Lifetime ISA', group: 'isas' },
  pension_workplace: { label: 'Workplace pension', group: 'pensions' },
  pension_personal: { label: 'Personal pension (SIPP)', group: 'pensions' },
  general: { label: 'General investment account', group: 'investments' },
  crypto: { label: 'Crypto', group: 'crypto' },
  savings: { label: 'Savings account', group: 'cash' },
  current: { label: 'Current account', group: 'cash' },
  home: { label: 'Home or other property', group: 'property' },
  other_owned: { label: 'Car or other thing you own', group: 'property' },
  mortgage: { label: 'Mortgage', group: 'debts' },
  loan: { label: 'Loan', group: 'debts' },
  student_loan: { label: 'Student loan', group: 'debts' },
  credit_card: { label: 'Credit card', group: 'debts' },
  other_debt: { label: 'Other debt', group: 'debts' },
};

export const accountTypeLabel = (type: AccountType): string => TYPE_FACTS[type].label;
export const accountGroupOf = (type: AccountType): AccountGroup => TYPE_FACTS[type].group;

/** Money owed. Its values are stored below zero, so a sum of accounts takes them off. */
export const isDebt = (type: AccountType): boolean => accountGroupOf(type) === 'debts';

/**
 * False for a home, a car or a debt. They have a value and nothing else: no provider, payments,
 * growth or place in the forecast.
 */
export const holdsMoney = (type: AccountType): boolean =>
  accountGroupOf(type) !== 'property' && !isDebt(type);

/** Income and gains in ISAs and pensions are not taxed. */
export const isSheltered = (type: AccountType): boolean =>
  ['isas', 'pensions'].includes(accountGroupOf(type));

const TAXED: ReadonlySet<AccountType> = new Set(['general', 'savings', 'current']);

/**
 * True for accounts whose interest is savings income. ISAs and pensions are free of tax, and what
 * a crypto account calls interest is a reward, which the savings allowance does not cover.
 */
export const hasTaxableInterest = (type: AccountType): boolean => TAXED.has(type);

/**
 * Who holds the money. This is not the connector that reads it: SnapTrade, for example, is a
 * connector that reads accounts held at AJ Bell, Robinhood and many others.
 */
export const INSTITUTIONS = {
  trading212: { name: 'Trading 212', usualType: 'isa_stocks' },
  ajbell: { name: 'AJ Bell', usualType: 'isa_stocks' },
  investengine: { name: 'InvestEngine', usualType: 'isa_stocks' },
  robinhood: { name: 'Robinhood', usualType: 'general' },
  freetrade: { name: 'Freetrade', usualType: 'isa_stocks' },
  hargreaveslansdown: { name: 'Hargreaves Lansdown', usualType: 'isa_stocks' },
  vanguarduk: { name: 'Vanguard UK', usualType: 'isa_stocks' },
  interactivebrokers: { name: 'Interactive Brokers', usualType: 'general' },
  etoro: { name: 'eToro', usualType: 'general' },
  degiro: { name: 'DEGIRO', usualType: 'general' },
  xtb: { name: 'XTB', usualType: 'general' },
  alpaca: { name: 'Alpaca', usualType: 'general' },
  tastytrade: { name: 'tastytrade', usualType: 'general' },
  legalandgeneral: { name: 'Legal & General', usualType: 'pension_workplace' },
  mercer: { name: 'Mercer (Aviva)', usualType: 'pension_workplace' },
  kraken: { name: 'Kraken', usualType: 'crypto' },
  binance: { name: 'Binance', usualType: 'crypto' },
  coinbase: { name: 'Coinbase', usualType: 'crypto' },
  bitpanda: { name: 'Bitpanda', usualType: 'crypto' },
  revolutx: { name: 'Revolut X', usualType: 'crypto' },
  bitstamp: { name: 'Bitstamp', usualType: 'crypto' },
  okx: { name: 'OKX', usualType: 'crypto' },
  bybit: { name: 'Bybit', usualType: 'crypto' },
  cryptocom: { name: 'Crypto.com Exchange', usualType: 'crypto' },
  blockchaincom: { name: 'Blockchain.com Exchange', usualType: 'crypto' },
  bitvavo: { name: 'Bitvavo', usualType: 'crypto' },
  bitfinex: { name: 'Bitfinex', usualType: 'crypto' },
  gate: { name: 'Gate', usualType: 'crypto' },
  bitget: { name: 'Bitget', usualType: 'crypto' },
  mexc: { name: 'MEXC', usualType: 'crypto' },
  coinmate: { name: 'CoinMate', usualType: 'crypto' },
  poloniex: { name: 'Poloniex', usualType: 'crypto' },
  bitcoin: { name: 'Bitcoin wallet', usualType: 'crypto' },
  ethereum: { name: 'Ethereum wallet', usualType: 'crypto' },
  starling: { name: 'Starling', usualType: 'current' },
  monzo: { name: 'Monzo', usualType: 'current' },
  wise: { name: 'Wise', usualType: 'current' },
  other: { name: 'Bank or other', usualType: 'current' },
} as const satisfies Record<string, { name: string; usualType: AccountType }>;
export type InstitutionId = keyof typeof INSTITUTIONS;

export const INSTITUTION_IDS = Object.keys(INSTITUTIONS) as [InstitutionId, ...InstitutionId[]];

export const institutionName = (id: string): string =>
  ownEntry<{ name: string }>(INSTITUTIONS, id)?.name ?? id;
