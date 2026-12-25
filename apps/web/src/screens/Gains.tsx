import {
  FIRST_TAX_YEAR,
  HOME_CURRENCY,
  sumYears,
  taxYearName,
  taxYearOf,
  type GainsAnswer,
  type YearGains,
} from '@finance/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { allowancesQuery, gainsQuery } from '../api/queries';
import { useShownYear } from '../app/shown-year';
import { About } from '../components/About';
import { Beside } from '../components/Beside';
import { Card, List, Row, Rows } from '../components/Card';
import { today } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HoldingsIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { Pickers } from '../components/Picker';
import { Screen } from '../components/Screen';
import { TAX_BAND_TEXT, TaxBandPicker } from '../components/TaxParts';
import { TaxYearPicker, taxYearDays } from '../components/TaxYearPicker';
import { useEditing } from '../components/useEditing';
import { GainSplit, GainValue, unknownText } from './GainParts';
import { LossesSheet, TaxableGains, type LossesSheetProps } from './TaxableGains';

/** Realised gains, unrealised gains and dividends, in total and for each tax year. */
export function Gains() {
  const gains = useQuery(gainsQuery);
  const { editing, edit, toast, sheet } = useEditing<Losses>();
  return (
    <Screen title="Gains" backTo="/holdings" toast={toast}>
      <Loaded query={gains}>{(data) => <GainsView {...data} edit={edit} />}</Loaded>
      {editing === null ? null : <LossesSheet {...editing} {...sheet} />}
    </Screen>
  );
}

type Losses = Pick<LossesSheetProps, 'year' | 'earlier'>;

function GainsView(props: GainsAnswer & { edit: (losses: Losses) => void }) {
  const { holdings, otherDividends, edit } = props;
  const all = [...holdings.flatMap((h) => h.years), ...otherDividends];
  const thisYear = taxYearOf(today());
  const [picked, setYear] = useShownYear();
  const year = picked ?? thisYear;
  // The tax rules go back to a first year. Before it there are only the gains themselves.
  const hasRules = year >= FIRST_TAX_YEAR;
  const tax = useQuery({
    ...allowancesQuery(picked),
    enabled: hasRules,
    placeholderData: keepPreviousData,
  });
  const years = [
    ...new Set([thisYear, year, ...(tax.data?.years ?? []), ...all.map((y) => y.year)]),
  ];
  const inYear = (items: readonly YearGains[]) => items.filter((y) => y.year === year);
  const moved = holdings
    .map((h) => ({ ...h, sums: sumYears(inYear(h.years)) }))
    .filter(({ sums }) => sums.proceeds !== 0 || sums.dividends !== 0 || sums.unknownSales > 0);
  const other = sumYears(inYear(otherDividends)).dividends;
  const report = tax.data?.capitalGains;
  // Rows of zeros say nothing. Losses from before are worth showing on their own.
  if (
    holdings.length + otherDividends.length === 0 &&
    report !== undefined &&
    report.sales.length + report.unknownSales.length + report.earlier.losses === 0
  ) {
    return (
      <EmptyState
        icon={<HoldingsIcon />}
        title="No gains yet"
        text="What you sell, what you still hold and the dividends show here once holdings come in from a provider or a file."
      />
    );
  }
  return (
    <div className="stack">
      <Pickers>
        <TaxYearPicker year={year} years={years.sort((a, b) => b - a)} onChange={setYear} />
        {hasRules && tax.data !== undefined ? (
          <TaxBandPicker key={year} year={year} band={tax.data.interest.band} />
        ) : null}
      </Pickers>
      {hasRules ? (
        <Loaded query={tax}>
          {(answer) => (
            <TaxableGains
              answer={answer}
              onEditLosses={() => edit({ year, earlier: answer.capitalGains.earlier })}
            />
          )}
        </Loaded>
      ) : (
        <YearSide
          id="taxable-gains"
          title="Outside ISAs and pensions"
          years={inYear(all).filter((y) => !y.sheltered)}
        />
      )}
      <YearSide
        id="sheltered-gains"
        title="In ISAs and pensions"
        years={inYear(all).filter((y) => y.sheltered)}
      />
      {moved.length === 0 && other === 0 ? null : (
        <List id="year-holdings" title={`Holdings in ${taxYearName(year)}`}>
          <Rows>
            {moved.map(({ instrumentId, name, held, sums }) => (
              <Row
                key={instrumentId}
                to={`/holdings/${instrumentId}`}
                label={name}
                sub={
                  [
                    ...(sums.dividends === 0
                      ? []
                      : [`${formatAmount(sums.dividends, HOME_CURRENCY)} dividends`]),
                    ...(held ? [] : ['Not held any more']),
                  ].join(' · ') || undefined
                }
                value={
                  sums.proceeds === 0 ? (
                    'Not sold'
                  ) : (
                    <GainValue
                      amount={sums.unknownSales > 0 ? null : sums.realised}
                      currency={HOME_CURRENCY}
                    />
                  )
                }
              />
            ))}
            {other === 0 ? null : (
              <Row
                label="Other dividends"
                sub="Not linked to a holding by the provider"
                value={formatAmount(other, HOME_CURRENCY)}
              />
            )}
          </Rows>
        </List>
      )}
      <Beside>
        <AllGains holdings={holdings} otherDividends={otherDividends} />
      </Beside>
      <About>
        <p>
          {taxYearDays(year)}. {TAX_BAND_TEXT}
        </p>
        <p>
          Outside ISAs and pensions, sales are matched with purchases by HMRC’s rules, over all
          those accounts together. Accounts in another currency are left out. Fees are already taken
          off. UK government bonds and most sterling company bonds are free of this tax: leave them
          out if you sold any.
        </p>
        <p>
          The tax is an estimate, not tax advice. A gain can lift part of itself into a higher band.
          A loss counts only once you have reported it to HMRC, at most 4 years after its tax year.
        </p>
      </About>
    </div>
  );
}

/** Every gain so far in its parts. */
export function AllGains(props: GainsAnswer & { title?: string; children?: ReactNode }) {
  const { holdings, otherDividends, title = 'All time' } = props;
  const known = holdings.filter((h) => h.unrealised !== null);
  const missing = holdings.length - known.length;
  return (
    <GainSplit
      id="all-gains"
      title={title}
      sums={sumYears([...holdings.flatMap((h) => h.years), ...otherDividends])}
      unrealised={{
        amount: known.length === 0 && missing > 0 ? null : known.reduce(addUnrealised, 0),
        note: missing === 0 ? undefined : `Without ${missing} of unknown cost or value`,
      }}
      currency={HOME_CURRENCY}
    >
      {props.children}
    </GainSplit>
  );
}

const addUnrealised = (sum: number, h: { unrealised: number | null }) => sum + (h.unrealised ?? 0);

/** One side of the tax line in a year. Nothing when nothing happened there. */
function YearSide(props: { id: string; title: string; years: readonly YearGains[] }) {
  if (props.years.length === 0) return null;
  const sums = sumYears(props.years);
  return (
    <Card id={props.id} title={props.title}>
      <Rows>
        <Row
          label="Realised"
          sub={unknownText(sums)}
          value={<GainValue amount={sums.realised} currency={HOME_CURRENCY} />}
        />
        {sums.proceeds === 0 ? null : (
          <Row label="Sold for" value={formatAmount(sums.proceeds, HOME_CURRENCY)} />
        )}
        <Row label="Dividends" value={formatAmount(sums.dividends, HOME_CURRENCY)} />
      </Rows>
    </Card>
  );
}
