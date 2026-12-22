import {
  HOME_CURRENCY,
  sumYears,
  taxYearName,
  taxYearOf,
  type GainsAnswer,
  type YearGains,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { gainsQuery } from '../api/queries';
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
import { TaxYearPicker } from '../components/TaxYearPicker';
import { GainSplit, GainValue, unknownText } from './GainParts';

/** Realised gains, unrealised gains and dividends, in total and for each tax year. */
export function Gains() {
  const gains = useQuery(gainsQuery);
  return (
    <Screen title="Gains" backTo="/holdings">
      <Loaded query={gains}>{(data) => <GainsView {...data} />}</Loaded>
    </Screen>
  );
}

function GainsView({ holdings, otherDividends }: GainsAnswer) {
  const all = [...holdings.flatMap((h) => h.years), ...otherDividends];
  const thisYear = taxYearOf(today());
  const years = [...new Set([thisYear, ...all.map((y) => y.year)])].sort((a, b) => b - a);
  const [year, setYear] = useState(thisYear);
  if (holdings.length === 0 && all.length === 0) {
    return (
      <EmptyState
        icon={<HoldingsIcon />}
        title="No gains yet"
        text="They show here once holdings, orders or dividends come in from a provider or a file."
      />
    );
  }
  const inYear = (items: readonly YearGains[]) => items.filter((y) => y.year === year);
  const moved = holdings
    .map((h) => ({ ...h, sums: sumYears(inYear(h.years)) }))
    .filter(({ sums }) => sums.proceeds !== 0 || sums.dividends !== 0 || sums.unknownSales > 0);
  const other = sumYears(inYear(otherDividends)).dividends;
  return (
    <div className="stack">
      <Pickers>
        <TaxYearPicker year={year} years={years} onChange={setYear} />
      </Pickers>
      <Beside>
        <AllGains holdings={holdings} otherDividends={otherDividends} />
      </Beside>
      <YearSide
        id="taxable-gains"
        title="Outside ISAs and pensions"
        years={inYear(all).filter((y) => !y.sheltered)}
      />
      <YearSide
        id="sheltered-gains"
        title="In ISAs and pensions"
        years={inYear(all).filter((y) => y.sheltered)}
      />
      {moved.length === 0 && other === 0 ? (
        <p className="empty-line">Nothing was sold or paid out in {taxYearName(year)}.</p>
      ) : (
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
      <About>
        <p>A tax year runs from 6 April to 5 April.</p>
        <p>
          Outside ISAs and pensions, sales are matched with purchases by HMRC’s rules, over all
          those accounts together. Accounts in another currency are left out.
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
