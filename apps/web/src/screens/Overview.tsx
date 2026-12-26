import {
  accountGroupOf,
  holdsMoney,
  HOME_CURRENCY,
  type Account,
  type TotalGrowth,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  accountsQuery,
  allowancesQuery,
  goalsQuery,
  growthQuery,
  remindersQuery,
} from '../api/queries';
import { useNavigate } from '../app/router';
import { useWide } from '../app/wide';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, RowGroup } from '../components/Card';
import { LimitRow } from '../components/TaxParts';
import { Loaded, LoadProblem, Skeleton } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { Screen } from '../components/Screen';
import { ShareBar, type SharePart } from '../components/ShareBar';
import { useToast } from '../components/Toast';
import { plural } from '../components/words';
import { accountShares, groupParts, totalOf } from './account-groups';
import { Goals } from './GoalParts';
import { GrowthNotes, HowItGrewRow, PastNotes, usePeriod, WorthChart } from './GrowthParts';
import { NoAccounts } from './NoAccounts';
import { keptByHand } from './payment-text';
import { Reminders } from './Reminders';
import { RefreshButton, RefreshProblems, useRefresh } from './RefreshParts';

/** Everything at a glance: the total, over time and split, how it grew and what can still be paid in. */
export function Overview() {
  const accounts = useQuery(accountsQuery);
  const { period, setPeriod, from } = usePeriod();
  const growth = useQuery(growthQuery(from));
  // Drawn together under the total: one that came in later would push the rest down.
  const waiting = [
    growth,
    useQuery(remindersQuery),
    useQuery(goalsQuery),
    useQuery(allowancesQuery(null)),
  ].some((query) => query.isPending);
  const toast = useToast();
  const refresh = useRefresh(toast.show);
  return (
    <Screen title="Overview" toast={toast}>
      <Loaded query={accounts}>
        {(data) => (
          <OverviewParts
            accounts={data}
            refresh={refresh}
            waiting={waiting}
            growth={growth.data}
            chart={(title) =>
              growth.data !== undefined ? (
                <WorthChart
                  title={title}
                  worth={growth.data.worth}
                  period={period}
                  onPeriod={setPeriod}
                  stale={growth.isPlaceholderData}
                  note={<PastNotes past={growth.data.past} accounts={data} />}
                />
              ) : growth.isError ? (
                <LoadProblem query={growth} />
              ) : null
            }
          />
        )}
      </Loaded>
    </Screen>
  );
}

interface OverviewPartsProps {
  accounts: readonly Account[];
  refresh: ReturnType<typeof useRefresh>;
  /** The parts under the total still load. The total does not wait for them. */
  waiting: boolean;
  growth: TotalGrowth | undefined;
  /** The chart of the total, under the name it is given. */
  chart: (title: string) => ReactNode;
}

function OverviewParts({ accounts, refresh, waiting, growth, chart }: OverviewPartsProps) {
  const navigate = useNavigate();
  if (accounts.length === 0) return <NoAccounts />;
  // What is owed, and a home or a car, turn the total into a net worth.
  const more = accounts.some((a) => !holdsMoney(a.type));
  const owned = totalOf(accounts.filter((a) => (a.latest?.amount ?? 0) > 0));
  const owed = owned - totalOf(accounts);
  const foreign = accounts.filter((a) => a.currency !== HOME_CURRENCY).length;
  const parts = groupParts(accounts, accountShares(accounts));
  return (
    <div className="stack">
      <AmountHero
        label={more ? 'Net worth' : 'Total value'}
        action={
          <RefreshButton
            refresh={refresh}
            label="Update values"
            onType={accounts.some(keptByHand) ? () => navigate('/overview/values/new') : undefined}
          />
        }
        sub={
          [
            owed === 0 ? '' : `${pounds(owned)} owned, ${pounds(owed)} owed`,
            foreign === 0 ? '' : `Without ${plural(foreign, 'account')} in another currency`,
          ]
            .filter((line) => line !== '')
            .join('. ') || undefined
        }
      >
        <Money text={pounds(totalOf(accounts))} />
      </AmountHero>
      <RefreshProblems refresh={refresh} />
      {waiting ? (
        <Skeleton />
      ) : (
        <>
          <Reminders />
          {chart(more ? 'Net worth over time' : 'Value over time')}
          <Beside>
            {parts.length < 2 ? null : <Shares parts={parts} owes={more} />}
            {growth?.growth == null ? null : <HowItGrewRow summary={growth.growth.summary} />}
          </Beside>
          <Goals accounts={accounts} />
          <LeftToPayIn accounts={accounts} />
          <About>
            <p>
              {more
                ? 'Net worth is the last value of everything you own, less what you owe.'
                : 'The total is the last value of every account.'}{' '}
              In the chart an account counts from its first value on, so adding one raises the line.
            </p>
            <GrowthNotes accounts={accounts} growth={growth} />
          </About>
        </>
      )}
    </div>
  );
}

/** The split of the total: a bar on a phone, a card with the amounts beside a wide page. */
function Shares({ parts, owes }: { parts: readonly SharePart[]; owes: boolean }) {
  const label = owes ? 'Share of what you own' : 'Share of the total';
  if (!useWide()) return <ShareBar label={label} parts={parts} />;
  return (
    <Card id="shares" title={label}>
      <ShareBar label={label} parts={parts} amounts />
    </Card>
  );
}

/** What this tax year still allows, for the kinds of account there are. The rest is on Tax. */
function LeftToPayIn({ accounts }: { accounts: readonly Account[] }) {
  const { data } = useQuery(allowancesQuery(null));
  const groups = new Set(accounts.map((a) => accountGroupOf(a.type)));
  if (data === undefined || !(groups.has('isas') || groups.has('pensions'))) return null;
  const { isa, pension } = data.summary;
  return (
    <RowGroup id="left-to-pay-in" heading="Left to pay in this tax year">
      {groups.has('isas') ? <LimitRow to="/tax" label="ISAs" group="isas" {...isa} /> : null}
      {groups.has('pensions') ? (
        <LimitRow to="/tax" label="Pensions" group="pensions" {...pension} />
      ) : null}
    </RowGroup>
  );
}

const pounds = (amount: number) => formatAmount(amount, HOME_CURRENCY);
