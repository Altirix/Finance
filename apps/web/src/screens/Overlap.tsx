import {
  HOME_CURRENCY,
  sectorName,
  STAND_IN_IDS,
  STAND_INS,
  type OverlapAnswer,
  type StandInId,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { overlapChanged, overlapQuery } from '../api/queries';
import { About } from '../components/About';
import { Card, List, PlainRows, Row, Rows, SelectRow } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HoldingsIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { formatAmount } from '../components/money';
import { Notice } from '../components/Notice';
import { RowSheet } from '../components/RowSheet';
import { Screen } from '../components/Screen';
import { Segments } from '../components/Segments';
import { shareText } from '../components/ShareBar';
import { useTask } from '../components/useTask';
import { listNames } from '../components/words';

const PAIRS_SHOWN = 6;
const ROWS_SHOWN = 10;

/** What is inside the funds: the companies, countries and sectors, over all accounts. */
export function Overlap() {
  const answer = useQuery(overlapQuery);
  return (
    <Screen title="Overlap" backTo="/holdings">
      <Loaded query={answer}>{(data) => <OverlapView {...data} />}</Loaded>
    </Screen>
  );
}

const COUNTRIES = new Intl.DisplayNames('en-GB', { type: 'region' });
const countryName = (code: string | null) =>
  code === null ? 'Not known' : (COUNTRIES.of(code) ?? code);

const VIEWS = { companies: 'Companies', countries: 'Countries', sectors: 'Sectors' } as const;
type View = keyof typeof VIEWS;

interface InsideRow {
  id: string;
  label: string;
  amount: number;
  note?: string;
}

/** The three ways to look at what is inside the funds, as the same kind of row. */
const insideOf = ({ companies, countries, sectors }: OverlapAnswer): Record<View, InsideRow[]> => ({
  companies: companies.map(({ name, country, amount, parts }) => ({
    id: `${name} ${country}`,
    label: name,
    amount,
    note: parts < 2 ? undefined : `held in ${parts} places`,
  })),
  countries: countries.map(({ country, amount }) => ({
    id: country ?? 'unknown',
    label: countryName(country),
    amount,
  })),
  sectors: sectors.map(({ sector, amount }) => ({
    id: sector ?? 'unknown',
    label: sectorName(sector),
    amount,
  })),
});

function OverlapView(answer: OverlapAnswer) {
  const { total, known, pairs, parts } = answer;
  const [view, setView] = useState<View>('companies');
  if (total === 0) {
    return (
      <EmptyState
        icon={<HoldingsIcon />}
        title="Nothing to look into yet"
        text="Once an account has funds, shares or a pension, this page shows the companies, countries and sectors inside them."
      />
    );
  }
  const inside = insideOf(answer);
  const without = parts.filter((part) => part.asOf === null && !part.waiting);
  return (
    <div className="stack">
      {pairs.length === 0 ? null : (
        <Card id="overlap-pairs" title="In the same companies">
          <LongRows items={pairs} limit={PAIRS_SHOWN}>
            {({ a, b, percent }) => (
              <Row key={`${a} ${b}`} label={a} sub={`and ${b}`} value={shareText(percent)} />
            )}
          </LongRows>
        </Card>
      )}
      {inside.companies.length === 0 ? null : (
        <List id="overlap-inside" title="Inside your funds">
          <Segments
            label="Shown from inside your funds"
            value={view}
            options={Object.keys(VIEWS) as View[]}
            text={(id) => VIEWS[id]}
            onChange={setView}
          />
          <LongRows key={view} items={inside[view]} limit={ROWS_SHOWN}>
            {({ id, label, amount, note }) => (
              <Row
                key={id}
                label={label}
                sub={[shareText(Math.round((amount / known) * 100)), note]
                  .filter((text) => text !== undefined)
                  .join(' · ')}
                value={formatAmount(amount, HOME_CURRENCY)}
              />
            )}
          </LongRows>
        </List>
      )}
      {without.length === 0 ? null : (
        <Notice>
          {listNames(without.map((part) => part.name))} {without.length === 1 ? 'has' : 'have'} no
          list yet. Choose a fund like {without.length === 1 ? 'it' : 'them'} under Fund lists.
        </Notice>
      )}
      {parts.length === 0 ? null : (
        <PlainRows>
          <RowSheet
            label="Fund lists"
            sub={`${formatAmount(known, HOME_CURRENCY)} looked into, of ${formatAmount(total, HOME_CURRENCY)} in funds, shares and pensions`}
          >
            <Sources parts={parts} />
          </RowSheet>
        </PlainRows>
      )}
      <About>
        <p>
          The lists come from iShares and Vanguard, once a week. For another manager&rsquo;s fund or
          a pension, choose the one most like it.
        </p>
      </About>
    </div>
  );
}

type Part = OverlapAnswer['parts'][number];
const OWN = 'own';
const CHOICES = [OWN, ...STAND_IN_IDS] as const;

function sourceText({ standIn, asOf, waiting, value }: Part): string {
  const amount = formatAmount(value, HOME_CURRENCY);
  if (waiting) return `${amount} · being read, which takes a few minutes`;
  if (asOf === null) return `${amount} · no list, so choose a fund like it`;
  return `${amount} · ${standIn === null ? 'its own list' : 'the list'} of ${dayText(asOf)}`;
}

/** Whose list says what each fund holds. The person picks one for a fund that has none. */
function Sources({ parts }: { parts: readonly Part[] }) {
  const change = useTask(problemText);
  const choose = ({ of, id }: Part, standIn: StandInId | null) =>
    change.run(async () => {
      await api.setStandIn({ of, id, standIn });
      await overlapChanged();
    });
  return (
    <>
      <Card id="overlap-sources" title="Funds and pensions">
        <Rows>
          {parts.map((part) => (
            <SelectRow
              key={part.id}
              id={`stand-in-${part.id}`}
              label={part.name}
              sub={sourceText(part)}
              value={part.standIn ?? OWN}
              options={CHOICES}
              name={(id) =>
                id !== OWN
                  ? STAND_INS[id].name
                  : part.standIn === null && part.asOf === null && !part.waiting
                    ? 'None'
                    : 'Its own'
              }
              disabled={change.busy}
              onChange={(id) => choose(part, id === OWN ? null : id)}
            />
          ))}
        </Rows>
      </Card>
      <Notice tone="error" role="alert">
        {change.problem}
      </Notice>
    </>
  );
}
