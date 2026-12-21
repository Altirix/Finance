import {
  ACCOUNT_GROUPS,
  accountGroupOf,
  accountTypeLabel,
  institutionName,
  money,
  sharesOf,
  sum,
  type Account,
  type AccountGroup,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { accountsQuery } from '../api/queries';
import { Link } from '../app/router';
import { AmountHero, Money } from '../components/AmountHero';
import { LinkRow, List, NavRow, PlainRows, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { HistoryIcon, PlusIcon, RefreshIcon, WalletIcon } from '../components/icons';
import { MainActions } from '../components/MainActions';
import { formatAmount } from '../components/money';
import { PageHeader } from '../components/PageHeader';
import { ShareBar, shareText, type SharePart } from '../components/ShareBar';
import { Toast, useToast } from '../components/Toast';
import { LoadProblem, Skeleton } from './parts';
import { keptByHand } from './payment-text';

const GROUP_NAMES: Record<AccountGroup, string> = {
  isas: 'ISAs',
  pensions: 'Pensions',
  investments: 'Investments',
  crypto: 'Crypto',
  cash: 'Cash',
};

/** The currency of the total. Accounts in another one are left out until rates are stored. */
const HOME_CURRENCY = 'GBP';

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
  const toast = useToast();
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title="Accounts" />
      {accounts.data !== undefined ? (
        <AccountSections accounts={accounts.data} />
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

function AccountSections({ accounts }: { accounts: readonly Account[] }) {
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
      {parts.length < 2 ? null : <ShareBar label="Share of the total" parts={parts} />}
      <MainActions grow>{addAccount}</MainActions>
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
      {ACCOUNT_GROUPS.map((group) => (
        <GroupList
          key={group}
          group={group}
          shares={shares}
          accounts={accounts.filter((a) => accountGroupOf(a.type) === group)}
        />
      ))}
    </div>
  );
}

interface GroupListProps {
  group: AccountGroup;
  accounts: readonly Account[];
  shares: ReadonlyMap<string, number>;
}

function GroupList({ group, accounts, shares }: GroupListProps) {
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
            value={<LatestValue account={account} share={shares.get(account.id)} />}
          />
        ))}
      </Rows>
    </List>
  );
}

function LatestValue({ account, share }: { account: Account; share: number | undefined }) {
  if (account.latest === null) return 'No value';
  return (
    <span className="split-line__part">
      <span className="text-amount">{formatAmount(account.latest.amount, account.currency)}</span>
      <span className="text-meta">
        {share === undefined ? null : `${shareText(share)} · `}
        {dayText(account.latest.date)}
      </span>
    </span>
  );
}
