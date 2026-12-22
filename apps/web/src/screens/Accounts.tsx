import {
  ACCOUNT_GROUPS,
  accountGroupOf,
  accountTypeLabel,
  HOME_CURRENCY,
  institutionName,
  money,
  sharesOf,
  sum,
  tracksGrowth,
  type Account,
  type AccountGroup,
  type GrowthSummary,
  type TotalGrowth,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { accountsQuery, growthQuery } from '../api/queries';
import { Link } from '../app/router';
import { useWide } from '../app/wide';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, LinkRow, List, NavRow, PlainRows, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { ChartIcon, HistoryIcon, PlusIcon, RefreshIcon, WalletIcon } from '../components/icons';
import { MainActions } from '../components/MainActions';
import { formatAmount } from '../components/money';
import { PageHeader } from '../components/PageHeader';
import { RowFigures } from '../components/RowFigures';
import { ShareBar, shareText, type SharePart } from '../components/ShareBar';
import { Toast, useToast } from '../components/Toast';
import { Change, GrowthChart, GrowthDetails, usePeriod } from './GrowthParts';
import { LoadProblem, Skeleton } from './parts';
import { keptByHand } from './payment-text';

const GROUP_NAMES: Record<AccountGroup, string> = {
  isas: 'ISAs',
  pensions: 'Pensions',
  investments: 'Investments',
  crypto: 'Crypto',
  cash: 'Cash',
};

const totalOf = (accounts: readonly Account[]) =>
  sum(
    accounts.flatMap((a) =>
      a.latest === null || a.currency !== HOME_CURRENCY
        ? []
        : [money(a.latest.amount, HOME_CURRENCY)],
    ),
    HOME_CURRENCY,
  ).amount;

/** Each account's percentage of the total, by id. Empty while there is nothing to compare. */
function accountShares(accounts: readonly Account[]): ReadonlyMap<string, number> {
  const counted = accounts.filter((a) => a.currency === HOME_CURRENCY);
  const shares = sharesOf(counted.map((a) => a.latest?.amount ?? 0));
  const found = counted.flatMap((a, i) => {
    const share = shares[i] ?? null;
    return share === null ? [] : [[a.id, share] as const];
  });
  return new Map(found.length > 1 ? found : []);
}

/** The groups as parts of the total. A group's percentage is the sum of its accounts'. */
function groupParts(
  accounts: readonly Account[],
  shares: ReadonlyMap<string, number>,
): SharePart[] {
  return ACCOUNT_GROUPS.flatMap((group) => {
    const members = accounts.filter((a) => accountGroupOf(a.type) === group && shares.has(a.id));
    if (members.length === 0) return [];
    const amount = totalOf(members);
    return {
      id: group,
      name: GROUP_NAMES[group],
      amount,
      share: members.reduce((total, a) => total + (shares.get(a.id) ?? 0), 0),
      amountText: formatAmount(amount, HOME_CURRENCY),
      color: `var(--color-group-${group})`,
    };
  });
}

export function Accounts() {
  const accounts = useQuery(accountsQuery);
  const { period, setPeriod, from } = usePeriod();
  const growth = useQuery(growthQuery(from));
  const toast = useToast();
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title="Accounts" />
      {accounts.data !== undefined ? (
        <AccountSections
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

const addAccount = (
  <Link to="/accounts/new" className="button">
    <PlusIcon className="icon" />
    Add account
  </Link>
);

interface AccountSectionsProps {
  accounts: readonly Account[];
  /** Undefined while it loads: the accounts do not wait for it. */
  growth: TotalGrowth | undefined;
  chart: ReactNode;
}

function AccountSections({ accounts, growth, chart }: AccountSectionsProps) {
  const wide = useWide();
  if (accounts.length === 0) {
    return (
      <EmptyState
        icon={<WalletIcon />}
        title="No accounts yet"
        text="Add an ISA, a pension or any other account to see what it is worth over time."
        action={addAccount}
      />
    );
  }
  const foreign = accounts.filter((a) => a.currency !== HOME_CURRENCY).length;
  const shares = accountShares(accounts);
  const parts = groupParts(accounts, shares);
  const actions = <MainActions grow={!wide}>{addAccount}</MainActions>;
  const more = (
    <PlainRows>
      <li>
        <NavRow
          to="/accounts/paid"
          Icon={HistoryIcon}
          label="Money in and out"
          sub="Paid in and taken out each tax year"
        />
      </li>
      <li>
        <NavRow
          to="/benchmark"
          Icon={ChartIcon}
          label="Benchmark"
          sub="Your investments beside an index"
        />
      </li>
    </PlainRows>
  );
  const grown = new Map(growth?.accounts.map((a) => [a.id, a.summary]));
  return (
    <div className="stack">
      <AmountHero
        label="Total value"
        action={
          accounts.some(keptByHand) ? (
            <Link
              to="/accounts/values/new"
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
      {wide ? actions : null}
      <Beside>{parts.length < 2 ? null : <Shares parts={parts} />}</Beside>
      {chart}
      {wide ? null : actions}
      {wide ? null : more}
      {ACCOUNT_GROUPS.map((group) => (
        <GroupList
          key={group}
          group={group}
          shares={shares}
          grown={grown}
          accounts={accounts.filter((a) => accountGroupOf(a.type) === group)}
        />
      ))}
      <Beside>
        {growth?.growth == null ? null : (
          <GrowthDetails summary={growth.growth.summary} currency={HOME_CURRENCY} />
        )}
        {wide ? more : null}
      </Beside>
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

interface GroupListProps {
  group: AccountGroup;
  accounts: readonly Account[];
  shares: ReadonlyMap<string, number>;
  /** The growth of the chosen period, by account id. */
  grown: ReadonlyMap<string, GrowthSummary>;
}

function GroupList({ group, accounts, shares, grown }: GroupListProps) {
  if (accounts.length === 0) return null;
  const mixed = accounts.some((a) => a.currency !== HOME_CURRENCY);
  return (
    <List
      id={`group-${group}`}
      title={GROUP_NAMES[group]}
      count={
        mixed || accounts.length === 1 ? undefined : formatAmount(totalOf(accounts), HOME_CURRENCY)
      }
    >
      <Rows>
        {accounts.map((account) => (
          <LinkRow
            key={account.id}
            to={`/accounts/${account.id}`}
            label={account.name}
            sub={`${institutionName(account.institution)} · ${accountTypeLabel(account.type)}`}
            value={
              <LatestValue
                account={account}
                share={shares.get(account.id)}
                growth={grown.get(account.id)}
              />
            }
          />
        ))}
      </Rows>
    </List>
  );
}

interface LatestValueProps {
  account: Account;
  share: number | undefined;
  growth: GrowthSummary | undefined;
}

function LatestValue({ account, share, growth }: LatestValueProps) {
  if (account.latest === null) return 'No value';
  return (
    <RowFigures
      value={formatAmount(account.latest.amount, account.currency)}
      change={
        growth === undefined || growth.gain === 0 ? undefined : (
          <Change amount={growth.gain} currency={account.currency} returned={growth.returned} />
        )
      }
      note={
        <>
          {share === undefined ? null : `${shareText(share)} · `}
          {dayText(account.latest.date)}
        </>
      }
    />
  );
}
