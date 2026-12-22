import { describe, expect, it } from 'vitest';
import {
  companyKey,
  compactLines,
  listIsin,
  overlapOf,
  STAND_INS,
  type FundLine,
  type FundList,
  type OverlapPart,
} from '../src/index';

const share = (name: string, weight: string, rest: Partial<FundLine> = {}): FundLine => ({
  kind: 'share',
  name,
  isin: null,
  country: 'US',
  sector: 'technology',
  weight,
  ...rest,
});
const list = (...lines: FundLine[]): FundList => ({ asOf: '2026-11-30', lines });
const part = (name: string, value: number, rest: Partial<OverlapPart> = {}): OverlapPart => ({
  id: name,
  of: 'holding',
  kind: 'fund',
  name,
  isin: name,
  value,
  standIn: null,
  ...rest,
});

// The example of docs/overlap.md.
const WORLD = list(
  share('Alpha Inc', '40', { isin: 'US0000000001' }),
  share('Beta PLC', '35', { isin: 'GB0000000002', country: 'GB', sector: 'energy' }),
  share('Gamma AG', '24', { isin: 'DE0000000003', country: 'DE', sector: 'industrials' }),
  share('', '1', { kind: 'cash', country: null, sector: null }),
);
const AMERICA = list(
  share('ALPHA', '60', { isin: 'US0000000001' }),
  share('DELTA', '40', { isin: 'US0000000004', sector: 'health' }),
);

describe('overlap', () => {
  it('adds up what funds and shares hold together', () => {
    const answer = overlapOf(
      [
        part('World', 600_000),
        part('America', 300_000),
        part('Alpha share', 100_000, { kind: 'share', isin: 'US0000000001' }),
      ],
      new Map([
        ['World', WORLD],
        ['America', AMERICA],
      ]),
    );
    expect(answer).toEqual({
      total: 1_000_000,
      known: 1_000_000,
      companies: [
        { name: 'Alpha Inc', country: 'US', amount: 520_000, parts: 3 },
        { name: 'Beta PLC', country: 'GB', amount: 210_000, parts: 1 },
        { name: 'Gamma AG', country: 'DE', amount: 144_000, parts: 1 },
        { name: 'DELTA', country: 'US', amount: 120_000, parts: 1 },
      ],
      countries: [
        { country: 'US', amount: 640_000 },
        { country: 'GB', amount: 210_000 },
        { country: 'DE', amount: 144_000 },
      ],
      sectors: [
        { sector: 'technology', amount: 520_000 },
        { sector: 'energy', amount: 210_000 },
        { sector: 'industrials', amount: 144_000 },
        { sector: 'health', amount: 120_000 },
        { sector: 'cash', amount: 6_000 },
      ],
      pairs: [{ a: 'World', b: 'America', percent: 40 }],
    });
  });

  it('counts a fund without a list in the total only', () => {
    const answer = overlapOf(
      [part('World', 1000), part('Pension', 500, { isin: null })],
      new Map(),
    );
    expect(answer).toMatchObject({ total: 1500, known: 0, companies: [], pairs: [] });
  });

  it('uses the list of the fund that stands in', () => {
    const pension = part('Pension', 1000, { isin: null, standIn: 'sp500' });
    expect(listIsin(pension)).toBe(STAND_INS.sp500.isin);
    expect(listIsin(part('World', 1))).toBe('World');
    const answer = overlapOf([pension], new Map([[STAND_INS.sp500.isin, AMERICA]]));
    expect(answer).toMatchObject({ known: 1000, companies: [{ amount: 600 }, { amount: 400 }] });
  });

  it('looks into funds inside a fund, and leaves out what it cannot see', () => {
    const inner = (isin: string | null, weight: string) =>
      share('Inner', weight, { kind: 'fund', isin });
    const lists = new Map([
      ['Mix', list(inner('America', '50'), inner('Unseen', '30'), inner(null, '20'))],
      ['America', AMERICA],
      ['Loop', list(inner('Loop', '100'))],
    ]);
    const answer = overlapOf([part('Mix', 1000), part('Loop', 1000)], lists);
    expect(answer).toMatchObject({ known: 500, companies: [{ amount: 300 }, { amount: 200 }] });
  });

  it('goes three funds deep', () => {
    const wrap = (isin: string) => list(share('', '100', { kind: 'fund', isin }));
    const lists = new Map([
      ['A', wrap('B')],
      ['B', wrap('C')],
      ['C', AMERICA],
      ['Z', wrap('A')],
    ]);
    expect(overlapOf([part('A', 1000)], lists).known).toBe(1000);
    expect(overlapOf([part('Z', 1000)], lists).known).toBe(0);
  });

  it('takes two classes of share, or two spellings, as one company', () => {
    const lists = new Map([
      [
        'A',
        list(
          share('ALPHA INC CLASS A', '10', { isin: 'US1' }),
          share('ALPHA INC CLASS C', '5', { isin: 'US2' }),
        ),
      ],
      ['B', list(share('Alpha Inc', '12', { isin: null }), share('Alpha', '8', { country: 'DE' }))],
    ]);
    const answer = overlapOf([part('A', 10_000), part('B', 10_000)], lists);
    expect(answer.companies).toEqual([
      { name: 'Alpha Inc', country: 'US', amount: 2700, parts: 2 },
      { name: 'Alpha', country: 'DE', amount: 800, parts: 1 },
    ]);
    expect(answer.pairs).toEqual([{ a: 'A', b: 'B', percent: 12 }]);
  });

  it('knows the country of a share from its ISIN, and says when there is no sector', () => {
    const held = (name: string, isin: string | null, kind: 'share' | 'bond' = 'share') =>
      part(name, 100, { kind, isin });
    const answer = overlapOf(
      [
        { ...held('Epsilon', 'FR0000000005'), value: 101 },
        held('Zeta', null),
        held('Gilt', 'GB0000000006', 'bond'),
        held('Eurobond', 'XS0000000007', 'bond'),
        held('Union bond', 'EU0000000008', 'bond'),
      ],
      new Map(),
    );
    expect(answer.countries).toEqual([
      { country: null, amount: 300 },
      { country: 'FR', amount: 101 },
      { country: 'GB', amount: 100 },
    ]);
    expect(answer.sectors).toEqual([
      { sector: 'bonds', amount: 300 },
      { sector: 'unsorted', amount: 201 },
    ]);
  });

  it('lists the pairs with most in common first, and none that share nothing', () => {
    const lists = new Map([
      ['World', WORLD],
      ['America', AMERICA],
      ['Alone', list(share('Omega', '100', { isin: 'US0000000009' }))],
      ['Copy', WORLD],
    ]);
    const answer = overlapOf(
      [part('World', 1), part('America', 1), part('Alone', 1), part('Copy', 1)],
      lists,
    );
    expect(answer.pairs.map((p) => [p.a, p.b, p.percent])).toEqual([
      ['World', 'Copy', 99],
      ['World', 'America', 40],
      ['America', 'Copy', 40],
    ]);
  });

  it('shows a hundred companies at most', () => {
    const many = Array.from({ length: 120 }, (_, i) => share(`Company ${i}`, '0.5'));
    expect(
      overlapOf([part('Many', 1_000_000)], new Map([['Many', list(...many)]])).companies,
    ).toHaveLength(100);
  });

  it.each([
    ['ALPHABET INC-CL A', 'ALPHABET'],
    ['Alphabet Inc Class C', 'ALPHABET'],
    ['Procter & Gamble Co/The', 'PROCTER AND GAMBLE'],
    ['Merck & Co Inc', 'MERCK'],
    ['Nestlé SA', 'NESTLÉ'],
    ['Costco Wholesale Corp', 'COSTCO WHOLESALE'],
    ['Taiwan Semiconductor Manufacturing Co Ltd', 'TAIWAN SEMICONDUCTOR MANUFACTURING'],
  ])('reads %s as %s', (name, key) => expect(companyKey(name)).toBe(key));

  it('adds up bonds and cash by country, and keeps shares and funds', () => {
    const bond = (weight: string, country: string) =>
      share('Some bond', weight, { kind: 'bond', country, isin: 'US1', sector: null });
    const alpha = share('Alpha', '10');
    const inner = share('Inner', '20', { kind: 'fund' });
    const added = { kind: 'bond', name: '', isin: null, sector: null };
    expect(
      compactLines([bond('1.5', 'US'), alpha, bond('2.25', 'US'), inner, bond('3', 'GB')]),
    ).toEqual([
      alpha,
      inner,
      { ...added, country: 'US', weight: '3.75' },
      { ...added, country: 'GB', weight: '3' },
    ]);
  });
});
