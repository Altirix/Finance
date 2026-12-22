import { isSheltered } from './accounts';
import { ALLOWANCE_CURRENCY, taxYearOf } from './allowances';
import type { SaleInYear } from './capital-gains';
import type { IncomeAccount, IncomeFlow } from './income';
import type { InstrumentKind } from './ledger';

/*
 * The dividends and sales of a tax year, split as the Self Assessment return asks for them. The
 * sums themselves are those of dividends.ts and capital-gains.ts. docs/allowances.md explains the
 * rules and where they come from.
 */

/** Where a dividend goes on the return. `unknown`: the person has to place it. */
export const DIVIDEND_PLACES = ['company', 'fund', 'foreign', 'unknown'] as const;
export type DividendPlace = (typeof DIVIDEND_PLACES)[number];

/** The parts of the capital gains pages that sales can go in. */
export const GAIN_PLACES = ['listed', 'crypto', 'other'] as const;
export type GainPlace = (typeof GAIN_PLACES)[number];

/** The first tax year whose return has a part for crypto. Before it, crypto was "other property". */
const CRYPTO_PART_FROM = 2024;

export interface DividendFlow extends IncomeFlow {
  /** What paid it. Null when the provider did not say. */
  payer: { name: string; kind: InstrumentKind; isin: string | null } | null;
}

export interface TaxReturnSummary {
  /** Only the places with something in them. */
  dividends: { place: DividendPlace; amount: number; payers: string[] }[];
  gains: {
    place: GainPlace;
    disposals: number;
    proceeds: number;
    costs: number;
    /** The sales that made a gain added up, then those that made a loss, both above zero. */
    gains: number;
    losses: number;
  }[];
}

/** An ISIN starts with the country the company or fund is registered in. */
function dividendPlace(payer: DividendFlow['payer']): DividendPlace {
  if (payer === null || payer.isin === null) return 'unknown';
  if (!payer.isin.startsWith('GB')) return 'foreign';
  if (payer.kind === 'share') return 'company';
  return payer.kind === 'fund' || payer.kind === 'etf' ? 'fund' : 'unknown';
}

function gainPlace(year: number, kind: InstrumentKind): GainPlace {
  if (kind !== 'crypto') return 'listed';
  return year >= CRYPTO_PART_FROM ? 'crypto' : 'other';
}

/** `sales` are those of the year, as `summarizeCapitalGains` gives them. */
export function summarizeTaxReturn(
  year: number,
  accounts: readonly IncomeAccount[],
  flows: readonly DividendFlow[],
  sales: readonly SaleInYear[],
): TaxReturnSummary {
  const counted = new Set(
    accounts
      .filter((a) => a.currency === ALLOWANCE_CURRENCY && !isSheltered(a.type))
      .map((a) => a.id),
  );
  const paid = flows.filter(
    (f) => f.kind === 'dividend' && counted.has(f.accountId) && taxYearOf(f.date) === year,
  );
  return {
    dividends: DIVIDEND_PLACES.flatMap((place) => {
      const here = paid.filter((f) => dividendPlace(f.payer) === place);
      if (here.length === 0) return [];
      const payers = new Set(here.flatMap((f) => (f.payer === null ? [] : [f.payer.name])));
      return [{ place, amount: here.reduce((sum, f) => sum + f.amount, 0), payers: [...payers] }];
    }),
    gains: GAIN_PLACES.flatMap((place) => {
      const here = sales.filter((s) => gainPlace(year, s.instrumentKind) === place);
      if (here.length === 0) return [];
      const sum = { proceeds: 0, costs: 0, gains: 0, losses: 0 };
      for (const { proceeds, cost } of here) {
        sum.proceeds += proceeds;
        sum.costs += cost;
        sum.gains += Math.max(0, proceeds - cost);
        sum.losses += Math.max(0, cost - proceeds);
      }
      return [{ place, disposals: here.length, ...sum }];
    }),
  };
}
