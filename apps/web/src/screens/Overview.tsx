import {
  ALLOWANCE_CURRENCY,
  accountGroupOf,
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
import { Link } from '../app/router';
import { useWide } from '../app/wide';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, NavRow, RowGroup } from '../components/Card';
import { GaugeIcon, RefreshIcon } from '../components/icons';
import { formatAmount } from '../components/money';
import { PageHeader } from '../components/PageHeader';
import { ShareBar, type SharePart } from '../components/ShareBar';
import { Toast, useToast } from '../components/Toast';
import { accountShares, groupParts, totalOf } from './account-groups';
import { GrowthChart, GrowthDetails, usePeriod } from './GrowthParts';
import { NoAccounts } from './NoAccounts';
import { LoadProblem, Skeleton } from './parts';
import { keptByHand } from './payment-text';

/** Everything at a glance: the total, its split, how it grew and what can still be paid in. */
export function Overview() {
  const accounts = useQuery(accountsQuery);
  const { period, setPeriod, from } = usePeriod();
  const growth = useQuery(growthQuery(from));
  const toast = useToast();
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title="Overview" />
      {accounts.data !== undefined ? (
        <OverviewParts
          accounts={accounts.data}
          growth={growth.data}
          chart={
            growth.data?.growth == null ? (
              growth.isError ? (
                <LoadProblem error={growth.error} onRetry={() => void growth.refetch()} />
              ) : null
            ) : (
              <GrowthChart
                growth={growth.data.growth}
                currency={HOME_CURRENCY}
                period={period}
                onPeriod={setPeriod}
                stale={growth.isPlaceholderData}
              />
            )
          }
        />
      ) : accounts.isError ? (
        <LoadProblem error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : (
        <Skeleton />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

interface OverviewPartsProps {
  accounts: readonly Account[];
  /** Undefined while it loads: the total does not wait for it. */
  growth: TotalGrowth | undefined;
  chart: ReactNode;
}

function OverviewParts({ accounts, growth, chart }: OverviewPartsProps) {
  if (accounts.length === 0) return <NoAccounts />;
  const foreign = accounts.filter((a) => a.currency !== HOME_CURRENCY).length;
  const parts = groupParts(accounts, accountShares(accounts));
  const grown = new Map(growth?.accounts.map((a) => [a.id, a.summary]));
  return (
    <div className="stack">
      <AmountHero
        label="Total value"
        action={
          accounts.some(keptByHand) ? (
            <Link
              to="/overview/values/new"
              className="icon-button icon-button--framed"
              aria-label="Update values"
            >
              <RefreshIcon className="icon icon-button__icon" />
            </Link>
          ) : undefined
        }
        sub={
          foreign === 0
            ? undefined
            : `Without ${foreign === 1 ? '1 account' : `${foreign} accounts`} in another currency`
        }
      >
        <Money text={formatAmount(totalOf(accounts), HOME_CURRENCY)} />
      </AmountHero>
      <Beside>{parts.length < 2 ? null : <Shares parts={parts} />}</Beside>
      {chart}
      <Beside>
        {growth?.growth == null ? null : (
          <GrowthDetails summary={growth.growth.summary} currency={HOME_CURRENCY} />
        )}
      </Beside>
      <LeftToPayIn accounts={accounts} />
      {growth?.growth == null || accounts.every((a) => tracksGrowth(a.type)) ? null : (
        <p className="empty-line">Growth leaves out bank and savings accounts.</p>
      )}
      <UnpaidNote names={accounts.filter((a) => paymentsMissing(grown.get(a.id))).map(nameOf)} />
    </div>
  );
}

/** The split of the total: a bar on a phone, a card with the amounts beside a wide page. */
function Shares({ parts }: { parts: readonly SharePart[] }) {
  const label = 'Share of the total';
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
  const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);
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

const nameOf = (account: Account) => account.name;

/** The value changed, and no payment says how much of that was money put in. */
const paymentsMissing = (summary: GrowthSummary | undefined) =>
  summary !== undefined && !summary.hasPayments && summary.gain !== 0;

function UnpaidNote({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="empty-line">
      No payments are recorded for {new Intl.ListFormat('en-GB').format(names)}, so every change in
      value counts as growth.
    </p>
  );
}
