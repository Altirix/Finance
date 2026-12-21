import {
  ACCOUNT_GROUPS,
  accountGroupOf,
  accountTypeLabel,
  institutionName,
  money,
  sum,
  type Account,
  type AccountGroup,
} from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { accountsQuery } from '../api/queries';
import { Link } from '../app/router';
import { AmountHero, Money } from '../components/AmountHero';
import { LinkRow, List, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { PlusIcon, WalletIcon } from '../components/icons';
import { MainActions } from '../components/MainActions';
import { formatAmount } from '../components/money';
import { PageHeader } from '../components/PageHeader';
import { Toast, useToast } from '../components/Toast';
import { LoadProblem, Skeleton } from './parts';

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
  return (
    <div className="stack">
      <AmountHero
        label="Total value"
        sub={
          foreign === 0
            ? undefined
            : `Without ${foreign === 1 ? '1 account' : `${foreign} accounts`} in another currency`
        }
      >
        <Money text={formatAmount(totalOf(accounts), HOME_CURRENCY)} />
      </AmountHero>
      <MainActions grow>{addAccount}</MainActions>
      {ACCOUNT_GROUPS.map((group) => (
        <GroupList
          key={group}
          group={group}
          accounts={accounts.filter((a) => accountGroupOf(a.type) === group)}
        />
      ))}
    </div>
  );
}

function GroupList({ group, accounts }: { group: AccountGroup; accounts: readonly Account[] }) {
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
            value={<LatestValue account={account} />}
          />
        ))}
      </Rows>
    </List>
  );
}

function LatestValue({ account }: { account: Account }) {
  if (account.latest === null) return 'No value';
  return (
    <span className="split-line__part">
      <span className="text-amount">{formatAmount(account.latest.amount, account.currency)}</span>
      <span className="text-meta">{dayText(account.latest.date)}</span>
    </span>
  );
}
