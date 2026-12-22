import { allowance, FIRST_TAX_YEAR, limitsOf, taxYearOf, type Allowance } from './allowances';
import type { TaxableSales } from './gains';
import type { TaxBand } from './interest';
import type { InstrumentKind } from './ledger';
import type { Sale } from './matching';
import { estimateTax, type TaxEstimate } from './tax-estimate';

/*
 * The capital gains tax report of one tax year: what was sold outside ISAs and pensions, against
 * the yearly tax-free amount and losses of earlier years. Amounts are pence. docs/allowances.md
 * explains the rules and where they come from.
 */

/** From the day on, in hundredths of a percent. Newest first. Add a line when they change. */
const RATES: readonly { from: string; rates: Readonly<Record<TaxBand, number>> }[] = [
  { from: '2024-10-30', rates: { basic: 1800, higher: 2400, additional: 2400 } },
  { from: '', rates: { basic: 1000, higher: 2000, additional: 2000 } },
];

const REPORT_FIXED_FROM = 2023;
const REPORT_PROCEEDS = 5_000_000;

/** Sales above this have to be reported, whatever was gained. */
const reportLimitOf = (year: number): number =>
  year >= REPORT_FIXED_FROM ? REPORT_PROCEEDS : 4 * limitsOf(year).limits.gains;

export interface SalesOfHolding extends TaxableSales {
  instrumentId: string;
  name: string;
  instrumentKind: InstrumentKind;
}

interface NamedSale extends Sale {
  instrumentId: string;
  name: string;
}

export interface SaleInYear extends NamedSale {
  instrumentKind: InstrumentKind;
}

export interface CapitalGainsSummary {
  /** Newest first. Each holding's sales of a day are one. */
  sales: SaleInYear[];
  /** Left out of every sum but `mustReport`, because orders before them are missing. */
  unknownSales: Omit<NamedSale, 'cost'>[];
  proceeds: number;
  costs: number;
  /** The sales that made a gain added up, then those that made a loss, both above zero. */
  gains: number;
  losses: number;
  /** The yearly tax-free amount, used by gains less the losses of the year. */
  exempt: Allowance;
  earlier: {
    /** Losses of earlier years that can be used in this one. */
    losses: number;
    /** The person gave the amount. Otherwise it is worked out from the sales here. */
    given: boolean;
    used: number;
  };
  taxable: number;
  /** Unused losses, this year's included, for the years after. */
  carriedForward: number;
  /** Null: the person has not given their tax band. */
  tax: TaxEstimate | null;
  /** Why HMRC wants a report, even when no tax is due. */
  mustReport: 'gains' | 'proceeds' | null;
}

const gainOf = (sale: Sale) => sale.proceeds - sale.cost;
const totalOf = <T>(items: readonly T[], amountOf: (item: T) => number) =>
  items.reduce((sum, item) => sum + amountOf(item), 0);

/** Losses of the year come off its gains first, all of them. Earlier ones only down to the tax-free amount. */
function settle(year: number, sales: readonly Sale[], earlier: number) {
  const net = totalOf(sales, gainOf);
  const exempt = allowance(limitsOf(year).limits.gains, Math.max(0, net));
  const above = Math.max(0, net - exempt.limit);
  const used = Math.min(earlier, above);
  return {
    exempt,
    used,
    taxable: above - used,
    carriedForward: earlier - used + Math.max(0, -net),
  };
}

/**
 * Works out one tax year from every sale. `lossesGiven` has what the person said could be brought
 * into a year; a year without it takes what was left after the year before.
 */
export function summarizeCapitalGains(
  year: number,
  holdings: readonly SalesOfHolding[],
  lossesGiven: ReadonlyMap<number, number>,
  band: TaxBand | null,
): CapitalGainsSummary {
  const all = holdings.flatMap(({ instrumentId, name, instrumentKind, sales }) =>
    sales.map((sale) => ({ ...sale, instrumentId, name, instrumentKind })),
  );
  const salesOf = (y: number) => all.filter((s) => taxYearOf(s.date) === y);
  let earlier = 0;
  for (let y = FIRST_TAX_YEAR; y < year; y++) {
    earlier = settle(y, salesOf(y), lossesGiven.get(y) ?? earlier).carriedForward;
  }
  const given = lossesGiven.get(year);
  const losses = given ?? earlier;
  const sales = salesOf(year).sort(newestFirst);
  const unknownSales = holdings
    .flatMap(({ instrumentId, name, unknown }) =>
      unknown.map(({ date, quantity, total }) => ({
        date,
        quantity,
        proceeds: total,
        instrumentId,
        name,
      })),
    )
    .filter((s) => taxYearOf(s.date) === year)
    .sort(newestFirst);

  const { exempt, used, taxable, carriedForward } = settle(year, sales, losses);
  const gains = totalOf(sales, (s) => Math.max(0, gainOf(s)));
  const proceeds = totalOf(sales, (s) => s.proceeds);
  const sold = proceeds + totalOf(unknownSales, (s) => s.proceeds);
  return {
    sales,
    unknownSales,
    proceeds,
    costs: totalOf(sales, (s) => s.cost),
    gains,
    losses: totalOf(sales, (s) => Math.max(0, -gainOf(s))),
    exempt,
    earlier: { losses, given: given !== undefined, used },
    taxable,
    carriedForward,
    tax: band === null ? null : taxOn(taxable, sales, band),
    mustReport: gains > exempt.limit ? 'gains' : sold > reportLimitOf(year) ? 'proceeds' : null,
  };
}

const newestFirst = (a: { date: string }, b: { date: string }) =>
  a.date < b.date ? 1 : a.date > b.date ? -1 : 0;

/**
 * The rates went up within 2024-25. Losses and the tax-free amount may go where they save the
 * most, so they come off the gains with the newest, highest rate first.
 */
function taxOn(taxable: number, sales: readonly Sale[], band: TaxBand): TaxEstimate {
  const rateAt = (date: string) => RATES.findIndex((r) => date >= r.from);
  let relief = totalOf(sales, (s) => Math.max(0, gainOf(s))) - taxable;
  return estimateTax(
    RATES.map(({ rates }, i) => {
      const made = totalOf(
        sales.filter((s) => rateAt(s.date) === i),
        (s) => Math.max(0, gainOf(s)),
      );
      const covered = Math.min(made, relief);
      relief -= covered;
      return { rate: rates[band], taxable: made - covered };
    }),
  );
}
