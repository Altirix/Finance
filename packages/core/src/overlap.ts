import type { OverlapAnswer } from './api/index';
import { decimalToScaled, scaledToDecimal } from './decimal';
import { divRound } from './money/rounding';

/*
 * What is inside the funds, and how much of it is there twice. docs/overlap.md explains the rules
 * with an example.
 */

/** The eleven sectors that both index families sort companies into, by the names of GICS. */
const COMPANY_SECTORS = {
  technology: 'Technology',
  financials: 'Financials',
  health: 'Health care',
  discretionary: 'Consumer discretionary',
  communication: 'Communication',
  industrials: 'Industrials',
  staples: 'Consumer staples',
  energy: 'Energy',
  utilities: 'Utilities',
  materials: 'Materials',
  property: 'Property',
} as const;
const SECTORS = {
  ...COMPANY_SECTORS,
  bonds: 'Bonds',
  cash: 'Cash and other',
  unsorted: 'Shares with no sector',
} as const;
export type CompanySector = keyof typeof COMPANY_SECTORS;
export type Sector = keyof typeof SECTORS;
export const SECTOR_IDS = Object.keys(SECTORS) as [Sector, ...Sector[]];
export const sectorName = (sector: Sector): string => SECTORS[sector];

/**
 * Funds whose list may be used for a fund or pension that has none of its own. Each one is read
 * from its manager's site, so keep to funds that hold what they follow (no swaps).
 */
export const STAND_INS = {
  all_world: { name: 'World, FTSE All-World', isin: 'IE00BK5BQT80' },
  global_all_cap: { name: 'World with small companies', isin: 'GB00BD3RZ582' },
  developed_world: { name: 'Developed world, like MSCI World', isin: 'IE00BK5BQV03' },
  sp500: { name: 'United States, S&P 500', isin: 'IE00BFMXXD54' },
  uk: { name: 'UK, FTSE All-Share', isin: 'GB00B3X7QG63' },
  ftse100: { name: 'UK, FTSE 100', isin: 'IE00BFMXYP42' },
  europe: { name: 'Europe, UK included', isin: 'IE00BK5BQX27' },
  emerging: { name: 'Emerging markets', isin: 'IE00BK5BR733' },
  mix_80: { name: 'Mixed, 80% shares', isin: 'GB00B4PQW151' },
  mix_60: { name: 'Mixed, 60% shares', isin: 'GB00B3TYHH97' },
  mix_40: { name: 'Mixed, 40% shares', isin: 'GB00B3ZHN960' },
  global_bonds: { name: 'Bonds of the world', isin: 'IE00BG47K971' },
  gilts: { name: 'UK government bonds', isin: 'IE00BH04GW44' },
} as const;
export type StandInId = keyof typeof STAND_INS;
export const STAND_IN_IDS = Object.keys(STAND_INS) as [StandInId, ...StandInId[]];

export type LineKind = 'share' | 'bond' | 'fund' | 'cash' | 'other';

/** One thing that a fund holds. */
export interface FundLine {
  kind: LineKind;
  /** Empty for lines that were added up (`compactLines`). */
  name: string;
  isin: string | null;
  /** Two letters, ISO 3166. */
  country: string | null;
  sector: CompanySector | null;
  /** Percent of the fund, exact decimal text. Below zero for money owed. */
  weight: string;
}

export interface FundList {
  /** The day the manager says it held this. */
  asOf: string;
  lines: readonly FundLine[];
}

/** Bonds and cash are only shown by kind and country, so a fund's thousands of them become few. */
export function compactLines(lines: readonly FundLine[]): FundLine[] {
  const sums = new Map<string, { line: FundLine; weight: bigint }>();
  const kept = lines.filter((line) => {
    if (line.kind === 'share' || line.kind === 'fund') return true;
    const key = `${line.kind} ${line.country}`;
    const weight = (sums.get(key)?.weight ?? 0n) + decimalToScaled(line.weight);
    sums.set(key, { line, weight });
    return false;
  });
  const added = [...sums.values()].map(({ line: { kind, country }, weight }) => ({
    kind,
    country,
    name: '',
    isin: null,
    sector: null,
    weight: scaledToDecimal(weight),
  }));
  return [...kept, ...added];
}

/** Something owned that can be looked through. */
export interface OverlapPart {
  id: string;
  /** An account with a value and no holdings, such as a pension, counts as one fund. */
  of: 'holding' | 'account';
  kind: 'fund' | 'share' | 'bond';
  name: string;
  isin: string | null;
  value: number;
  standIn: StandInId | null;
}

/** The fund whose list says what a part holds. Null: none is known. */
export const listIsin = (part: Pick<OverlapPart, 'isin' | 'standIn'>): string | null =>
  part.standIn === null ? part.isin : STAND_INS[part.standIn].isin;

const HUNDRED = decimalToScaled('100');
/** A fund of funds of funds is as deep as it gets; a loop must end too. */
const MAX_DEPTH = 3;

type Weighed = Omit<FundLine, 'weight'> & { weight: bigint };

/** What a fund holds in the end: funds inside it are replaced by what they hold. */
function inside(isin: string, lists: ReadonlyMap<string, FundList>, depth = 1): Weighed[] {
  return (lists.get(isin)?.lines ?? []).flatMap((line) => {
    const weight = decimalToScaled(line.weight);
    if (line.kind !== 'fund') return { ...line, weight };
    if (line.isin === null || depth === MAX_DEPTH) return [];
    return inside(line.isin, lists, depth + 1).map((inner) => ({
      ...inner,
      weight: (inner.weight * weight) / HUNDRED,
    }));
  });
}

/** Endings that say what a company is in law, or which of its shares this is. */
const LEGAL =
  /( (INC|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|PLC|SA|AG|NV|SE|SPA|AB|ASA|OYJ|THE|REIT|ADR|GDR|CL|CLASS [A-Z]|CL [A-Z]))+$/;

/** "Alphabet Inc-CL A" and "ALPHABET INC CLASS C" are both "ALPHABET". */
export function companyKey(name: string): string {
  const plain = name
    .toUpperCase()
    .replaceAll('&', ' AND ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return plain.replace(LEGAL, '').replace(/ AND$/, '');
}

/** The country a security is registered in. "XS" and "EU" are not one. */
const registeredIn = (isin: string | null): string | null =>
  isin === null || /^(X|EU)/.test(isin) ? null : isin.slice(0, 2);

/** Says which lines are one company: the same ISIN, or the same name in the same country. */
function companyFinder() {
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    const up = parent.get(key);
    return up === undefined || up === key ? key : root(up);
  };
  return {
    add(line: Weighed): string {
      const named = `${companyKey(line.name)}|${line.country ?? registeredIn(line.isin) ?? ''}`;
      const [a, b] = [root(line.isin ?? named), root(named)];
      if (a !== b) parent.set(a, b);
      return line.isin ?? named;
    },
    root,
  };
}

interface Company {
  name: string;
  country: string | null;
  /** Stands in when no list says the country, such as for a share held directly. */
  registered: string | null;
  sector: CompanySector | null;
  amount: bigint;
  parts: Set<OverlapPart>;
}

const COMPANIES_SHOWN = 100;
const PAIRS_SHOWN = 50;
const shouted = (name: string) => name === name.toUpperCase();
const toMinor = (scaled: bigint) => Number(divRound(scaled, HUNDRED, 'halfAwayFromZero'));

function largest<K, T>(sums: ReadonlyMap<K, bigint>, row: (key: K, amount: number) => T): T[] {
  return [...sums]
    .map(([key, scaled]) => ({ key, amount: toMinor(scaled) }))
    .filter(({ amount }) => amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .map(({ key, amount }) => row(key, amount));
}

type Sums = Omit<OverlapAnswer, 'parts'>;

/** What all parts hold together, and how much each two funds have in common. */
export function overlapOf(
  parts: readonly OverlapPart[],
  lists: ReadonlyMap<string, FundList>,
): Sums {
  const finder = companyFinder();
  const looked = parts.map((part) => {
    const isin = listIsin(part);
    const whole = { name: part.name, isin: part.isin, country: null, sector: null };
    const lines: Weighed[] =
      part.kind === 'fund'
        ? isin === null
          ? []
          : inside(isin, lists)
        : [{ ...whole, kind: part.kind, weight: HUNDRED }];
    return { part, lines: lines.map((line) => ({ line, key: finder.add(line) })) };
  });

  const companies = new Map<string, Company>();
  const sectors = new Map<Sector, bigint>();
  const countries = new Map<string | null, bigint>();
  let known = 0n;
  const add = <K>(sums: Map<K, bigint>, key: K, amount: bigint) =>
    sums.set(key, (sums.get(key) ?? 0n) + amount);
  for (const { part, lines } of looked) {
    for (const { line, key } of lines) {
      const amount = BigInt(part.value) * line.weight;
      known += amount;
      if (line.kind !== 'share') {
        add(sectors, line.kind === 'bond' ? 'bonds' : 'cash', amount);
        if (line.kind === 'bond') add(countries, line.country ?? registeredIn(line.isin), amount);
        continue;
      }
      const id = finder.root(key);
      const company = companies.get(id) ?? {
        name: line.name,
        country: null,
        registered: registeredIn(line.isin),
        sector: null,
        amount: 0n,
        parts: new Set(),
      };
      companies.set(id, company);
      if (shouted(company.name) && !shouted(line.name)) company.name = line.name;
      company.country ??= line.country;
      company.sector ??= line.sector;
      company.amount += amount;
      company.parts.add(part);
    }
  }
  for (const company of companies.values()) {
    company.country ??= company.registered;
    add(sectors, company.sector ?? 'unsorted', company.amount);
    add(countries, company.country, company.amount);
  }

  const funds = looked
    .filter(({ part, lines }) => part.kind === 'fund' && lines.length > 0)
    .map(({ part, lines }) => {
      const weights = new Map<string, bigint>();
      for (const { line, key } of lines) {
        if (line.kind === 'share') add(weights, finder.root(key), line.weight);
      }
      return { name: part.name, weights };
    });
  const pairs = funds.flatMap((a, i) =>
    funds.slice(i + 1).map((b) => {
      let common = 0n;
      for (const [id, weight] of a.weights) {
        const other = b.weights.get(id) ?? 0n;
        common += weight < other ? weight : other;
      }
      return { a: a.name, b: b.name, percent: Math.min(100, toMinor(common * 100n)) };
    }),
  );
  return {
    total: parts.reduce((sum, part) => sum + part.value, 0),
    known: toMinor(known),
    companies: largest(
      new Map([...companies.values()].map((c) => [c, c.amount])),
      ({ name, country, parts: { size } }, amount) => ({ name, country, amount, parts: size }),
    ).slice(0, COMPANIES_SHOWN),
    countries: largest(countries, (country, amount) => ({ country, amount })),
    sectors: largest(sectors, (sector, amount) => ({ sector, amount })),
    pairs: pairs
      .filter((pair) => pair.percent > 0)
      .sort((x, y) => y.percent - x.percent)
      .slice(0, PAIRS_SHOWN),
  };
}
