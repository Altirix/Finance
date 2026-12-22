import {
  accountGroupOf,
  holdsMoney,
  HOME_CURRENCY,
  tracksGrowth,
  type Account,
  type AllowanceAnswer,
  type GrowthSummary,
  type TotalGrowth,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { accountsQuery, allowancesQuery, growthQuery } from '../api/queries';
import { useNavigate } from '../app/router';
import { useWide } from '../app/wide';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, NavRow, PlainRows, RowGroup } from '../components/Card';
import { ChartIcon, GaugeIcon, HourglassIcon, PercentIcon } from '../components/icons';
import { Loaded, LoadProblem } from '../components/Loaded';
import { formatAmount } from '../components/money';
import { Screen } from '../components/Screen';
import { ShareBar, type SharePart } from '../components/ShareBar';
import { useToast } from '../components/Toast';
import { listNames, plural } from '../components/words';
import { accountShares, groupParts, totalOf } from './account-groups';
import { Goals } from './GoalParts';
import { GrowthChart, GrowthDetails, usePeriod } from './GrowthParts';
import { NoAccounts } from './NoAccounts';
import { keptByHand } from './payment-text';
import { Reminders } from './Reminders';
import { RefreshButton, RefreshProblems, useRefresh } from './RefreshParts';

/** Everything at a glance: the total, its split, how it grew and what can still be paid in. */
export function Overview() {
  const accounts = useQuery(accountsQuery);
  const { period, setPeriod, from } = usePeriod();
  const growth = useQuery(growthQuery(from));
  const toast = useToast();
  const refresh = useRefresh(toast.show);
  return (
    <Screen title="Overview" toast={toast}>
      <Loaded query={accounts}>
        {(data) => (
          <OverviewParts
            accounts={data}
            refresh={refresh}
            growth={growth.data}
            chart={
              growth.data?.growth == null ? (
                growth.isError ? (
                  <LoadProblem query={growth} />
                ) : null
              ) : (
                <GrowthChart
                  growth={growth.data.growth}
                  worth={growth.data.worth}
                  currency={HOME_CURRENCY}
                  period={period}
                  onPeriod={setPeriod}
                  stale={growth.isPlaceholderData}
                />
              )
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
  /** Undefined while it loads: the total does not wait for it. */
  growth: TotalGrowth | undefined;
  chart: ReactNode;
}

function OverviewParts({ accounts, refresh, growth, chart }: OverviewPartsProps) {
  const navigate = useNavigate();
  if (accounts.length === 0) return <NoAccounts />;
  // What is owed, and a home or a car, turn the total into a net worth.
  const more = accounts.some((a) => !holdsMoney(a.type));
  const owned = totalOf(accounts.filter((a) => (a.latest?.amount ?? 0) > 0));
  const owed = owned - totalOf(accounts);
  const foreign = accounts.filter((a) => a.currency !== HOME_CURRENCY).length;
  const parts = groupParts(accounts, accountShares(accounts));
  const grown = new Map(growth?.accounts.map((a) => [a.id, a.summary]));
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
      <Reminders />
      <Beside>{parts.length < 2 ? null : <Shares parts={parts} owes={more} />}</Beside>
      {chart}
      <Beside>
        {growth?.growth == null ? null : (
          <GrowthDetails summary={growth.growth.summary} currency={HOME_CURRENCY} />
        )}
        <PlainRows>
          {growth?.growth == null ? null : (
            <li>
              <NavRow
                to="/overview/benchmark"
                Icon={ChartIcon}
                label="Benchmark"
                sub="Your investments beside an index"
              />
            </li>
          )}
          <li>
            <NavRow
              to="/overview/forecast"
              Icon={HourglassIcon}
              label="Forecast"
              sub="How long your money could last"
            />
          </li>
          <li>
            <NavRow
              to="/overview/fees"
              Icon={PercentIcon}
              label="Fees"
              sub="What your investments cost a year"
            />
          </li>
        </PlainRows>
      </Beside>
      <Goals />
      <LeftToPayIn accounts={accounts} />
      {growth?.growth == null || accounts.every((a) => tracksGrowth(a.type)) ? null : (
        <p className="empty-line">
          {more
            ? 'Growth and value leave out bank and savings accounts, what else you own, and debts.'
            : 'Growth leaves out bank and savings accounts.'}
        </p>
      )}
      <UnpaidNote names={accounts.filter((a) => paymentsMissing(grown.get(a.id))).map(nameOf)} />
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

/** What this tax year still allows, for the kinds of account there are. The rest is on Allowances. */
function LeftToPayIn({ accounts }: { accounts: readonly Account[] }) {
  const { data } = useQuery(allowancesQuery(null));
  const groups = new Set(accounts.map((a) => accountGroupOf(a.type)));
  if (data === undefined || !(groups.has('isas') || groups.has('pensions'))) return null;
  const { isa, pension } = data.summary;
  return (
    <RowGroup id="left-to-pay-in" heading="Left to pay in this tax year">
      {groups.has('isas') ? <AllowanceRow label="ISAs" {...isa} /> : null}
      {groups.has('pensions') ? <AllowanceRow label="Pensions" {...pension} /> : null}
    </RowGroup>
  );
}

type Allowance = Pick<AllowanceAnswer['summary']['isa'], 'limit' | 'used' | 'left'>;

function AllowanceRow({ label, limit, used, left }: Allowance & { label: string }) {
  return (
    <li>
      <NavRow
        to="/allowances"
        Icon={GaugeIcon}
        label={label}
        sub={`${pounds(used)} of ${pounds(limit)} paid in`}
        value={<span className="text-amount">{pounds(left)}</span>}
      />
    </li>
  );
}

const pounds = (amount: number) => formatAmount(amount, HOME_CURRENCY);
const nameOf = (account: Account) => account.name;

/** The value changed, and no payment says how much of that was money put in. */
const paymentsMissing = (summary: GrowthSummary | undefined) =>
  summary !== undefined && !summary.hasPayments && summary.gain !== 0;

function UnpaidNote({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="empty-line">
      No payments are recorded for {listNames(names)}, so every change in value counts as growth.
    </p>
  );
}
