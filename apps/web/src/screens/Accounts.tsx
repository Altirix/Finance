import {
  ACCOUNT_GROUPS,
  accountGroupOf,
  accountTypeLabel,
  HOME_CURRENCY,
  institutionName,
  type Account,
  type AccountGroup,
  type GrowthSummary,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { accountsQuery, growthQuery } from '../api/queries';
import { useWide } from '../app/wide';
import { Beside } from '../components/Beside';
import { LinkRow, List, NavRow, PlainRows, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { HistoryIcon } from '../components/icons';
import { MainActions } from '../components/MainActions';
import { formatAmount } from '../components/money';
import { PageHeader } from '../components/PageHeader';
import { RowFigures } from '../components/RowFigures';
import { shareText } from '../components/ShareBar';
import { Toast, useToast } from '../components/Toast';
import { accountShares, GROUP_NAMES, totalOf } from './account-groups';
import { Change } from './GrowthParts';
import { AddAccountLink, NoAccounts } from './NoAccounts';
import { LoadProblem, Skeleton } from './parts';

/** Every account by kind, with what it is worth and how it grew since its first value. */
export function Accounts() {
  const accounts = useQuery(accountsQuery);
  const toast = useToast();
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title="Accounts" />
      {accounts.data !== undefined ? (
        <AccountGroups accounts={accounts.data} />
      ) : accounts.isError ? (
        <LoadProblem error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : (
        <Skeleton />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

function AccountGroups({ accounts }: { accounts: readonly Account[] }) {
  const wide = useWide();
  // The accounts do not wait for their growth.
  const growth = useQuery(growthQuery(null));
  if (accounts.length === 0) return <NoAccounts />;
  const shares = accountShares(accounts);
  const grown = new Map(growth.data?.accounts.map((a) => [a.id, a.summary]));
  return (
    <div className="stack">
      <MainActions grow={!wide}>
        <AddAccountLink />
      </MainActions>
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
        <PlainRows>
          <li>
            <NavRow
              to="/accounts/paid"
              Icon={HistoryIcon}
              label="Money in and out"
              sub="Paid in and taken out each tax year"
            />
          </li>
        </PlainRows>
      </Beside>
    </div>
  );
}

interface GroupListProps {
  group: AccountGroup;
  accounts: readonly Account[];
  shares: ReadonlyMap<string, number>;
  /** The growth since the first value, by account id. */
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
