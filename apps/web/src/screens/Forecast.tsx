import {
  FORECAST_POTS,
  FORECAST_RUNS,
  ageInMonths,
  forecast,
  forecastFeeShare,
  growthAfterFees,
  HOME_CURRENCY,
  pensionTaxOf,
  potOf,
  potsOf,
  summarizeFees,
  type Account,
  type AccountCost,
  type Forecast as Futures,
  type ForecastInput,
  type ForecastPot,
  type PotAmounts,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { accountsQuery, feesQuery, forecastQuery } from '../api/queries';
import { AmountHero } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { ButtonRow, Card, LinkRow, Row, Rows } from '../components/Card';
import { today } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HistoryChart, type ChartPoint } from '../components/HistoryChart';
import { HourglassIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { formatAmount, formatRough, formatShare } from '../components/money';
import { Figure } from '../components/MoneyRow';
import { Notice } from '../components/Notice';
import { Screen } from '../components/Screen';
import { useToast } from '../components/Toast';
import { listNames } from '../components/words';
import { ForecastSheet } from './ForecastForm';

const rough = (amount: number) => formatRough(amount, HOME_CURRENCY);

/** How long the money could last after work, over many futures with ups and downs. */
export function Forecast() {
  const accounts = useQuery(accountsQuery);
  const answer = useQuery(forecastQuery);
  const fees = useQuery(feesQuery);
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  const edit = () => setEditing(true);
  return (
    <Screen title="Forecast" backTo="/overview" toast={toast}>
      <Loaded query={accounts}>
        {(list) => (
          <Loaded query={answer}>
            {({ plan }) => (
              <>
                {plan === null ? (
                  <EmptyState
                    icon={<HourglassIcon />}
                    title="See how long your money could last"
                    text="Say when you want to stop work and what you would spend. Finance tries your plan on 1,000 made-up futures, good and bad."
                    action={
                      <button type="button" className="button" onClick={edit}>
                        Make a plan
                      </button>
                    }
                  />
                ) : (
                  <Loaded query={fees}>
                    {(cost) => (
                      <ForecastView
                        accounts={list}
                        costs={summarizeFees(cost.accounts).accounts}
                        plan={plan}
                        onEdit={edit}
                      />
                    )}
                  </Loaded>
                )}
                {editing ? (
                  <ForecastSheet
                    plan={plan}
                    onClose={() => setEditing(false)}
                    onDone={(message) => {
                      setEditing(false);
                      toast.show(message);
                    }}
                  />
                ) : null}
              </>
            )}
          </Loaded>
        )}
      </Loaded>
    </Screen>
  );
}

interface ForecastViewProps {
  accounts: readonly Account[];
  costs: readonly AccountCost[];
  plan: ForecastInput;
  onEdit: () => void;
}

function ForecastView({ accounts, costs, plan, onEdit }: ForecastViewProps) {
  const day = today();
  const pots = useMemo(() => potsOf(accounts, plan), [accounts, plan]);
  const feeShare = forecastFeeShare(costs, plan);
  const futures = useMemo(
    () => forecast({ ...plan, growth: growthAfterFees(plan.growth, feeShare) }, pots, day),
    [plan, feeShare, pots, day],
  );
  const working = ageInMonths(plan.bornOn, day) < plan.stopAge * 12;
  const leftOut = accounts.filter((a) => potOf(a, plan) === null).map((a) => a.name);
  return (
    <div className="stack">
      {futures === null ? (
        <Notice tone="warning">
          You have reached the last age of this plan. Give it a later one to see a forecast.
        </Notice>
      ) : (
        <Lead futures={futures} plan={plan} />
      )}
      <Beside>
        <Card id="forecast-plan" title="Your plan">
          <Rows>
            <ButtonRow
              label="Spending a year"
              sub={
                working
                  ? `Stop work at ${plan.stopAge}, money until ${plan.untilAge}. ${formatAmount(plan.pensionMonthly + plan.otherMonthly, HOME_CURRENCY)} paid in each month before you stop.`
                  : `Money until ${plan.untilAge}. You have stopped work, so nothing more is paid in.`
              }
              value={formatAmount(plan.spending, HOME_CURRENCY)}
              onClick={onEdit}
            />
            <FeesRow futures={futures} feeShare={feeShare} plan={plan} pots={pots} />
            {pots.pension + plan.pensionMonthly > 0 ? <TaxRows plan={plan} /> : null}
          </Rows>
        </Card>
        {futures === null ? null : <Safer futures={futures} plan={plan} working={working} />}
      </Beside>
      {futures === null || !working ? null : (
        <WhenYouStop futures={futures} plan={plan} pots={pots} />
      )}
      <p className="text-meta">
        An estimate, not advice. All amounts are in today&apos;s money. Investments grow{' '}
        {Number(plan.growth)}% a year above inflation in a usual future, before fees, with a swing
        of {Number(plan.swing)}% in a year; cash only keeps up with prices. Spending is after tax:
        Income Tax on your pensions and State Pension is worked out, tax on other savings and
        investments is not. In the chart, the usual band holds the middle 4 in 10 futures, the poor
        band the 2 in 10 below them and the good band the 2 in 10 above; the best and the worst 1 in
        10 are not drawn.
        {leftOut.length > 0 && ` Left out: ${listNames(leftOut)}.`}
      </p>
    </div>
  );
}

interface FeesRowProps {
  futures: Futures | null;
  feeShare: number;
  plan: ForecastInput;
  pots: PotAmounts;
}

/** What fees take off the usual balance: when work stops, or at the last age once it has. */
function FeesRow({ futures, feeShare, plan, pots }: FeesRowProps) {
  const day = today();
  const free = useMemo(
    () => (feeShare === 0 ? null : forecast(plan, pots, day)),
    [feeShare, plan, pots, day],
  );
  const working = ageInMonths(plan.bornOn, day) < plan.stopAge * 12;
  const usual = (f: Futures) => (working ? f.atStop.middle : (f.years.at(-1)?.middle ?? 0));
  const age = working ? plan.stopAge : plan.untilAge;
  return (
    <LinkRow
      to="/overview/fees"
      label="Fees"
      sub={
        free === null
          ? 'What your platforms and funds charge comes off the growth'
          : `${formatShare(feeShare)} a year. They take this off your usual balance at ${age}`
      }
      value={
        free === null || futures === null ? undefined : (
          <Figure>{rough(usual(futures) - usual(free))}</Figure>
        )
      }
    />
  );
}

/** What the tax comes to in a year that pensions pay for. Other money goes first, untaxed. */
function TaxRows({ plan }: { plan: ForecastInput }) {
  const { before, after } = pensionTaxOf(plan, today());
  return (
    <>
      {before === null ? null : (
        <Row label="Tax when pensions pay" sub="A year, once your other money is spent">
          <Figure>{rough(before)}</Figure>
        </Row>
      )}
      {after === null ? null : (
        <Row label="Tax with the State Pension" sub={`A year, from age ${plan.statePensionAge}`}>
          <Figure>{rough(after)}</Figure>
        </Row>
      )}
    </>
  );
}

/** A share of the futures. Never "100%" or "0%": made-up futures cannot promise that. */
function chanceText(share: number): string {
  if (share > 0.99) return 'Over 99%';
  return share < 0.01 ? 'Under 1%' : `${Math.round(share * 100)}%`;
}

const byAge = {
  column: 'Age and year',
  caption: 'year by year',
};

function Lead({ futures, plan }: { futures: Futures; plan: ForecastInput }) {
  const ages = new Map(futures.years.map((y) => [y.date, y.age]));
  const pointName = ({ date }: ChartPoint) => `Age ${ages.get(date)}, ${date.slice(0, 4)}`;
  return (
    <>
      <AmountHero
        label={`Chance your money lasts to ${plan.untilAge}`}
        sub={`It lasts in ${Math.round(futures.lasts * FORECAST_RUNS).toLocaleString('en-GB')} of ${FORECAST_RUNS.toLocaleString('en-GB')} made-up futures`}
      >
        {chanceText(futures.lasts)}
      </AmountHero>
      <Notice tone="warning">
        {futures.locked >= 0.01 &&
          `You run short in ${chanceText(futures.locked).toLowerCase()} of the futures while your pension or Lifetime ISA is still locked. More in other accounts, or stopping later, would help.`}
      </Notice>
      {futures.years.length < 2 ? null : (
        <HistoryChart
          label="What you could have"
          currency={HOME_CURRENCY}
          points={futures.years.map((y) => ({
            date: y.date,
            value: y.middle,
            bands: [y.low, ...y.usual, y.high],
          }))}
          bandNames={{ high: 'Good', middle: 'Usual', low: 'Poor' }}
          naming={{ ...byAge, text: pointName }}
          amountText={rough}
        />
      )}
    </>
  );
}

/** What to change for the money to last in nine futures out of ten. */
function Safer(props: { futures: Futures; plan: ForecastInput; working: boolean }) {
  const { futures, plan, working } = props;
  const { shortAge, mostSpending, earliestStop } = futures;
  return (
    <Card id="forecast-safer" title="To last in 9 of 10 futures">
      <Rows>
        <Row
          label="Spend up to"
          sub={working ? `A year after tax, stopping work at ${plan.stopAge}` : 'A year after tax'}
        >
          <Figure>{rough(mostSpending)}</Figure>
        </Row>
        {working ? (
          <Row label="Or stop work at" sub={`Spending ${rough(plan.spending)} a year`}>
            <Figure>{earliestStop === null ? 'No age' : `Age ${earliestStop}`}</Figure>
          </Row>
        ) : null}
        <Row label="With your plan now" sub="1 in 10 futures runs short by">
          <Figure>{shortAge === null ? 'No age' : `Age ${shortAge}`}</Figure>
        </Row>
      </Rows>
    </Card>
  );
}

const POT_NAMES: Record<ForecastPot, string> = {
  pension: 'Pensions',
  open: 'ISAs and investments',
  lifetime: 'Lifetime ISA',
  cash: 'Cash',
};

function WhenYouStop(props: { futures: Futures; plan: ForecastInput; pots: PotAmounts }) {
  const { futures, plan, pots } = props;
  const { atStop, potsAtStop } = futures;
  return (
    <>
      <Card id="forecast-stop" title={`When you stop work, at ${plan.stopAge}`}>
        <Rows>
          <Row label="Good" sub="1 in 10 futures has more">
            <Figure>{rough(atStop.high)}</Figure>
          </Row>
          <Row label="Usual" sub="Half have more, half have less">
            <Figure>{rough(atStop.middle)}</Figure>
          </Row>
          <Row label="Poor" sub="1 in 10 futures has less">
            <Figure>{rough(atStop.low)}</Figure>
          </Row>
        </Rows>
      </Card>
      <Card id="forecast-pots" title={`Usual balances at ${plan.stopAge}`}>
        <Rows>
          {[...FORECAST_POTS].reverse().map((pot) =>
            pots[pot] === 0 && potsAtStop[pot] === 0 ? null : (
              <Row key={pot} label={POT_NAMES[pot]} sub={`${rough(pots[pot])} now`}>
                <Figure>{rough(potsAtStop[pot])}</Figure>
              </Row>
            ),
          )}
        </Rows>
      </Card>
    </>
  );
}
