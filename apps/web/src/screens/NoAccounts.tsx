import { Link } from '../app/router';
import { EmptyState } from '../components/EmptyState';
import { PlusIcon, WalletIcon } from '../components/icons';

export function AddAccountLink() {
  return (
    <Link to="/accounts/new" className="button">
      <PlusIcon className="icon" />
      Add account
    </Link>
  );
}

/** Overview and Accounts before the first account. */
export function NoAccounts() {
  return (
    <EmptyState
      icon={<WalletIcon />}
      title="No accounts yet"
      text="Add an ISA, a pension or any other account to see what it is worth over time."
      action={<AddAccountLink />}
    />
  );
}
