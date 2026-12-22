import {
  HOME_CURRENCY,
  sectorName,
  STAND_IN_IDS,
  STAND_INS,
  type OverlapAnswer,
  type StandInId,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { api, problemText } from '../api/client';
import { overlapChanged, overlapQuery } from '../api/queries';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, Row, Rows, SelectRow } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HoldingsIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { LongRows } from '../components/LongRows';
import { formatAmount } from '../components/money';
import { Figure, MoneyRow } from '../components/MoneyRow';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { shareText } from '../components/ShareBar';
import { useTask } from '../components/useTask';

const COMPANIES_SHOWN = 10;
const OTHERS_SHOWN = 6;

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
const countryName = (code: string | null) => (code === null ? 'Not known' : COUNTRIES.of(code));

function OverlapView(answer: OverlapAnswer) {
  const { total, known, companies, countries, sectors, pairs, parts } = answer;
  if (total === 0) {
    return (
      <EmptyState
        icon={<HoldingsIcon />}
        title="Nothing to look into yet"
        text="Once an account has funds, shares or a pension, this page shows the companies, countries and sectors inside them."
      />
    );
  }
  const share = (amount: number) => shareText(Math.round((amount / known) * 100));
  return (
    <div className="stack">
      <AmountHero
        label="Looked into"
        sub={`Of ${formatAmount(total, HOME_CURRENCY)} in funds, shares and pensions`}
      >
        <Money text={formatAmount(known, HOME_CURRENCY)} />
      </AmountHero>
      {pairs.length === 0 ? null : (
        <Card id="overlap-pairs" title="In the same companies">
          <LongRows items={pairs} limit={OTHERS_SHOWN}>
            {({ a, b, percent }) => (
              <Row key={`${a} ${b}`} label={a} sub={`and ${b}`}>
                <Figure>{shareText(percent)}</Figure>
              </Row>
            )}
          </LongRows>
        </Card>
      )}
      {companies.length === 0 ? null : (
        <Card id="overlap-companies" title="Largest companies">
          <LongRows items={companies} limit={COMPANIES_SHOWN}>
            {({ name, country, amount, parts: count }) => (
              <MoneyRow
                key={`${name} ${country}`}
                label={name}
                sub={`${share(amount)}${count < 2 ? '' : ` · held in ${count} places`}`}
                amount={amount}
                currency={HOME_CURRENCY}
              />
            )}
          </LongRows>
        </Card>
      )}
      <Beside>
        {countries.length === 0 ? null : (
          <Card id="overlap-countries" title="Countries">
            <LongRows items={countries} limit={OTHERS_SHOWN}>
              {({ country, amount }) => (
                <MoneyRow
                  key={country}
                  label={countryName(country)}
                  sub={share(amount)}
                  amount={amount}
                  currency={HOME_CURRENCY}
                />
              )}
            </LongRows>
          </Card>
        )}
        {sectors.length === 0 ? null : (
          <Card id="overlap-sectors" title="Sectors">
            <LongRows items={sectors} limit={OTHERS_SHOWN}>
              {({ sector, amount }) => (
                <MoneyRow
                  key={sector}
                  label={sectorName(sector)}
                  sub={share(amount)}
                  amount={amount}
                  currency={HOME_CURRENCY}
                />
              )}
            </LongRows>
          </Card>
        )}
      </Beside>
      <Sources parts={parts} />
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
  if (parts.length === 0) return null;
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
      <p className="empty-line">
        The lists come from iShares and Vanguard, once a week. For another manager&rsquo;s fund or a
        pension, choose the one most like it.
      </p>
    </>
  );
}
