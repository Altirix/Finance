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

/** In place of any page about accounts, before the first one. */
export function NoAccounts() {
  return (
    <EmptyState
      icon={<WalletIcon />}
      title="No accounts yet"
      text="Add an ISA, a pension or any other account by hand, or connect a provider to have it read every day."
      action={
        <>
          <AddAccountLink />
          <Link to="/more/connections/new" className="button button--secondary">
            Connect a provider
          </Link>
        </>
      }
    />
  );
}
