import { accountGroupOf, type AccountType } from './accounts';
import { ALLOWANCE_CURRENCY } from './allowances';
import { decimalToScaled } from './decimal';
import { potOf, type ForecastPlan } from './forecast';
import { tracksGrowth } from './growth';
import type { InstrumentKind } from './ledger';
import { divRound } from './money/index';

/*
 * What investments cost in a year: what platforms and pensions charge to hold them, and what funds
 * take themselves. docs/fees.md explains the rules and says where the published fees come from.
 */

/** What a platform or pension charges in a year. */
export interface AccountFee {
  /** In percent of the value, as decimal text. */
  rate: string;
  /** The most that `rate` comes to; null when there is no limit. */
  most: number | null;
  /** Charged whatever the value is. */
  fixed: number;
}

/** A fee as the platform publishes it, for someone who typed in none. */
interface PublishedFee {
  /** On funds: the rate of the part of the value from `from` on. The first one also is for the rest. */
  bands: readonly { from: number; rate: string }[];
  /** The most for shares, ETFs and all else that trades on an exchange. */
  listedMost: number | null;
}

const NO_FEE: PublishedFee = { bands: [], listedMost: null };
const POUNDS = 100;
const AJ_BELL_BANDS = [
  { from: 0, rate: '0.25' },
  { from: 250_000 * POUNDS, rate: '0.1' },
  { from: 500_000 * POUNDS, rate: '0' },
];
const HL_FEE: PublishedFee = {
  bands: [
    { from: 0, rate: '0.35' },
    { from: 250_000 * POUNDS, rate: '0.25' },
    { from: 1_000_000 * POUNDS, rate: '0.1' },
    { from: 2_000_000 * POUNDS, rate: '0' },
  ],
  listedMost: 150 * POUNDS,
};

/** The fee an account has unless the person says otherwise; null when this app knows none. */
export function publishedFee(institution: string, type: AccountType): PublishedFee | null {
  // Exchanges and wallets charge for trades, not for holding.
  if (accountGroupOf(type) === 'crypto') return NO_FEE;
  switch (institution) {
    case 'trading212':
    case 'investengine':
      return NO_FEE;
    case 'ajbell':
      return {
        bands: AJ_BELL_BANDS,
        listedMost: (accountGroupOf(type) === 'pensions' ? 120 : 42) * POUNDS,
      };
    case 'hargreaveslansdown':
      return type === 'isa_lifetime' ? null : HL_FEE;
    default:
      return null;
  }
}

const HUNDRED = decimalToScaled('100');

/** `rate` percent of an amount, in whole pence. */
const percentOf = (amount: number, rate: string): number =>
  Number(divRound(BigInt(amount) * decimalToScaled(rate), HUNDRED, 'halfAwayFromZero'));

const FUND_KINDS: ReadonlySet<InstrumentKind> = new Set(['etf', 'fund']);
/** True for what has an ongoing charge of its own. */
export const hasFundCharge = (kind: InstrumentKind): boolean => FUND_KINDS.has(kind);

export interface FeeHolding {
  instrumentId: string;
  name: string;
  kind: InstrumentKind;
  value: number | null;
  /** What the fund takes in a year, in percent; null when it was not typed in. */
  charge: string | null;
}

export interface FeeAccount {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  currency: string;
  latest: { amount: number } | null;
  holdings: readonly FeeHolding[];
  /** What the person typed in; null for the published fee. */
  fee: AccountFee | null;
  /** Fees taken from the account in the last 12 months, and those of its orders. */
  charged: number;
  dealing: number;
}

export interface AccountCost {
  id: string;
  name: string;
  type: AccountType;
  value: number;
  /** A year; null when neither the person nor the platform says. */
  platform: number | null;
  source: 'typed' | 'published' | null;
  /** What its funds take, as far as it is known. */
  funds: number;
}

export interface FundCost {
  instrumentId: string;
  name: string;
  value: number;
  charge: string | null;
  cost: number | null;
}

export interface FeeSummary {
  /** The dearest first, then those with no known fee. */
  accounts: AccountCost[];
  funds: FundCost[];
  platform: number;
  fundCharges: number;
  total: number;
  value: number;
  charged: number;
  dealing: number;
  /** Accounts in another currency. */
  notCounted: number;
}

function platformCost(account: FeeAccount, value: number): number | null {
  const { fee, holdings } = account;
  if (fee !== null) {
    return Math.min(percentOf(value, fee.rate), fee.most ?? Infinity) + fee.fixed;
  }
  const published = publishedFee(account.institution, account.type);
  if (published === null) return null;
  const { bands, listedMost } = published;
  const valueOf = (listed: boolean) =>
    holdings
      .filter((h) => (h.kind !== 'fund') === listed)
      .reduce((sum, h) => sum + (h.value ?? 0), 0);
  // With no list of holdings, all of it counts as funds, whose fee has no limit.
  const inFunds = holdings.length === 0 ? value : valueOf(false);
  const onFunds = bands.reduce((sum, { from, rate }, i) => {
    const part = Math.min(inFunds, bands[i + 1]?.from ?? Infinity) - from;
    return sum + percentOf(Math.max(0, part), rate);
  }, 0);
  return (
    onFunds + Math.min(percentOf(valueOf(true), bands[0]?.rate ?? '0'), listedMost ?? Infinity)
  );
}

const dearestFirst = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);
const total = (amounts: readonly (number | null)[]) =>
  amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);

/** What everything costs in a year at today's values. Homes, debts, empty, bank and cash accounts are left out. */
export function summarizeFees(all: readonly FeeAccount[]): FeeSummary {
  const invested = all.filter(
    (a) => tracksGrowth(a.type) && a.type !== 'isa_cash' && (a.latest?.amount ?? 0) > 0,
  );
  const counted = invested.filter((a) => a.currency === ALLOWANCE_CURRENCY);
  const funds = new Map<string, FundCost>();
  const accounts = counted.map((account): AccountCost => {
    const { id, name, type } = account;
    const value = account.latest?.amount ?? 0;
    const platform = platformCost(account, value);
    let ownFunds = 0;
    for (const { instrumentId, name: fund, kind, charge, value: held } of account.holdings) {
      if (!hasFundCharge(kind) || held === null) continue;
      const cost = charge === null ? null : percentOf(held, charge);
      ownFunds += cost ?? 0;
      const before = funds.get(instrumentId);
      funds.set(instrumentId, {
        instrumentId,
        name: fund,
        charge,
        value: held + (before?.value ?? 0),
        cost: cost === null ? null : cost + (before?.cost ?? 0),
      });
    }
    const source = platform === null ? null : account.fee === null ? 'published' : 'typed';
    return { id, name, type, value, platform, source, funds: ownFunds };
  });
  const platform = total(accounts.map((a) => a.platform));
  const fundCharges = total(accounts.map((a) => a.funds));
  return {
    accounts: accounts.sort((a, b) => dearestFirst(a.platform, b.platform)),
    funds: [...funds.values()].sort((a, b) => dearestFirst(a.cost, b.cost)),
    platform,
    fundCharges,
    total: platform + fundCharges,
    value: total(accounts.map((a) => a.value)),
    charged: total(counted.map((a) => a.charged)),
    dealing: total(counted.map((a) => a.dealing)),
    notCounted: invested.length - counted.length,
  };
}

/** The yearly fees as a share of the money that goes up and down in the forecast: 0.004 is 0.4%. */
export function forecastFeeShare(
  accounts: readonly AccountCost[],
  plan: Pick<ForecastPlan, 'countSavings' | 'countCrypto'>,
): number {
  const moving = accounts.filter(
    ({ type }) => ![null, 'cash'].includes(potOf({ type, currency: ALLOWANCE_CURRENCY }, plan)),
  );
  const value = total(moving.map((a) => a.value));
  return value === 0 ? 0 : total(moving.map((a) => (a.platform ?? 0) + a.funds)) / value;
}

/** A yearly growth in percent once fees are taken off, as decimal text. */
export const growthAfterFees = (growth: string, feeShare: number): string =>
  (((1 + Number(growth) / 100) * (1 - feeShare) - 1) * 100).toFixed(6);
